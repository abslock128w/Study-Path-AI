"""The VTU catalogue: loading, syncing, scheme + branch separation, marks rules, templates."""

import json
import logging
import shutil

import pytest
from sqlalchemy import func, select

import database
from backend.catalogue import Catalogue, grade, load_templates, parse_areas, parse_subject_row
from tests.classroom_helpers import Setup, create_classroom, import_marks, import_roster, teacher
from tests.conftest import FIXTURES_DIR


pytestmark = pytest.mark.usefixtures("fast_hashing")



def subject_count(app):
    with database.read(app.extensions["db"]) as connection:
        return connection.execute(select(func.count()).select_from(database.subjects)).scalar()


# ---------------------------------------------------------------- loading and syncing

def test_fixture_catalogue_loads_and_skips_bad_rows(app, caplog):
    caplog.set_level(logging.INFO)
    catalogue = app.extensions["catalogue"]
    assert catalogue.ensure_synced(app.extensions["db"]) is True
    # 24 data rows: one bad semester, one without a title, one duplicate key -> 21 kept.
    assert subject_count(app) == 21
    assert "21 subjects (3 rows skipped)" in caplog.text
    assert catalogue.ensure_synced(app.extensions["db"]) is False  # nothing changed


def test_catalogue_resyncs_only_when_the_file_hash_changes(make_app, tmp_path):
    directory = tmp_path / "vtu"
    shutil.copytree(FIXTURES_DIR / "vtu", directory)
    app = make_app(CATALOGUE_DIR=str(directory))
    engine = app.extensions["db"]
    catalogue = app.extensions["catalogue"]
    assert catalogue.ensure_synced(engine) is True
    before = database.get_meta(engine, "catalogue_subjects_sha256")

    # Same content, new mtime: re-hashed but not re-filled.
    (directory / "subjects.csv").write_bytes((directory / "subjects.csv").read_bytes())
    assert catalogue.ensure_synced(engine) is False

    # A second process (a new Catalogue object) sees the stored hash and skips the work.
    assert Catalogue(directory, tmp_path / "none.json").ensure_synced(engine) is False

    with (directory / "subjects.csv").open("a") as handle:
        handle.write("2022,CSE,7,BCS701,New subject,3,theory,systems,no,50,50,high,test\n")
    assert catalogue.ensure_synced(engine) is True
    assert database.get_meta(engine, "catalogue_subjects_sha256") != before
    assert subject_count(app) == 22


def test_missing_catalogue_files_give_an_empty_catalogue(make_app, tmp_path, caplog):
    caplog.set_level(logging.WARNING)
    app = make_app(CATALOGUE_DIR=str(tmp_path / "nowhere"))
    api = teacher(app)
    assert api.get("/api/catalogue/schemes").get_json() == {"schemes": []}
    assert api.get("/api/catalogue/branches").get_json() == {"branches": []}
    assert api.get("/api/catalogue/subjects?scheme=2022&branch=CSE").get_json() == {"subjects": []}
    assert "is missing" in caplog.text
    # Without branches.csv any well-formed scheme/branch can still be used.
    create_classroom(api, branch="XYZ", scheme="2099")


def test_large_catalogue_is_bulk_loaded(make_app, tmp_path):
    directory = tmp_path / "vtu"
    directory.mkdir()
    lines = ["scheme,branch,semester,code,title,credits,type,areas,elective,cie_max,see_max,confidence,source"]
    for branch in range(40):
        for number in range(250):
            lines.append(f"2022,B{branch},{number % 8 + 1},C{branch}X{number},Subject {number},3,theory,"
                         "mathematics,no,50,50,high,generated")
    (directory / "subjects.csv").write_text("\n".join(lines) + "\n")
    app = make_app(CATALOGUE_DIR=str(directory))
    assert app.extensions["catalogue"].ensure_synced(app.extensions["db"]) is True
    assert subject_count(app) == 10000


def test_parse_subject_row_rules():
    row = {"scheme": "2018", "branch": "cse", "semester": "3", "code": "18cs32", "title": " Data  Structures ",
           "credits": "4", "type": "theory", "areas": "programming;unknown;ai_data;theory", "elective": "Yes",
           "cie_max": "40", "see_max": "60"}
    parsed = parse_subject_row(row)
    assert parsed["code"] == "18CS32" and parsed["branch"] == "CSE" and parsed["title"] == "Data Structures"
    assert parsed["areas"] == "programming;ai_data"  # unknown dropped, at most two
    assert parsed["elective"] is True and (parsed["cie_max"], parsed["see_max"]) == (40, 60)
    assert parse_subject_row({**row, "semester": "9"}) is None
    assert parse_subject_row({**row, "code": "BAD CODE!"}) is None
    assert parse_areas("Mathematics, AI_DATA") == ["mathematics", "ai_data"]


# ---------------------------------------------------------------- endpoints

def test_schemes_and_branches_endpoints(app):
    api = teacher(app)
    assert api.get("/api/catalogue/schemes").get_json()["schemes"] == [
        {"scheme": "2022", "branches": 2}, {"scheme": "2018", "branches": 1},
    ]
    branches = api.get("/api/catalogue/branches?scheme=2018").get_json()["branches"]
    assert [(item["scheme"], item["code"]) for item in branches] == [("2018", "CSE")]
    assert branches[0]["semesters"] == [1, 2, 3, 4, 5, 6, 7, 8]
    assert len(api.get("/api/catalogue/branches").get_json()["branches"]) == 3


def test_subjects_endpoint_requires_scheme_and_branch(app):
    api = teacher(app)
    assert api.get("/api/catalogue/subjects").status_code == 400
    assert api.get("/api/catalogue/subjects?scheme=2022").status_code == 400
    assert api.get("/api/catalogue/subjects?branch=CSE").status_code == 400
    assert api.get("/api/catalogue/subjects?scheme=2022&branch=CSE&semester=9").status_code == 400
    sem3 = api.get("/api/catalogue/subjects?scheme=2022&branch=CSE&semester=3").get_json()["subjects"]
    assert [item["code"] for item in sem3] == ["BCS301", "BCS302", "BCS303", "BCS304"]
    assert sem3[1]["areas"] == ["systems", "electronics"]
    assert set(sem3[0]) == {"code", "title", "semester", "credits", "type", "areas", "elective", "cie_max", "see_max"}
    sem8 = api.get("/api/catalogue/subjects?scheme=2022&branch=CSE&semester=8").get_json()["subjects"]
    assert [item["code"] for item in sem8] == ["BCS801"]


def test_overlapping_code_stays_separate_per_scheme_and_branch(app):
    api = teacher(app)

    def bcs301(scheme, branch):
        items = api.get(f"/api/catalogue/subjects?scheme={scheme}&branch={branch}").get_json()["subjects"]
        return [item for item in items if item["code"] == "BCS301"]

    assert bcs301("2022", "CSE")[0]["title"] == "Mathematics for Computer Science"
    assert bcs301("2022", "ISE")[0]["title"] == "Mathematics for Computer Science (ISE)"
    old = bcs301("2018", "CSE")[0]
    assert old["title"] == "Same code in the 2018 scheme" and (old["cie_max"], old["see_max"]) == (40, 60)


def test_classroom_never_sees_another_branch_or_scheme(app):
    api = teacher(app)
    classroom = create_classroom(api, branch="CSE", scheme="2022", semester=3)
    cid = classroom["id"]
    import_roster(api, cid, [("1SP23CS001", "Asha Rao")])
    response = import_marks(api, cid, [
        "1SP23CS001,BCS301,30,30",   # 2022 CSE: fine
        "1SP23CS001,BIS302,30,30",   # only in 2022 ISE
        "1SP23CS001,18CS32,30,30",   # only in 2018 CSE
    ]).get_json()
    assert response["imported"] == 1
    assert [(item["subject_code"], item["code"]) for item in response["errors"]] == [
        ("BIS302", "unknown_subject"), ("18CS32", "unknown_subject")]
    assert response["unknown_subjects"] == ["BIS302", "18CS32"]

    grid = api.get(f"/api/classrooms/{cid}/marks?semester=3").get_json()
    assert [item["code"] for item in grid["subjects"]] == ["BCS301", "BCS302", "BCS303", "BCS304"]
    assert grid["subjects"][0]["areas"] == ["mathematics"]
    template = api.get(f"/api/classrooms/{cid}/marks/template?semester=3").get_data(as_text=True)
    assert "BIS302" not in template and "18CS32" not in template and "(ISE)" not in template

    student_id = api.get(f"/api/classrooms/{cid}/students").get_json()["students"][0]["id"]
    profile = api.get(f"/api/students/{student_id}").get_json()
    codes = [subject["code"] for semester in profile["semesters"] for subject in semester["subjects"]]
    assert codes == ["BCS301"]
    assert profile["semesters"][0]["subjects"][0]["title"] == "Mathematics for Computer Science"


def test_2018_classroom_uses_its_own_maxima(app):
    api = teacher(app)
    cid = create_classroom(api, branch="CSE", scheme="2018", semester=4)["id"]
    import_roster(api, cid, [("1SP18CS001", "Old Scheme")])
    response = import_marks(api, cid, [
        "1SP18CS001,BCS301,40,60",    # full marks in 2018 (40 + 60)
        "1SP18CS001,18CS32,41,10",    # CIE above 40 -> error
    ]).get_json()
    assert response["imported"] == 1
    assert response["errors"][0]["error"] == "CIE must be a number from 0 to 40."
    grid = api.get(f"/api/classrooms/{cid}/marks?semester=3").get_json()
    assert grid["rows"][0]["marks"]["BCS301"] == {"cie": 40, "see": 60, "total": 100.0, "result": "pass",
                                                  "provisional": False}


def test_classroom_scheme_and_branch_are_checked_against_branches_csv(app):
    api = teacher(app)
    response = api.post("/api/classrooms", {"name": "X", "branch": "ISE", "scheme": "2018", "semester": 3})
    assert response.status_code == 400 and "branch" in response.get_json()["fields"]
    response = api.post("/api/classrooms", {"name": "X", "branch": "CSE", "scheme": "2022", "semester": 9})
    assert response.status_code == 400 and "semester" in response.get_json()["fields"]
    assert api.post("/api/classrooms", {"name": "X", "branch": "cse", "scheme": "2018", "semester": 8}).status_code == 201


# ---------------------------------------------------------------- marks rules

@pytest.mark.parametrize("cie,see,cie_max,see_max,scheme,expected", [
    (21, 18, 50, 50, "2022", (39.0, "fail")),     # total below 40
    (20, 20, 50, 50, "2022", (40.0, "pass")),
    (19, 30, 50, 50, "2022", (49.0, "fail")),     # CIE below 20
    (30, 17, 50, 50, "2022", (47.0, "fail")),     # SEE below 18
    (30, None, 50, 50, "2022", (60.0, "pending")),  # no SEE yet: total = cie * 2, nothing decided
    (19, None, 50, 50, "2022", (38.0, "fail")),     # no SEE, CIE below 20: may not sit the exam
    (60, None, 100, 0, "2022", (60.0, "pass")),   # CIE-only subject
    (16, 22, 40, 60, "2018", (38.0, "fail")),     # 40 + 60 split, percent of 100
    (16, 24, 40, 60, "2018", (40.0, "pass")),
])
def test_grade_rules(cie, see, cie_max, see_max, scheme, expected):
    assert grade(cie, see, cie_max, see_max, scheme) == expected


def test_pass_rules_are_one_table_keyed_by_scheme(monkeypatch):
    from backend import catalogue

    monkeypatch.setitem(catalogue.PASS_RULES, "2015", (35.0, 35.0, 35.0))
    assert grade(14, 21, 40, 60, "2015") == (35.0, "pass")
    assert grade(14, 21, 40, 60, "2022") == (35.0, "fail")


# ---------------------------------------------------------------- journey templates

def test_templates_from_file_with_builtin_fallback(app):
    api = teacher(app)
    templates = {item["area"]: item for item in api.get("/api/journey-templates").get_json()["templates"]}
    assert len(templates) == 13
    assert templates["mathematics"]["title"] == "Rebuild your mathematics"
    assert len(templates["mathematics"]["steps"]) == 3  # from the fixture file
    assert templates["mathematics"]["steps"][0]["resource_url"] == "https://example.edu/papers"
    # The programming entry in the file is invalid (kind "dance"): built-in instead.
    assert len(templates["programming"]["steps"]) == 9
    assert all(step["resource_url"] == "" for step in templates["programming"]["steps"])


def test_missing_templates_file_uses_builtin_set(tmp_path, caplog):
    caplog.set_level(logging.WARNING)
    templates = load_templates(tmp_path / "missing.json")
    assert set(templates) == set(json.loads(json.dumps(list(templates))))
    assert all(len(item["steps"]) == 9 for item in templates.values())
    assert "built-in" in caplog.text
    (tmp_path / "bad.json").write_text("{not json")
    assert len(load_templates(tmp_path / "bad.json")["mathematics"]["steps"]) == 9


def test_students_cannot_read_templates(app):
    setup = Setup(app)
    assert setup.student1.get("/api/journey-templates").status_code == 403
    assert setup.student1.get("/api/catalogue/schemes").status_code == 200  # signed in is enough
