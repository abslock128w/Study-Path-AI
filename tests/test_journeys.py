"""Journeys, the student's step-by-step walk, assignments and files."""

import io
import zipfile

import pytest

from tests.classroom_helpers import STAFF_PASSWORD, Setup, anonymous, create_classroom, join, make_user, signed_in

pytestmark = pytest.mark.usefixtures("fast_hashing")

STEPS = [
    {"title": "Read chapter 1", "kind": "read", "resource_url": "https://example.edu/ch1", "resource_label": "Ch 1"},
    {"title": "Watch the lecture", "kind": "watch", "description": "Line one\nLine two"},
    {"title": "Solve a paper", "kind": "paper"},
]


def office_file(folder):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr(f"{folder}document.xml", "<x/>")
    return buffer.getvalue()


def new_journey(api, cid, **body):
    response = api.post(f"/api/classrooms/{cid}/journeys", {"title": "Calculus rescue", "area": "mathematics",
                                                            "steps": STEPS, **body})
    assert response.status_code == 201, response.get_json()
    return response.get_json()["journey"]


# ---------------------------------------------------------------- staff: journeys

def test_create_journey_with_steps_and_from_template(app):
    setup = Setup(app)
    journey = new_journey(setup.teacher, setup.cid)
    assert journey["source"] == "staff" and journey["created_by"] == "teacher1" and journey["mine"] is True
    assert [step["position"] for step in journey["steps"]] == [1, 2, 3]
    assert journey["steps"][0]["resource_url"] == "https://example.edu/ch1"
    assert journey["steps"][1]["description"] == "Line one\nLine two"
    assert journey["assignments"] == []

    from_template = setup.teacher.post(f"/api/classrooms/{setup.cid}/journeys", {"template": "programming"})
    body = from_template.get_json()["journey"]
    assert body["title"] == "Rebuild your programming" and body["area"] == "programming"
    assert len(body["steps"]) == 9

    listed = setup.teacher.get(f"/api/classrooms/{setup.cid}/journeys").get_json()["journeys"]
    assert [(item["title"], item["steps"], item["assigned"], item["mine"]) for item in listed] == [
        ("Calculus rescue", 3, 0, True), ("Rebuild your programming", 9, 0, True)]


@pytest.mark.parametrize("body,field", [
    ({"title": ""}, "title"),
    ({"title": "x" * 161}, "title"),
    ({"area": "cooking"}, "area"),
    ({"template": "cooking"}, "template"),
    ({"description": "x" * 2001}, "description"),
])
def test_create_journey_validation(app, body, field):
    setup = Setup(app)
    response = setup.teacher.post(f"/api/classrooms/{setup.cid}/journeys", {"title": "Ok", **body})
    assert response.status_code == 400 and field in response.get_json()["fields"]


@pytest.mark.parametrize("step,field", [
    ({"title": "x", "kind": "dance"}, "kind"),
    ({"title": "", "kind": "read"}, "title"),
    ({"title": "x", "kind": "read", "resource_url": "javascript:alert(1)"}, "resource_url"),
    ({"title": "x", "kind": "read", "resource_url": "ftp://example.edu/x"}, "resource_url"),
    ({"title": "x", "kind": "read", "resource_url": "https://example.edu/" + "a" * 490}, "resource_url"),
    ({"title": "x", "kind": "read", "resource_label": "x" * 121}, "resource_label"),
    ({"title": "x", "kind": "read", "file_id": "1"}, "file_id"),
])
def test_step_validation(app, step, field):
    setup = Setup(app)
    response = setup.teacher.post(f"/api/classrooms/{setup.cid}/journeys", {"title": "T", "steps": [step]})
    assert response.status_code == 400
    assert f"steps[1].{field}" in response.get_json()["fields"]


def test_step_count_limits_and_foreign_files(app):
    setup = Setup(app)
    journey = new_journey(setup.teacher, setup.cid)
    url = f"/api/journeys/{journey['id']}/steps"
    assert setup.teacher.put(url, {"steps": []}).status_code == 400
    assert setup.teacher.put(url, {"steps": [{"title": "s", "kind": "read"}] * 31}).status_code == 400
    # A file of another classroom cannot be attached.
    other = create_classroom(setup.teacher, name="Other")
    foreign = setup.teacher.upload(f"/api/classrooms/{other['id']}/files", "a.pdf", b"%PDF-1.4").get_json()["file"]
    response = setup.teacher.put(url, {"steps": [{"title": "s", "kind": "read", "file_id": foreign["id"]}]})
    assert response.status_code == 400


def test_replace_steps_keeps_progress_of_kept_steps(app):
    setup = Setup(app)
    journey = new_journey(setup.teacher, setup.cid)
    setup.teacher.post(f"/api/journeys/{journey['id']}/assign", {"student_ids": [setup.sid("1SP23CS001")]})
    first, second, third = (step["id"] for step in journey["steps"])
    assert setup.student1.post(f"/api/me/steps/{first}/complete").status_code == 200

    response = setup.teacher.put(f"/api/journeys/{journey['id']}/steps", {"steps": [
        {"id": third, "title": "Solve a paper (moved first)", "kind": "paper"},
        {"id": first, "title": "Read chapter 1", "kind": "read"},
        {"title": "A brand new step", "kind": "quiz"},
    ]})
    steps = response.get_json()["journey"]["steps"]
    assert [step["title"] for step in steps] == ["Solve a paper (moved first)", "Read chapter 1", "A brand new step"]
    assert steps[0]["id"] == third and steps[1]["id"] == first and steps[2]["id"] not in (first, second, third)
    mine = next(item for item in setup.student1.get("/api/me/journeys").get_json()["journeys"]
                if item["id"] == journey["id"])
    assert [step["status"] for step in mine["steps"]] == ["current", "done", "locked"]
    assert mine["done"] == 1 and mine["total"] == 3
    assert setup.teacher.put(f"/api/journeys/{journey['id']}/steps",
                             {"steps": [{"id": 99999, "title": "x", "kind": "read"}]}).status_code == 400


def test_patch_and_delete_journey(app):
    setup = Setup(app)
    journey = new_journey(setup.teacher, setup.cid)
    response = setup.teacher.patch(f"/api/journeys/{journey['id']}", {"title": "New title", "description": "D"})
    assert response.get_json()["journey"]["title"] == "New title"
    assert setup.teacher.patch(f"/api/journeys/{journey['id']}", {"area": "cooking"}).status_code == 400
    assert setup.teacher.delete(f"/api/journeys/{journey['id']}").get_json() == {"ok": True}
    assert setup.teacher.get(f"/api/journeys/{journey['id']}").status_code == 404


def test_assign_modes(app):
    setup = Setup(app)
    journey = new_journey(setup.teacher, setup.cid)
    url = f"/api/journeys/{journey['id']}/assign"
    assert setup.teacher.post(url, {}).status_code == 400
    weak = setup.teacher.post(url, {"weak_area": "mathematics"}).get_json()
    assert weak == {"assigned": 1, "already": 0}  # only 1SP23CS001 is weak in mathematics
    listed = setup.teacher.post(url, {"student_ids": [setup.sid("1SP23CS001"), setup.sid("1SP23CS002")]}).get_json()
    assert listed == {"assigned": 1, "already": 1}
    everyone = setup.teacher.post(url, {"everyone": True}).get_json()
    assert everyone == {"assigned": 4, "already": 2}
    detail = setup.teacher.get(f"/api/journeys/{journey['id']}").get_json()["journey"]
    assert len(detail["assignments"]) == 6 and detail["assignments"][0]["total"] == 3
    assert setup.teacher.post(url, {"student_ids": [999999]}).status_code == 404

    unassign = f"/api/journeys/{journey['id']}/assign/{setup.sid('1SP23CS002')}"
    assert setup.teacher.delete(unassign).get_json() == {"ok": True}
    assert setup.teacher.delete(unassign).status_code == 404


def test_mentor_journey_rules(app):
    setup = Setup(app)
    teacher_journey = new_journey(setup.teacher, setup.cid)
    mine = new_journey(setup.mentor1_api, setup.cid, title="Mentor plan")
    assert mine["mine"] is True and mine["created_by"] == "Prof. Meera N"

    # Mentors see every journey of the classroom but edit only their own.
    listed = setup.mentor1_api.get(f"/api/classrooms/{setup.cid}/journeys").get_json()["journeys"]
    assert {item["title"]: item["mine"] for item in listed} == {"Calculus rescue": False, "Mentor plan": True}
    assert setup.mentor1_api.patch(f"/api/journeys/{teacher_journey['id']}", {"title": "x"}).status_code == 403
    assert setup.mentor1_api.put(f"/api/journeys/{teacher_journey['id']}/steps", {"steps": STEPS}).status_code == 403
    assert setup.mentor1_api.delete(f"/api/journeys/{teacher_journey['id']}").status_code == 403
    assert setup.mentor1_api.patch(f"/api/journeys/{mine['id']}", {"title": "Renamed"}).status_code == 200
    # The class teacher edits every journey, mentors' included.
    assert setup.teacher.patch(f"/api/journeys/{mine['id']}", {"title": "Teacher edit"}).status_code == 200

    # Assigning: only own mentees (1SP23CS001-003), with any journey of the classroom.
    url = f"/api/journeys/{teacher_journey['id']}/assign"
    assert setup.mentor1_api.post(url, {"student_ids": [setup.sid("1SP23CS004")]}).status_code == 404
    assert setup.mentor1_api.post(url, {"everyone": True}).get_json() == {"assigned": 3, "already": 0}
    setup.teacher.post(url, {"student_ids": [setup.sid("1SP23CS004")]})
    other = f"/api/journeys/{teacher_journey['id']}/assign/{setup.sid('1SP23CS004')}"
    assert setup.mentor1_api.delete(other).status_code == 404
    detail = setup.mentor1_api.get(f"/api/journeys/{teacher_journey['id']}").get_json()["journey"]
    assert [item["usn"] for item in detail["assignments"]] == ["1SP23CS001", "1SP23CS002", "1SP23CS003"]
    counts = setup.mentor1_api.get(f"/api/classrooms/{setup.cid}/journeys").get_json()["journeys"]
    assert next(item for item in counts if item["id"] == teacher_journey["id"])["assigned"] == 3


def test_auto_journey_is_editable_by_the_class_teacher(app):
    setup = Setup(app)
    auto = setup.student1.get("/api/me/journeys").get_json()["journeys"][0]
    assert auto["source"] == "auto" and auto["assigned_by"] == "StudyPath"
    listed = setup.teacher.get(f"/api/classrooms/{setup.cid}/journeys").get_json()["journeys"]
    assert listed[0]["source"] == "auto" and listed[0]["created_by"] == "StudyPath"
    assert setup.teacher.patch(f"/api/journeys/{auto['id']}", {"title": "Maths, step by step"}).status_code == 200
    assert setup.teacher.patch(f"/api/journeys/{auto['id']}", {"area": "programming"}).status_code == 400
    assert setup.mentor1_api.patch(f"/api/journeys/{auto['id']}", {"title": "x"}).status_code == 403


# ---------------------------------------------------------------- student: journeys

def test_student_gets_auto_journeys_for_weak_areas_once(app):
    setup = Setup(app)
    journeys = setup.student1.get("/api/me/journeys").get_json()["journeys"]
    assert [(item["area"], item["source"], item["total"]) for item in journeys] == [("mathematics", "auto", 3)]
    assert setup.student1.get("/api/me/journeys").get_json()["journeys"] == journeys  # no duplicates
    # Student 4 is weak in programming: the built-in programming journey (9 steps, no file template).
    four = setup.student4.get("/api/me/journeys").get_json()["journeys"]
    assert [(item["area"], item["total"]) for item in four] == [("programming", 9)]
    # A second mathematics-weak student shares the classroom's one auto journey.
    setup.teacher.post(f"/api/classrooms/{setup.cid}/marks/import", data={"file": (io.BytesIO(
        b"usn,subject_code,cie,see\n1SP23CS005,BMATS101,20,5\n"), "m.csv")}, content_type="multipart/form-data")
    student5 = anonymous(app)
    join(student5, setup.classroom["join_code"], "1SP23CS005")
    assert student5.get("/api/me/journeys").get_json()["journeys"][0]["id"] == journeys[0]["id"]


def test_no_auto_journey_when_a_staff_journey_covers_the_area(app):
    setup = Setup(app)
    journey = new_journey(setup.teacher, setup.cid)
    setup.teacher.post(f"/api/journeys/{journey['id']}/assign", {"weak_area": "mathematics"})
    journeys = setup.student1.get("/api/me/journeys").get_json()["journeys"]
    assert [(item["id"], item["assigned_by"]) for item in journeys] == [(journey["id"], "teacher1")]


def test_walking_a_journey(app):
    setup = Setup(app)
    journey = setup.student1.get("/api/me/journeys").get_json()["journeys"][0]
    first, second, third = (step["id"] for step in journey["steps"])
    assert [step["status"] for step in journey["steps"]] == ["current", "locked", "locked"]

    assert setup.student1.post(f"/api/me/steps/{second}/open").status_code == 409
    assert setup.student1.post(f"/api/me/steps/{first}/open").get_json() == {"ok": True}
    locked = setup.student1.post(f"/api/me/steps/{third}/complete")
    assert locked.status_code == 409 and locked.get_json()["code"] == "step_locked"
    done = setup.student1.post(f"/api/me/steps/{first}/complete").get_json()["journey"]
    assert [step["status"] for step in done["steps"]] == ["done", "current", "locked"]
    assert done["steps"][0]["opened_at"].endswith("Z") and done["steps"][0]["completed_at"].endswith("Z")
    assert done["done"] == 1
    assert setup.student1.post(f"/api/me/steps/{first}/complete").status_code == 409  # already done
    assert setup.student1.post(f"/api/me/steps/{first}/open").status_code == 200  # re-open a done step

    # Other students cannot touch it; unknown steps are 404.
    assert setup.student4.post(f"/api/me/steps/{second}/complete").status_code == 404
    assert setup.student1.post("/api/me/steps/999999/complete").status_code == 404

    # Staff see the student's progress.
    seen = setup.mentor1_api.get(f"/api/students/{setup.sid('1SP23CS001')}/journeys").get_json()["journeys"]
    assert seen[0]["done"] == 1
    roster = setup.teacher.get(f"/api/classrooms/{setup.cid}/students").get_json()["students"]
    assert roster[0]["journeys"] == {"assigned": 1, "steps_done": 1, "steps_total": 3}
    assert setup.mentor2_api.get(f"/api/students/{setup.sid('1SP23CS001')}/journeys").status_code == 404


# ---------------------------------------------------------------- assignments

def post_assignment(api, cid, **fields):
    data = {"title": "Unit 2 sheet", "audience": "class", **fields}
    upload = data.pop("file", None)
    if upload:
        data["file"] = (io.BytesIO(upload[1]), upload[0])
    return api.request("POST", f"/api/classrooms/{cid}/assignments", data=data, content_type="multipart/form-data")


def test_class_assignment_with_file(app):
    setup = Setup(app)
    response = post_assignment(setup.teacher, setup.cid, description="Do 1-10", subject_code="bcs602",
                               link="https://example.edu/u2", due_date="2026-12-20",
                               file=("unit2.pdf", b"%PDF-1.7 sheet"))
    assert response.status_code == 201, response.get_json()
    item = response.get_json()["assignment"]
    assert item["subject"] == {"code": "BCS602", "title": "Machine Learning"}
    assert item["file"]["name"] == "unit2.pdf" and item["file"]["url"] == f"/api/files/{item['file']['id']}"
    assert item["due_date"] == "2026-12-20" and item["audience"] == "class"
    assert item["done_count"] == 0 and item["target_count"] == 6 and item["created_by"] == "teacher1"

    mine = setup.student1.get("/api/me/assignments").get_json()["assignments"]
    assert [(entry["id"], entry["done"]) for entry in mine] == [(item["id"], False)]
    assert "done_count" not in mine[0]
    done = setup.student1.post(f"/api/me/assignments/{item['id']}/done", {"done": True}).get_json()["assignment"]
    assert done["done"] is True
    setup.student1.post(f"/api/me/assignments/{item['id']}/done", {"done": True})  # idempotent
    listed = setup.teacher.get(f"/api/classrooms/{setup.cid}/assignments").get_json()["assignments"]
    assert listed[0]["done_count"] == 1
    assert setup.student1.post(f"/api/me/assignments/{item['id']}/done", {"done": "yes"}).status_code == 400
    undone = setup.student1.post(f"/api/me/assignments/{item['id']}/done", {"done": False}).get_json()
    assert undone["assignment"]["done"] is False

    # The student may download the attached file.
    download = setup.student1.get(item["file"]["url"])
    assert download.status_code == 200 and download.data == b"%PDF-1.7 sheet"


@pytest.mark.parametrize("fields,field", [
    ({"title": ""}, "title"),
    ({"link": "javascript:alert(1)"}, "link"),
    ({"due_date": "20-12-2026"}, "due_date"),
    ({"due_date": "2026-02-30"}, "due_date"),
    ({"audience": "world"}, "audience"),
    ({"subject_code": "BIS302"}, "subject_code"),  # an ISE subject, not this classroom's
])
def test_assignment_validation(app, fields, field):
    setup = Setup(app)
    response = post_assignment(setup.teacher, setup.cid, **fields)
    assert response.status_code == 400 and field in response.get_json()["fields"]


def test_mentee_and_student_audiences(app):
    setup = Setup(app)
    assert post_assignment(setup.mentor1_api, setup.cid, audience="class").status_code == 403
    mentees = post_assignment(setup.mentor1_api, setup.cid, audience="mentees").get_json()["assignment"]
    assert mentees["target_count"] == 3
    chosen = post_assignment(setup.teacher, setup.cid, audience="students",
                             student_ids=f"{setup.sid('1SP23CS004')}").get_json()["assignment"]
    assert chosen["target_count"] == 1
    group = post_assignment(setup.teacher, setup.cid, audience="mentees",
                            mentor_id=str(setup.mentor2["id"])).get_json()["assignment"]
    assert group["target_count"] == 3
    assert post_assignment(setup.mentor1_api, setup.cid, audience="students",
                           student_ids=str(setup.sid("1SP23CS004"))).status_code == 404
    assert post_assignment(setup.teacher, setup.cid, audience="students").status_code == 400

    student1 = {item["id"] for item in setup.student1.get("/api/me/assignments").get_json()["assignments"]}
    student4 = {item["id"] for item in setup.student4.get("/api/me/assignments").get_json()["assignments"]}
    assert student1 == {mentees["id"]} and student4 == {chosen["id"], group["id"]}
    assert setup.student1.post(f"/api/me/assignments/{chosen['id']}/done", {"done": True}).status_code == 404

    # Mentor 1 sees their own and class-wide ones, not mentor 2's group.
    seen = {item["id"] for item in setup.mentor1_api.get(f"/api/classrooms/{setup.cid}/assignments").get_json()
            ["assignments"]}
    assert seen == {mentees["id"]}
    assert setup.mentor1_api.patch(f"/api/assignments/{group['id']}", {"title": "x"}).status_code == 404


def test_patch_and_delete_assignment(app):
    setup = Setup(app)
    item = post_assignment(setup.teacher, setup.cid, file=("a.pdf", b"%PDF-1.4")).get_json()["assignment"]
    response = setup.teacher.patch(f"/api/assignments/{item['id']}",
                                   {"title": "New", "link": "", "due_date": "2027-01-05"})
    body = response.get_json()["assignment"]
    assert body["title"] == "New" and body["link"] is None and body["due_date"] == "2027-01-05"
    assert setup.teacher.patch(f"/api/assignments/{item['id']}", {"link": "file:///etc"}).status_code == 400
    mentor_item = post_assignment(setup.mentor1_api, setup.cid, audience="mentees").get_json()["assignment"]
    assert setup.mentor2_api.patch(f"/api/assignments/{mentor_item['id']}", {"title": "x"}).status_code == 404
    assert setup.mentor1_api.delete(f"/api/assignments/{item['id']}").status_code == 403  # visible, not theirs
    assert setup.teacher.delete(f"/api/assignments/{item['id']}").get_json() == {"ok": True}
    assert setup.teacher.get(item["file"]["url"]).status_code == 404  # its file went with it


# ---------------------------------------------------------------- files

@pytest.mark.parametrize("name,data,mimetype", [
    ("notes.pdf", b"%PDF-1.4 x", "application/pdf"),
    ("chart.png", b"\x89PNG\r\n\x1a\n rest", "image/png"),
    ("photo.JPG", b"\xff\xd8\xff\xe0 rest", "image/jpeg"),
    ("sheet.docx", None, "application/octet-stream"),
    ("slides.pptx", None, "application/octet-stream"),
    ("marks.xlsx", None, "application/octet-stream"),
    ("readme.txt", "plain text ✓".encode(), "application/octet-stream"),
    ("list.csv", b"a,b\n1,2\n", "application/octet-stream"),
])
def test_allowed_files_round_trip(app, name, data, mimetype):
    setup = Setup(app)
    if data is None:
        data = office_file({"docx": "word/", "pptx": "ppt/", "xlsx": "xl/"}[name.rsplit(".", 1)[1]])
    response = setup.teacher.upload(f"/api/classrooms/{setup.cid}/files", name, data)
    assert response.status_code == 201, response.get_json()
    stored = response.get_json()["file"]
    download = setup.teacher.get(stored["url"])
    assert download.status_code == 200 and download.data == data
    assert download.mimetype == mimetype
    assert download.headers["X-Content-Type-Options"] == "nosniff"
    assert download.headers["Content-Disposition"].startswith("attachment;")
    assert "filename*=UTF-8''" in download.headers["Content-Disposition"]
    assert download.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("name,data,code", [
    ("evil.html", b"<script>", "unsupported_file_type"),
    ("evil.svg", b"<svg/>", "unsupported_file_type"),
    ("noext", b"%PDF-1.4", "unsupported_file_type"),
    ("fake.pdf", b"<html>not a pdf", "file_content_mismatch"),
    ("fake.png", b"%PDF-1.4", "file_content_mismatch"),
    ("fake.docx", b"PK\x03\x04 broken zip", "file_content_mismatch"),
    ("wrong.docx", office_file("xl/"), "file_content_mismatch"),
    ("binary.txt", b"a\x00b", "file_content_mismatch"),
    ("empty.pdf", b"", "empty_file"),
])
def test_rejected_files(app, name, data, code):
    setup = Setup(app)
    response = setup.teacher.upload(f"/api/classrooms/{setup.cid}/files", name, data)
    assert response.status_code in (400, 415) and response.get_json()["code"] == code


def test_file_size_limits(make_app):
    app = make_app(FILE_MAX_BYTES=1000)
    setup = Setup(app)
    response = setup.teacher.upload(f"/api/classrooms/{setup.cid}/files", "big.pdf", b"%PDF-" + b"x" * 1000)
    assert response.status_code == 413 and response.get_json()["code"] == "file_too_large"
    assert app.config["MAX_CONTENT_LENGTH"] == 4_500_000  # below Vercel's 4.5 MB request limit


def test_file_name_is_sanitised_in_the_download(app):
    setup = Setup(app)
    name = "../../etc/Ünit 2 ‮notes\"; x=.pdf"
    name = name.replace('"', "")  # the test client cannot send a quote in a file name
    stored = setup.teacher.upload(f"/api/classrooms/{setup.cid}/files", name, b"%PDF-1.4").get_json()["file"]
    assert stored["name"] == "Ünit 2 notes; x=.pdf"  # no path, no bidi override
    header = setup.teacher.get(stored["url"]).headers["Content-Disposition"]
    assert header == ('attachment; filename="_nit_2_notes__x_.pdf"; '
                      "filename*=UTF-8''%C3%9Cnit%202%20notes%3B%20x%3D.pdf")
    from backend.journeys import clean_file_name, content_disposition

    assert clean_file_name('a"b\r\n.pdf') == 'a"b.pdf'
    assert 'filename="a_b.pdf"' in content_disposition('a"b.pdf')  # quotes never reach the header
    long_name = clean_file_name("x" * 300 + ".pdf")
    assert len(long_name) == 120 and long_name.endswith(".pdf")


def test_file_access_rules(app):
    setup = Setup(app)
    stored = setup.teacher.upload(f"/api/classrooms/{setup.cid}/files", "sheet.pdf", b"%PDF-1.4").get_json()["file"]
    journey = new_journey(setup.teacher, setup.cid, steps=[{"title": "Read", "kind": "read", "file_id": stored["id"]}])
    assert journey["steps"][0]["file"] == {"id": stored["id"], "name": "sheet.pdf", "size": 8, "url": stored["url"]}

    # Staff of the classroom: yes. Students: only once the journey is assigned to them.
    assert setup.mentor2_api.get(stored["url"]).status_code == 200
    assert setup.student1.get(stored["url"]).status_code == 404
    setup.teacher.post(f"/api/journeys/{journey['id']}/assign", {"student_ids": [setup.sid("1SP23CS001")]})
    assert setup.student1.get(stored["url"]).status_code == 200
    assert setup.student4.get(stored["url"]).status_code == 404
    assert anonymous(app).get(stored["url"]).status_code == 401

    make_user(app, "outsider", "teacher")
    assert signed_in(app, "outsider", STAFF_PASSWORD).get(stored["url"]).status_code == 404
    assert setup.teacher.get("/api/files/999999").status_code == 404
    # Mentors may upload too; students may not.
    assert setup.mentor1_api.upload(f"/api/classrooms/{setup.cid}/files", "m.pdf", b"%PDF-1.4").status_code == 201
    assert setup.student1.upload(f"/api/classrooms/{setup.cid}/files", "s.pdf", b"%PDF-1.4").status_code == 403


def test_auto_journeys_cover_only_the_three_weakest_areas(app):
    """A student who is weak in many areas gets three built-in journeys, weakest first."""
    setup = Setup(app)
    subjects = setup.teacher.get(
        f"/api/catalogue/subjects?scheme={setup.classroom['scheme']}&branch={setup.classroom['branch']}"
    ).get_json()["subjects"]
    lines, areas_seen = ["usn,subject_code,cie,see"], []
    for subject in subjects:
        fresh = [area for area in subject["areas"] if area not in areas_seen]
        if not fresh or not subject["see_max"]:
            continue
        areas_seen.extend(subject["areas"])
        lines.append(f"1SP23CS006,{subject['code']},{len(areas_seen)},0")  # all fail, each a bit differently
    assert len(set(areas_seen)) >= 4, "the test catalogue needs at least four areas"
    report = setup.teacher.post(
        f"/api/classrooms/{setup.cid}/marks/import",
        data={"file": (io.BytesIO("\n".join(lines).encode()), "m.csv")}, content_type="multipart/form-data",
    ).get_json()
    assert report["imported"] == len(lines) - 1, report
    student = anonymous(app)
    join(student, setup.classroom["join_code"], "1SP23CS006")
    body = student.get("/api/me").get_json()
    profile = body.get("profile", body)
    weak = [area["area"] for area in profile["areas"] if area["level"] == "weak"]
    assert len(weak) >= 4
    journeys = student.get("/api/me/journeys").get_json()["journeys"]
    assert sorted(item["area"] for item in journeys) == sorted(weak[:3])
    assert all(item["source"] == "auto" for item in journeys)
