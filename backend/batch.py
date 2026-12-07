"""Batch prediction for a whole class from a CSV or Excel (.xlsx) file.

Safety: the file is read from memory only (never saved), its extension AND
content are checked, row/column counts and the unzipped size of .xlsx files are
capped, and every cell is read as plain text (formulas are not evaluated).

Speed: rows are validated one by one, but the model runs ONCE for all valid
rows (the first version called the model twice per row). Reasons come from
the cheap rule-based explainability.quick_reasons(), not the per-student
model explanation, and feature contributions are not computed for batches.
"""

import io
import zipfile

import pandas as pd
from flask import Request

from backend.errors import ApiError
from backend.security import safe_display_text
from model_features import RAW_INPUT_COLUMNS, normalize_student_record

ALLOWED_EXTENSIONS = (".csv", ".xlsx")
DISPLAY_COLUMNS = ("name", "usn", "department", "semester")
DISPLAY_MAX_LENGTH = 80


class InMemoryUploadRequest(Request):
    """Keep uploaded files in memory.

    By default Werkzeug spools uploads larger than 500 KB to a temporary file
    on disk. Uploads are already capped at MAX_CONTENT_LENGTH (5 MB), so we keep
    them in memory and student data never touches the disk.
    """

    def _get_file_stream(self, total_content_length, content_type, filename=None, content_length=None):
        return io.BytesIO()


def _extension(filename):
    lowered = (filename or "").strip().lower()
    for extension in ALLOWED_EXTENSIONS:
        if lowered.endswith(extension):
            return extension
    return None


def _check_xlsx_archive(data, max_unzipped_bytes):
    """An .xlsx file is a zip archive; reject fakes and zip bombs before parsing."""
    if not data.startswith(b"PK\x03\x04"):
        raise ApiError(415, "file_content_mismatch", "The file is not a valid .xlsx workbook.")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            names = {entry.filename for entry in entries}
            total = sum(entry.file_size for entry in entries)
    except zipfile.BadZipFile:
        raise ApiError(415, "file_content_mismatch", "The file is not a valid .xlsx workbook.") from None
    if "[Content_Types].xml" not in names or not any(name.startswith("xl/") for name in names):
        raise ApiError(415, "file_content_mismatch", "The file is not a valid .xlsx workbook.")
    if len(entries) > 2000 or total > max_unzipped_bytes:
        raise ApiError(413, "file_too_large", "The workbook is too large once uncompressed.")


def _decode_csv(data):
    if b"\x00" in data:
        raise ApiError(415, "file_content_mismatch", "The file does not look like a text CSV file.")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ApiError(
            415, "file_content_mismatch", "The CSV file must be UTF-8 text (save it as 'CSV UTF-8')."
        ) from None


def read_upload(file_storage, config):
    """Return a DataFrame of strings from the uploaded file, or raise ApiError."""
    if file_storage is None:
        raise ApiError(400, "no_file", "No file uploaded.", fields={"file": "Choose a CSV or Excel file."})
    if not file_storage.filename:
        raise ApiError(400, "no_file", "Please choose a CSV or Excel file.", fields={"file": "Choose a file."})

    extension = _extension(file_storage.filename)
    if extension is None:
        raise ApiError(
            415, "unsupported_file_type", "Only CSV (.csv) and Excel (.xlsx) files are supported."
        )

    data = file_storage.read()  # bounded by MAX_CONTENT_LENGTH (5 MB)
    if not data.strip():
        raise ApiError(400, "empty_file", "The uploaded file is empty.")

    max_rows = config["BATCH_MAX_ROWS"]
    read_options = {
        "dtype": str,              # every cell is treated as plain text data
        "keep_default_na": False,  # empty cells become "" instead of NaN
        "nrows": max_rows + 1,     # read one extra row to detect "too many"
    }
    try:
        if extension == ".csv":
            frame = pd.read_csv(io.StringIO(_decode_csv(data)), **read_options)
        else:
            _check_xlsx_archive(data, config["BATCH_MAX_UNZIPPED_BYTES"])
            frame = pd.read_excel(io.BytesIO(data), engine="openpyxl", **read_options)
    except ApiError:
        raise
    except Exception:
        raise ApiError(400, "unreadable_file", "Could not read the uploaded file. Please check the format.") from None

    if len(frame.columns) > config["BATCH_MAX_COLUMNS"]:
        raise ApiError(400, "too_many_columns", f"The file has too many columns (maximum {config['BATCH_MAX_COLUMNS']}).")
    if len(frame) > max_rows:
        raise ApiError(413, "too_many_rows", f"Upload is too large. Maximum supported rows: {max_rows}.")

    frame.columns = [str(column).strip().lower() for column in frame.columns]
    missing = [column for column in RAW_INPUT_COLUMNS if column not in frame.columns]
    if missing:
        raise ApiError(
            400,
            "missing_columns",
            "Uploaded file is missing required columns: " + ", ".join(missing) + ".",
            extra={"missing_columns": missing, "required_columns": RAW_INPUT_COLUMNS},
        )
    if len(frame) == 0:
        raise ApiError(400, "empty_file", "The uploaded file has no student rows.")
    return frame


def _display_fields(row, row_number):
    return {
        "name": safe_display_text(row.get("name"), f"Student {row_number}", DISPLAY_MAX_LENGTH),
        "usn": safe_display_text(row.get("usn"), "-", DISPLAY_MAX_LENGTH),
        "department": safe_display_text(row.get("department"), "-", DISPLAY_MAX_LENGTH),
        "semester": safe_display_text(row.get("semester"), "-", DISPLAY_MAX_LENGTH),
    }


def predict_batch(frame, model_service):
    """Validate each row, predict all valid rows in one model call, build the response."""
    columns = [column for column in (*RAW_INPUT_COLUMNS, *DISPLAY_COLUMNS) if column in frame.columns]
    # Duplicate column names: keep the first occurrence.
    frame = frame.loc[:, ~frame.columns.duplicated()][columns]
    rows = frame.to_dict("records")

    results = [None] * len(rows)
    valid_positions, valid_students = [], []

    for position, row in enumerate(rows):
        row_number = position + 1
        display = _display_fields(row, row_number)
        try:
            student = normalize_student_record({column: row.get(column) for column in RAW_INPUT_COLUMNS})
        except (ValueError, TypeError, OverflowError) as error:
            results[position] = {
                "row": row_number,
                **display,
                "prediction": "Error",
                "model_prediction": "Error",
                "risk_level": "Invalid Row",
                "confidence": None,
                "top_reasons": [str(error) if isinstance(error, ValueError) else "Row contains invalid values."],
                "learning_path": [],
                "prediction_adjustments": [],
                "advisories": [],
            }
            continue
        results[position] = {"row": row_number, **display}
        valid_positions.append(position)
        valid_students.append(student)

    # Rule-based quick reasons: model explanations for 10,000 rows would take minutes.
    predictions = model_service.predict_students(valid_students, reasons="quick")
    for position, prediction in zip(valid_positions, predictions):
        results[position].update({
            "prediction": prediction["prediction"],
            "model_prediction": prediction["model_prediction"],
            "risk_level": prediction["risk_level"],
            "confidence": prediction["confidence"],
            "top_reasons": [reason["reason"] for reason in prediction["reasons"]],
            "learning_path": prediction["learning_path"],
            "prediction_adjustments": prediction["prediction_adjustments"],
            "advisories": prediction["advisories"],
        })

    confidences = [item["confidence"] for item in results if isinstance(item.get("confidence"), (int, float))]
    summary = {
        "total_students": len(results),
        "low": sum(1 for item in results if item["prediction"] == "Low"),
        "average": sum(1 for item in results if item["prediction"] == "Average"),
        "good": sum(1 for item in results if item["prediction"] == "Good"),
        "excellent": sum(1 for item in results if item["prediction"] == "Excellent"),
        "invalid": sum(1 for item in results if item["prediction"] == "Error"),
        "average_confidence": round(sum(confidences) / len(confidences), 2) if confidences else None,
    }
    return {
        "summary": summary,
        "results": results,
        "model_name": model_service.model_name,
        "model_version": model_service.version,
    }
