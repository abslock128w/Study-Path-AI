"""Validation of JSON request bodies.

The range rules for each field live in src/model_features.py
(normalize_student_record). We reuse them instead of copying them, and add the
checks a web API needs on top: correct content type, small body, a JSON object,
no NaN/Infinity, no booleans, no huge numbers, and one message per field so the
form can highlight every problem at once.
"""

import json
import math

from flask import current_app, request

from backend.errors import ApiError
from model_features import RAW_INPUT_COLUMNS, normalize_student_record

NUMERIC_FIELDS = [
    "attendance", "previous_marks", "study_hours",
    "assignment_score", "internal_score", "backlogs",
]
TEXT_FIELDS = ["weak_subject", "learning_style"]
MAX_KEYS = 50
MAX_STRING_LENGTH = 40
MAX_ABS_NUMBER = 1_000_000

# A record that passes validation. To find the message for one field we put
# the submitted value into a copy of this record and let
# normalize_student_record() judge only that field.
_VALID_PROBE = {
    "attendance": 80, "previous_marks": 70, "study_hours": 3,
    "assignment_score": 70, "internal_score": 70, "backlogs": 0,
    "weak_subject": "mathematics", "learning_style": "visual",
}


def _reject_constant(name):
    raise ValueError(f"{name} is not allowed in JSON")


def read_json_object():
    """Return the request body as a dict or raise an ApiError (400/413/415)."""
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send the data as JSON (Content-Type: application/json).")

    max_bytes = current_app.config["MAX_JSON_BYTES"]
    if request.content_length is not None and request.content_length > max_bytes:
        raise ApiError(413, "payload_too_large", "The JSON body is too large.")
    raw = request.get_data(cache=True)
    if len(raw) > max_bytes:
        raise ApiError(413, "payload_too_large", "The JSON body is too large.")

    try:
        data = json.loads(raw.decode("utf-8"), parse_constant=_reject_constant)
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise ApiError(400, "invalid_json", "Request body must be valid JSON.") from None

    if not isinstance(data, dict):
        raise ApiError(400, "invalid_json", "Request body must be a JSON object.")
    if len(data) > MAX_KEYS:
        raise ApiError(400, "invalid_json", "Request body has too many fields.")
    return data


def _type_error(field, value):
    """Checks normalize_student_record() does not do for JSON input."""
    if value is None:
        return None  # "is required" comes from normalize_student_record
    if field in NUMERIC_FIELDS:
        if isinstance(value, bool):
            return f"{field} must be a number, not true/false."
        if isinstance(value, (int, float)):
            if isinstance(value, float) and not math.isfinite(value):
                return f"{field} must be a finite number."
            if abs(value) > MAX_ABS_NUMBER:
                return f"{field} is out of range."
            return None
        if isinstance(value, str):
            if len(value) > 32:
                return f"{field} must be a number."
            try:
                number = float(value)
            except ValueError:
                return f"{field} must be a number."
            if not math.isfinite(number):
                return f"{field} must be a finite number."
            return None
        return f"{field} must be a number."

    if not isinstance(value, str):
        return f"{field} must be text."
    if len(value) > MAX_STRING_LENGTH:
        return f"{field} is too long."
    return None


def validate_student(data):
    """Return a normalised student dict, or raise ApiError with per-field messages."""
    record = {field: data.get(field) for field in RAW_INPUT_COLUMNS}  # unknown keys ignored
    fields = {}

    for field in RAW_INPUT_COLUMNS:
        message = _type_error(field, record[field])
        if message is None:
            probe = dict(_VALID_PROBE)
            probe[field] = record[field]
            try:
                normalize_student_record(probe)
            except ValueError as error:
                message = str(error)
            except (TypeError, OverflowError):
                message = f"{field} is invalid."
        if message:
            fields[field] = message

    if fields:
        raise ApiError(400, "validation_error", "Please correct the highlighted fields.", fields=fields)

    try:
        return normalize_student_record(record)
    except (ValueError, TypeError, OverflowError) as error:
        # Should not happen after the per-field checks, but never return a 500 for bad input.
        raise ApiError(400, "validation_error", str(error)) from None


def query_int(name, default, minimum, maximum):
    """Read an integer query parameter, clamped to [minimum, maximum]."""
    raw = request.args.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ApiError(400, "validation_error", f"{name} must be a whole number.", fields={name: "Must be a whole number."}) from None
    return max(minimum, min(value, maximum))
