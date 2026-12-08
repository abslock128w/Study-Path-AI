"""Per-student, model-based explanations for StudyPath AI.

Method: exact interventional Shapley values over the 8 raw inputs
----------------------------------------------------------------
Question answered: "for THIS student, how much did each of the 8 inputs move
the model's probability of the class it predicted?"

1. Take a fixed background group of 64 real training students (a stratified
   sample saved inside ``model_package.pkl``). The model's average predicted
   probability over this group is the *baseline*: what the model would say
   about a typical student before seeing anything about this one.
2. For every subset S of the 8 inputs (2^8 = 256 subsets) build "hybrid"
   students that take this student's values for the inputs in S and a
   background student's values for the rest, and average the model's
   probabilities over the background group. This is v(S).
3. The contribution of input i is its Shapley value: the average, over all
   orders in which inputs could be revealed, of how much revealing input i
   changes v. With only 8 inputs we compute this EXACTLY (no sampling), in a
   single batched ``predict_proba`` call of 256 x 64 rows.

Properties a viva examiner will ask about:

* Model-agnostic: it only calls ``bundle["model"].predict_proba`` on frames
  produced by the same feature code as training, so it works for the logistic
  regression, a tree ensemble or a calibrated model alike, and it explains the
  8 inputs a teacher types in, not internal one-hot or engineered columns.
  (SHAP's TreeExplainer would only work for tree models and would explain the
  transformed columns, usually on the log-odds scale.)
* Probability scale: a contribution of +0.12 means "this input raised the
  probability of the predicted class by 12 percentage points".
* Additive (Shapley "efficiency"): the contributions sum EXACTLY (up to float
  rounding) to ``p_predicted - baseline``, where baseline is the mean predicted
  probability of that class over the background group.
* Deterministic: fixed background, no random sampling.
* Limitation: "interventional" means inputs are swapped independently of each
  other, so the model is sometimes asked about unusual combinations; the
  synthetic training set deliberately includes such combinations, so the
  model has seen them. Shapley values describe the MODEL, not causes in the
  real world.

``explain_prediction`` turns the same Shapley values, re-expressed on an
"expected grade" scale (Low=0 .. Excellent=3), into at most three
human-readable reasons, so the text never contradicts the numbers.
"""
from __future__ import annotations

from collections import OrderedDict
from math import factorial
from pathlib import Path
import hashlib
import json
import threading

import numpy as np
import pandas as pd

import fast_proba
from model_features import (
    RAW_INPUT_COLUMNS,
    features_from_normalized_frame,
    normalize_student_record,
)


BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_MODEL_PATH = BASE_DIR / "ml" / "model_package.pkl"
DEFAULT_MANIFEST_PATH = BASE_DIR / "ml" / "model_manifest.json"
TRAINING_DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"

CLASS_ORDER = ["Low", "Average", "Good", "Excellent"]
NUMERIC_INPUTS = ["attendance", "previous_marks", "study_hours", "assignment_score", "internal_score", "backlogs"]
BACKGROUND_ROWS = 64

FEATURE_LABELS = {
    "attendance": "Attendance",
    "previous_marks": "Previous semester marks",
    "study_hours": "Study hours",
    "assignment_score": "Assignment score",
    "internal_score": "Internal assessment",
    "backlogs": "Backlogs",
    "weak_subject": "Weak subject",
    "learning_style": "Learning style",
    "overall": "Overall profile",
}

# Thresholds on the expected-grade scale (one unit = one whole performance band).
HIGH_IMPACT = 0.30
NOTABLE_IMPACT = 0.08


# --------------------------------------------------------------------------- #
# Exact Shapley machinery (computed once at import)
# --------------------------------------------------------------------------- #
_N_INPUTS = len(RAW_INPUT_COLUMNS)
_SUBSETS = np.array(
    [[(mask >> i) & 1 for i in range(_N_INPUTS)] for mask in range(2 ** _N_INPUTS)], dtype=bool,
)  # (256, 8): row = subset, column = "input i comes from the student"


def _shapley_weight_matrix():
    n = _N_INPUTS
    weight = [factorial(k) * factorial(n - k - 1) / factorial(n) for k in range(n)]
    sizes = _SUBSETS.sum(axis=1)
    matrix = np.zeros((n, len(_SUBSETS)))
    for i in range(n):
        has_i = _SUBSETS[:, i]
        matrix[i, has_i] = [weight[s - 1] for s in sizes[has_i]]
        matrix[i, ~has_i] = [-weight[s] for s in sizes[~has_i]]
    return matrix


_SHAPLEY_MATRIX = _shapley_weight_matrix()  # phi = _SHAPLEY_MATRIX @ v(S)

_lock = threading.Lock()
_explainer_cache: dict = {}
_result_cache: "OrderedDict[tuple, dict]" = OrderedDict()
_RESULT_CACHE_SIZE = 1024
_default_bundle_cache: dict = {}


# --------------------------------------------------------------------------- #
# Bundle / background handling
# --------------------------------------------------------------------------- #
def load_default_bundle():
    """Load ml/model_package.pkl once, after checking it against model_manifest.json.

    Used only by scripts that call the explainers without a bundle (the web
    backend always passes its own verified bundle). Fails closed: a missing
    manifest, a missing entry or a different hash means the file is NOT
    unpickled. The exact bytes that were hashed are the bytes unpickled.
    """
    import io

    import joblib

    stat = DEFAULT_MODEL_PATH.stat()
    key = (stat.st_mtime_ns, stat.st_size)
    with _lock:
        if _default_bundle_cache.get("key") == key:
            return _default_bundle_cache["bundle"]
    data = DEFAULT_MODEL_PATH.read_bytes()
    try:
        manifest = json.loads(DEFAULT_MANIFEST_PATH.read_text(encoding="utf-8"))
        expected = manifest["model_package.pkl"]["sha256"]
    except (OSError, ValueError, KeyError, TypeError):
        raise RuntimeError("model_manifest.json has no sha256 for model_package.pkl; refusing to load it.") from None
    if not isinstance(expected, str) or expected.lower() != hashlib.sha256(data).hexdigest():
        raise RuntimeError("model_package.pkl does not match model_manifest.json; refusing to load it.")
    bundle = joblib.load(io.BytesIO(data))
    with _lock:
        _default_bundle_cache.update(key=key, bundle=bundle)
    return bundle


def _background_for(bundle):
    background = bundle.get("explainer_background")
    if background is None:
        # Older bundles: fall back to a fixed sample of the training CSV.
        data = pd.read_csv(TRAINING_DATA_PATH)
        records = [normalize_student_record(r) for r in data.to_dict("records")]
        background = pd.DataFrame(records).sample(
            n=min(BACKGROUND_ROWS, len(records)), random_state=0,
        )
    return pd.DataFrame(background, columns=RAW_INPUT_COLUMNS).reset_index(drop=True)


def _explainer(bundle):
    model = bundle["model"]
    key = id(model)
    with _lock:
        cached = _explainer_cache.get(key)
        if cached is not None and cached["model"] is model:
            return cached

    background = _background_for(bundle)
    encoder_classes = list(bundle["performance_encoder"].classes_)
    columns = {}
    for column in RAW_INPUT_COLUMNS:
        values = background[column].to_numpy()
        columns[column] = values.astype(object) if column not in NUMERIC_INPUTS else values.astype(float)
    # The deployed SVM gets an exact, faster probability function; any other
    # model (or a failed self-check) keeps scikit-learn's own predict_proba.
    check = pd.DataFrame(columns, columns=RAW_INPUT_COLUMNS)
    check["backlogs"] = check["backlogs"].astype(int)
    fast = fast_proba.build(model, features_from_normalized_frame(check))
    state = {
        "model": model,
        "predict_proba": fast or model.predict_proba,
        "background": columns,
        "n_background": len(background),
        "class_index": [encoder_classes.index(label) for label in CLASS_ORDER],
        "medians": {c: float(np.median(columns[c])) for c in NUMERIC_INPUTS},
    }
    with _lock:
        _explainer_cache[key] = state
    return state


# --------------------------------------------------------------------------- #
# Core computation
# --------------------------------------------------------------------------- #
def _student_key(student):
    return tuple(student[c] for c in RAW_INPUT_COLUMNS)


def _shapley(student, bundle):
    """Return dict with probabilities, baseline and Shapley matrix (8 x 4, Low..Excellent)."""
    state = _explainer(bundle)
    cache_key = (id(state["model"]), _student_key(student))
    with _lock:
        hit = _result_cache.get(cache_key)
        if hit is not None:
            _result_cache.move_to_end(cache_key)
            return hit

    n_bg = state["n_background"]
    n_subsets = len(_SUBSETS)
    data = {}
    for j, column in enumerate(RAW_INPUT_COLUMNS):
        background = state["background"][column]
        own = np.full(n_bg, student[column], dtype=background.dtype)
        mask = _SUBSETS[:, j][:, None]
        data[column] = np.where(mask, own[None, :], background[None, :]).ravel()
    frame = pd.DataFrame(data, columns=RAW_INPUT_COLUMNS)
    frame["backlogs"] = frame["backlogs"].astype(int)

    proba = state["predict_proba"](features_from_normalized_frame(frame))
    proba = proba[:, state["class_index"]].reshape(n_subsets, n_bg, len(CLASS_ORDER))
    values = proba.mean(axis=1)                      # v(S) for every subset, every class
    phi = _SHAPLEY_MATRIX @ values                   # (8 inputs, 4 classes)

    result = {
        "probabilities": values[-1],                 # subset = all inputs from the student
        "baseline": values[0],                       # subset = none (background average)
        "phi": phi,
        "medians": state["medians"],
    }
    with _lock:
        _result_cache[cache_key] = result
        if len(_result_cache) > _RESULT_CACHE_SIZE:
            _result_cache.popitem(last=False)
    return result


def explain_details(student, bundle=None):
    """Full explanation: predicted class, probability, baseline and contributions.

    ``sum(contribution) == probability - baseline`` (Shapley efficiency).
    """
    student = normalize_student_record(student)
    bundle = bundle if bundle is not None else load_default_bundle()
    result = _shapley(student, bundle)
    k = int(np.argmax(result["probabilities"]))
    grade_scale = result["phi"] @ np.arange(len(CLASS_ORDER), dtype=float)
    contributions = [
        {
            "feature": column,
            "label": FEATURE_LABELS[column],
            "value": student[column],
            "contribution": round(float(result["phi"][i, k]), 4),
            "grade_contribution": round(float(grade_scale[i]), 4),
        }
        for i, column in enumerate(RAW_INPUT_COLUMNS)
    ]
    contributions.sort(key=lambda item: abs(item["contribution"]), reverse=True)
    return {
        "predicted_class": CLASS_ORDER[k],
        "probability": round(float(result["probabilities"][k]), 4),
        "baseline": round(float(result["baseline"][k]), 4),
        "contributions": contributions,
        "method": "exact interventional Shapley values over the 8 raw inputs",
    }


def feature_contributions(student, bundle):
    """Signed contribution of each raw input to P(predicted class).

    Returns ``[{"feature", "label", "value", "contribution"}]`` sorted by
    absolute contribution. Positive pushes towards the predicted class. The
    contributions sum to ``p_predicted - baseline`` (baseline = mean predicted
    probability of that class over the fixed 64-student background group).
    The predicted class is the MODEL's argmax, before any backend rule.
    """
    details = explain_details(student, bundle)
    return [
        {key: item[key] for key in ("feature", "label", "value", "contribution")}
        for item in details["contributions"]
    ]


# --------------------------------------------------------------------------- #
# Human-readable reasons (driven by the same Shapley values)
# --------------------------------------------------------------------------- #
def _plural(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def _above_typical(value, medians, feature, strong_from, verb="is"):
    """Positive wording that does not overclaim: 'strong' only above a fixed bar."""
    if value >= strong_from:
        return f"{verb} strong"
    return f"{verb} above the typical {medians[feature]:.0f}%"


def _reason_text(feature, value, negative, medians):
    if feature == "attendance":
        if negative:
            if value < 75:
                return (f"Attendance of {value:.0f}% is below the 75% minimum most colleges require.",
                        f"Attend every class for the next four weeks to lift attendance from {value:.0f}% towards 75%+.")
            return (f"Attendance of {value:.0f}% is lower than that of higher-scoring students.",
                    "Aim for 85%+ attendance; collect notes for any class you miss the same day.")
        return (f"Attendance of {value:.0f}% {_above_typical(value, medians, feature, 90)} and is helping the predicted result.",
                "Keep the same routine and use class notes as the first revision source.")
    if feature == "previous_marks":
        if negative:
            return (f"Previous semester marks of {value:.0f}% suggest gaps in prerequisite topics.",
                    "Revise prerequisite chapters before starting new units.")
        return (f"Previous semester marks of {value:.0f}% {_above_typical(value, medians, feature, 80, verb="are")}, a good foundation.",
                "Move on to higher-order questions and previous-year papers.")
    if feature == "study_hours":
        if negative:
            return (f"{value:.1f} hours of self-study per day is less than most higher-scoring students put in "
                    f"(typical: {medians['study_hours']:.1f} h).",
                    "Add focused study time in 30-minute steps until you reach about 3 hours a day.")
        return (f"{value:.1f} hours of self-study per day is supporting the result.",
                "Protect the routine and use part of it for timed practice tests.")
    if feature == "assignment_score":
        if negative:
            return (f"Assignment score of {value:.0f}% points to incomplete or late submissions.",
                    "Clear pending assignments first and review mistakes with solved examples.")
        return (f"Assignment score of {value:.0f}% {_above_typical(value, medians, feature, 80)} and shows regular practice.",
                "Keep submitting on time and use assignments to practise exam-style answers.")
    if feature == "internal_score":
        if negative:
            return (f"Internal assessment score of {value:.0f}% is below target and weighs heavily on the final result.",
                    "Take unit-wise tests and correct every error within 24 hours.")
        return (f"Internal assessment score of {value:.0f}% {_above_typical(value, medians, feature, 80)}.",
                "Keep preparing for internals unit by unit; they carry the most weight.")
    if feature == "backlogs":
        n = int(value)
        if negative:
            return (f"{_plural(n, 'pending backlog')} {'adds' if n == 1 else 'add'} exam load and take{'s' if n == 1 else ''} time away from current subjects.",
                    "Reserve fixed weekly slots for backlog subjects and register for the next supplementary exam.")
        return ("No pending backlogs, so all study time can go to current subjects." if n == 0
                else f"Backlog load ({n}) is lower than typical and is not holding the result back.",
                "Stay backlog-free by preparing for every internal assessment.")
    if feature == "weak_subject":
        if negative:
            return (f"Weak subject ({value}) is linked with lower results in this programme.",
                    f"Give {value} a fixed daily practice slot.")
        return (f"Weak subject ({value}) is a smaller risk than other subjects for this programme.",
                f"Keep a weekly revision slot for {value}.")
    if feature == "learning_style":
        # Learning style has no effect in the synthetic data generator; if the
        # model attributes anything to it, say so honestly.
        return (f"Learning style ({value}) shows a small statistical association in the training data.",
                "Use the study format you are most consistent with.")
    return ("Overall profile.", "")


def _make_reason(feature, reason, impact, recommendation, contribution=None):
    item = {
        "feature": feature,
        "label": FEATURE_LABELS.get(feature, feature.replace("_", " ").title()),
        "reason": reason,
        "impact": impact,
        "recommendation": recommendation,
    }
    if contribution is not None:
        item["contribution"] = round(float(contribution), 3)
    return item


def explain_prediction(student, bundle=None):
    """Up to three reasons ``[{"feature", "reason", "impact"}]`` (impact: high/medium/positive).

    Inputs are ranked by their Shapley contribution on the expected-grade
    scale (Low=0 .. Excellent=3), i.e. how far each input moved the model's
    expected performance band up or down for this student. Inputs that pulled
    the grade down come first (high if >= 0.30 of a band, medium if >= 0.08),
    then inputs that pushed it up ("positive"). Extra keys ``label``,
    ``recommendation`` and ``contribution`` are included for the UI.
    Falls back to simple threshold rules if the model cannot be loaded.
    """
    student = normalize_student_record(student)
    try:
        bundle = bundle if bundle is not None else load_default_bundle()
        result = _shapley(student, bundle)
    except Exception:  # model missing or failed verification: never break the API
        return _rule_based_reasons(student)

    grade = result["phi"] @ np.arange(len(CLASS_ORDER), dtype=float)
    medians = result["medians"]
    negatives, positives = [], []
    for i, feature in enumerate(RAW_INPUT_COLUMNS):
        g = grade[i]
        if g <= -NOTABLE_IMPACT:
            impact = "high" if g <= -HIGH_IMPACT else "medium"
            reason, action = _reason_text(feature, student[feature], True, medians)
            negatives.append((g, _make_reason(feature, reason, impact, action, g)))
        elif g >= NOTABLE_IMPACT:
            reason, action = _reason_text(feature, student[feature], False, medians)
            positives.append((-g, _make_reason(feature, reason, "positive", action, g)))

    reasons = [item for _, item in sorted(negatives, key=lambda t: t[0])]
    reasons += [item for _, item in sorted(positives, key=lambda t: t[0])]
    if not reasons:
        predicted = CLASS_ORDER[int(np.argmax(result["probabilities"]))]
        if predicted in ("Good", "Excellent"):
            reasons = [_make_reason("overall", "All inputs are close to a typical strong student; no single factor stands out.",
                                    "positive", "Focus on consistency, mock tests and advanced questions.")]
        else:
            reasons = [_make_reason("overall", "No single input stands out; the prediction reflects the overall profile.",
                                    "medium", "Work on attendance, internals and daily study together.")]
    return reasons[:3]


def _rule_based_reasons(student):
    """Fallback used only when the model is unavailable (same output shape)."""
    reasons = []
    if student["attendance"] < 75:
        reasons.append(_make_reason("attendance", f"Attendance of {student['attendance']:.0f}% is below the 75% minimum.",
                                    "high" if student["attendance"] < 60 else "medium",
                                    "Attend every class until attendance is above 75%."))
    if student["backlogs"] >= 1:
        reasons.append(_make_reason("backlogs", f"Pending backlogs ({int(student['backlogs'])}) add exam load.",
                                    "high" if student["backlogs"] >= 2 else "medium",
                                    "Reserve weekly slots for backlog subjects."))
    if student["internal_score"] < 60:
        reasons.append(_make_reason("internal_score", f"Internal assessment score of {student['internal_score']:.0f}% is below target.",
                                    "medium", "Take unit-wise tests and correct errors within 24 hours."))
    if student["study_hours"] < 2.5:
        reasons.append(_make_reason("study_hours", f"{student['study_hours']:.1f} hours of self-study per day is low.",
                                    "medium", "Build up to about 3 focused hours a day."))
    if student["previous_marks"] < 60:
        reasons.append(_make_reason("previous_marks", f"Previous semester marks of {student['previous_marks']:.0f}% show a weak foundation.",
                                    "medium", "Revise prerequisite topics first."))
    if not reasons:
        reasons.append(_make_reason("overall", "Academic indicators are strong across attendance, marks and study habits.",
                                    "positive", "Focus on consistency, mock tests and advanced questions."))
    rank = {"high": 0, "medium": 1, "positive": 2}
    return sorted(reasons, key=lambda item: rank[item["impact"]])[:3]



def quick_reasons(student):
    """Fast, rule-based reasons for bulk use (batch uploads).

    The model-based explanation scores 256 input combinations per student,
    which is fine for one prediction but far too slow for a 10,000-row class
    list. Batch results therefore use these threshold rules: same output
    shape, microseconds per student. ``student`` must already be normalised.
    """
    return _rule_based_reasons(student)
