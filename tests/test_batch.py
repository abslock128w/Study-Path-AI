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
