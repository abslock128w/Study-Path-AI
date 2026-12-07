"""Classrooms, roster, mentors, marks, profiles, joining and password changes."""

import csv
import io

from sqlalchemy import func, select

import pytest

import database
from tests.classroom_helpers import (
    STAFF_PASSWORD, STUDENT_PASSWORD, Setup, anonymous, create_classroom, csv_bytes, import_marks,
    import_roster, join, make_user, signed_in, students_by_usn, teacher,
)


pytestmark = pytest.mark.usefixtures("fast_hashing")



def count(app, table, *where):
    with database.read(app.extensions["db"]) as connection:
        query = select(func.count()).select_from(table)
        if where:
            query = query.where(*where)
        return connection.execute(query).scalar()


# ---------------------------------------------------------------- classrooms

def test_create_and_list_classrooms(app):
    api = teacher(app)
    classroom = create_classroom(api)
    assert classroom["my_role"] == "class_teacher" and classroom["class_teacher"] == "teacher1"
    assert classroom["semester"] == 6 and classroom["section"] == "A" and classroom["joining_open"] is True
    code = classroom["join_code"]
    assert len(code) == 8 and set(code) <= set("ABCDEFGHJKMNPQRSTUVWXYZ23456789")
    listed = api.get("/api/classrooms").get_json()["classrooms"]
    assert [item["id"] for item in listed] == [classroom["id"]]


def test_create_classroom_validation(app):
    api = teacher(app)
    response = api.post("/api/classrooms", {"name": "", "branch": "C$E", "scheme": "2022", "semester": "x"})
    assert response.status_code == 400
    assert set(response.get_json()["fields"]) == {"name", "branch", "semester"}
    response = api.post("/api/classrooms", {"name": "x" * 121, "branch": "CSE", "scheme": "2022", "semester": 6})
    assert response.get_json()["fields"]["name"] == "Must be at most 120 characters."
    response = api.post("/api/classrooms", {"name": "A", "branch": "CSE", "scheme": "2022", "semester": True})
    assert "semester" in response.get_json()["fields"]


def test_mentor_cannot_create_classrooms(app):
    make_user(app, "mentorx", "mentor")
    api = signed_in(app, "mentorx", STAFF_PASSWORD)
    response = api.post("/api/classrooms", {"name": "X", "branch": "CSE", "scheme": "2022", "semester": 6})
    assert response.status_code == 403


def test_patch_classroom_and_new_join_code(app):
    api = teacher(app)
    classroom = create_classroom(api)
    cid = classroom["id"]
    response = api.patch(f"/api/classrooms/{cid}", {"name": "CSE 7A", "semester": 7, "joining_open": False})
    body = response.get_json()["classroom"]
    assert body["name"] == "CSE 7A" and body["semester"] == 7 and body["joining_open"] is False
    assert api.patch(f"/api/classrooms/{cid}", {"semester": 0}).status_code == 400
    assert api.patch(f"/api/classrooms/{cid}", {"joining_open": "maybe"}).status_code == 400
    new = api.post(f"/api/classrooms/{cid}/join-code").get_json()["classroom"]["join_code"]
    assert new != classroom["join_code"] and len(new) == 8


def test_classroom_summary(app):
    setup = Setup(app)
    body = setup.teacher.get(f"/api/classrooms/{setup.cid}").get_json()
    summary = body["summary"]
    assert summary["with_marks"] == 3
    assert summary["risk"] == {"high": 2, "medium": 0, "low": 1}
    assert summary["weak_areas"] == [
        {"area": "mathematics", "label": "Mathematics", "students": 1},
        {"area": "programming", "label": "Programming", "students": 1},
    ]
    assert summary["marks_semesters"] == [1, 2, 3]
    assert body["classroom"]["student_count"] == 6 and body["classroom"]["joined_count"] == 2
    assert body["classroom"]["mentor_count"] == 2

    # A mentor's summary covers only their mentees (001-003: only 001 and 002 have marks).
    mentor = setup.mentor1_api.get(f"/api/classrooms/{setup.cid}").get_json()
    assert mentor["classroom"]["my_role"] == "mentor" and "join_code" not in mentor["classroom"]
    assert mentor["summary"]["with_marks"] == 2
    assert mentor["summary"]["weak_areas"] == [{"area": "mathematics", "label": "Mathematics", "students": 1}]


# ---------------------------------------------------------------- roster

def test_roster_import_add_update_and_errors(app):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    result = import_roster(api, cid, [("1sp23cs001", "Asha Rao"), ("1SP23CS002", "Bharath")])
    assert result == {"added": 2, "updated": 0, "errors": [], "error_count": 0}
    lines = ["usn,name", "1SP23CS002,Bharath Kumar", "BAD USN!,Someone", "1SP23CS009,", "=cmd|' /C calc'!A0,X"]
    result = api.upload(f"/api/classrooms/{cid}/students/import", "r.csv", csv_bytes(*lines)).get_json()
    assert result["added"] == 0 and result["updated"] == 1
    assert [error["row"] for error in result["errors"]] == [2, 3, 4]
    roster = students_by_usn(api, cid)
    assert roster["1SP23CS002"]["name"] == "Bharath Kumar" and "1SP23CS001" in roster


def test_roster_import_with_mentor_column(app):
    setup = Setup(app)
    lines = ["usn,name,mentor", "1SP23CS010,New One,MENTOR2", "1SP23CS011,New Two,ghost"]
    result = setup.teacher.upload(f"/api/classrooms/{setup.cid}/students/import", "r.csv", csv_bytes(*lines))
    body = result.get_json()
    assert body["added"] == 1
    assert body["errors"] == [{"row": 2, "error": "The mentor 'ghost' is not a mentor of this classroom."}]
    roster = students_by_usn(setup.teacher, setup.cid)
    assert roster["1SP23CS010"]["mentor"]["name"] == "Prof. Ravi K"


def test_roster_import_file_checks(make_app):
    app = make_app(ROSTER_MAX_STUDENTS=3)
    api = teacher(app)
    cid = create_classroom(api)["id"]
    url = f"/api/classrooms/{cid}/students/import"
    assert api.upload(url, "r.xlsx", b"x").status_code == 415
    assert api.upload(url, "r.csv", b"").get_json()["code"] == "empty_file"
    assert api.upload(url, "r.csv", csv_bytes("usn", "1A")).get_json()["code"] == "missing_columns"
    assert api.upload(url, "r.csv", "usn,name\n1SP1,\xff".encode("latin-1")).status_code == 415
    too_many = csv_bytes("usn,name", *[f"1SP23CS{index:03},Name" for index in range(4)])
    assert api.upload(url, "r.csv", too_many).get_json()["code"] == "too_many_rows"
    wide = csv_bytes(",".join(["usn", "name"] + [f"c{index}" for index in range(60)]), "1SP23CS001,A")
    assert api.upload(url, "r.csv", wide).get_json()["code"] == "too_many_columns"
    # The classroom cap: 3 students at most.
    result = import_roster(api, cid, [("1SP23CS001", "A"), ("1SP23CS002", "B"), ("1SP23CS003", "C")])
    assert result["added"] == 3
    response = api.post(f"/api/classrooms/{cid}/students", {"usn": "1SP23CS004", "name": "D"})
    assert response.status_code == 409 and response.get_json()["code"] == "classroom_full"


def test_add_patch_delete_student(app):
    setup = Setup(app)
    api = setup.teacher
    response = api.post(f"/api/classrooms/{setup.cid}/students", {"usn": "1sp23cs020", "name": "  Gita   Iyer "})
    assert response.status_code == 201
    student = response.get_json()["student"]
    assert student == {"id": student["id"], "usn": "1SP23CS020", "name": "Gita Iyer", "joined": False,
                       "joined_at": None, "needs_invite": False, "mentor": None}
    duplicate = api.post(f"/api/classrooms/{setup.cid}/students", {"usn": "1SP23CS020", "name": "X"})
    assert duplicate.status_code == 409 and duplicate.get_json()["code"] == "duplicate_usn"
    assert api.post(f"/api/classrooms/{setup.cid}/students", {"usn": "1-2", "name": "X"}).status_code == 400

    patched = api.patch(f"/api/students/{student['id']}", {"name": "Gita R Iyer", "mentor_id": setup.mentor1["id"]})
    assert patched.get_json()["student"]["mentor"] == {"id": setup.mentor1["id"], "name": "Prof. Meera N"}
    cleared = api.patch(f"/api/students/{student['id']}", {"mentor_id": None})
    assert cleared.get_json()["student"]["mentor"] is None
    teacher_id = database.get_user_by_username(app.extensions["db"], "teacher1")["id"]
    bad = api.patch(f"/api/students/{student['id']}", {"mentor_id": teacher_id})
    assert bad.status_code == 400 and "mentor_id" in bad.get_json()["fields"]

    assert api.delete(f"/api/students/{student['id']}").get_json() == {"ok": True}
    assert api.get(f"/api/students/{student['id']}").status_code == 404


def test_roster_filters_and_summary_rows(app):
    setup = Setup(app)
    api = setup.teacher
    rows = api.get(f"/api/classrooms/{setup.cid}/students").get_json()["students"]
    assert [row["usn"] for row in rows] == [f"1SP23CS00{index}" for index in range(1, 7)]
    asha = rows[0]
    assert asha["joined"] is True and asha["mentor"] == {"id": setup.mentor1["id"], "name": "Prof. Meera N"}
    assert asha["average"] == 54.0 and asha["backlogs"] == 1
    assert asha["weak_areas"] == ["mathematics"] and asha["risk"] == "high"
    assert asha["journeys"] == {"assigned": 0, "steps_done": 0, "steps_total": 0}
    assert rows[2]["risk"] is None and rows[2]["average"] is None

    def usns(query):
        return [row["usn"] for row in api.get(f"/api/classrooms/{setup.cid}/students?{query}").get_json()["students"]]

    assert usns("q=chitra") == ["1SP23CS003"]
    assert usns("q=CS00") == usns("")
    assert usns("q=%25") == usns("")  # a wildcard in the search is just ignored
    assert usns(f"mentor={setup.mentor2['id']}") == ["1SP23CS004", "1SP23CS005", "1SP23CS006"]
    assert usns("risk=high") == ["1SP23CS001", "1SP23CS004"]
    assert usns("risk=low") == ["1SP23CS002"]
    assert usns("risk=none") == ["1SP23CS003", "1SP23CS005", "1SP23CS006"]
    assert api.get(f"/api/classrooms/{setup.cid}/students?risk=bad").status_code == 400
    assert api.get(f"/api/classrooms/{setup.cid}/students?mentor=x").status_code == 400

    api.post(f"/api/classrooms/{setup.cid}/students", {"usn": "1SP23CS099", "name": "Unassigned"})
    assert usns("mentor=none") == ["1SP23CS099"]
    # A mentor only ever gets their own mentees, whatever the filter says.
    mentor_rows = setup.mentor1_api.get(
        f"/api/classrooms/{setup.cid}/students?mentor={setup.mentor2['id']}").get_json()["students"]
    assert mentor_rows == []


# ---------------------------------------------------------------- mentors

def test_add_mentor_creates_account_with_temporary_password(app):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    response = api.post(f"/api/classrooms/{cid}/mentors", {"username": "meera", "name": "Prof. Meera N"})
    assert response.status_code == 201
    body = response.get_json()
    assert body["created"] is True and len(body["temporary_password"]) >= 16
    assert body["mentor"] == {"id": body["mentor"]["id"], "username": "meera", "name": "Prof. Meera N",
                              "student_count": 0}
    user = signed_in(app, "meera", body["temporary_password"])
    session = user.get("/api/auth/session").get_json()["user"]
    assert session == {"username": "meera", "role": "mentor", "display_name": "Prof. Meera N", "home": "/classroom"}

    again = api.post(f"/api/classrooms/{cid}/mentors", {"username": "MEERA"})
    assert again.status_code == 200 and again.get_json()["created"] is False
    assert "temporary_password" not in again.get_json()


def test_add_mentor_rules(app):
    setup = Setup(app)
    api = setup.teacher
    make_user(app, "otherteacher", "teacher", name="Prof. Other")
    # An existing account is never silently taken over: the caller must ask to link it.
    refused = api.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "otherteacher", "password": "x" * 12})
    assert refused.status_code == 409 and refused.get_json()["code"] == "username_exists"
    assert refused.get_json()["details"] == {"name": "Prof. Other", "role": "teacher"}
    added = api.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "otherteacher", "link": True})
    assert added.status_code == 200 and added.get_json()["created"] is False
    response = api.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "1SP23CS001"})
    assert response.status_code == 409 and response.get_json()["code"] == "role_conflict"
    make_user(app, "boss", "admin")
    assert api.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "boss"}).status_code == 409
    response = api.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "new one", "password": "short"})
    assert set(response.get_json()["fields"]) == {"username", "password"}
    # Mentors cannot manage mentors.
    assert setup.mentor1_api.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "x1"}).status_code == 403
    assert setup.mentor1_api.delete(
        f"/api/classrooms/{setup.cid}/mentors/{setup.mentor2['id']}").status_code == 403


def test_remove_mentor_unassigns_mentees_and_revokes_access(app):
    setup = Setup(app)
    mentees = setup.mentor1_api.get(f"/api/classrooms/{setup.cid}/students").get_json()["students"]
    assert len(mentees) == 3
    response = setup.teacher.delete(f"/api/classrooms/{setup.cid}/mentors/{setup.mentor1['id']}")
    assert response.get_json() == {"ok": True}
    roster = students_by_usn(setup.teacher, setup.cid)
    assert roster["1SP23CS001"]["mentor"] is None
    assert setup.mentor1_api.get(f"/api/classrooms/{setup.cid}").status_code == 404
    assert setup.mentor1_api.get(f"/api/students/{setup.sid('1SP23CS001')}").status_code == 404
    assert setup.teacher.delete(f"/api/classrooms/{setup.cid}/mentors/{setup.mentor1['id']}").status_code == 404


def test_auto_assign_splits_evenly_in_usn_order(app):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    import_roster(api, cid, [(f"1SP23CS{index:03}", f"Student {index}") for index in range(1, 8)])
    for name in ("mt1", "mt2", "mt3"):
        api.post(f"/api/classrooms/{cid}/mentors", {"username": name, "password": STAFF_PASSWORD})
    result = api.post(f"/api/classrooms/{cid}/mentors/auto-assign", {}).get_json()
    assert result["assigned"] == 7 and result["unassigned"] == 0
    assert [group["students"] for group in result["groups"]] == [3, 2, 2]
    roster = students_by_usn(api, cid)
    owners = [roster[f"1SP23CS{index:03}"]["mentor"]["name"] for index in range(1, 8)]
    assert owners == ["mt1", "mt1", "mt1", "mt2", "mt2", "mt3", "mt3"]  # contiguous USN blocks

    # Nothing left to assign; then reassign everyone with groups of at most 2.
    assert api.post(f"/api/classrooms/{cid}/mentors/auto-assign", {}).get_json()["assigned"] == 0
    capped = api.post(f"/api/classrooms/{cid}/mentors/auto-assign",
                      {"group_size": 2, "only_unassigned": False}).get_json()
    assert capped["assigned"] == 6 and capped["unassigned"] == 1
    assert [group["students"] for group in capped["groups"]] == [2, 2, 2]


def test_auto_assign_needs_mentors(app):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    response = api.post(f"/api/classrooms/{cid}/mentors/auto-assign", {})
    assert response.status_code == 400 and response.get_json()["code"] == "no_mentors"


# ---------------------------------------------------------------- marks

def test_marks_import_validates_every_row(app):
    setup = Setup(app)
    response = import_marks(setup.teacher, setup.cid, [
        "1SP23CS003,BCS301,30,40",        # ok, new
        "1SP23CS001,BMATS101,25,20",      # ok, updates the fail to a pass
        "1SP23CS003,BCS302,51,10",        # CIE above 50
        "1SP23CS003,BCS303,30,-1",        # SEE below 0
        "1SP23CS003,BCS304,３０,20",       # full-width digits are not numbers
        "1SP23CS003,BCS401,nan,20",
        "9ZZ99ZZ999,BCS301,30,30",        # not on the roster
        "=HYPERLINK(1),BCS301,1,1",       # echoed back neutralised
        "1SP23CS003,BCS685,80,",          # CIE-only subject (cie_max 100, see_max 0)
        "1SP23CS003,BCS685,80,5",         # it has no SEE
    ])
    body = response.get_json()
    assert body["imported"] == 2 and body["updated"] == 1
    errors = {(item["row"], item["code"]) for item in body["errors"]}
    assert errors == {(3, "invalid_mark"), (4, "invalid_mark"), (5, "invalid_mark"), (6, "invalid_mark"),
                      (7, "unknown_student"), (8, "unknown_student"), (10, "see_not_expected")}
    echoed = next(item for item in body["errors"] if item["row"] == 8)
    assert echoed["usn"] == "'=HYPERLINK(1)"
    assert body["error_count"] == 7 and body["unknown_subjects"] == []

    grid = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks?semester=1").get_json()
    asha = next(row for row in grid["rows"] if row["usn"] == "1SP23CS001")
    assert asha["marks"]["BMATS101"] == {"cie": 25, "see": 20, "total": 45.0, "result": "pass", "provisional": False}
    sem6 = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks?semester=6").get_json()
    chitra = next(row for row in sem6["rows"] if row["usn"] == "1SP23CS003")
    assert chitra["marks"]["BCS685"] == {"cie": 80, "see": None, "total": 80.0, "result": "pass",
                                         "provisional": False}  # CIE-only: final, not provisional


def test_marks_import_ignores_extra_columns_and_requires_its_own(app):
    setup = Setup(app)
    url = f"/api/classrooms/{setup.cid}/marks/import"
    lines = ["USN,Subject_Code,CIE,SEE,semester,subject_title,exam,remarks",
             "1SP23CS005,BCS301,30,30,3,Maths,Jan 2026,good"]
    body = setup.teacher.upload(url, "m.csv", csv_bytes(*lines)).get_json()
    assert body["imported"] == 1 and body["errors"] == []
    response = setup.teacher.upload(url, "m.csv", csv_bytes("usn,subject_code,cie", "1SP23CS005,BCS301,30"))
    assert response.status_code == 400 and response.get_json()["missing_columns"] == ["see"]


def test_marks_import_row_cap(make_app):
    app = make_app(MARKS_MAX_ROWS=5)
    api = teacher(app)
    cid = create_classroom(api)["id"]
    response = import_marks(api, cid, ["1SP23CS001,BCS301,1,1"] * 6)
    assert response.status_code == 413 and response.get_json()["code"] == "too_many_rows"


def test_marks_template_round_trip(app):
    setup = Setup(app)
    response = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks/template?semester=1")
    assert response.status_code == 200 and response.mimetype == "text/csv"
    assert "attachment" in response.headers["Content-Disposition"]
    assert response.headers["Cache-Control"] == "no-store"
    rows = list(csv.reader(io.StringIO(response.get_data(as_text=True))))
    assert rows[0] == ["usn", "name", "subject_code", "subject_title", "cie", "see"]
    assert len(rows) == 1 + 6 * 2  # six students x two semester-1 subjects
    assert rows[1] == ["1SP23CS001", "Asha Rao", "BMATS101", "Mathematics-I for CSE Stream", "21", "10"]

    # Fill in the blanks and upload the same file: existing rows update, new ones are imported.
    for row in rows[1:]:
        if not row[4]:
            row[4], row[5] = "30", "30"
    output = io.StringIO()
    csv.writer(output).writerows(rows)
    result = setup.teacher.upload(f"/api/classrooms/{setup.cid}/marks/import", "back.csv",
                                  output.getvalue().encode()).get_json()
    assert result["errors"] == [] and result["updated"] == 6 and result["imported"] == 6
    assert setup.teacher.get(f"/api/classrooms/{setup.cid}/marks/template").status_code == 400  # semester needed

    # Blank rows (electives not taken) are skipped, not reported as errors.
    blank = setup.teacher.upload(f"/api/classrooms/{setup.cid}/marks/import", "blank.csv",
                                 csv_bytes("usn,subject_code,cie,see", "1SP23CS003,BCS301,,", "1SP23CS003,BCS302, , "))
    assert blank.get_json() == {"imported": 0, "updated": 0, "skipped": 2, "errors": [], "error_count": 0,
                                "unknown_subjects": []}
    assert setup.teacher.get(f"/api/classrooms/{setup.cid}/marks/template?semester=9").status_code == 400


def test_marks_template_neutralises_formulas(app):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    api.post(f"/api/classrooms/{cid}/students", {"usn": "1SP23CS001", "name": "=SUM(A1:A9)"})
    text = api.get(f"/api/classrooms/{cid}/marks/template?semester=1").get_data(as_text=True)
    assert "'=SUM(A1:A9)" in text


def test_marks_grid_for_a_mentor_shows_only_mentees(app):
    setup = Setup(app)
    grid = setup.mentor2_api.get(f"/api/classrooms/{setup.cid}/marks?semester=1").get_json()
    assert [row["usn"] for row in grid["rows"]] == ["1SP23CS004", "1SP23CS005", "1SP23CS006"]
    assert grid["subjects"][0] == {"code": "BMATS101", "title": "Mathematics-I for CSE Stream",
                                   "areas": ["mathematics"], "cie_max": 50, "see_max": 50}
    default = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks").get_json()
    assert default["semester"] == 5  # the classroom is in semester 6


def test_profile_for_staff(app):
    setup = Setup(app)
    profile = setup.teacher.get(f"/api/students/{setup.sid('1SP23CS001')}").get_json()
    assert profile["student"]["classroom"] == {"id": setup.cid, "name": "CSE 6A", "branch": "CSE",
                                               "scheme": "2022", "semester": 6, "section": "A"}
    assert profile["student"]["mentor"] == {"id": setup.mentor1["id"], "name": "Prof. Meera N"}
    assert profile["headline"] == "Mathematics is holding you back: 37% across 2 subjects, against 72% everywhere else."
    assert profile["overall"] == {"average": 54.0, "backlogs": 1, "risk": "high", "subjects": 4, "pending": 0}
    assert profile["backlogs"] == [{"code": "BMATS101", "title": "Mathematics-I for CSE Stream", "semester": 1}]
    forecast = profile["forecast"]
    assert [item["code"] for item in forecast] == ["BCS602", "BCS601", "BCS613A", "BCS685"]
    # Machine Learning: mathematics weighted (31 x1 + 42 x2) / 3 = 38.33; 0.6 x 38.33 + 0.4 x 54 = 44.6
    assert forecast[0]["expected"] == 45 and forecast[0]["risk"] == "high"
    assert forecast[2]["elective"] is True


# ---------------------------------------------------------------- joining

def test_join_flow(app):
    setup = Setup(app)
    student = anonymous(app)
    code = setup.classroom["join_code"]
    response = join(student, code.lower()[:4] + "-" + code.lower()[4:], " 1sp23cs003 ", name="Chitra N")
    assert response.status_code == 200
    body = response.get_json()
    assert body["authenticated"] is True
    assert body["user"] == {"username": "1SP23CS003", "role": "student", "display_name": "Chitra N", "home": "/me"}
    assert student.get("/api/me").get_json()["student"]["usn"] == "1SP23CS003"
    roster = students_by_usn(setup.teacher, setup.cid)
    assert roster["1SP23CS003"]["joined"] is True
    assert roster["1SP23CS003"]["name"] == "Chitra Nair"  # the roster name is the teacher's

    # The new login works with the USN in any case.
    again = signed_in(app, "1sp23cs003", STUDENT_PASSWORD)
    assert again.get("/api/auth/session").get_json()["user"]["home"] == "/me"


def test_join_errors_are_generic(app):
    setup = Setup(app)
    code = setup.classroom["join_code"]
    wrong_code = join(anonymous(app), "AAAAAAAA" if code != "AAAAAAAA" else "BBBBBBBB", "1SP23CS003")
    wrong_usn = join(anonymous(app), code, "1SP23CS999")
    assert wrong_code.status_code == wrong_usn.status_code == 404
    assert wrong_code.get_json() == wrong_usn.get_json()
    assert wrong_code.get_json()["code"] == "invalid_join"

    already = join(anonymous(app), code, "1SP23CS001")
    assert already.status_code == 409 and already.get_json()["code"] == "already_joined"

    short = join(anonymous(app), code, "1SP23CS003", password="short")
    assert short.status_code == 400 and "password" in short.get_json()["fields"]
    bad = anonymous(app).post("/api/auth/join", {"join_code": 5, "usn": None, "password": []})
    assert set(bad.get_json()["fields"]) == {"join_code", "usn", "password"}

    setup.teacher.patch(f"/api/classrooms/{setup.cid}", {"joining_open": False})
    closed = join(anonymous(app), code, "1SP23CS003")
    assert closed.status_code == 403 and closed.get_json()["code"] == "joining_closed"


def test_join_requires_csrf_and_is_throttled(make_app):
    app = make_app(LOGIN_MAX_FAILURES=3)
    setup = Setup(app)
    client = app.test_client()
    response = client.post("/api/auth/join", json={"join_code": "X", "usn": "1SP23CS003", "password": "x" * 12})
    assert response.status_code == 403 and response.get_json()["code"] == "csrf_failed"

    guesser = anonymous(app)
    for _ in range(3):
        assert join(guesser, "ZZZZZZZZ", "1SP23CS003").status_code == 404
    locked = join(guesser, setup.classroom["join_code"], "1SP23CS003")
    assert locked.status_code == 429 and locked.get_json()["code"] == "account_locked"


def test_join_rate_limit(make_app):
    app = make_app(RATELIMIT_ENABLED=True, RATE_LIMIT_JOIN="2 per minute")
    api = anonymous(app)
    for _ in range(2):
        join(api, "ZZZZZZZZ", "1SP23CS003")
    assert join(api, "ZZZZZZZZ", "1SP23CS003").status_code == 429


def test_reset_access_lets_the_student_join_again(app):
    setup = Setup(app)
    student_id = setup.sid("1SP23CS001")
    assert setup.student1.get("/api/me").status_code == 200
    reset = setup.teacher.post(f"/api/students/{student_id}/reset-access").get_json()
    assert reset["ok"] is True and len(reset["rejoin_code"]) == 9 and reset["rejoin_code"][4] == "-"
    assert setup.student1.get("/api/me").status_code == 401  # login and sessions are gone
    assert database.get_user_by_username(app.extensions["db"], "1SP23CS001") is None
    fresh = anonymous(app)
    body = {"join_code": setup.classroom["join_code"], "usn": "1SP23CS001", "password": "a-new-password-1",
            "invite": reset["rejoin_code"].lower().replace("-", "")}  # any case, dash optional
    joined = fresh.post("/api/auth/join", body)
    assert joined.status_code == 200
    fresh.csrf = joined.get_json()["csrf_token"]
    assert fresh.get("/api/me").get_json()["overall"]["subjects"] == 4  # marks kept


# ---------------------------------------------------------------- password change

def test_password_change_ends_other_sessions_only(app):
    setup = Setup(app)
    other_browser = signed_in(app, "1SP23CS001", STUDENT_PASSWORD)
    response = setup.student1.post("/api/auth/password",
                                   {"current_password": STUDENT_PASSWORD, "new_password": "brand-new-password"})
    assert response.get_json() == {"ok": True}
    assert setup.student1.get("/api/me").status_code == 200  # this browser goes on, same CSRF token
    assert setup.student1.post("/api/me/assignments/999/done", {"done": True}).status_code == 404
    assert other_browser.get("/api/me").status_code == 401
    signed_in(app, "1SP23CS001", "brand-new-password")


def test_password_change_checks(make_app):
    app = make_app(LOGIN_MAX_FAILURES=2)
    api = teacher(app)
    wrong = api.post("/api/auth/password", {"current_password": "nope-nope-nope", "new_password": "x" * 12})
    assert wrong.status_code == 401 and "current_password" in wrong.get_json()["fields"]
    short = api.post("/api/auth/password", {"current_password": "whatever", "new_password": "short"})
    assert short.status_code == 400
    api.post("/api/auth/password", {"current_password": "nope-nope-nope", "new_password": "x" * 12})
    locked = api.post("/api/auth/password", {"current_password": "nope-nope-nope", "new_password": "x" * 12})
    assert locked.status_code == 429
    assert anonymous(app).post("/api/auth/password", {"current_password": "a", "new_password": "b"}).status_code == 401


# ---------------------------------------------------------------- deleting

def test_delete_classroom_cleans_up_everything(app):
    setup = Setup(app)
    journey = setup.teacher.post(f"/api/classrooms/{setup.cid}/journeys", {"template": "mathematics"}).get_json()
    setup.teacher.post(f"/api/journeys/{journey['journey']['id']}/assign", {"everyone": True})
    setup.student1.get("/api/me/journeys")
    setup.teacher.upload(f"/api/classrooms/{setup.cid}/files", "a.pdf", b"%PDF-1.4 test")
    setup.teacher.upload(f"/api/classrooms/{setup.cid}/assignments", "b.pdf", b"%PDF-1.4 b",
                         fields={"title": "Sheet", "audience": "class"})
    students_before = [user for user in database.list_users(app.extensions["db"]) if user["role"] == "student"]
    assert len(students_before) == 2

    other = create_classroom(setup.teacher, name="Other")
    import_roster(setup.teacher, other["id"], [("1SP23CS100", "Keep Me")])

    assert setup.teacher.delete(f"/api/classrooms/{setup.cid}").get_json() == {"ok": True}
    for table in (database.students, database.marks, database.journeys, database.journey_steps,
                  database.journey_assignments, database.step_progress, database.assignments,
                  database.assignment_targets, database.files, database.classroom_mentors):
        column = table.c.classroom_id if "classroom_id" in table.c else None
        if column is not None and table is not database.students:
            assert count(app, table, column == setup.cid) == 0, table.name
    assert count(app, database.students) == 1  # only the other classroom's student
    assert count(app, database.marks) == 0 and count(app, database.journey_steps) == 0
    assert count(app, database.step_progress) == 0 and count(app, database.files) == 0
    assert [user for user in database.list_users(app.extensions["db"]) if user["role"] == "student"] == []
    assert setup.student1.get("/api/me").status_code == 401
    # Mentor accounts stay (they may mentor elsewhere) but lose the classroom.
    assert setup.mentor1_api.get("/api/classrooms").get_json()["classrooms"] == []


def test_delete_student_removes_login_and_rows(app):
    setup = Setup(app)
    student_id = setup.sid("1SP23CS001")
    setup.student1.get("/api/me/journeys")  # creates an auto journey and assignment
    assert setup.teacher.delete(f"/api/students/{student_id}").get_json() == {"ok": True}
    assert count(app, database.marks, database.marks.c.student_id == student_id) == 0
    assert count(app, database.journey_assignments, database.journey_assignments.c.student_id == student_id) == 0
    assert database.get_user_by_username(app.extensions["db"], "1SP23CS001") is None
    assert setup.student1.get("/api/me").status_code == 401


def test_two_teachers_have_separate_classrooms(app):
    setup = Setup(app)
    make_user(app, "teacher2", "teacher")
    other = signed_in(app, "teacher2", STAFF_PASSWORD)
    assert other.get("/api/classrooms").get_json()["classrooms"] == []
    assert other.get(f"/api/classrooms/{setup.cid}").status_code == 404
    mine = create_classroom(other, name="ECE 3B")
    assert setup.teacher.get(f"/api/classrooms/{mine['id']}").status_code == 404
    # A teacher added as mentor of someone else's classroom sees it as a mentor.
    setup.teacher.post(f"/api/classrooms/{setup.cid}/mentors", {"username": "teacher2", "link": True})
    listed = other.get("/api/classrooms").get_json()["classrooms"]
    assert [(item["id"], item["my_role"]) for item in listed] == [(mine["id"], "class_teacher"), (setup.cid, "mentor")]
