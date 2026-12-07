"""Helpers for the classroom tests: accounts, signed-in clients and a ready classroom."""

import io

import database
from backend import auth
from tests.conftest import TEACHER_PASSWORD, TEACHER_USER, csrf_token

STAFF_PASSWORD = "staff-password-123"
STUDENT_PASSWORD = "student-password-123"


class Api:
    """A test client that sends the CSRF header and JSON by default."""

    def __init__(self, client):
        self.client = client
        self.csrf = csrf_token(client)

    def request(self, method, url, json=None, csrf=True, **kwargs):
        headers = kwargs.pop("headers", {})
        if csrf:
            headers["X-CSRF-Token"] = self.csrf
        return self.client.open(url, method=method.upper(), json=json, headers=headers, **kwargs)

    def get(self, url, **kwargs):
        return self.request("GET", url, **kwargs)

    def post(self, url, json=None, **kwargs):
        return self.request("POST", url, json=json, **kwargs)

    def patch(self, url, json=None, **kwargs):
        return self.request("PATCH", url, json=json, **kwargs)

    def put(self, url, json=None, **kwargs):
        return self.request("PUT", url, json=json, **kwargs)

    def delete(self, url, **kwargs):
        return self.request("DELETE", url, **kwargs)

    def upload(self, url, filename, data, fields=None, **kwargs):
        form = dict(fields or {})
        form["file"] = (io.BytesIO(data), filename)
        return self.request("POST", url, data=form, content_type="multipart/form-data", **kwargs)

    def login(self, username, password):
        response = self.post("/api/auth/login", {"username": username, "password": password})
        assert response.status_code == 200, response.get_json()
        self.csrf = response.get_json()["csrf_token"]
        return response.get_json()["user"]


def anonymous(app):
    return Api(app.test_client())


def signed_in(app, username, password):
    api = Api(app.test_client())
    api.login(username, password)
    return api


def make_user(app, username, role, password=STAFF_PASSWORD, name=None):
    return database.create_user(app.extensions["db"], username, auth.hash_password(password), role, name)


def teacher(app):
    return signed_in(app, TEACHER_USER, TEACHER_PASSWORD)


def csv_bytes(*lines):
    return ("\n".join(lines) + "\n").encode("utf-8")


ROSTER = [
    ("1SP23CS001", "Asha Rao"),
    ("1SP23CS002", "Bharath Kumar"),
    ("1SP23CS003", "Chitra Nair"),
    ("1SP23CS004", "Deepak Shetty"),
    ("1SP23CS005", "Esha Patil"),
    ("1SP23CS006", "Farhan Ali"),
]


def create_classroom(api, name="CSE 6A", branch="CSE", scheme="2022", semester=6, section="A"):
    response = api.post("/api/classrooms", {
        "name": name, "branch": branch, "scheme": scheme, "semester": semester, "section": section,
    })
    assert response.status_code == 201, response.get_json()
    return response.get_json()["classroom"]


def import_roster(api, classroom_id, rows=ROSTER, mentor_column=None):
    header = "usn,name" + (",mentor" if mentor_column else "")
    lines = [header] + [
        f"{usn},{name}" + (f",{mentor_column.get(usn, '')}" if mentor_column else "") for usn, name in rows
    ]
    response = api.upload(f"/api/classrooms/{classroom_id}/students/import", "roster.csv", csv_bytes(*lines))
    assert response.status_code == 200, response.get_json()
    return response.get_json()


def students_by_usn(api, classroom_id):
    response = api.get(f"/api/classrooms/{classroom_id}/students")
    assert response.status_code == 200, response.get_json()
    return {item["usn"]: item for item in response.get_json()["students"]}


def import_marks(api, classroom_id, lines):
    return api.upload(f"/api/classrooms/{classroom_id}/marks/import", "marks.csv",
                      csv_bytes("usn,subject_code,cie,see", *lines))


def add_mentor(api, classroom_id, username, name=None, password=STAFF_PASSWORD):
    body = {"username": username, "password": password}
    if name:
        body["name"] = name
    response = api.post(f"/api/classrooms/{classroom_id}/mentors", body)
    assert response.status_code in (200, 201), response.get_json()
    return response.get_json()["mentor"]


def join(api, join_code, usn, password=STUDENT_PASSWORD, name=None):
    body = {"join_code": join_code, "usn": usn, "password": password}
    if name:
        body["name"] = name
    response = api.post("/api/auth/join", body)
    if response.status_code == 200:
        api.csrf = response.get_json()["csrf_token"]
    return response


class Setup:
    """A classroom with six students, two mentors (3 mentees each), marks and two joined students.

    1SP23CS001 is weak in mathematics (fails BMATS101), 1SP23CS002 is strong,
    1SP23CS004 (mentee of mentor2) is weak in programming.
    """

    def __init__(self, app):
        self.app = app
        self.teacher = teacher(app)
        self.classroom = create_classroom(self.teacher)
        self.cid = self.classroom["id"]
        import_roster(self.teacher, self.cid)
        self.mentor1 = add_mentor(self.teacher, self.cid, "mentor1", "Prof. Meera N")
        self.mentor2 = add_mentor(self.teacher, self.cid, "mentor2", "Prof. Ravi K")
        result = self.teacher.post(f"/api/classrooms/{self.cid}/mentors/auto-assign", {"group_size": 3})
        assert result.status_code == 200, result.get_json()
        self.students = students_by_usn(self.teacher, self.cid)
        response = import_marks(self.teacher, self.cid, [
            "1SP23CS001,BMATS101,21,10",
            "1SP23CS001,BMATS201,22,20",
            "1SP23CS001,BPOPS103,40,35",
            "1SP23CS001,BCS304,38,30",
            "1SP23CS002,BMATS101,45,45",
            "1SP23CS002,BPOPS103,44,46",
            "1SP23CS004,BPOPS103,20,18",
            "1SP23CS004,BPLCK205,22,19",
            "1SP23CS004,BMATS101,35,35",
        ])
        assert response.status_code == 200, response.get_json()
        assert response.get_json()["errors"] == [], response.get_json()
        self.mentor1_api = signed_in(app, "mentor1", STAFF_PASSWORD)
        self.mentor2_api = signed_in(app, "mentor2", STAFF_PASSWORD)
        self.student1 = anonymous(app)
        assert join(self.student1, self.classroom["join_code"], "1SP23CS001").status_code == 200
        self.student4 = anonymous(app)
        assert join(self.student4, self.classroom["join_code"], "1sp23cs004").status_code == 200

    def sid(self, usn):
        return self.students[usn]["id"]
