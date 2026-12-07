import math
import re

import pandas as pd


NUMERIC_FEATURES = [
    "attendance",
    "previous_marks",
    "study_hours",
    "assignment_score",
    "internal_score",
    "backlogs",
    "assessment_average",
    "engagement_score",
    "study_attendance_balance",
    "backlog_pressure",
]

CATEGORICAL_FEATURES = [
    "weak_subject",
    "learning_style",
]

RAW_INPUT_COLUMNS = [
    "attendance",
    "previous_marks",
    "study_hours",
    "assignment_score",
    "internal_score",
    "backlogs",
    "weak_subject",
    "learning_style",
]

MODEL_FEATURES = NUMERIC_FEATURES + CATEGORICAL_FEATURES

WEAK_SUBJECT_ALIASES = {
    "ai": "programming",
    "coding": "programming",
    "computer": "programming",
    "database": "database",
    "db": "database",
    "dbms": "database",
    "english": "theory",
    "math": "mathematics",
    "maths": "mathematics",
    "mathematics": "mathematics",
    "physics": "theory",
    "programming": "programming",
    "science": "theory",
    "theory": "theory",
}

LEARNING_STYLE_ALIASES = {
    "auditory": "mixed",
    "hands-on": "practice",
    "kinesthetic": "practice",
    "mixed": "mixed",
    "practical": "practice",
    "practice": "practice",
    "practice-based": "practice",
    "reading": "reading",
    "reading and writing": "reading",
    "reading/writing": "reading",
    "visual": "visual",
}

ALLOWED_WEAK_SUBJECTS = sorted(set(WEAK_SUBJECT_ALIASES.values()))
ALLOWED_LEARNING_STYLES = sorted(set(LEARNING_STYLE_ALIASES.values()))


# Numbers written as text must be plain ASCII decimal numbers: optional sign,
# digits, optional fraction and exponent ("80", "-1.5", ".5", "1e2").
# float() alone also accepts "８０", "٨٠", "1_0", "nan" and "inf".
_NUMBER_TEXT = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
ASCII_WHITESPACE = " \t\n\r\f\v"


def is_number_text(text):
    """True if text (after trimming ASCII whitespace) is a plain decimal number."""
    return _NUMBER_TEXT.fullmatch(text.strip(ASCII_WHITESPACE)) is not None


def _is_empty(value):
    return value is None or (isinstance(value, float) and math.isnan(value)) or str(value).strip() == ""


def _to_float(value, field_name):
    if _is_empty(value):
        raise ValueError(f"{field_name} is required.")
    if isinstance(value, str):
        if not is_number_text(value):
            raise ValueError(f"{field_name} must be a number.")
        value = value.strip(ASCII_WHITESPACE)

    try:
        return float(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{field_name} must be a number.") from error


def _to_int(value, field_name):
    number = _to_float(value, field_name)
    if number % 1 != 0:
        raise ValueError(f"{field_name} must be a whole number.")
    return int(number)


def _bounded_number(value, field_name, minimum, maximum):
    number = _to_float(value, field_name)
    if not minimum <= number <= maximum:
        raise ValueError(f"{field_name} must be between {minimum} and {maximum}.")
    return number


def _bounded_int(value, field_name, minimum, maximum):
    number = _to_int(value, field_name)
    if not minimum <= number <= maximum:
        raise ValueError(f"{field_name} must be between {minimum} and {maximum}.")
    return number


def _normalize_category(value, field_name, aliases, allowed_values):
    if _is_empty(value):
        raise ValueError(f"{field_name} is required.")

    normalized = str(value).strip().lower()
    normalized = aliases.get(normalized, normalized)

    if normalized not in allowed_values:
        options = ", ".join(allowed_values)
        raise ValueError(f"{field_name} must be one of: {options}.")

    return normalized


def normalize_student_record(record):
    """Validate and normalize a single student input record."""
    return {
        "attendance": _bounded_number(record.get("attendance"), "attendance", 0, 100),
        "previous_marks": _bounded_number(record.get("previous_marks"), "previous_marks", 0, 100),
        "study_hours": _bounded_number(record.get("study_hours"), "study_hours", 0, 12),
        "assignment_score": _bounded_number(record.get("assignment_score"), "assignment_score", 0, 100),
        "internal_score": _bounded_number(record.get("internal_score"), "internal_score", 0, 100),
        "backlogs": _bounded_int(record.get("backlogs"), "backlogs", 0, 10),
        "weak_subject": _normalize_category(
            record.get("weak_subject"),
            "weak_subject",
            WEAK_SUBJECT_ALIASES,
            ALLOWED_WEAK_SUBJECTS,
        ),
        "learning_style": _normalize_category(
            record.get("learning_style"),
            "learning_style",
            LEARNING_STYLE_ALIASES,
            ALLOWED_LEARNING_STYLES,
        ),
    }


def add_engineered_features(data):
    """Add four row-wise engineered features.

    Each one is computed from a single student's own inputs only (no
    statistics from other rows), so they cannot leak information between
    the training and test sets. A cross-validated ablation in
    ``ml/train_model.py`` (recorded in ``model_metrics.json`` under
    ``feature_set_ablation``) checks that they do not hurt.
    """
    data = data.copy()
    data["assessment_average"] = (
        data["previous_marks"] * 0.35
        + data["assignment_score"] * 0.25
        + data["internal_score"] * 0.40
    )
    data["engagement_score"] = (
        data["attendance"] * 0.45
        + data["study_hours"].clip(upper=6) * 8
        + data["assignment_score"] * 0.25
    )
    data["study_attendance_balance"] = data["study_hours"] * (data["attendance"] / 100)
    data["backlog_pressure"] = data["backlogs"] * (1 + (3 - data["study_hours"]).clip(lower=0))
    return data


def build_feature_frame(records):
    """Validate raw records and return the model's input frame (MODEL_FEATURES).

    This is the single train/serve path: training, the API and the batch
    export all call it, so there is no train/serve skew.
    """
    normalized_records = [normalize_student_record(record) for record in records]
    frame = pd.DataFrame(normalized_records, columns=RAW_INPUT_COLUMNS)
    return features_from_normalized_frame(frame)


def features_from_normalized_frame(frame):
    """Fast path for already-validated inputs (a DataFrame of RAW_INPUT_COLUMNS).

    Skips per-row validation; used by the explainer, which evaluates the model
    on thousands of synthetic combinations of already-validated values.
    """
    frame = add_engineered_features(frame[RAW_INPUT_COLUMNS])
    return frame[MODEL_FEATURES]
