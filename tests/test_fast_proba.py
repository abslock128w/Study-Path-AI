"""The faster SVM probability function must equal scikit-learn's, or not be used."""
import numpy as np
import pandas as pd
import pytest
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import StackingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, OneHotEncoder, StandardScaler
from sklearn.svm import SVC

import explainability
import fast_proba
from model_features import (
    CATEGORICAL_FEATURES,
    NUMERIC_FEATURES,
    RAW_INPUT_COLUMNS,
    build_feature_frame,
)
from tests.conftest import CLASSES, VALID_STUDENT, _label, _synthetic_students


def _preprocessor():
    return ColumnTransformer([
        ("num", StandardScaler(), NUMERIC_FEATURES),
        ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CATEGORICAL_FEATURES),
    ])


@pytest.fixture(scope="module")
def svm_bundle():
    """Same model shape as the deployed one: SVM margins into a logistic regression."""
    students = _synthetic_students(500, seed=11)
    encoder = LabelEncoder().fit(CLASSES)
    labels = encoder.transform([_label(student) for student in students])
    pipeline = Pipeline([
        ("preprocessor", _preprocessor()),
        ("model", StackingClassifier(
            [("svc", SVC(kernel="rbf", C=3.0, gamma=0.02, decision_function_shape="ovo", random_state=0))],
            final_estimator=LogisticRegression(max_iter=2000), stack_method="decision_function", cv=3,
        )),
    ])
    pipeline.fit(build_feature_frame(students), labels)
    return {
        "model": pipeline,
        "performance_encoder": encoder,
        "explainer_background": pd.DataFrame(students[:64], columns=RAW_INPUT_COLUMNS),
    }


def test_fast_function_equals_scikit_learn(svm_bundle):
    model = svm_bundle["model"]
    check = build_feature_frame(_synthetic_students(64, seed=1))
    fast = fast_proba.build(model, check)
    assert fast is not None

    # More rows than one chunk, and none of them seen by the self-check.
    unseen = build_feature_frame(_synthetic_students(fast_proba.CHUNK_ROWS + 500, seed=2))
    expected = model.predict_proba(unseen)
    actual = fast(unseen)
    assert actual.shape == expected.shape
    assert np.abs(actual - expected).max() < 1e-9
    assert np.allclose(actual.sum(axis=1), 1.0)


def test_repeated_rows_get_the_same_answer_in_the_same_order(svm_bundle):
    """Repeated rows are computed once; every copy must land back in its own place."""
    model = svm_bundle["model"]
    frame = build_feature_frame(_synthetic_students(50, seed=4))
    repeated = pd.concat([frame] * 4, ignore_index=True).sample(frac=1, random_state=0).reset_index(drop=True)
    fast = fast_proba.build(model, frame)
    assert fast is not None
    assert np.abs(fast(repeated) - model.predict_proba(repeated)).max() < 1e-9


def test_other_model_shapes_keep_scikit_learn():
    students = _synthetic_students(300, seed=3)
    labels = LabelEncoder().fit(CLASSES).transform([_label(student) for student in students])
    frame = build_feature_frame(students)

    plain = Pipeline([("preprocessor", _preprocessor()), ("model", LogisticRegression(max_iter=2000))]).fit(frame, labels)
    assert fast_proba.build(plain, frame) is None

    one_vs_rest = Pipeline([
        ("preprocessor", _preprocessor()),
        ("model", StackingClassifier(
            [("svc", SVC(kernel="rbf", decision_function_shape="ovr", random_state=0))],
            final_estimator=LogisticRegression(max_iter=2000), stack_method="decision_function", cv=3,
        )),
    ]).fit(frame, labels)
    assert fast_proba.build(one_vs_rest, frame) is None


def test_a_wrong_fast_function_is_rejected(svm_bundle, monkeypatch):
    """If the arithmetic ever stopped matching, build() must hand back nothing."""
    real = fast_proba._pair_weights
    monkeypatch.setattr(fast_proba, "_pair_weights", lambda svc: real(svc) * 1.001)
    check = build_feature_frame(_synthetic_students(64, seed=1))
    assert fast_proba.build(svm_bundle["model"], check) is None


def test_explanations_use_the_fast_function_and_match(svm_bundle):
    explainability._result_cache.clear()
    state = explainability._explainer(svm_bundle)
    model = svm_bundle["model"]
    assert state["predict_proba"] is not model.predict_proba

    fast = explainability._shapley(VALID_STUDENT, svm_bundle)
    explainability._result_cache.clear()
    monkeypatch_state = dict(state)
    try:
        state["predict_proba"] = model.predict_proba
        slow = explainability._shapley(VALID_STUDENT, svm_bundle)
    finally:
        state.update(monkeypatch_state)
        explainability._result_cache.clear()

    assert np.abs(fast["phi"] - slow["phi"]).max() < 1e-9
    assert np.abs(fast["probabilities"] - slow["probabilities"]).max() < 1e-9
    # Shapley values still add up to the gap between this student and the baseline.
    assert np.allclose(fast["phi"].sum(axis=0), fast["probabilities"] - fast["baseline"])
