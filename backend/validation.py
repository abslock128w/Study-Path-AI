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
from model_features import RAW_INPUT_COLUMNS, is_number_text, normalize_student_record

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
            # Plain ASCII decimal syntax only (no "８０", "1_0", "nan", "inf").
            if len(value) > 32 or not is_number_text(value):
                return f"{field} must be a number."
            if not math.isfinite(float(value.strip())):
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


# --------------------------------------------------------------------------
# Forms for the classroom API (JSON objects or multipart form fields)
# --------------------------------------------------------------------------

TITLE_MAX_LENGTH = 160
DESCRIPTION_MAX_LENGTH = 2000
NAME_MAX_LENGTH = 120
URL_MAX_LENGTH = 500
MAX_ID = 2**31 - 1


def parse_strict_number(value, low, high):
    """A number from JSON (not a boolean) or plain ASCII decimal text, in [low, high].

    Returns the float, or raises ValueError with a short message.
    """
    if isinstance(value, bool) or value is None:
        raise ValueError("must be a number")
    if isinstance(value, int) and not low <= value <= high:
        # Checked before float(): a JSON integer with hundreds of digits
        # cannot be turned into a float at all (OverflowError).
        raise ValueError(f"must be between {low:g} and {high:g}")
    if isinstance(value, (int, float)):
        number = float(value)
    elif isinstance(value, str):
        if len(value) > 32 or not is_number_text(value):
            raise ValueError("must be a number")
        number = float(value.strip())
    else:
        raise ValueError("must be a number")
    if not math.isfinite(number) or not low <= number <= high:
        raise ValueError(f"must be between {low:g} and {high:g}")
    return number


class Form:
    """Collects one message per bad field and raises them all at once.

        form = Form(read_json_object())
        title = form.text("title", TITLE_MAX_LENGTH, required=True)
        form.check()  # ApiError(400, "validation_error", fields={...})
    """

    def __init__(self, data):
        self.data = data if data is not None else {}
        self.errors = {}

    def has(self, name):
        return name in self.data

    def error(self, name, message):
        self.errors.setdefault(name, message)

    def check(self):
        if self.errors:
            raise ApiError(400, "validation_error", "Please correct the highlighted fields.", fields=self.errors)

    def text(self, name, max_length, required=False, default=None, multiline=False):
        from backend.security import clean_text

        value = self.data.get(name)
        if value is None or (isinstance(value, str) and not value.strip()):
            if required:
                self.error(name, "This field is required.")
            return default
        if not isinstance(value, str):
            self.error(name, "Must be text.")
            return default
        if multiline:
            # Keep line breaks, drop other control characters.
            lines = [clean_text(line, max_length + 1) for line in value.replace("\r\n", "\n").split("\n")]
            cleaned = "\n".join(lines).strip()
        else:
            cleaned = " ".join(clean_text(value, max_length * 2 + 1).split())
        if len(cleaned) > max_length:
            self.error(name, f"Must be at most {max_length} characters.")
            return default
        if not cleaned and required:
            self.error(name, "This field is required.")
            return default
        return cleaned

    def integer(self, name, low, high, required=False, default=None):
        value = self.data.get(name)
        if value is None or value == "":
            if required:
                self.error(name, "This field is required.")
            return default
        try:
            number = parse_strict_number(value, low, high)
        except ValueError as error:
            self.error(name, f"Must be a whole number ({error}).")
            return default
        if number != int(number):
            self.error(name, "Must be a whole number.")
            return default
        return int(number)

    def identifier(self, name, required=False):
        """An id: a whole number from 1 to MAX_ID. Larger numbers cannot name anything."""
        value = self.data.get(name)
        if value is None or value == "":
            if required:
                self.error(name, "This field is required.")
            return None
        try:
            number = parse_strict_number(value, 1, MAX_ID)
        except ValueError:
            number = None
        if number is None or number != int(number):
            self.error(name, "Not a known id.")
            return None
        return int(number)

    def boolean(self, name, default=None):
        value = self.data.get(name)
        if value is None:
            return default
        if isinstance(value, bool):
            return value
        if isinstance(value, str) and value.strip().lower() in {"true", "false"}:
            return value.strip().lower() == "true"
        self.error(name, "Must be true or false.")
        return default

    def choice(self, name, choices, required=False, default=None):
        value = self.data.get(name)
        if value is None or value == "":
            if required:
                self.error(name, "This field is required.")
            return default
        if not isinstance(value, str) or value not in choices:
            self.error(name, "Must be one of: " + ", ".join(choices) + ".")
            return default
        return value

    def url(self, name):
        """An optional link ("" or None = no link); rules in catalogue.is_http_url."""
        from backend.catalogue import URL_RULE, is_http_url

        value = self.data.get(name)
        if value is None or (isinstance(value, str) and not value.strip()):
            return ""
        if not isinstance(value, str) or not is_http_url(value.strip(), URL_MAX_LENGTH):
            self.error(name, URL_RULE)
            return ""
        return value.strip()

    def date(self, name):
        """An optional YYYY-MM-DD date."""
        from datetime import date

        value = self.data.get(name)
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        if not isinstance(value, str) or len(value.strip()) != 10:
            self.error(name, "Must be a date like 2026-12-20.")
            return None
        try:
            return date.fromisoformat(value.strip())
        except ValueError:
            self.error(name, "Must be a date like 2026-12-20.")
            return None

    def id_list(self, name, max_items=2000):
        """A JSON list of ids, or a comma-separated string of ids (multipart)."""
        value = self.data.get(name)
        if value is None or value == "":
            return []
        if isinstance(value, str):
            value = [part.strip() for part in value.split(",") if part.strip()]
        if not isinstance(value, list) or len(value) > max_items:
            self.error(name, f"Must be a list of at most {max_items} ids.")
            return []
        ids = []
        for item in value:
            try:
                number = parse_strict_number(item, 1, MAX_ID)
            except ValueError:
                number = None
            if number is None or number != int(number):
                self.error(name, "Every id must be a known id (a whole number).")
                return []
            if int(number) not in ids:
                ids.append(int(number))
        return ids
