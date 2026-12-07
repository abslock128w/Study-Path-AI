"""Fixes from the security review: rejoin codes, planted staff accounts, logs, throttle,
catalogue maxima, pending marks, huge ids, input rules and file storage.

(Races are in tests/test_races.py, the Vercel host list in tests/test_deploy_config.py.)
"""

import argparse
import io
import logging
import sqlite3
from datetime import timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.exc import OperationalError

import database
import insights
from backend import auth, demo, manage
from backend import catalogue as catalogue_module
from backend.catalogue import Catalogue, is_http_url, parse_subject_row
from backend.config import build_config
from tests.classroom_helpers import (
    STAFF_PASSWORD, Api, Setup, anonymous, create_classroom, import_marks, import_roster, make_user, signed_in,
    students_by_usn, teacher,
)
from tests.conftest import FIXTURES_DIR, TEACHER_USER, login

pytestmark = pytest.mark.usefixtures("fast_hashing")

HUGE = 99999999999999999999999


def client_from(app, address):
    client = app.test_client()
    client.environ_base["REMOTE_ADDR"] = address
    return client


def join_with(api, setup, usn, invite=None, password="a-new-password-1"):
    body = {"join_code": setup.classroom["join_code"], "usn": usn, "password": password}
    if invite is not None:
        body["invite"] = invite
    response = api.post("/api/auth/join", body)
    if response.status_code == 200:
        api.csrf = response.get_json()["csrf_token"]
    return response


# ---------------------------------------------------------------- 1. a reset needs a personal code

def test_reset_gives_a_one_time_personal_code(app):
    setup = Setup(app)
    sid = setup.sid("1SP23CS001")
    before = students_by_usn(setup.teacher, setup.cid)["1SP23CS001"]
    assert before["needs_invite"] is False and before["joined_at"].endswith("Z")

    reset = setup.teacher.post(f"/api/students/{sid}/reset-access").get_json()
    code = reset["rejoin_code"]
    assert set(reset) == {"ok", "rejoin_code"} and len(code) == 9 and code[4] == "-"
    assert set(code.replace("-", "")) <= set("ABCDEFGHJKMNPQRSTUVWXYZ23456789")
    after = students_by_usn(setup.teacher, setup.cid)["1SP23CS001"]
    assert after["needs_invite"] is True and after["joined"] is False and after["joined_at"] is None
    # Only a hash is kept.
    with database.read(app.extensions["db"]) as connection:
        stored = connection.execute(select(database.students.c.rejoin_code_hash)
                                    .where(database.students.c.id == sid)).scalar()
    assert stored and code.replace("-", "") not in stored and code not in stored

    classmate = anonymous(app)  # knows the class code and guesses the USN
    missing = join_with(classmate, setup, "1SP23CS001")
    assert missing.status_code == 403 and missing.get_json()["code"] == "invite_required"
    assert missing.get_json()["error"] == ("This account was reset. Enter the personal code your class "
                                           "teacher gave you.")
    assert join_with(classmate, setup, "1SP23CS001", invite="ABCD-EFGH").status_code == 403

    owner = anonymous(app)
    assert join_with(owner, setup, "1SP23CS001", invite=" " + code.lower() + " ").status_code == 200
    assert owner.get("/api/me").status_code == 200
    joined = students_by_usn(setup.teacher, setup.cid)["1SP23CS001"]
    assert joined["needs_invite"] is False and joined["joined"] is True and joined["joined_at"]


def test_a_second_reset_replaces_the_code_and_wrong_codes_are_throttled(app):
    setup = Setup(app)
    sid = setup.sid("1SP23CS001")
    first = setup.teacher.post(f"/api/students/{sid}/reset-access").get_json()["rejoin_code"]
    second = setup.teacher.post(f"/api/students/{sid}/reset-access").get_json()["rejoin_code"]
    assert first != second
    guesser = anonymous(app)
    for invite in [first] + ["ZZZZ-ZZZZ"] * 4:  # the replaced code is just another wrong code
        assert join_with(guesser, setup, "1SP23CS001", invite=invite).status_code == 403
    # Five wrong codes for this USN from this address: locked there, even with the right code...
    locked = join_with(guesser, setup, "1SP23CS001", invite=second)
    assert locked.status_code == 429 and locked.get_json()["code"] == "account_locked"
    # ...while the student, from their own connection, still gets in.
    owner = Api(client_from(app, "198.51.100.44"))
    assert join_with(owner, setup, "1SP23CS001", invite=second).status_code == 200
    assert owner.get("/api/me").status_code == 200


def test_removing_a_reset_student_removes_the_code(app):
    setup = Setup(app)
    sid = setup.sid("1SP23CS001")
    setup.teacher.post(f"/api/students/{sid}/reset-access")
    assert setup.teacher.delete(f"/api/students/{sid}").get_json() == {"ok": True}
    added = setup.teacher.post(f"/api/classrooms/{setup.cid}/students", {"usn": "1SP23CS001", "name": "Asha"})
    assert added.get_json()["student"]["needs_invite"] is False
    assert join_with(anonymous(app), setup, "1SP23CS001").status_code == 200


def test_invite_must_be_text(app):
    setup = Setup(app)
    response = join_with(anonymous(app), setup, "1SP23CS003", invite=12345678)
    assert response.status_code == 400 and "invite" in response.get_json()["fields"]
    # A student who was never reset joins with the class code alone (an invite is ignored).
    assert join_with(anonymous(app), setup, "1SP23CS003", invite="ANYTHING").status_code == 200


# ---------------------------------------------------------------- 2. no silent takeover of staff accounts

def test_existing_username_is_not_silently_linked(app):
    setup = Setup(app)
    make_user(app, "teacher2", "teacher")
    planter = signed_in(app, "teacher2", STAFF_PASSWORD)
    other_cid = create_classroom(planter, name="ECE 3B")["id"]
    planted = planter.post(f"/api/classrooms/{other_cid}/mentors",
                           {"username": "prof.rao", "name": "Prof. Rao", "password": "planted-password"})
    assert planted.status_code == 201

    url = f"/api/classrooms/{setup.cid}/mentors"
    refused = setup.teacher.post(url, {"username": "Prof.Rao", "name": "Someone", "password": "my-password-12"})
    assert refused.status_code == 409
    assert refused.get_json() == {
        "error": "An account with this username already exists. Add that person as a mentor, "
                 "or choose another username.",
        "code": "username_exists", "details": {"name": "Prof. Rao", "role": "mentor"},
    }
    # Knowingly linking works; the password and name sent are ignored.
    linked = setup.teacher.post(url, {"username": "prof.rao", "link": True, "password": "my-password-12",
                                      "name": "Renamed"})
    assert linked.status_code == 200 and linked.get_json()["created"] is False
    assert linked.get_json()["mentor"]["name"] == "Prof. Rao"
    assert login(app.test_client(), "prof.rao", "my-password-12").status_code == 401
    assert login(app.test_client(), "prof.rao", "planted-password").status_code == 200
    # A double click on an existing mentor of this classroom stays harmless.
    again = setup.teacher.post(url, {"username": "prof.rao"})
    assert again.status_code == 200 and again.get_json()["created"] is False


def test_link_never_turns_students_or_admins_into_mentors(app):
    setup = Setup(app)
    url = f"/api/classrooms/{setup.cid}/mentors"
    make_user(app, "boss", "admin")
    for username in ("1SP23CS001", "boss"):
        response = setup.teacher.post(url, {"username": username, "link": True})
        assert response.status_code == 409 and response.get_json()["code"] == "role_conflict"
    created = setup.teacher.post(url, {"username": "new.mentor", "link": True})
    assert created.status_code == 201 and created.get_json()["created"] is True
    assert setup.teacher.post(url, {"username": "x.y", "link": "maybe"}).status_code == 400


@pytest.mark.parametrize("username,message", [
    ("ab", "Use letters, digits, dots, underscores or hyphens."),
    ("2fast", "Use letters, digits, dots, underscores or hyphens."),
    ("príya", "Use letters, digits, dots, underscores or hyphens."),
    ("a" * 41, "Use letters, digits, dots, underscores or hyphens."),
    ("1sp23cs001", "A staff username cannot look like a USN."),
    ("4AB22CSE123", "A staff username cannot look like a USN."),
])
def test_new_staff_usernames_follow_the_rules(app, username, message):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    response = api.post(f"/api/classrooms/{cid}/mentors", {"username": username, "password": STAFF_PASSWORD})
    assert response.status_code == 400 and response.get_json()["fields"] == {"username": message}


def test_staff_username_rules_everywhere(make_app):
    assert auth.validate_staff_username(" Prof.Rao ") == "prof.rao"
    for username in [demo.TEACHER[0]] + [name for name, _ in demo.MENTORS] + [TEACHER_USER, "teacher"]:
        assert auth.validate_staff_username(username) == username
    with pytest.raises(RuntimeError, match="STUDYPATH_ADMIN_USER: A staff username cannot look like a USN"):
        make_app(ADMIN_USER="1SP23CS001", ADMIN_PASSWORD="long-enough-password")
    args = argparse.Namespace(username="1sp23cs001", role="mentor", name=None, password_stdin=True)
    with pytest.raises(SystemExit, match="cannot look like a USN"):
        manage.command_create_user(build_config(), args)


# ---------------------------------------------------------------- 3. no statement values in logs

def test_database_errors_never_log_password_hashes(make_app, caplog):
    app = make_app()
    engine = app.extensions["db"]
    assert engine.hide_parameters is True

    @app.get("/api/test-bad-insert")
    def bad_insert():
        with database.write(engine) as connection:
            # The CHECK constraint refuses the role; PostgreSQL's message even quotes the whole row.
            connection.execute(database.users.insert().values(
                username="x.user", password_hash=auth.hash_password("pw-1234567890"), role="root",
                created_at=database.utcnow()))

    leak = "scr" + "ypt:leaked-hash"  # built at run time, so the traceback's source lines cannot contain it

    @app.get("/api/test-driver-error")
    def driver_error():
        raise OperationalError("UPDATE users SET password_hash=?", {"password_hash": leak},
                               sqlite3.OperationalError(f"disk I/O error near {leak}"))

    caplog.set_level(logging.INFO)
    client = app.test_client()
    conflict = client.get("/api/test-bad-insert")
    assert conflict.status_code == 409 and conflict.get_json()["code"] == "conflict"
    failed = client.get("/api/test-driver-error")
    assert failed.status_code == 500 and failed.get_json()["code"] == "internal_error"
    assert "Write conflict" in caplog.text and "Unhandled error" in caplog.text
    assert "INSERT INTO users" in caplog.text  # the statement text is kept for debugging
    assert "scrypt:" not in caplog.text
    assert "scrypt:" not in conflict.get_data(as_text=True) + failed.get_data(as_text=True)


# ---------------------------------------------------------------- 5. login throttle

def test_own_successful_login_does_not_reset_the_address_count(make_app):
    app = make_app(LOGIN_IP_MAX_FAILURES=4)
    attacker = client_from(app, "203.0.113.9")
    for name in ("1sp23cs001", "1sp23cs002"):
        assert login(attacker, name, "guess-password").status_code == 401
    assert login(attacker).status_code == 200  # the attacker's own valid account
    for name in ("1sp23cs003", "1sp23cs004"):
        assert login(attacker, name, "guess-password").status_code == 401
    blocked = login(attacker, "1sp23cs005", "guess-password")
    assert blocked.status_code == 429 and blocked.get_json()["code"] == "too_many_attempts"


def test_successful_logins_alone_never_block_an_address(make_app):
    app = make_app(LOGIN_IP_MAX_FAILURES=3)
    college = client_from(app, "198.51.100.7")
    for _ in range(8):
        assert login(college).status_code == 200


def test_success_clears_only_its_own_name_and_address(app):
    engine = app.extensions["db"]
    for client in ("a", "b"):
        database.reserve_login_attempt(engine, "user", client, 5, 60)
    database.clear_login_throttle(engine, "user", "a")
    assert database.get_login_throttle(engine, "user", "a")["failed_attempts"] == 0
    assert database.get_login_throttle(engine, "user", "b")["failed_attempts"] == 1
    database.clear_login_throttle(engine, "user")  # manage.py set-password: every address
    assert database.get_login_throttle(engine, "user", "b")["failed_attempts"] == 0


# ---------------------------------------------------------------- 6. catalogue maxima

ROW = {"scheme": "2022", "branch": "CSE", "semester": "3", "code": "BCS399", "title": "Course", "credits": "3",
       "type": "theory", "areas": "programming", "elective": "0", "cie_max": "50", "see_max": "50"}


@pytest.mark.parametrize("changes,expected", [
    ({}, (50, 50)),
    ({"see_max": ""}, (50, 0)),                 # "--" in the scheme: no semester-end exam
    ({"cie_max": "100", "see_max": ""}, (100, 0)),
    ({"cie_max": "", "see_max": ""}, (50, 0)),  # unknown CIE: 50 only where nothing else fits
    ({"cie_max": "", "see_max": "50"}, (50, 50)),
    ({"cie_max": "", "see_max": "60"}, None),
    ({"cie_max": "350", "see_max": "350"}, None),
    ({"see_max": "201"}, None),
    ({"see_max": "abc"}, None),
    ({"see_max": "-5"}, None),
    ({"see_max": "4e1"}, None),
    ({"cie_max": "0", "see_max": "100"}, None),
    ({"title": "Total"}, None),
    ({"title": "TOTAL CREDITS"}, None),
    ({"title": "Grand Total"}, None),
    ({"title": "Total Quality Management"}, (50, 50)),
])
def test_subject_row_maxima(changes, expected):
    parsed = parse_subject_row({**ROW, **changes})
    assert (None if parsed is None else (parsed["cie_max"], parsed["see_max"])) == expected


def test_catalogue_resyncs_when_the_parsing_rules_change(make_app, monkeypatch):
    app = make_app()
    engine = app.extensions["db"]
    assert app.extensions["catalogue"].ensure_synced(engine) is True
    assert Catalogue(FIXTURES_DIR / "vtu", FIXTURES_DIR / "none.json").ensure_synced(engine) is False
    monkeypatch.setattr(catalogue_module, "PARSER_VERSION", "test-next")
    assert Catalogue(FIXTURES_DIR / "vtu", FIXTURES_DIR / "none.json").ensure_synced(engine) is True


def test_shipped_catalogue_rows():
    rows, _digest = catalogue_module._read_csv_rows(catalogue_module.Path("data/vtu/subjects.csv"))
    blank_see = [row for row in rows if not row["see_max"]]
    assert blank_see and all(parse_subject_row(row)["see_max"] == 0 for row in blank_see)
    assert not [row for row in rows if row["title"].strip().lower() == "total"]


# ---------------------------------------------------------------- 6 + 7. CIE-only subjects and pending marks

def test_cie_only_subject_takes_no_see(app):
    setup = Setup(app)
    body = import_marks(setup.teacher, setup.cid, [
        "1SP23CS003,BCS685,80,0",    # 0 is the same as empty
        "1SP23CS005,BCS685,70,12",
    ]).get_json()
    assert body["imported"] == 1
    assert [(item["row"], item["code"]) for item in body["errors"]] == [(2, "see_not_expected")]
    grid = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks?semester=6").get_json()
    assert next(s for s in grid["subjects"] if s["code"] == "BCS685")["see_max"] == 0
    chitra = next(row for row in grid["rows"] if row["usn"] == "1SP23CS003")
    assert chitra["marks"]["BCS685"] == {"cie": 80, "see": None, "total": 80.0, "result": "pass",
                                         "provisional": False}


def test_missing_see_is_pending_not_a_pass(app):
    setup = Setup(app)
    body = import_marks(setup.teacher, setup.cid, [
        "1SP23CS003,BCS301,20,",     # CIE minimum met: waiting for the exam
        "1SP23CS003,BCS302,15,",     # CIE below 20: not eligible, a fail
    ]).get_json()
    assert body["errors"] == [] and body["imported"] == 2
    grid = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks?semester=3").get_json()
    chitra = next(row for row in grid["rows"] if row["usn"] == "1SP23CS003")["marks"]
    assert chitra["BCS301"] == {"cie": 20, "see": None, "total": 40.0, "result": "pending", "provisional": True}
    assert chitra["BCS302"] == {"cie": 15, "see": None, "total": 30.0, "result": "fail", "provisional": True}

    profile = setup.teacher.get(f"/api/students/{setup.sid('1SP23CS003')}").get_json()
    assert profile["overall"]["pending"] == 1 and profile["overall"]["backlogs"] == 1
    assert [item["code"] for item in profile["backlogs"]] == ["BCS302"]
    subjects = {item["code"]: item for item in profile["semesters"][0]["subjects"]}
    assert subjects["BCS301"]["result"] == "pending" and subjects["BCS301"]["provisional"] is True
    maths = next(item for item in profile["areas"] if item["area"] == "mathematics")
    assert "still waiting for the semester-end exam" in maths["message"]

    template = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks/template?semester=3").get_data(as_text=True)
    assert "1SP23CS003,Chitra Nair,BCS301,Mathematics for Computer Science,20,\r\n" in template


def test_marks_saved_under_the_old_rule_read_as_pending(app):
    setup = Setup(app)
    with database.write(app.extensions["db"]) as connection:
        connection.execute(database.marks.insert().values(
            student_id=setup.sid("1SP23CS005"), subject_code="BCS303", semester=3, cie=40, see=None,
            total=80.0, result="pass", updated_at=database.utcnow()))
    grid = setup.teacher.get(f"/api/classrooms/{setup.cid}/marks?semester=3").get_json()
    esha = next(row for row in grid["rows"] if row["usn"] == "1SP23CS005")["marks"]["BCS303"]
    assert esha["result"] == "pending" and esha["provisional"] is True


def mark(code, semester, total, areas, result="pass"):
    return {"code": code, "semester": semester, "total": total, "areas": areas, "cie": 0, "see": None,
            "result": result, "provisional": result == "pending"}


def test_sentences_do_not_claim_results_that_have_not_happened():
    rows = [mark("M1", 1, 85, ["mathematics"]), mark("P1", 1, 90, ["programming"], "pending")]
    assert insights.headline(rows, insights.areas(rows)) == (
        "Strong work so far: 88% overall, with 1 subject still waiting for the semester-end exam. "
        "Keep the rhythm going.")
    rows = [mark("M1", 1, 65, ["mathematics"], "pending"), mark("P1", 1, 70, ["programming"], "pending")]
    assert insights.headline(rows, insights.areas(rows)) == (
        "You are on track so far: 68% overall and no backlogs, with 2 subjects still waiting for the "
        "semester-end exam. Programming is your strongest area.")
    profile = insights.build_profile(rows, [])
    assert profile["overall"]["pending"] == 2 and profile["backlogs"] == []
    assert profile["areas"][0]["message"] == "65% across 1 subject, one still waiting for the semester-end exam."


# ---------------------------------------------------------------- 8. huge ids

def test_huge_ids_in_urls_are_plain_404s(app):
    setup = Setup(app)
    for method, url in [
        ("GET", f"/api/students/{HUGE}"), ("GET", f"/api/classrooms/{HUGE}"), ("GET", f"/api/files/{HUGE}"),
        ("GET", f"/api/journeys/{HUGE}"), ("POST", f"/api/students/{HUGE}/reset-access"),
        ("DELETE", f"/api/classrooms/{setup.cid}/mentors/{HUGE}"), ("DELETE", f"/api/journeys/1/assign/{HUGE}"),
        ("GET", f"/api/students/{2**31}"),
    ]:
        response = setup.teacher.request(method, url)
        assert response.status_code == 404 and response.get_json()["code"] == "not_found", (method, url)
    assert setup.student1.post(f"/api/me/steps/{HUGE}/complete").status_code == 404
    assert setup.teacher.get(f"/api/students/{2**31 - 1}").status_code == 404  # largest id: an ordinary miss


def test_huge_ids_in_bodies_and_queries_are_400s(app):
    setup = Setup(app)
    api = setup.teacher
    journey = api.post(f"/api/classrooms/{setup.cid}/journeys", {"title": "J"}).get_json()["journey"]
    for method, url, body in [
        ("PATCH", f"/api/students/{setup.sid('1SP23CS001')}", {"mentor_id": HUGE}),
        ("POST", f"/api/journeys/{journey['id']}/assign", {"student_ids": [HUGE]}),
        ("PUT", f"/api/journeys/{journey['id']}/steps", {"steps": [{"title": "S", "kind": "read", "file_id": HUGE}]}),
        ("PUT", f"/api/journeys/{journey['id']}/steps", {"steps": [{"title": "S", "kind": "read", "id": HUGE}]}),
        ("PATCH", f"/api/classrooms/{setup.cid}", {"semester": 10 ** 400}),
        ("POST", f"/api/classrooms/{setup.cid}/mentors/auto-assign", {"group_size": -10 ** 400}),
    ]:
        response = api.request(method, url, json=body)
        assert response.status_code == 400 and response.get_json()["code"] == "validation_error", (url, body)
    response = api.patch(f"/api/students/{setup.sid('1SP23CS001')}", {"mentor_id": HUGE})
    assert response.get_json()["fields"] == {"mentor_id": "Not a known id."}
    assert api.get(f"/api/classrooms/{setup.cid}/students?mentor={HUGE}").status_code == 400
    response = api.request("POST", f"/api/classrooms/{setup.cid}/assignments",
                           data={"title": "A", "audience": "students", "student_ids": str(HUGE)},
                           content_type="multipart/form-data")
    assert response.status_code == 400


# ---------------------------------------------------------------- 9. input rules

@pytest.mark.parametrize("value", ["1e1", "-0", "+5", "5.", ".5", "5.123", "0x10", "1_0", "３０", "1000", "nan", "5 5"])
def test_marks_accept_only_plain_decimals(app, value):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    import_roster(api, cid, [("1SP23CS001", "A")])
    body = import_marks(api, cid, [f"1SP23CS001,BCS301,{value},20"]).get_json()
    assert [item["code"] for item in body["errors"]] == ["invalid_mark"], value


def test_marks_accept_plain_decimals_with_spaces_around(app):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    import_roster(api, cid, [("1SP23CS001", "A")])
    body = import_marks(api, cid, ["1SP23CS001,BCS301, 18.25 ,0", "1SP23CS001,BCS302,050,50"]).get_json()
    assert body["errors"] == [] and body["imported"] == 2


BAD_LINKS = [
    "https://example.edu/‮gnp.exe",      # right-to-left override
    "https://example.edu/a​b",           # zero-width space
    "https://example.edu/a\x07b",             # control character
    "https://example.edu/a b",                # space
    "https://exämple.edu/",                   # not ASCII
    "https://example.edu/" + "a" * 481,       # 501 characters
    "javascript:alert(1)",
    "ftp://example.edu/x",
]


@pytest.mark.parametrize("link", BAD_LINKS)
def test_links_must_be_plain_http_urls(app, link):
    api = teacher(app)
    cid = create_classroom(api)["id"]
    step = api.post(f"/api/classrooms/{cid}/journeys", {
        "title": "J", "steps": [{"title": "S", "kind": "read", "resource_url": link}]})
    assert step.status_code == 400 and "steps[1].resource_url" in step.get_json()["fields"]
    created = api.request("POST", f"/api/classrooms/{cid}/assignments",
                          data={"title": "A", "audience": "class", "link": link}, content_type="multipart/form-data")
    assert created.status_code == 400 and "link" in created.get_json()["fields"]


def test_link_rule():
    assert is_http_url("https://example.edu/" + "a" * 480)  # exactly 500
    assert is_http_url("http://example.edu/path?q=1&r=%20#top")
    assert not is_http_url("https://")


# ---------------------------------------------------------------- 11. file storage

def pdf(size=40):
    return b"%PDF-1.4 " + b"x" * (size - 9)


def file_exists(app, file_id):
    with database.read(app.extensions["db"]) as connection:
        return connection.execute(select(database.files.c.id).where(database.files.c.id == file_id)).first() is not None


def upload(api, cid, data=None, name="a.pdf"):
    return api.upload(f"/api/classrooms/{cid}/files", name, data or pdf())


def test_files_go_when_their_last_reference_goes(app):
    setup = Setup(app)
    api = setup.teacher
    step_file = upload(api, setup.cid).get_json()["file"]["id"]
    journey = api.post(f"/api/classrooms/{setup.cid}/journeys", {"title": "J", "steps": [
        {"title": "S", "kind": "read", "file_id": step_file}]}).get_json()["journey"]
    # Replacing the steps without the file deletes it.
    api.put(f"/api/journeys/{journey['id']}/steps", {"steps": [{"title": "T", "kind": "read"}]})
    assert not file_exists(app, step_file)

    # A file used by an assignment AND a step stays until both are gone.
    assignment = api.request("POST", f"/api/classrooms/{setup.cid}/assignments",
                             data={"title": "A", "audience": "class", "file": (io.BytesIO(pdf()), "a.pdf")},
                             content_type="multipart/form-data").get_json()["assignment"]
    shared = assignment["file"]["id"]
    api.put(f"/api/journeys/{journey['id']}/steps", {"steps": [{"title": "T", "kind": "read", "file_id": shared}]})
    assert api.delete(f"/api/assignments/{assignment['id']}").get_json() == {"ok": True}
    assert file_exists(app, shared)
    assert api.delete(f"/api/journeys/{journey['id']}").get_json() == {"ok": True}
    assert not file_exists(app, shared)


def test_unattached_files_are_cleared_after_a_day(app):
    setup = Setup(app)
    api = setup.teacher
    old = upload(api, setup.cid).get_json()["file"]["id"]
    kept = upload(api, setup.cid).get_json()["file"]["id"]
    recent = upload(api, setup.cid).get_json()["file"]["id"]
    api.post(f"/api/classrooms/{setup.cid}/journeys", {"title": "J", "steps": [
        {"title": "S", "kind": "read", "file_id": kept}]})
    two_days_ago = database.utcnow() - timedelta(days=2)
    with database.write(app.extensions["db"]) as connection:
        connection.execute(database.files.update().where(database.files.c.id.in_([old, kept]))
                           .values(created_at=two_days_ago))
    upload(api, setup.cid)
    assert not file_exists(app, old)
    assert file_exists(app, kept) and file_exists(app, recent)


def test_classroom_file_quota(make_app, monkeypatch):
    monkeypatch.setenv("STUDYPATH_FILE_QUOTA_MB", "7")
    assert build_config()["FILE_QUOTA_BYTES"] == 7 * 1024 * 1024
    app = make_app(FILE_QUOTA_BYTES=100)
    api = teacher(app)
    cid = create_classroom(api)["id"]
    assert upload(api, cid, pdf(60)).status_code == 201
    full = upload(api, cid, pdf(60))
    assert full.status_code == 413 and full.get_json() == {
        "error": "This class has used its file space. Delete old assignments or files first.", "code": "storage_full"}
    with_file = api.request("POST", f"/api/classrooms/{cid}/assignments",
                            data={"title": "A", "audience": "class", "file": (io.BytesIO(pdf(60)), "b.pdf")},
                            content_type="multipart/form-data")
    assert with_file.status_code == 413
    assert upload(api, cid, pdf(40)).status_code == 201  # exactly at the limit is fine
    other = create_classroom(api, name="Other")["id"]
    assert upload(api, other, pdf(60)).status_code == 201  # per classroom


# ---------------------------------------------------------------- client mistakes are never a 500

def test_client_mistakes_get_4xx_answers(app):
    setup = Setup(app)
    api = setup.teacher
    cid = setup.cid
    checks = [
        api.get("/api/catalogue/subjects?scheme=20%0022&branch=CSE"),
        api.get(f"/api/classrooms/{cid}/students?q=%00x"),
        api.patch(f"/api/classrooms/{cid}", {"semester": [3], "name": {"a": 1}}),
        api.post(f"/api/classrooms/{cid}/mentors/auto-assign", {"group_size": "abc", "only_unassigned": [1]}),
        api.post(f"/api/classrooms/{cid}/mentors", {"username": ["a"], "password": 5}),
        api.post(f"/api/classrooms/{cid}/students", {"usn": 5, "name": None}),
        api.post(f"/api/journeys/0/assign", {"student_ids": "x"}),
        api.upload(f"/api/classrooms/{cid}/students/import", "r.csv", "usn,name\n1SP23CS009,\xe9\n".encode("latin-1")),
        api.upload(f"/api/classrooms/{cid}/marks/import", "m.csv", b"usn,subject_code,cie,see\n\x00\xff,1,2,3\n"),
        api.request("POST", f"/api/classrooms/{cid}/files", data={}, content_type="multipart/form-data"),
        api.post(f"/api/classrooms/{cid}/assignments", {"title": "JSON, not a form"}),
        api.post(f"/api/classrooms/{cid}/journeys", {"title": "T", "steps": [{"title": ["x"], "kind": {}}]}),
        anonymous(app).post("/api/auth/join", {"join_code": "AB\x00CDEFG", "usn": "1SP23CS003",
                                               "password": "long-enough-1"}),
        anonymous(app).post("/api/auth/join", {"join_code": ["x"], "usn": 5, "password": 7}),
        anonymous(app).post("/api/auth/login", {"username": "teacher1\x00", "password": "x"}),
    ]
    # Control characters are dropped from query values (PostgreSQL refuses NUL bytes).
    assert [response.status_code for response in checks[:2]] == [200, 200]
    for response in checks[2:]:
        assert 400 <= response.status_code < 500, (response.status_code, response.get_json())
    assert checks[-3].status_code == 404 and checks[-1].status_code == 401


# ---------------------------------------------------------------- schema version 4 -> 5 in place

def test_version_4_database_is_upgraded_in_place(make_app):
    from sqlalchemy import inspect, text

    app = make_app()
    setup = Setup(app)
    engine = app.extensions["db"]
    # Turn the fresh schema back into what version 4 created.
    with database.write(engine) as connection:
        connection.execute(text("ALTER TABLE students DROP COLUMN rejoin_code_hash"))
        if connection.dialect.name == "postgresql":
            connection.execute(text("ALTER TABLE marks ALTER COLUMN result TYPE VARCHAR(4)"))
        database._set_meta(connection, "schema_version", "4")
    assert "rejoin_code_hash" not in {column["name"] for column in inspect(engine).get_columns("students")}

    database.init_db(engine)
    assert "rejoin_code_hash" in {column["name"] for column in inspect(engine).get_columns("students")}
    assert database.get_meta(engine, "schema_version") == str(database.SCHEMA_VERSION)
    # The data is still there and the new rules work on it.
    assert len(students_by_usn(setup.teacher, setup.cid)) == 6
    body = import_marks(setup.teacher, setup.cid, ["1SP23CS006,BCS301,30,"]).get_json()
    assert body["errors"] == []  # "pending" fits the widened result column
    reset = setup.teacher.post(f"/api/students/{setup.sid('1SP23CS001')}/reset-access")
    assert reset.status_code == 200 and reset.get_json()["rejoin_code"]
