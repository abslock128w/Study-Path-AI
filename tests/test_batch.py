import io
import zipfile

import openpyxl
import pytest

import database

HEADER = "name,usn,department,semester,attendance,previous_marks,study_hours,assignment_score,internal_score,backlogs,weak_subject,learning_style"
GOOD_ROW = "Asha,1SP001,CSE,3,85,78,4,80,76,0,maths,visual"


def upload(client, content, filename="students.csv", csrf=None):
    data = {"file": (io.BytesIO(content), filename)}
    return client.post(
        "/api/batch",
        data=data,
        content_type="multipart/form-data",
        headers={"X-CSRF-Token": csrf or client.csrf},
    )


def csv_bytes(*rows, header=HEADER):
    return ("\n".join([header, *rows]) + "\n").encode("utf-8")


def test_csv_happy_path_with_invalid_row(teacher_client, app):
    content = csv_bytes(
        GOOD_ROW,
        "Ravi,1SP002,ECE,5,40,35,1,30,32,4,programming,practice",
        "Broken,1SP003,ME,1,abc,78,4,80,76,0,maths,visual",
        ",,,,90,90,5,90,92,0,theory,reading",
    )
    response = upload(teacher_client, content)
    assert response.status_code == 200, response.get_json()
    body = response.get_json()
    summary = body["summary"]
    assert summary["total_students"] == 4
    assert summary["invalid"] == 1
    assert summary["low"] + summary["average"] + summary["good"] + summary["excellent"] == 3

    rows = body["results"]
    assert [row["row"] for row in rows] == [1, 2, 3, 4]
    assert rows[0]["name"] == "Asha" and rows[0]["usn"] == "1SP001"
    assert rows[1]["prediction"] == rows[1]["model_prediction"]
    assert rows[1]["prediction_adjustments"] == []
    assert {"backlogs_critical", "attendance_shortage"} <= {a["code"] for a in rows[1]["advisories"]}
    assert rows[2]["prediction"] == "Error"
    assert rows[2]["risk_level"] == "Invalid Row"
    assert rows[2]["top_reasons"] == ["attendance must be a number."]
    assert rows[3]["name"] == "Student 4" and rows[3]["usn"] == "-"
    for row in rows:
        assert set(row) == {
            "row", "name", "usn", "department", "semester", "prediction", "model_prediction",
            "risk_level", "confidence", "top_reasons", "learning_path", "prediction_adjustments",
            "advisories",
        }
    assert body["model_name"] == "Test Logistic Regression"
    # batch results are not written to history
    assert database.list_predictions(app.config["DATABASE_PATH"])[1] == 0


def test_formula_injection_and_control_characters_neutralised(teacher_client):
    content = csv_bytes(
        '"=HYPERLINK(""http://evil"")",+1SP,-cmd,@SUM(A1),85,78,4,80,76,0,maths,visual',
        '"Na\x07me‮",1SP,"' + "D" * 300 + '",3,85,78,4,80,76,0,maths,visual',
        '"\t=1+1",x,y,z,85,78,4,80,76,0,maths,visual',
    )
    rows = upload(teacher_client, content).get_json()["results"]
    assert rows[0]["name"].startswith("'=HYPERLINK")
    assert rows[0]["usn"] == "'+1SP"
    assert rows[0]["department"] == "'-cmd"
    assert rows[0]["semester"] == "'@SUM(A1)"
    assert rows[1]["name"] == "Name"
    assert len(rows[1]["department"]) == 80
    assert rows[2]["name"] == "'=1+1"


def test_xlsx_happy_path(teacher_client):
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.append(HEADER.split(","))
    sheet.append(["Asha", "1SP001", "CSE", 3, 85, 78, 4, 80, 76, 0, "maths", "visual"])
    sheet.append(["Formula", "1SP002", "CSE", 3, "=1+1", 78, 4, 80, 76, 0, "maths", "visual"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    response = upload(teacher_client, buffer.getvalue(), "class.xlsx")
    assert response.status_code == 200, response.get_json()
    rows = response.get_json()["results"]
    assert rows[0]["prediction"] in {"Low", "Average", "Good", "Excellent"}
    # Formulas are never evaluated: with no cached value the cell is just invalid data.
    assert rows[1]["prediction"] == "Error"


@pytest.mark.parametrize("filename", ["students.txt", "students.xls", "students.csv.exe", "noextension"])
def test_bad_extension_rejected(teacher_client, filename):
    response = upload(teacher_client, csv_bytes(GOOD_ROW), filename)
    assert response.status_code == 415
    assert response.get_json()["code"] == "unsupported_file_type"


def test_binary_content_with_csv_extension_rejected(teacher_client):
    response = upload(teacher_client, b"PK\x03\x04\x00\x00binary\xff\xfe", "students.csv")
    assert response.status_code == 415
    assert response.get_json()["code"] == "file_content_mismatch"


def test_non_utf8_csv_rejected(teacher_client):
    response = upload(teacher_client, csv_bytes(GOOD_ROW).replace(b"Asha", b"\xe9\xe9\xff"), "students.csv")
    assert response.status_code == 415


def test_fake_xlsx_rejected(teacher_client):
    response = upload(teacher_client, csv_bytes(GOOD_ROW), "students.xlsx")
    assert response.status_code == 415
    assert response.get_json()["code"] == "file_content_mismatch"


def test_zip_that_is_not_a_workbook_rejected(teacher_client):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("hello.txt", "hi")
    response = upload(teacher_client, buffer.getvalue(), "students.xlsx")
    assert response.status_code == 415


def test_zip_bomb_rejected(make_app):
    from tests.conftest import login

    app = make_app(BATCH_MAX_UNZIPPED_BYTES=1000)
    client = app.test_client()
    client.csrf = login(client).get_json()["csrf_token"]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("xl/workbook.xml", "0" * 50000)
    response = upload(client, buffer.getvalue(), "students.xlsx")
    assert response.status_code == 413


def test_missing_columns(teacher_client):
    response = upload(teacher_client, csv_bytes("85,78", header="attendance,previous_marks"))
    assert response.status_code == 400
    body = response.get_json()
    assert body["code"] == "missing_columns"
    assert "study_hours" in body["missing_columns"]


def test_too_many_rows(make_app):
    from tests.conftest import login

    app = make_app(BATCH_MAX_ROWS=3)
    client = app.test_client()
    client.csrf = login(client).get_json()["csrf_token"]
    response = upload(client, csv_bytes(*[GOOD_ROW] * 4))
    assert response.status_code == 413
    assert response.get_json()["code"] == "too_many_rows"
    assert upload(client, csv_bytes(*[GOOD_ROW] * 3)).status_code == 200


def test_too_many_columns(teacher_client):
    header = HEADER + "," + ",".join(f"extra{i}" for i in range(60))
    row = GOOD_ROW + "," + ",".join("x" for _ in range(60))
    response = upload(teacher_client, csv_bytes(row, header=header))
    assert response.status_code == 400
    assert response.get_json()["code"] == "too_many_columns"


def test_empty_and_missing_file(teacher_client):
    assert upload(teacher_client, b"", "students.csv").status_code == 400
    response = teacher_client.post("/api/batch", data={}, headers={"X-CSRF-Token": teacher_client.csrf})
    assert response.status_code == 400
    assert response.get_json()["code"] == "no_file"


def test_upload_over_max_content_length(make_app):
    from tests.conftest import login

    app = make_app(MAX_CONTENT_LENGTH=1000)
    client = app.test_client()
    client.csrf = login(client).get_json()["csrf_token"]
    response = upload(client, csv_bytes(*[GOOD_ROW] * 50))
    assert response.status_code == 413
    assert response.get_json()["code"] == "payload_too_large"


def test_legacy_upload_alias(teacher_client):
    response = teacher_client.post(
        "/upload-csv",
        data={"file": (io.BytesIO(csv_bytes(GOOD_ROW)), "students.csv")},
        content_type="multipart/form-data",
        headers={"X-CSRF-Token": teacher_client.csrf},
    )
    assert response.status_code == 200


def test_uploads_stay_in_memory(app):
    from flask import request

    big = b"x" * (600 * 1024)  # above Werkzeug's 500 KB spool-to-disk threshold
    with app.test_request_context(
        "/api/batch", method="POST", data={"file": (io.BytesIO(big), "a.csv")},
        content_type="multipart/form-data",
    ):
        assert isinstance(request.files["file"].stream, io.BytesIO)


# ---------------------------------------------------------------- denial-of-service regressions
# Each of these used to take seconds to minutes (or hundreds of MB) and must
# now be answered quickly.

import time  # noqa: E402
from pathlib import Path  # noqa: E402

SHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def small_workbook():
    workbook = openpyxl.Workbook()
    workbook.active.append(HEADER.split(","))
    workbook.active.append(GOOD_ROW.split(","))
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def with_member(data, name, content, content_type=None):
    """Return a copy of an .xlsx archive with one part replaced or added."""
    source = zipfile.ZipFile(io.BytesIO(data))
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for info in source.infolist():
            if info.filename == name:
                continue
            payload = source.read(info.filename)
            if content_type and info.filename == "[Content_Types].xml":
                payload = payload.replace(
                    b"</Types>",
                    f'<Override PartName="/{name}" ContentType="{content_type}"/></Types>'.encode(),
                )
            archive.writestr(info, payload)
        archive.writestr(name, content)
    return output.getvalue()


def timed_upload(client, content, filename):
    started = time.perf_counter()
    response = upload(client, content, filename)
    elapsed = time.perf_counter() - started
    assert elapsed < 2.0, f"took {elapsed:.2f}s"
    return response


def test_xlsx_with_one_row_of_100k_cells_is_rejected_quickly(teacher_client):
    sheet = (
        f'<?xml version="1.0"?><worksheet xmlns="{SHEET_NS}"><sheetData><row r="1">'
        + "<c><v>1</v></c>" * 100_000
        + "</row></sheetData></worksheet>"
    )
    content = with_member(small_workbook(), "xl/worksheets/sheet1.xml", sheet)
    assert len(content) < 20_000  # a tiny upload
    response = timed_upload(teacher_client, content, "class.xlsx")
    assert response.status_code == 400
    assert response.get_json()["code"] == "too_many_columns"


def test_xlsx_worksheet_with_too_many_tags_is_rejected(teacher_client):
    sheet = (
        f'<?xml version="1.0"?><worksheet xmlns="{SHEET_NS}"><sheetData><row r="1">'
        + "<c/>" * 2_000_000
        + "</row></sheetData></worksheet>"
    )
    response = timed_upload(teacher_client, with_member(small_workbook(), "xl/worksheets/sheet1.xml", sheet), "a.xlsx")
    assert response.status_code == 413
    assert response.get_json()["code"] == "file_too_complex"


def test_xlsx_oversized_styles_member_rejected(teacher_client):
    styles = f'<styleSheet xmlns="{SHEET_NS}"><cellXfs>' + "<xf/>" * 600_000 + "</cellXfs></styleSheet>"
    assert len(styles) > 2 * 1024 * 1024
    response = timed_upload(teacher_client, with_member(small_workbook(), "xl/styles.xml", styles), "a.xlsx")
    assert response.status_code == 413
    assert response.get_json()["code"] == "file_too_large"


def test_xlsx_styles_with_too_many_elements_rejected(teacher_client):
    styles = f'<styleSheet xmlns="{SHEET_NS}"><cellXfs>' + "<xf/>" * 200_000 + "</cellXfs></styleSheet>"
    assert len(styles) < 2 * 1024 * 1024  # small enough in bytes, but 200k elements
    response = timed_upload(teacher_client, with_member(small_workbook(), "xl/styles.xml", styles), "a.xlsx")
    assert response.status_code == 413
    assert response.get_json()["code"] == "file_too_complex"


@pytest.mark.parametrize("item,expected_code", [
    ("<si><t>a</t></si>", "file_too_large"),  # 500k strings: over 4 MB
    ("<si/>", "file_too_complex"),            # 500k strings in 2.5 MB: too many elements
])
def test_xlsx_shared_strings_bombs_rejected(teacher_client, item, expected_code):
    strings = f'<sst xmlns="{SHEET_NS}">' + item * 500_000 + "</sst>"
    content = with_member(
        small_workbook(), "xl/sharedStrings.xml", strings,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
    )
    response = timed_upload(teacher_client, content, "a.xlsx")
    assert response.status_code == 413
    assert response.get_json()["code"] == expected_code


def test_xlsx_with_too_many_members_rejected(teacher_client):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        source = zipfile.ZipFile(io.BytesIO(small_workbook()))
        for info in source.infolist():
            archive.writestr(info, source.read(info.filename))
        for index in range(210):
            archive.writestr(f"xl/media/extra{index}.bin", b"x")
    response = timed_upload(teacher_client, buffer.getvalue(), "a.xlsx")
    assert response.status_code == 413
    assert response.get_json()["code"] == "file_too_complex"


def test_csv_header_of_20k_duplicate_names_rejected_quickly(teacher_client):
    content = ("x," * 20_001 + "\n1\n").encode()
    response = timed_upload(teacher_client, content, "a.csv")
    assert response.status_code == 400
    assert response.get_json()["code"] == "too_many_columns"


def test_csv_duplicate_known_column_rejected(teacher_client):
    header = HEADER + ",Attendance "
    response = upload(teacher_client, csv_bytes(GOOD_ROW + ",90", header=header))
    assert response.status_code == 400
    body = response.get_json()
    assert body["code"] == "duplicate_columns"
    assert "attendance" in body["error"]


def test_csv_of_only_commas_rejected_quickly(teacher_client):
    content = b"," * 400_000
    response = timed_upload(teacher_client, content, "a.csv")
    assert response.status_code == 400
    assert response.get_json()["code"] == "header_too_long"


def test_csv_row_with_a_million_extra_fields_is_fast(teacher_client):
    # Valid header, then one row of 1,000,000 commas (pandas took minutes on this).
    content = csv_bytes(GOOD_ROW, "," * 1_000_000, GOOD_ROW)
    response = timed_upload(teacher_client, content, "a.csv")
    assert response.status_code == 200
    rows = response.get_json()["results"]
    assert [row["prediction"] == "Error" for row in rows] == [False, True, False]


def test_csv_extra_columns_blank_lines_and_short_rows(teacher_client):
    header = "comment," + HEADER + ",,"
    content = csv_bytes("ignored," + GOOD_ROW + ",,", "", "x,Short", header=header)
    response = upload(teacher_client, content)
    assert response.status_code == 200, response.get_json()
    rows = response.get_json()["results"]
    assert len(rows) == 2  # the blank line is skipped
    assert rows[0]["name"] == "Asha" and rows[0]["prediction"] != "Error"
    assert rows[1]["name"] == "Short" and rows[1]["top_reasons"] == ["attendance is required."]


def test_xlsx_blank_rows_and_row_limit(make_app):
    from tests.conftest import login

    app = make_app(BATCH_MAX_ROWS=3)
    client = app.test_client()
    client.csrf = login(client).get_json()["csrf_token"]

    def workbook(*rows):
        book = openpyxl.Workbook()
        sheet = book.active
        for row in rows:
            sheet.append(row)
        buffer = io.BytesIO()
        book.save(buffer)
        return buffer.getvalue()

    good = GOOD_ROW.split(",")
    ok = upload(client, workbook([], HEADER.split(","), good, [], good, good), "a.xlsx")
    assert ok.status_code == 200, ok.get_json()
    assert ok.get_json()["summary"]["total_students"] == 3
    too_many = upload(client, workbook(HEADER.split(","), good, good, good, good), "a.xlsx")
    assert too_many.status_code == 413
    assert too_many.get_json()["code"] == "too_many_rows"


def test_xlsx_numbers_are_read_as_text_values(teacher_client):
    workbook = openpyxl.Workbook()
    workbook.active.append(HEADER.split(","))
    workbook.active.append(["Asha", "1SP001", "CSE", 3, 85.5, 78, 4.5, 80, 76, 0, "maths", "visual"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    rows = upload(teacher_client, buffer.getvalue(), "a.xlsx").get_json()["results"]
    assert rows[0]["semester"] == "3" and rows[0]["prediction"] != "Error"


def test_unicode_digits_in_batch_rows_are_invalid(teacher_client):
    content = csv_bytes("Asha,1SP001,CSE,3,８５,78,4,80,76,0,maths,visual", "B,1,C,3,1_0,78,4,80,76,0,maths,visual")
    rows = upload(teacher_client, content).get_json()["results"]
    assert [row["top_reasons"] for row in rows] == [["attendance must be a number."]] * 2


def test_project_10000_row_file_still_scores(teacher_client):
    path = Path(__file__).resolve().parent.parent / "dataset" / "project_batch_students_10000.csv"
    if not path.exists():
        pytest.skip("dataset file not present")
    started = time.perf_counter()
    response = upload(teacher_client, path.read_bytes(), "class.csv")
    elapsed = time.perf_counter() - started
    assert response.status_code == 200
    assert response.get_json()["summary"]["total_students"] == 10_000
    assert elapsed < 10  # about 2 s on a laptop; generous for slow CI
