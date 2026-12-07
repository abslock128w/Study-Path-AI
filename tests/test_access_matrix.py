"""Who may call what: every classroom endpoint against every kind of caller.

Kinds of endpoint:
  teacher_role  - any teacher/admin (create a classroom)
  class_teacher - only the classroom's class teacher (a mentor of it gets 403, others 404)
  staff         - class teacher or any mentor of the classroom
  mentee        - class teacher, or the mentor of THAT student (other mentors 404)
  student       - only students, about themselves
  signed_in     - anyone signed in
"""

import io

import pytest

from tests.classroom_helpers import STAFF_PASSWORD, Setup, anonymous, make_user, signed_in

pytestmark = pytest.mark.usefixtures("fast_hashing")

JSON = "json"
CSV = "csv"
FORM = "form"

ENDPOINTS = [
    # method, path, body kind, body, endpoint kind
    ("GET", "/api/catalogue/schemes", None, None, "signed_in"),
    ("GET", "/api/catalogue/branches", None, None, "signed_in"),
    ("GET", "/api/catalogue/subjects?scheme=2022&branch=CSE", None, None, "signed_in"),
    ("GET", "/api/journey-templates", None, None, "staff_role"),
    ("GET", "/api/classrooms", None, None, "staff_role"),
    ("POST", "/api/classrooms", JSON, {"name": "N", "branch": "CSE", "scheme": "2022", "semester": 3}, "teacher_role"),
    ("GET", "/api/classrooms/{cid}", None, None, "staff"),
    ("PATCH", "/api/classrooms/{cid}", JSON, {"name": "Renamed"}, "class_teacher"),
    ("POST", "/api/classrooms/{cid}/join-code", None, None, "class_teacher"),
    ("DELETE", "/api/classrooms/{cid}", None, None, "class_teacher"),
    ("GET", "/api/classrooms/{cid}/students", None, None, "staff"),
    ("POST", "/api/classrooms/{cid}/students", JSON, {"usn": "1SP23CS050", "name": "New"}, "class_teacher"),
    ("POST", "/api/classrooms/{cid}/students/import", CSV, "usn,name\n1SP23CS051,New\n", "class_teacher"),
    ("GET", "/api/students/{sid}", None, None, "mentee"),
    ("GET", "/api/students/{sid}/journeys", None, None, "mentee"),
    ("PATCH", "/api/students/{sid}", JSON, {"name": "Renamed"}, "class_teacher_student"),
    ("DELETE", "/api/students/{sid}", None, None, "class_teacher_student"),
    ("POST", "/api/students/{sid}/reset-access", None, None, "class_teacher_student"),
    ("GET", "/api/classrooms/{cid}/mentors", None, None, "staff"),
    ("POST", "/api/classrooms/{cid}/mentors", JSON, {"username": "newmentor"}, "class_teacher"),
    ("DELETE", "/api/classrooms/{cid}/mentors/{mid}", None, None, "class_teacher"),
    ("POST", "/api/classrooms/{cid}/mentors/auto-assign", JSON, {}, "class_teacher"),
    ("GET", "/api/classrooms/{cid}/marks/template?semester=1", None, None, "class_teacher"),
    ("POST", "/api/classrooms/{cid}/marks/import", CSV, "usn,subject_code,cie,see\n1SP23CS001,BCS301,30,30\n",
     "class_teacher"),
    ("GET", "/api/classrooms/{cid}/marks?semester=1", None, None, "staff"),
    ("GET", "/api/classrooms/{cid}/journeys", None, None, "staff"),
    ("POST", "/api/classrooms/{cid}/journeys", JSON, {"template": "mathematics"}, "staff"),
    ("GET", "/api/journeys/{jid}", None, None, "staff"),
    ("PATCH", "/api/journeys/{jid}", JSON, {"title": "T"}, "journey_editor"),
    ("PUT", "/api/journeys/{jid}/steps", JSON, {"steps": [{"title": "S", "kind": "read"}]}, "journey_editor"),
    ("DELETE", "/api/journeys/{jid}", None, None, "journey_editor"),
    ("POST", "/api/journeys/{jid}/assign", JSON, {"student_ids": ["{sid}"]}, "mentee"),
    ("DELETE", "/api/journeys/{jid}/assign/{sid}", None, None, "mentee"),
    ("GET", "/api/classrooms/{cid}/assignments", None, None, "staff"),
    ("POST", "/api/classrooms/{cid}/assignments", FORM, {"title": "A", "audience": "students",
                                                         "student_ids": "{sid}"}, "mentee"),
    ("PATCH", "/api/assignments/{aid}", JSON, {"title": "T"}, "assignment_editor"),
    ("DELETE", "/api/assignments/{aid}", None, None, "assignment_editor"),
    ("POST", "/api/classrooms/{cid}/files", "file", ("a.pdf", b"%PDF-1.4"), "staff"),
    ("GET", "/api/files/{fid}", None, None, "file"),
    ("GET", "/api/me", None, None, "student"),
    ("GET", "/api/me/journeys", None, None, "student"),
    ("POST", "/api/me/steps/{stepid}/open", None, None, "student"),
    ("POST", "/api/me/steps/{stepid}/complete", None, None, "student"),
    ("GET", "/api/me/assignments", None, None, "student"),
    ("POST", "/api/me/assignments/{aid}/done", JSON, {"done": True}, "student"),
    ("POST", "/api/auth/password", JSON, {"current_password": "x", "new_password": "y" * 12}, "signed_in_unsafe"),
]
IDS = [f"{method} {path}" for method, path, *_ in ENDPOINTS]


class World:
    """Setup() plus a journey, an assignment and a file, all owned by the class teacher."""

    def __init__(self, app):
        self.setup = setup = Setup(app)
        journey = setup.teacher.post(f"/api/classrooms/{setup.cid}/journeys", {
            "title": "J", "steps": [{"title": "One", "kind": "read"}, {"title": "Two", "kind": "read"}]}).get_json()
        self.journey = journey["journey"]
        setup.teacher.post(f"/api/journeys/{self.journey['id']}/assign", {"student_ids": [setup.sid("1SP23CS001")]})
        self.assignment = setup.teacher.request(
            "POST", f"/api/classrooms/{setup.cid}/assignments",
            data={"title": "Class work", "audience": "class", "file": (io.BytesIO(b"%PDF-1.4 a"), "a.pdf")},
            content_type="multipart/form-data",
        ).get_json()["assignment"]
        make_user(app, "outsider", "teacher")
        self.outsider = signed_in(app, "outsider", STAFF_PASSWORD)
        self.values = {
            "cid": setup.cid,
            "sid": setup.sid("1SP23CS001"),          # a mentee of mentor1, not of mentor2
            "mid": setup.mentor2["id"],
            "jid": self.journey["id"],
            "aid": self.assignment["id"],
            "fid": self.assignment["file"]["id"],
            "stepid": self.journey["steps"][0]["id"],
        }

    def fill(self, value):
        if isinstance(value, str):
            for key, number in self.values.items():
                value = value.replace("{" + key + "}", str(number))
            return value
        if isinstance(value, dict):
            return {key: self.fill(item) for key, item in value.items()}
        if isinstance(value, list):
            return [int(self.fill(item)) if item == "{sid}" else self.fill(item) for item in value]
        return value

    def call(self, api, method, path, kind, body, csrf=True):
        url = self.fill(path)
        if kind == JSON:
            return api.request(method, url, json=self.fill(body), csrf=csrf)
        if kind == CSV:
            return api.request(method, url, data={"file": (io.BytesIO(body.encode()), "f.csv")},
                               content_type="multipart/form-data", csrf=csrf)
        if kind == FORM:
            return api.request(method, url, data=self.fill(body), content_type="multipart/form-data", csrf=csrf)
        if kind == "file":
            return api.request(method, url, data={"file": (io.BytesIO(body[1]), body[0])},
                               content_type="multipart/form-data", csrf=csrf)
        return api.request(method, url, csrf=csrf)


@pytest.fixture
def world(app):
    return World(app)


def ok(response):
    return response.status_code < 400


# The caller that should succeed, used last because the call may change or delete things.
ALLOWED_CALLER = {
    "signed_in": "student1", "student": "student1", "file": "student1",
    "staff": "mentor1", "staff_role": "mentor1", "mentee": "mentor1",
    "class_teacher": "teacher", "class_teacher_student": "teacher", "teacher_role": "teacher",
    "journey_editor": "teacher", "assignment_editor": "teacher", "signed_in_unsafe": "teacher",
}


@pytest.mark.parametrize("method,path,kind,body,who", ENDPOINTS, ids=IDS)
def test_access(app, world, method, path, kind, body, who):
    setup = world.setup
    call = world.call

    # 1. Anonymous: 401 everywhere (the login check runs before CSRF and access).
    response = call(anonymous(app), method, path, kind, body)
    assert response.status_code == 401 and response.get_json()["code"] == "auth_required"

    # 2. Unsafe methods without the CSRF header: 403 csrf_failed.
    if method != "GET":
        api = setup.student1 if who == "student" else setup.teacher
        response = call(api, method, path, kind, body, csrf=False)
        assert response.status_code == 403 and response.get_json()["code"] == "csrf_failed"

    # 3. A student on staff endpoints: 403; staff on student endpoints: 403.
    if who == "student":
        assert call(setup.teacher, method, path, kind, body).status_code == 403
        assert call(setup.mentor1_api, method, path, kind, body).status_code == 403
    elif who not in ("signed_in", "signed_in_unsafe", "file"):
        response = call(setup.student1, method, path, kind, body)
        assert response.status_code == 403 and response.get_json()["code"] == "forbidden"
    if who == "file":
        assert ok(call(setup.student4, method, path, kind, body))  # a class-wide assignment's file

    # 4. A teacher with no part in this classroom: 404 not_found (never 403).
    response = call(world.outsider, method, path, kind, body)
    if who == "student":
        assert response.status_code == 403
    elif who not in ("signed_in", "signed_in_unsafe", "staff_role", "teacher_role"):
        assert response.status_code == 404 and response.get_json()["code"] == "not_found", response.get_json()

    # 5. Mentors: mentor1 mentors the student in the path, mentor2 does not.
    own, other = setup.mentor1_api, setup.mentor2_api
    if who in ("class_teacher", "teacher_role", "journey_editor", "assignment_editor"):
        assert call(own, method, path, kind, body).status_code == 403  # they can see it, not change it
    if who == "class_teacher_student":
        assert call(own, method, path, kind, body).status_code == 403
        assert call(other, method, path, kind, body).status_code == 404
    if who == "mentee":
        assert call(other, method, path, kind, body).status_code == 404

    # 6. The class teacher may read everything staff may read.
    if method == "GET" and who != "student":
        assert ok(call(setup.teacher, method, path, kind, body))

    # 7. Finally the allowed caller succeeds.
    caller = {"student1": setup.student1, "mentor1": own, "teacher": setup.teacher}[ALLOWED_CALLER[who]]
    response = call(caller, method, path, kind, body)
    if who == "signed_in_unsafe":
        assert response.status_code == 401  # wrong current password, but allowed to try
    else:
        assert ok(response), response.get_json()


def test_student_cannot_see_another_students_data(world, app):
    setup = world.setup
    # Student 4 has no access to student 1's journey steps, assignments or profile.
    assert setup.student4.post(f"/api/me/steps/{world.values['stepid']}/complete").status_code == 404
    assert setup.student4.get(f"/api/students/{world.values['sid']}").status_code == 403
    mine = setup.student4.get("/api/me").get_json()
    assert mine["student"]["usn"] == "1SP23CS004"
    targeted = setup.teacher.request(
        "POST", f"/api/classrooms/{setup.cid}/assignments",
        data={"title": "Just for 1", "audience": "students", "student_ids": str(world.values["sid"])},
        content_type="multipart/form-data").get_json()["assignment"]
    assert setup.student4.post(f"/api/me/assignments/{targeted['id']}/done", {"done": True}).status_code == 404
    assert targeted["id"] not in [item["id"] for item in setup.student4.get("/api/me/assignments").get_json()
                                  ["assignments"]]


def test_unknown_ids_are_404_for_the_class_teacher(world):
    api = world.setup.teacher
    for path in ("/api/classrooms/999999", "/api/students/999999", "/api/journeys/999999",
                 "/api/files/999999", "/api/classrooms/999999/students"):
        assert api.get(path).status_code == 404
    assert api.patch("/api/assignments/999999", {"title": "x"}).status_code == 404
