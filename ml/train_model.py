"""Train, compare and evaluate the StudyPath AI performance model.

Protocol (each step only ever sees the data it is allowed to see)
-----------------------------------------------------------------
1. Stratified 80/20 split. The 20% test set is locked away until step 6.
2. Feature-set ablation (raw inputs vs raw + engineered) by 5-fold CV on the
   training portion only. Reported, not used to tune anything else.
3. Nested cross-validation on the training portion: for each of 5 outer folds,
   every model family is tuned by an inner 5-fold grid search (scored by log
   loss, a proper scoring rule), refitted on the outer-train part and scored on
   the outer-validation part. All preprocessing (scaling, one-hot) lives inside
   the sklearn Pipeline, so it is re-fitted inside every fold (no leakage).
4. Model choice: the SIMPLEST family whose nested-CV weighted F1 is within one
   standard error of the best (the "one-standard-error rule").
5. Probability calibration of the chosen model is tested by cross-validation on
   the training portion and kept only if it improves log loss.
6. Every family is re-tuned on the full training portion and evaluated ONCE on
   the test set. The chosen model was fixed in step 4, so the test numbers did
   not influence the choice; they are reported for every family for context.

The deployed model is the chosen pipeline fitted on the training portion only,
so the reported test metrics describe exactly the artefact that is shipped.

Run:  .venv/bin/python ml/train_model.py
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import hashlib
import io
import json
import platform
import sys
import time
import warnings

import joblib
import numpy as np
import pandas as pd
import sklearn

from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import (
    ExtraTreesClassifier,
    HistGradientBoostingClassifier,
    RandomForestClassifier,
    VotingClassifier,
)
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    log_loss,
)
from sklearn.model_selection import (
    GridSearchCV,
    StratifiedKFold,
    cross_val_predict,
    cross_validate,
    train_test_split,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, OneHotEncoder, StandardScaler

from sklearn.ensemble import StackingClassifier
from sklearn.neighbors import KNeighborsClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.svm import SVC

try:
    from xgboost import XGBClassifier
    import xgboost
except Exception:  # pragma: no cover - optional dependency
    XGBClassifier = None
    xgboost = None

try:
    from catboost import CatBoostClassifier
    import catboost
except Exception:  # pragma: no cover - optional dependency
    CatBoostClassifier = None
    catboost = None
# LightGBM was tried but its wheel needs a system libomp that is not present on
# this machine (macOS / Python 3.14), so it is skipped rather than forced.


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"
BATCH_PATH = BASE_DIR / "dataset" / "project_batch_students_10000.csv"
MODEL_DIR = BASE_DIR / "ml"
MODEL_PATH = MODEL_DIR / "model_package.pkl"
METRICS_PATH = MODEL_DIR / "model_metrics.json"
MANIFEST_PATH = MODEL_DIR / "model_manifest.json"

sys.path.insert(0, str(BASE_DIR / "src"))
sys.path.insert(0, str(MODEL_DIR))

from model_features import (  # noqa: E402
    CATEGORICAL_FEATURES,
    MODEL_FEATURES,
    NUMERIC_FEATURES,
    RAW_INPUT_COLUMNS,
    build_feature_frame,
    features_from_normalized_frame,
    normalize_student_record,
)
import generate_synthetic_dataset as synthetic  # noqa: E402


MODEL_VERSION = "3.1"
RANDOM_STATE = 42
TEST_SIZE = 0.20
TARGET_COLUMN = "performance"
CLASS_ORDER = ["Low", "Average", "Good", "Excellent"]
PERFORMANCE_ALIASES = {label.lower(): label for label in CLASS_ORDER}
N_JOBS = 6
EXPLAINER_BACKGROUND_ROWS = 64
SELECTION_METRIC = "cv_f1_score"

# Lower number = simpler. Used by the one-standard-error rule.
COMPLEXITY = {
    "Logistic Regression": 1,
    "k-Nearest Neighbours": 2,
    "SVM (RBF)": 2,
    "Histogram Gradient Boosting": 2,
    "XGBoost": 2,
    "CatBoost": 2,
    "Neural Network (MLP)": 2,
    "Random Forest": 3,
    "Extra Trees": 3,
    "Soft Voting Ensemble": 4,
    "Stacking Ensemble": 5,
}
ENSEMBLES = ["Soft Voting Ensemble", "Stacking Ensemble"]
ENSEMBLE_SIZE = 3  # ensembles combine the 3 families with the best inner-CV log loss

NOTES = {
    "Logistic Regression": "Multinomial logistic regression on scaled inputs + one-hot categories; L2 strength C tuned.",
    "k-Nearest Neighbours": "Distance-based; stores the training set. k and weighting tuned.",
    "SVM (RBF)": "RBF-kernel SVM; probabilities from a multinomial logistic regression on its six pairwise margins, fitted on out-of-fold margins.",
    "Random Forest": "200 bagged trees; max_features and min_samples_leaf tuned.",
    "Extra Trees": "200 randomised trees; max_features and min_samples_leaf tuned.",
    "Histogram Gradient Boosting": "sklearn gradient boosting with early stopping; learning rate and leaves tuned.",
    "XGBoost": "300 boosted trees; depth and learning rate tuned.",
    "CatBoost": "400 ordered-boosting trees; depth and learning rate tuned.",
    "Neural Network (MLP)": "Small multi-layer perceptron with early stopping; width and L2 alpha tuned.",
    "Soft Voting Ensemble": "Average of predicted probabilities of the 3 best families (by inner-CV log loss, chosen inside each fold).",
    "Stacking Ensemble": "Logistic-regression meta-model on 5-fold out-of-fold probabilities of the 3 best families (chosen inside each fold).",
}

warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", category=FutureWarning)


# --------------------------------------------------------------------------- #
# Data
# --------------------------------------------------------------------------- #
def normalize_performance(value):
    label = str(value).strip().lower()
    if label not in PERFORMANCE_ALIASES:
        raise ValueError(f"performance must be one of: {', '.join(CLASS_ORDER)}.")
    return PERFORMANCE_ALIASES[label]


def load_training_data():
    raw_data = pd.read_csv(DATA_PATH)
    raw_data.columns = [column.strip().lower() for column in raw_data.columns]

    missing = [c for c in RAW_INPUT_COLUMNS + [TARGET_COLUMN] if c not in raw_data.columns]
    if missing:
        raise ValueError(f"Training data is missing columns: {', '.join(missing)}")

    records, labels, skipped_rows = [], [], []
    for index, row in raw_data.iterrows():
        try:
            records.append(normalize_student_record(row.to_dict()))
            labels.append(normalize_performance(row[TARGET_COLUMN]))
        except ValueError as error:
            skipped_rows.append({"row": int(index + 2), "error": str(error)})

    if not records:
        raise ValueError("No valid rows found in the training dataset.")
    if skipped_rows:
        print(f"Skipped {len(skipped_rows)} invalid training rows.")

    return build_feature_frame(records), pd.Series(labels, name=TARGET_COLUMN), skipped_rows, raw_data


def describe_source(raw_data):
    """Say plainly where the data came from (checked, not assumed)."""
    regenerated = synthetic.generate(synthetic.TOTAL_ROWS, synthetic.RANDOM_SEED)
    same = (
        len(regenerated) == len(raw_data)
        and regenerated.reset_index(drop=True).astype(str).equals(
            raw_data[synthetic.COLUMNS].reset_index(drop=True).astype(str)
        )
    )
    if same:
        return True, (
            "SYNTHETIC. Generated by ml/generate_synthetic_dataset.py "
            f"(seed {synthetic.RANDOM_SEED}, {synthetic.TOTAL_ROWS} rows, "
            f"{int(synthetic.COVERAGE_SHARE * 100)}% uniform 'coverage' rows, label = latent "
            f"score + N(0, {synthetic.NOISE_SD:g}) noise cut at 45/60/75). No real students."
        )
    return False, "dataset/student_data.csv (does not match the bundled synthetic generator output)"


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #
def build_preprocessor(numeric_features=NUMERIC_FEATURES):
    numeric = Pipeline([("imputer", SimpleImputer(strategy="median")), ("scaler", StandardScaler())])
    categorical = Pipeline([
        ("imputer", SimpleImputer(strategy="most_frequent")),
        ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ])
    return ColumnTransformer([
        ("numeric", numeric, list(numeric_features)),
        ("categorical", categorical, CATEGORICAL_FEATURES),
    ])


def make_pipeline(estimator):
    return Pipeline([("preprocessor", build_preprocessor()), ("model", estimator)])


def model_families():
    """Each family: (estimator, small hyper-parameter grid)."""
    families = {
        "Logistic Regression": (
            LogisticRegression(max_iter=5000),
            {"model__C": [0.03, 0.3, 3.0, 30.0]},
        ),
        "Random Forest": (
            RandomForestClassifier(n_estimators=200, random_state=RANDOM_STATE, n_jobs=1),
            {"model__max_features": ["sqrt", 0.5], "model__min_samples_leaf": [5, 20]},
        ),
        "Extra Trees": (
            ExtraTreesClassifier(n_estimators=200, random_state=RANDOM_STATE, n_jobs=1),
            {"model__max_features": ["sqrt", 0.5], "model__min_samples_leaf": [5, 20]},
        ),
        "Histogram Gradient Boosting": (
            HistGradientBoostingClassifier(
                max_iter=300, early_stopping=True, validation_fraction=0.1,
                n_iter_no_change=20, l2_regularization=1.0, random_state=RANDOM_STATE,
            ),
            {"model__learning_rate": [0.05, 0.1], "model__max_leaf_nodes": [8, 31]},
        ),
    }
    families["k-Nearest Neighbours"] = (
        KNeighborsClassifier(),
        {"model__n_neighbors": [15, 40, 80], "model__weights": ["uniform", "distance"]},
    )
    # Probabilities for the SVM: a multinomial logistic regression on the six pairwise (one-vs-one)
    # margins, fitted on out-of-fold margins. Platt scaling on SVC's one-vs-rest output does not work
    # here: that output is built from pairwise votes, so it takes only a few values and every
    # prediction came out about 88% confident (CV log loss 0.37; this way 0.28).
    families["SVM (RBF)"] = (
        StackingClassifier(
            [("svc", SVC(kernel="rbf", decision_function_shape="ovo", random_state=RANDOM_STATE))],
            final_estimator=LogisticRegression(max_iter=2000), stack_method="decision_function", cv=5,
        ),
        {"model__svc__C": [0.3, 3.0], "model__svc__gamma": ["scale", 0.02]},
    )
    families["Neural Network (MLP)"] = (
        MLPClassifier(max_iter=1000, early_stopping=True, validation_fraction=0.1,
                      n_iter_no_change=20, random_state=RANDOM_STATE),
        {"model__hidden_layer_sizes": [(32,), (64, 32)], "model__alpha": [1e-3, 1e-1]},
    )
    if CatBoostClassifier is not None:
        families["CatBoost"] = (
            CatBoostClassifier(iterations=400, l2_leaf_reg=3, loss_function="MultiClass", verbose=0,
                               thread_count=1, allow_writing_files=False, random_seed=RANDOM_STATE),
            {"model__depth": [4, 6], "model__learning_rate": [0.03, 0.1]},
        )
    if XGBClassifier is not None:
        families["XGBoost"] = (
            XGBClassifier(
                n_estimators=300, subsample=0.8, colsample_bytree=0.8, reg_lambda=1.0,
                objective="multi:softprob", eval_metric="mlogloss", tree_method="hist",
                random_state=RANDOM_STATE, n_jobs=1,
            ),
            {"model__max_depth": [2, 4], "model__learning_rate": [0.05, 0.1]},
        )
    return families


def tune(name, X, y, cv_seed):
    estimator, grid = model_families()[name]
    search = GridSearchCV(
        make_pipeline(estimator), grid, scoring="neg_log_loss",
        cv=StratifiedKFold(5, shuffle=True, random_state=cv_seed),
        n_jobs=N_JOBS, refit=True, error_score="raise",
    )
    search.fit(X, y)
    params = {k.replace("model__", "").replace("estimator__", "").replace("svc__", ""): v for k, v in search.best_params_.items()}
    return search.best_estimator_, params, float(-search.best_score_)


def top_families(inner_log_loss, k=ENSEMBLE_SIZE):
    """The k families with the lowest inner-CV log loss (uses training folds only)."""
    return sorted(inner_log_loss, key=inner_log_loss.get)[:k]


def make_ensembles(tuned, inner_log_loss):
    members = [(name, tuned[name]) for name in top_families(inner_log_loss)]
    return {
        "Soft Voting Ensemble": VotingClassifier(estimators=members, voting="soft", n_jobs=1),
        "Stacking Ensemble": StackingClassifier(
            estimators=members, final_estimator=LogisticRegression(max_iter=5000),
            cv=StratifiedKFold(5, shuffle=True, random_state=RANDOM_STATE), stack_method="predict_proba", n_jobs=1,
        ),
    }


def predict_labels(model, X):
    """argmax of predict_proba (some libraries return 2-D arrays from predict)."""
    return model.predict_proba(X).argmax(axis=1)


# --------------------------------------------------------------------------- #
# Metrics helpers
# --------------------------------------------------------------------------- #
def pct(value):
    return round(float(value) * 100, 2)


def ordered_confusion(cm, encoder_classes):
    index = [encoder_classes.index(label) for label in CLASS_ORDER]
    cm = np.asarray(cm)
    return cm[np.ix_(index, index)].tolist()


def expected_calibration_error(proba, y, bins=10):
    confidence = proba.max(axis=1)
    correct = (proba.argmax(axis=1) == y).astype(float)
    edges = np.linspace(0, 1, bins + 1)
    ece, table = 0.0, []
    for low, high in zip(edges[:-1], edges[1:]):
        mask = (confidence > low) & (confidence <= high)
        if mask.any():
            ece += mask.mean() * abs(correct[mask].mean() - confidence[mask].mean())
            table.append({
                "bin_lower": round(low, 2), "bin_upper": round(high, 2), "count": int(mask.sum()),
                "mean_confidence": round(float(confidence[mask].mean()), 4),
                "accuracy": round(float(correct[mask].mean()), 4),
            })
    return float(ece), table


def per_class_reliability(proba, y, encoder_classes, bins=10):
    edges = np.linspace(0, 1, bins + 1)
    out = {}
    for label in CLASS_ORDER:
        k = encoder_classes.index(label)
        p, hit = proba[:, k], (y == k).astype(float)
        rows = []
        for low, high in zip(edges[:-1], edges[1:]):
            mask = (p >= low) & ((p < high) if high < 1 else (p <= high))
            if mask.any():
                rows.append({
                    "bin_lower": round(low, 2), "bin_upper": round(high, 2), "count": int(mask.sum()),
                    "mean_predicted": round(float(p[mask].mean()), 4),
                    "observed_frequency": round(float(hit[mask].mean()), 4),
                })
        out[label] = rows
    return out


def multiclass_brier(proba, y):
    onehot = np.eye(proba.shape[1])[y]
    return float(((proba - onehot) ** 2).sum(axis=1).mean())


def serialized_size(obj):
    buffer = io.BytesIO()
    joblib.dump(obj, buffer, compress=3)
    return buffer.getbuffer().nbytes


def single_row_latency_ms(model, X_row, repeats=200):
    for _ in range(10):
        model.predict_proba(X_row)
    times = []
    for _ in range(repeats):
        start = time.perf_counter()
        model.predict_proba(X_row)
        times.append((time.perf_counter() - start) * 1000)
    return round(float(np.median(times)), 3)


def holdout_result(model, X_test, y_test, encoder_classes):
    proba = model.predict_proba(X_test)
    predictions = proba.argmax(axis=1)
    cm = confusion_matrix(y_test, predictions, labels=range(len(encoder_classes)))
    return {
        "accuracy": pct(accuracy_score(y_test, predictions)),
        "f1_score": pct(f1_score(y_test, predictions, average="weighted")),
        "macro_f1_score": pct(f1_score(y_test, predictions, average="macro")),
        "log_loss": round(float(log_loss(y_test, proba, labels=range(len(encoder_classes)))), 4),
        "confusion_matrix": cm.tolist(),
        "confusion_matrix_ordered": ordered_confusion(cm, encoder_classes),
        "classification_report": classification_report(
            y_test, predictions, labels=range(len(encoder_classes)),
            target_names=encoder_classes, output_dict=True, zero_division=0,
        ),
    }, proba


def permutation_importance_raw(model, X_test, y_test, repeats=30, seed=RANDOM_STATE):
    """Accuracy drop on the TEST set when one raw input is shuffled.

    The shuffle is applied to the raw input and the engineered features are
    recomputed from it, so the importance belongs to the 8 inputs a teacher
    actually types in (not to internal derived columns).
    """
    rng = np.random.default_rng(seed)
    raw = X_test[RAW_INPUT_COLUMNS].reset_index(drop=True)
    base = accuracy_score(y_test, predict_labels(model, features_from_normalized_frame(raw)))
    rows = []
    for column in RAW_INPUT_COLUMNS:
        drops = []
        for _ in range(repeats):
            shuffled = raw.copy()
            shuffled[column] = rng.permutation(shuffled[column].to_numpy())
            score = accuracy_score(y_test, predict_labels(model, features_from_normalized_frame(shuffled)))
            drops.append(base - score)
        rows.append({
            "feature": column,
            "importance": round(float(np.mean(drops)), 5),
            "std": round(float(np.std(drops)), 5),
        })
    return sorted(rows, key=lambda r: r["importance"], reverse=True), base


def legacy_guardrails(prediction, student):
    """Copy of backend/app.py apply_academic_guardrails (commit 59c2c18), for evaluation only."""
    rank = {label: i for i, label in enumerate(CLASS_ORDER)}
    adjusted = prediction
    average = student["previous_marks"] * 0.35 + student["assignment_score"] * 0.25 + student["internal_score"] * 0.40
    if student["backlogs"] >= 3:
        adjusted = "Low" if rank[adjusted] > rank["Low"] else adjusted
    elif student["backlogs"] >= 2 and student["study_hours"] < 2:
        adjusted = "Average" if rank[adjusted] > rank["Average"] else adjusted
    if student["attendance"] < 55 and average < 50:
        adjusted = "Low" if rank[adjusted] > rank["Low"] else adjusted
    if student["attendance"] >= 90 and average >= 85 and student["study_hours"] >= 4 and student["backlogs"] == 0:
        adjusted = "Good" if rank[adjusted] < rank["Good"] else adjusted
    return adjusted


def guardrail_audit(model_labels, true_labels, raw_frame):
    records = raw_frame.to_dict("records")
    adjusted = np.array([legacy_guardrails(p, s) for p, s in zip(model_labels, records)])
    changed = adjusted != model_labels
    return {
        "rows": int(len(records)),
        "rows_changed_by_guardrails": int(changed.sum()),
        "model_accuracy": pct((model_labels == true_labels).mean()),
        "model_plus_guardrails_accuracy": pct((adjusted == true_labels).mean()),
        "accuracy_on_changed_rows_model": pct((model_labels[changed] == true_labels[changed]).mean()) if changed.any() else None,
        "accuracy_on_changed_rows_guardrails": pct((adjusted[changed] == true_labels[changed]).mean()) if changed.any() else None,
    }


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #
def main():
    t0 = time.time()
    X, y_labels, skipped_rows, raw_data = load_training_data()
    is_synthetic, source = describe_source(raw_data)

    encoder = LabelEncoder()
    y = encoder.fit_transform(y_labels)
    encoder_classes = encoder.classes_.tolist()

    print(f"Rows: {len(X)}  |  source: {source}")
    print(y_labels.value_counts().reindex(CLASS_ORDER).to_string())

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=TEST_SIZE, random_state=RANDOM_STATE, stratify=y,
    )
    X_train, X_test = X_train.reset_index(drop=True), X_test.reset_index(drop=True)

    # ---- 2. feature-set ablation (training portion only) ------------------
    ablation = {}
    raw_numeric = [c for c in NUMERIC_FEATURES if c in RAW_INPUT_COLUMNS]
    ablation_cv = StratifiedKFold(5, shuffle=True, random_state=RANDOM_STATE + 7)
    for set_name, numeric in [("raw_inputs_only", raw_numeric), ("raw_plus_engineered", NUMERIC_FEATURES)]:
        for model_name, estimator in [
            ("Logistic Regression", LogisticRegression(C=1.0, max_iter=5000)),
            ("Histogram Gradient Boosting", HistGradientBoostingClassifier(random_state=RANDOM_STATE)),
        ]:
            pipe = Pipeline([("preprocessor", build_preprocessor(numeric)), ("model", estimator)])
            scores = cross_validate(pipe, X_train, y_train, cv=ablation_cv, scoring="accuracy", n_jobs=N_JOBS)
            ablation.setdefault(set_name, {})[model_name] = {
                "cv_accuracy": pct(scores["test_score"].mean()),
                "cv_accuracy_std": pct(scores["test_score"].std()),
            }
    print("Feature-set ablation:", json.dumps(ablation))

    # ---- 3. nested CV --------------------------------------------------------
    families = list(model_families())
    outer = StratifiedKFold(5, shuffle=True, random_state=RANDOM_STATE)
    fold_scores = {name: {"accuracy": [], "f1": [], "log_loss": []} for name in families + ENSEMBLES}
    fold_members = []
    for fold, (tr, va) in enumerate(outer.split(X_train, y_train), start=1):
        tuned, inner_loss = {}, {}
        for name in families:
            tuned[name], _, inner_loss[name] = tune(name, X_train.iloc[tr], y_train[tr], cv_seed=RANDOM_STATE + fold)
        fold_members.append(top_families(inner_loss))
        for name, ensemble in make_ensembles(tuned, inner_loss).items():
            tuned[name] = ensemble.fit(X_train.iloc[tr], y_train[tr])
        for name, model in tuned.items():
            proba = model.predict_proba(X_train.iloc[va])
            pred = proba.argmax(axis=1)
            fold_scores[name]["accuracy"].append(accuracy_score(y_train[va], pred))
            fold_scores[name]["f1"].append(f1_score(y_train[va], pred, average="weighted"))
            fold_scores[name]["log_loss"].append(log_loss(y_train[va], proba, labels=range(len(encoder_classes))))
        print(f"  outer fold {fold}/5 done ({time.time() - t0:.0f}s)")

    cv_summary = {}
    for name, s in fold_scores.items():
        cv_summary[name] = {
            "cv_accuracy": pct(np.mean(s["accuracy"])),
            "cv_accuracy_std": pct(np.std(s["accuracy"])),
            "cv_f1_score": pct(np.mean(s["f1"])),
            "cv_f1_score_std": pct(np.std(s["f1"])),
            "cv_log_loss": round(float(np.mean(s["log_loss"])), 4),
        }

    # ---- 4. one-standard-error rule -----------------------------------------
    best_name = max(cv_summary, key=lambda n: cv_summary[n]["cv_f1_score"])
    best_mean = np.mean(fold_scores[best_name]["f1"])
    one_se = np.std(fold_scores[best_name]["f1"], ddof=1) / np.sqrt(len(fold_scores[best_name]["f1"]))
    eligible = [n for n in cv_summary if np.mean(fold_scores[n]["f1"]) >= best_mean - one_se]
    chosen_family = min(eligible, key=lambda n: (COMPLEXITY[n], -cv_summary[n]["cv_f1_score"]))
    print(f"Best nested-CV F1: {best_name}; within 1 SE: {eligible}; chosen (simplest): {chosen_family}")

    # ---- 6a. re-tune every family on the full training portion --------------
    final_models, best_params, final_inner_loss = {}, {}, {}
    for name in families:
        final_models[name], best_params[name], final_inner_loss[name] = tune(name, X_train, y_train, cv_seed=RANDOM_STATE)
    for name, ensemble in make_ensembles(final_models, final_inner_loss).items():
        final_models[name] = ensemble.fit(X_train, y_train)
        best_params[name] = {"members": top_families(final_inner_loss),
                             "members_chosen_in_each_outer_fold": fold_members}
    print("Ensemble members (final):", top_families(final_inner_loss))

    # ---- 5. calibration check for the chosen model (training portion only) --
    calibration_cv = StratifiedKFold(5, shuffle=True, random_state=RANDOM_STATE + 11)
    base_model = final_models[chosen_family]
    calibration_candidates = {"none": clone(base_model)}
    for method in ["sigmoid", "isotonic", "temperature"]:
        calibration_candidates[method] = CalibratedClassifierCV(
            clone(base_model), method=method, cv=5, ensemble=False,
        )
    calibration_scores = {}
    for method, estimator in calibration_candidates.items():
        oof = cross_val_predict(estimator, X_train, y_train, cv=calibration_cv, method="predict_proba", n_jobs=N_JOBS)
        calibration_scores[method] = {
            "cv_log_loss": round(float(log_loss(y_train, oof)), 4),
            "cv_ece": round(expected_calibration_error(oof, y_train)[0], 4),
        }
    print("Calibration check (CV on training portion):", json.dumps(calibration_scores))
    best_method = min(calibration_scores, key=lambda m: calibration_scores[m]["cv_log_loss"])
    # Only add a calibration layer if it earns it (>= 1% relative log-loss improvement).
    if best_method != "none" and calibration_scores[best_method]["cv_log_loss"] <= 0.99 * calibration_scores["none"]["cv_log_loss"]:
        calibration_method = best_method
        deployed = Pipeline([("model", calibration_candidates[best_method])]).fit(X_train, y_train)
        deployed_name = f"{chosen_family} (calibrated, {best_method})"
    else:
        calibration_method = "none"
        deployed = base_model
        deployed_name = chosen_family

    # ---- 6b. single held-out evaluation -------------------------------------
    results, probas = {}, {}
    one_row = X_test.iloc[[0]]
    for name, model in list(final_models.items()) + ([(deployed_name, deployed)] if deployed_name not in final_models else []):
        result, proba = holdout_result(model, X_test, y_test, encoder_classes)
        family = chosen_family if name == deployed_name else name
        result.update(cv_summary[family])
        result["best_params"] = best_params[family]
        result["inner_cv_log_loss"] = round(final_inner_loss[family], 4) if family in final_inner_loss else None
        result["notes"] = NOTES.get(family, "")
        result["complexity_rank"] = COMPLEXITY[family]
        result["model_size_bytes"] = serialized_size(model)
        result["inference_ms"] = single_row_latency_ms(model, one_row, repeats=50)
        if is_synthetic:
            # Label-noise-free accuracy estimate: mean true P(predicted class | inputs).
            truth = synthetic.class_probabilities(X_test[RAW_INPUT_COLUMNS])
            predicted = [synthetic.CLASS_ORDER.index(c) for c in encoder.inverse_transform(proba.argmax(axis=1))]
            result["expected_accuracy_under_generator"] = pct(truth[np.arange(len(truth)), predicted].mean())
        results[name] = result
        probas[name] = proba
        print(f"{name:42s} CV F1 {result['cv_f1_score']:5.1f} ± {result['cv_f1_score_std']:.1f} | "
              f"test acc {result['accuracy']:5.1f}  F1 {result['f1_score']:5.1f} | "
              f"{result['model_size_bytes'] / 1e6:.2f} MB, {result['inference_ms']:.2f} ms")

    deployed_proba = probas[deployed_name]
    n_test = len(y_test)
    test_acc = accuracy_score(y_test, deployed_proba.argmax(axis=1))
    ci_half = 1.96 * np.sqrt(test_acc * (1 - test_acc) / n_test)

    # ---- noise ceiling (only meaningful for the bundled synthetic data) -----
    noise_ceiling = None
    if is_synthetic:
        test_raw = X_test[RAW_INPUT_COLUMNS]
        truth_proba = synthetic.class_probabilities(test_raw)
        oracle_pred = np.array(synthetic.CLASS_ORDER)[truth_proba.argmax(axis=1)]
        population = synthetic.generate(200_000, seed=12345)
        noise_ceiling = {
            "description": (
                "Best accuracy any model could reach: the true generator's P(class | inputs) "
                "is known, so the Bayes-optimal classifier can be evaluated exactly."
            ),
            "population_bayes_accuracy": pct(synthetic.bayes_accuracy(population)),
            "expected_bayes_accuracy_on_test_rows": pct(truth_proba.max(axis=1).mean()),
            "bayes_classifier_actual_accuracy_on_test_set": pct(
                (oracle_pred == encoder.inverse_transform(y_test)).mean()
            ),
            "noise_sd_marks": synthetic.NOISE_SD,
            "deployed_model_expected_accuracy_on_test_rows": results[deployed_name]["expected_accuracy_under_generator"],
            "note": (
                "The observed test accuracy can exceed the population ceiling by chance: with 1,000 test rows "
                "the sampling error is about +/-2.6 points (95%). 'expected accuracy' replaces each noisy test "
                "label by its true class probabilities and is the lower-variance estimate."
            ),
        }

    # ---- calibration on the test set ----------------------------------------
    ece, ece_table = expected_calibration_error(deployed_proba, y_test)
    calibration = {
        "method": calibration_method,
        "cv_comparison_on_training_portion": calibration_scores,
        "test_log_loss": round(float(log_loss(y_test, deployed_proba)), 4),
        "test_brier_score": round(multiclass_brier(deployed_proba, y_test), 4),
        "test_ece": round(ece, 4),
        "top_label_reliability_bins": ece_table,
        "per_class_reliability_bins": per_class_reliability(deployed_proba, y_test, encoder_classes),
        "note": "ECE = expected calibration error (10 equal-width bins of top-class confidence); "
                "Brier = multiclass Brier score (0 is perfect, 2 is worst).",
    }

    # ---- permutation importance on the test set -----------------------------
    perm_importance, _ = permutation_importance_raw(deployed, X_test, y_test)

    # ---- guardrail audit (test set) -----------------------------------------
    model_labels = encoder.inverse_transform(deployed_proba.argmax(axis=1))
    guardrails = guardrail_audit(model_labels, encoder.inverse_transform(y_test), X_test[RAW_INPUT_COLUMNS])

    # ---- batch demo file check ----------------------------------------------
    batch_check = None
    if BATCH_PATH.exists():
        batch = pd.read_csv(BATCH_PATH)
        batch_records = []
        for record in batch.to_dict("records"):
            try:
                batch_records.append(normalize_student_record(record))
            except ValueError:
                pass
        batch_frame = build_feature_frame(batch_records)
        batch_pred = encoder.inverse_transform(predict_labels(deployed, batch_frame))
        batch_check = {
            "rows": len(batch_records),
            "predicted_class_share": {
                c: round(float((batch_pred == c).mean()), 4) for c in CLASS_ORDER
            },
            "outside_training_range_share": {
                c: round(float(((batch_frame[c] < X_train[c].min()) | (batch_frame[c] > X_train[c].max())).mean()), 4)
                for c in RAW_INPUT_COLUMNS[:6]
            },
        }
        if is_synthetic:
            truth = synthetic.class_probabilities(batch_frame[RAW_INPUT_COLUMNS])
            predicted_index = np.array([synthetic.CLASS_ORDER.index(p) for p in batch_pred])
            batch_check["true_class_share_under_generator"] = {
                c: round(float(truth[:, i].mean()), 4) for i, c in enumerate(synthetic.CLASS_ORDER)
            }
            batch_check["expected_model_accuracy_under_generator"] = pct(
                truth[np.arange(len(truth)), predicted_index].mean()
            )
            batch_check["bayes_accuracy_under_generator"] = pct(truth.max(axis=1).mean())

    # ---- explainer background (fixed, stratified sample of training rows) ---
    background_index, _ = train_test_split(
        np.arange(len(X_train)), train_size=EXPLAINER_BACKGROUND_ROWS,
        stratify=y_train, random_state=0,
    )
    background = X_train.iloc[np.sort(background_index)][RAW_INPUT_COLUMNS].reset_index(drop=True)

    trained_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    library_versions = {
        "python": platform.python_version(),
        "scikit-learn": sklearn.__version__,
        "numpy": np.__version__,
        "pandas": pd.__version__,
        "joblib": joblib.__version__,
        "xgboost": getattr(xgboost, "__version__", None),
        "catboost": getattr(catboost, "__version__", None),
    }

    bundle = {
        "version": MODEL_VERSION,
        "model_name": deployed_name,
        "model": deployed,
        "performance_encoder": encoder,
        "feature_columns": MODEL_FEATURES,
        "raw_input_columns": RAW_INPUT_COLUMNS,
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES,
        "classes": encoder_classes,
        "class_order": CLASS_ORDER,
        "feature_importance": perm_importance,
        "explainer_background": background,
        "trained_at": trained_at,
        "sklearn_version": sklearn.__version__,
        "training_data": source,
    }
    joblib.dump(bundle, MODEL_PATH, compress=3)
    model_bytes = MODEL_PATH.stat().st_size

    # Latency of the deployed artefact as the backend uses it (reloaded from disk).
    reloaded = joblib.load(MODEL_PATH)["model"]
    inference_ms = single_row_latency_ms(reloaded, one_row)
    student = X_test.iloc[0][RAW_INPUT_COLUMNS].to_dict()
    end_to_end = []
    for _ in range(100):
        start = time.perf_counter()
        frame = build_feature_frame([student])
        reloaded.predict(frame)
        reloaded.predict_proba(frame)
        end_to_end.append((time.perf_counter() - start) * 1000)

    metrics = {
        "version": MODEL_VERSION,
        "best_model": deployed_name,
        "selection_metric": SELECTION_METRIC,
        "selection_rule": (
            "Nested 5x5 cross-validation on the training portion; the simplest model family whose "
            "mean CV weighted-F1 is within one standard error of the best is chosen. The test set "
            "is used once, after the choice."
        ),
        "best_cv_model": best_name,
        "models_within_one_se": eligible,
        "results": results,
        "classes": encoder_classes,
        "class_order": CLASS_ORDER,
        "features": MODEL_FEATURES,
        "raw_input_columns": RAW_INPUT_COLUMNS,
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES,
        "feature_importance": [{"feature": r["feature"], "importance": r["importance"]} for r in perm_importance],
        "permutation_importance": perm_importance,
        "permutation_importance_note": (
            "Mean drop in held-out accuracy (0-1 scale) when that input is randomly shuffled, "
            "30 repeats; std is across repeats."
        ),
        "feature_set_ablation": ablation,
        "calibration": calibration,
        "noise_ceiling": noise_ceiling,
        "test_accuracy_ci95": [pct(test_acc - ci_half), pct(test_acc + ci_half)],
        "dataset": {
            "rows": int(len(X)),
            "train_rows": int(len(X_train)),
            "test_rows": int(n_test),
            "class_distribution": {c: int((y_labels == c).sum()) for c in CLASS_ORDER},
            "synthetic": is_synthetic,
            "source": source,
        },
        "guardrail_audit_test_set": guardrails,
        "batch_file_check": batch_check,
        "trained_at": trained_at,
        "library_versions": library_versions,
        "inference_ms": inference_ms,
        "inference_ms_note": "Median single-row predict_proba latency on a pre-built frame, model reloaded from disk.",
        "end_to_end_predict_ms": round(float(np.median(end_to_end)), 3),
        "model_size_bytes": model_bytes,
        "skipped_training_rows": skipped_rows[:20],
    }
    with open(METRICS_PATH, "w", encoding="utf-8") as handle:
        json.dump(metrics, handle, indent=2)

    manifest = {
        "model_package.pkl": {"sha256": sha256_file(MODEL_PATH), "bytes": model_bytes},
        "trained_at": trained_at,
        "sklearn_version": sklearn.__version__,
    }
    with open(MANIFEST_PATH, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)

    print(f"\nDeployed model: {deployed_name}")
    print(f"Held-out accuracy {pct(test_acc)}% (95% CI {metrics['test_accuracy_ci95']}), n={n_test}")
    if noise_ceiling:
        print(f"Noise ceiling (population Bayes accuracy): {noise_ceiling['population_bayes_accuracy']}%")
    print(f"Model file {model_bytes / 1e6:.3f} MB, single-row predict_proba {inference_ms:.3f} ms")
    print("Saved:", MODEL_PATH, METRICS_PATH, MANIFEST_PATH, sep="\n  ")
    print(f"Total time {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
