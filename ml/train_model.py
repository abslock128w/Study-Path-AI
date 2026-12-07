from pathlib import Path
import json
import sys

import joblib
import pandas as pd

from sklearn.compose import ColumnTransformer
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier, RandomForestClassifier, VotingClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import StratifiedKFold, cross_validate, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, OneHotEncoder, StandardScaler

try:
    from xgboost import XGBClassifier
except Exception:
    XGBClassifier = None


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"
MODEL_DIR = BASE_DIR / "ml"
SRC_DIR = BASE_DIR / "src"

sys.path.append(str(SRC_DIR))

from model_features import (  # noqa: E402
    ALLOWED_LEARNING_STYLES,
    ALLOWED_WEAK_SUBJECTS,
    CATEGORICAL_FEATURES,
    MODEL_FEATURES,
    NUMERIC_FEATURES,
    RAW_INPUT_COLUMNS,
    build_feature_frame,
    normalize_student_record,
)


RANDOM_STATE = 42
TARGET_COLUMN = "performance"
PERFORMANCE_ALIASES = {
    "low": "Low",
    "average": "Average",
    "good": "Good",
    "excellent": "Excellent",
}


def make_one_hot_encoder():
    try:
        return OneHotEncoder(handle_unknown="ignore", sparse_output=False)
    except TypeError:
        return OneHotEncoder(handle_unknown="ignore", sparse=False)


def build_preprocessor():
    numeric_pipeline = Pipeline([
        ("imputer", SimpleImputer(strategy="median")),
        ("scaler", StandardScaler()),
    ])

    categorical_pipeline = Pipeline([
        ("imputer", SimpleImputer(strategy="most_frequent")),
        ("onehot", make_one_hot_encoder()),
    ])

    return ColumnTransformer([
        ("numeric", numeric_pipeline, NUMERIC_FEATURES),
        ("categorical", categorical_pipeline, CATEGORICAL_FEATURES),
    ])


def build_model_candidates():
    candidates = {
        "Random Forest": RandomForestClassifier(
            n_estimators=500,
            min_samples_leaf=2,
            class_weight="balanced_subsample",
            random_state=RANDOM_STATE,
            n_jobs=-1,
        ),
        "Extra Trees": ExtraTreesClassifier(
            n_estimators=650,
            min_samples_leaf=1,
            class_weight="balanced",
            random_state=RANDOM_STATE,
            n_jobs=-1,
        ),
        "Histogram Gradient Boosting": HistGradientBoostingClassifier(
            learning_rate=0.055,
            max_iter=260,
            l2_regularization=0.08,
            random_state=RANDOM_STATE,
        ),
    }

    if XGBClassifier is not None:
        candidates["XGBoost"] = XGBClassifier(
            n_estimators=320,
            learning_rate=0.045,
            max_depth=3,
            subsample=0.92,
            colsample_bytree=0.9,
            reg_lambda=1.4,
            objective="multi:softprob",
            eval_metric="mlogloss",
            random_state=RANDOM_STATE,
            n_jobs=2,
        )

    ensemble_estimators = [
        ("rf", candidates["Random Forest"]),
        ("extra", candidates["Extra Trees"]),
        ("hgb", candidates["Histogram Gradient Boosting"]),
    ]
    if "XGBoost" in candidates:
        ensemble_estimators.append(("xgb", candidates["XGBoost"]))

    candidates["Soft Voting Ensemble"] = VotingClassifier(
        estimators=ensemble_estimators,
        voting="soft",
        weights=[1, 1, 1.15, 1.1][:len(ensemble_estimators)],
        n_jobs=1,
    )

    return candidates


def normalize_performance(value):
    label = str(value).strip().lower()
    if label not in PERFORMANCE_ALIASES:
        raise ValueError(f"performance must be one of: {', '.join(PERFORMANCE_ALIASES.values())}.")
    return PERFORMANCE_ALIASES[label]


def load_training_data():
    raw_data = pd.read_csv(DATA_PATH)
    raw_data.columns = [column.strip().lower() for column in raw_data.columns]

    missing_columns = [
        column for column in RAW_INPUT_COLUMNS + [TARGET_COLUMN]
        if column not in raw_data.columns
    ]
    if missing_columns:
        raise ValueError(f"Training data is missing columns: {', '.join(missing_columns)}")

    records = []
    labels = []
    skipped_rows = []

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

    features = build_feature_frame(records)
    target = pd.Series(labels, name=TARGET_COLUMN)
    return features, target, skipped_rows


def evaluate_candidate(name, estimator, X_train, X_test, y_train, y_test, classes):
    pipeline = Pipeline([
        ("preprocessor", build_preprocessor()),
        ("model", estimator),
    ])

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
    cv_scores = cross_validate(
        pipeline,
        X_train,
        y_train,
        cv=cv,
        scoring={"accuracy": "accuracy", "f1_weighted": "f1_weighted"},
        n_jobs=1,
        error_score="raise",
    )

    pipeline.fit(X_train, y_train)
    predictions = pipeline.predict(X_test)
    accuracy = accuracy_score(y_test, predictions)
    weighted_f1 = f1_score(y_test, predictions, average="weighted")

    result = {
        "accuracy": round(accuracy * 100, 2),
        "f1_score": round(weighted_f1 * 100, 2),
        "cv_accuracy": round(float(cv_scores["test_accuracy"].mean()) * 100, 2),
        "cv_accuracy_std": round(float(cv_scores["test_accuracy"].std()) * 100, 2),
        "cv_f1_score": round(float(cv_scores["test_f1_weighted"].mean()) * 100, 2),
        "cv_f1_score_std": round(float(cv_scores["test_f1_weighted"].std()) * 100, 2),
        "confusion_matrix": confusion_matrix(y_test, predictions, labels=range(len(classes))).tolist(),
        "classification_report": classification_report(
            y_test,
            predictions,
            labels=range(len(classes)),
            target_names=classes,
            output_dict=True,
            zero_division=0,
        ),
    }

    print(f"\n================ {name} ================")
    print("Holdout Accuracy:", result["accuracy"], "%")
    print("Holdout F1 Score:", result["f1_score"], "%")
    print("Cross-val F1 Score:", result["cv_f1_score"], "%")

    return pipeline, result


def top_feature_importance(pipeline, limit=12):
    model = pipeline.named_steps["model"]
    preprocessor = pipeline.named_steps["preprocessor"]

    if not hasattr(model, "feature_importances_"):
        return []

    try:
        feature_names = preprocessor.get_feature_names_out()
    except AttributeError:
        feature_names = MODEL_FEATURES

    importances = model.feature_importances_
    pairs = sorted(
        zip(feature_names, importances),
        key=lambda item: item[1],
        reverse=True,
    )[:limit]

    return [
        {
            "feature": str(name).replace("numeric__", "").replace("categorical__", ""),
            "importance": round(float(score), 5),
        }
        for name, score in pairs
    ]


def main():
    X, y_labels, skipped_rows = load_training_data()
    performance_encoder = LabelEncoder()
    y = performance_encoder.fit_transform(y_labels)
    classes = performance_encoder.classes_.tolist()

    print("Dataset loaded successfully")
    print("\nTotal valid rows:", len(X))
    print("Features:", ", ".join(MODEL_FEATURES))
    print("Class distribution:")
    print(y_labels.value_counts().sort_index())

    X_train, X_test, y_train, y_test = train_test_split(
        X,
        y,
        test_size=0.25,
        random_state=RANDOM_STATE,
        stratify=y,
    )

    results = {}
    trained_pipelines = {}

    for model_name, estimator in build_model_candidates().items():
        pipeline, result = evaluate_candidate(
            model_name,
            estimator,
            X_train,
            X_test,
            y_train,
            y_test,
            classes,
        )
        trained_pipelines[model_name] = pipeline
        results[model_name] = result

    best_model_name = max(
        results,
        key=lambda name: (
            results[name]["cv_f1_score"],
            results[name]["f1_score"],
            results[name]["accuracy"],
        ),
    )

    final_pipeline = Pipeline([
        ("preprocessor", build_preprocessor()),
        ("model", build_model_candidates()[best_model_name]),
    ])
    final_pipeline.fit(X, y)

    feature_importance = top_feature_importance(trained_pipelines[best_model_name])

    weak_subject_encoder = LabelEncoder().fit(ALLOWED_WEAK_SUBJECTS)
    learning_style_encoder = LabelEncoder().fit(ALLOWED_LEARNING_STYLES)

    model_bundle = {
        "version": "2.0",
        "model_name": best_model_name,
        "model": final_pipeline,
        "performance_encoder": performance_encoder,
        "feature_columns": MODEL_FEATURES,
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES,
        "classes": classes,
        "feature_importance": feature_importance,
    }

    metrics = {
        "version": "2.0",
        "best_model": best_model_name,
        "selection_metric": "cv_f1_score",
        "results": results,
        "classes": classes,
        "features": MODEL_FEATURES,
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES,
        "feature_importance": feature_importance,
        "skipped_training_rows": skipped_rows[:20],
    }

    joblib.dump(model_bundle, MODEL_DIR / "model_package.pkl")
    joblib.dump(final_pipeline, MODEL_DIR / "student_model.pkl")
    joblib.dump(weak_subject_encoder, MODEL_DIR / "weak_subject_encoder.pkl")
    joblib.dump(learning_style_encoder, MODEL_DIR / "learning_style_encoder.pkl")
    joblib.dump(performance_encoder, MODEL_DIR / "performance_encoder.pkl")

    with open(MODEL_DIR / "model_metrics.json", "w", encoding="utf-8") as file:
        json.dump(metrics, file, indent=2)

    print("\nBest Model:", best_model_name)
    print("Model package saved as:", MODEL_DIR / "model_package.pkl")
    print("Compatible model saved as:", MODEL_DIR / "student_model.pkl")
    print("Metrics saved as:", MODEL_DIR / "model_metrics.json")


if __name__ == "__main__":
    main()
