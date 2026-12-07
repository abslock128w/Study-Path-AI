"""Batch prediction for a whole class from a CSV or Excel (.xlsx) file.

Safety: the file is read from memory only (never saved), its extension AND
content are checked, and every cell is read as plain text (formulas are not
evaluated). The work a small upload can cause is bounded:

* CSV files are read with Python's csv module (linear time). We only keep the
  12 columns we know; pandas.read_csv is NOT used because a header with
  thousands of (duplicate) names, or a row with many extra fields, made it
  take seconds to minutes and hundreds of MB.
* .xlsx files are zip archives. Before openpyxl sees one we cap the number of
  parts, the unzipped size of each part and of the whole archive, and the
  number of XML tags in each part (openpyxl handles every XML element in
  Python, so tags, not bytes, decide how long parsing takes). The first sheet
  is then read in openpyxl's streaming read-only mode, at most
  BATCH_MAX_COLUMNS + 1 columns and 2 x (BATCH_MAX_ROWS + 2) rows.

Speed: rows are validated one by one, but the model runs ONCE for all valid
rows (the first version called the model twice per row). Reasons come from
the cheap rule-based explainability.quick_reasons(), not the per-student
model explanation, and feature contributions are not computed for batches.
"""

import csv
import io
import zipfile

import openpyxl
import pandas as pd
from flask import Request

from backend.errors import ApiError
from backend.security import safe_display_text
from model_features import RAW_INPUT_COLUMNS, normalize_student_record

ALLOWED_EXTENSIONS = (".csv", ".xlsx")
DISPLAY_COLUMNS = ("name", "usn", "department", "semester")
DISPLAY_MAX_LENGTH = 80
# The only columns we read; any other column in the file is ignored.
KNOWN_COLUMNS = (*RAW_INPUT_COLUMNS, *DISPLAY_COLUMNS)

# The CSV header must end within the first 64 KB of the file.
CSV_HEADER_MAX_CHARS = 64 * 1024

# Limits for the parts inside an .xlsx archive. Tags are counted as the
# number of "<" characters in a part (every XML element needs at least one),
# which is a cheap upper bound on the elements openpyxl would have to handle.
# A 20,000-row class list saved by Excel or openpyxl fits comfortably.
XLSX_MAX_MEMBERS = 200
XLSX_WORKSHEET_LIMITS = (15 * 1024 * 1024, 1_300_000)     # (bytes, tags)
XLSX_SHARED_STRINGS_LIMITS = (4 * 1024 * 1024, 250_000)
XLSX_OTHER_MEMBER_LIMITS = (2 * 1024 * 1024, 20_000)      # styles.xml, workbook.xml, ...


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


def _normalise_column(name):
    return "" if name is None else str(name).strip().lower()


def _cell_text(value):
    """Every cell becomes plain text; empty cells become ""."""
    return "" if value is None else str(value)


# --------------------------------------------------------------------------
# Header checks shared by CSV and Excel
# --------------------------------------------------------------------------

def _check_header(names, max_columns, required=RAW_INPUT_COLUMNS):
    """names: the normalised header cells. Raises ApiError if unusable."""
    width = len(names)
    while width and not names[width - 1]:
        width -= 1  # trailing empty header cells do not count as columns
    if width > max_columns:
        raise ApiError(400, "too_many_columns", f"The file has too many columns (maximum {max_columns}).")

    seen, duplicates = set(), []
    for name in names[:width]:
        if name and name in seen and name not in duplicates:
            duplicates.append(name)
        seen.add(name)
    if duplicates:
        shown = ", ".join(safe_display_text(name, "-", 40) for name in duplicates[:5])
        raise ApiError(400, "duplicate_columns", f"The file has duplicate column names: {shown}.")

    missing = [column for column in required if column not in seen]
    if missing:
        raise ApiError(
            400,
            "missing_columns",
            "Uploaded file is missing required columns: " + ", ".join(missing) + ".",
            extra={"missing_columns": missing, "required_columns": list(required)},
        )


def _build_frame(names, records):
    """A DataFrame of strings holding only the known columns."""
    positions = [index for index, name in enumerate(names) if name in KNOWN_COLUMNS]
    columns = [names[index] for index in positions]
    rows = [
        [record[index] if index < len(record) else "" for index in positions]
        for record in records
    ]
    return pd.DataFrame(rows, columns=columns, dtype=str)


def _check_row_count(record_count, max_rows):
    if record_count > max_rows:
        raise ApiError(413, "too_many_rows", f"Upload is too large. Maximum supported rows: {max_rows}.")


# --------------------------------------------------------------------------
# CSV
# --------------------------------------------------------------------------

def _decode_csv(data):
    if b"\x00" in data:
        raise ApiError(415, "file_content_mismatch", "The file does not look like a text CSV file.")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ApiError(
            415, "file_content_mismatch", "The CSV file must be UTF-8 text (save it as 'CSV UTF-8')."
        ) from None


def _read_csv_header(text):
    """Return the first non-blank CSV record; it must end within 64 KB."""
    prefix = text[:CSV_HEADER_MAX_CHARS]
    stream = io.StringIO(prefix)
    header = []
    for record in csv.reader(stream):
        if record:  # csv gives [] for a blank line
            header = record
            break
    if len(text) > len(prefix) and stream.tell() >= len(prefix):
        raise ApiError(400, "header_too_long", "The first line (the column names) of the CSV file is too long.")
    return header


def _read_csv(data, max_rows, max_columns):
    text = _decode_csv(data)
    names = [_normalise_column(name) for name in _read_csv_header(text)]
    _check_header(names, max_columns)

    records = []
    reader = csv.reader(io.StringIO(text))
    header_seen = False
    for record in reader:
        if not record:
            continue  # blank line
        if not header_seen:
            header_seen = True  # the line _read_csv_header already checked
            continue
        records.append(record)
        if len(records) > max_rows:
            break  # one extra row is enough to know the file is too long
    _check_row_count(len(records), max_rows)
    return _build_frame(names, records)


# --------------------------------------------------------------------------
# Excel (.xlsx)
# --------------------------------------------------------------------------

def _member_limits(name):
    if name.startswith("xl/worksheets/") and name.endswith(".xml"):
        return XLSX_WORKSHEET_LIMITS
    if name == "xl/sharedStrings.xml":
        return XLSX_SHARED_STRINGS_LIMITS
    return XLSX_OTHER_MEMBER_LIMITS


def _check_xlsx_archive(data, max_unzipped_bytes):
    """An .xlsx file is a zip archive; reject fakes and zip bombs before parsing."""
    not_a_workbook = ApiError(415, "file_content_mismatch", "The file is not a valid .xlsx workbook.")
    too_large = ApiError(413, "file_too_large", "The workbook is too large once uncompressed.")
    too_complex = ApiError(
        413, "file_too_complex", "The workbook is too complex. Save the sheet as a CSV file and upload that."
    )
    if not data.startswith(b"PK\x03\x04"):
        raise not_a_workbook
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            names = {entry.filename for entry in entries}
            if "[Content_Types].xml" not in names or not any(name.startswith("xl/") for name in names):
                raise not_a_workbook
            if len(entries) > XLSX_MAX_MEMBERS:
                raise too_complex
            if sum(entry.file_size for entry in entries) > max_unzipped_bytes:
                raise too_large
            for entry in entries:
                if entry.file_size > _member_limits(entry.filename)[0]:
                    raise too_large
            # zipfile never returns more than the declared file_size, so each
            # read below is bounded by the checks above.
            for entry in entries:
                if archive.read(entry).count(b"<") > _member_limits(entry.filename)[1]:
                    raise too_complex
    except ApiError:
        raise
    except Exception:  # bad zip, encrypted member, unknown compression...
        raise not_a_workbook from None


def _read_xlsx(data, max_rows, max_columns):
    workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        if not workbook.worksheets:
            raise ApiError(400, "empty_file", "The uploaded file has no student rows.")
        sheet = workbook.worksheets[0]
        # One column more than allowed, so "too many columns" can be detected.
        # Rows: header + max_rows + 1 would do, but blank rows are skipped, so
        # we allow up to twice that many sheet rows (blank rows are cheap).
        row_limit = 2 * (max_rows + 2)
        rows = sheet.iter_rows(max_col=max_columns + 1, max_row=row_limit, values_only=True)
        names, records, rows_read = None, [], 0
        for row in rows:
            rows_read += 1
            values = [_cell_text(value) for value in row]
            if not any(value.strip() for value in values):
                continue  # blank row
            if names is None:
                names = [_normalise_column(value) for value in values]
                _check_header(names, max_columns)
            else:
                records.append(values)
                if len(records) > max_rows:
                    break  # one extra row is enough to know the file is too long
    finally:
        workbook.close()

    if names is None:
        raise ApiError(400, "empty_file", "The uploaded file has no student rows.")
    if rows_read >= row_limit:
        # The sheet goes on beyond what we read: more rows than we allow.
        _check_row_count(max_rows + 1, max_rows)
    _check_row_count(len(records), max_rows)
    return _build_frame(names, records)


# --------------------------------------------------------------------------
# Upload entry point
# --------------------------------------------------------------------------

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

    max_rows, max_columns = config["BATCH_MAX_ROWS"], config["BATCH_MAX_COLUMNS"]
    try:
        if extension == ".csv":
            frame = _read_csv(data, max_rows, max_columns)
        else:
            _check_xlsx_archive(data, config["BATCH_MAX_UNZIPPED_BYTES"])
            frame = _read_xlsx(data, max_rows, max_columns)
    except ApiError:
        raise
    except Exception:
        raise ApiError(400, "unreadable_file", "Could not read the uploaded file. Please check the format.") from None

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


# --------------------------------------------------------------------------
# Plain CSV tables for the classroom imports (roster, marks)
# --------------------------------------------------------------------------

def read_csv_table(file_storage, required_columns, max_rows, max_columns):
    """Rows of an uploaded CSV file as dicts {column: text}, bounded like the batch reader.

    The header must contain required_columns (case-insensitive); other
    columns are kept but callers ignore what they do not know. At most
    max_rows data rows and max_columns columns; blank lines are skipped.
    Each dict also has "_row": the data row number (1 = first row after the header).
    """
    if file_storage is None or not file_storage.filename:
        raise ApiError(400, "no_file", "No file uploaded.", fields={"file": "Choose a CSV file."})
    if not file_storage.filename.strip().lower().endswith(".csv"):
        raise ApiError(415, "unsupported_file_type", "Only CSV (.csv) files are supported here.")
    data = file_storage.read()  # bounded by MAX_CONTENT_LENGTH
    if not data.strip():
        raise ApiError(400, "empty_file", "The uploaded file is empty.")
    try:
        text = _decode_csv(data)
        names = [_normalise_column(name) for name in _read_csv_header(text)]
        _check_header(names, max_columns, required_columns)
        rows, header_seen = [], False
        for record in csv.reader(io.StringIO(text)):
            if not record or not any(cell.strip() for cell in record):
                continue  # blank line
            if not header_seen:
                header_seen = True
                continue
            row = {"_row": len(rows) + 1}
            for index, name in enumerate(names[:max_columns]):
                if name and name not in row:
                    row[name] = record[index] if index < len(record) else ""
            rows.append(row)
            if len(rows) > max_rows:
                break  # one extra row is enough to know the file is too long
    except ApiError:
        raise
    except Exception:
        raise ApiError(400, "unreadable_file", "Could not read the uploaded file. Please check the format.") from None
    _check_row_count(len(rows), max_rows)
    if not rows:
        raise ApiError(400, "empty_file", "The uploaded file has no data rows.")
    return rows
