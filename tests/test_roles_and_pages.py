"""New roles on the existing parts of the app, the classroom pages and manage.py."""

import io

import pytest

import database
from tests.classroom_helpers import STAFF_PASSWORD, Setup, make_user, signed_in

pytestmark = pytest.mark.usefixtures("fast_hashing")


@pytest.mark.parametrize("path,filename", [
    ("/login", "login.html"), ("/join", "join.html"), ("/me", "me.html"), ("/classroom", "classroom.html"),
])
def test_classroom_pages_404_until_their_file_exists(make_app, frontend_dir, path, filename):
    client = make_app().test_client()
    missing = client.get(path)
    assert missing.status_code == 404 and missing.mimetype == "text/plain"
    (frontend_dir / filename).write_text(f"<!doctype html><title>{filename}</title>")
    page = client.get(path)
    assert page.status_code == 200 and page.mimetype == "text/html"
    assert page.headers["Cache-Control"] == "no-cache"
    assert page.headers["X-Frame-Options"] == "DENY"


def test_batch_console_api_stays_teacher_only(app):
    setup = Setup(app)
    for api in (setup.mentor1_api, setup.student1):
        assert api.get("/api/history").status_code == 403
        assert api.get("/api/stats").status_code == 403
    assert setup.teacher.get("/api/history").status_code == 200


def test_session_user_shape_per_role(app):
    make_user(app, "boss", "admin", name="Head of Department")
    user = signed_in(app, "boss", STAFF_PASSWORD).get("/api/auth/session").get_json()["user"]
    assert user == {"username": "boss", "role": "admin", "display_name": "Head of Department", "home": "/classroom"}


def test_cors_preflight_allows_the_new_methods(make_app):
    client = make_app(ALLOWED_ORIGINS=["http://localhost:5173"]).test_client()
    response = client.options("/api/journeys/1", headers={
        "Origin": "http://localhost:5173", "Access-Control-Request-Method": "PATCH"})
    assert response.status_code == 204
    assert "PATCH" in response.headers["Access-Control-Allow-Methods"]
    assert "DELETE" in response.headers["Access-Control-Allow-Methods"]


def test_manage_creates_a_mentor_with_a_name(tmp_path, monkeypatch, capsys, test_database_url):
    from backend import manage

    db = test_database_url or str(tmp_path / "manage.db")
    if test_database_url:
        monkeypatch.setenv("DATABASE_URL", test_database_url)
    else:
        monkeypatch.delenv("DATABASE_URL", raising=False)
        monkeypatch.setenv("STUDYPATH_DB", db)
    monkeypatch.setenv("STUDYPATH_INSTANCE_DIR", str(tmp_path / "instance"))
    monkeypatch.setenv("SECRET_KEY", "manage-test-secret-0123456789")
    monkeypatch.setattr(manage, "load_env_file", lambda: None)
    monkeypatch.setattr("sys.stdin", io.StringIO("a-very-long-password\n"))
    manage.main(["create-user", "meera", "--role", "mentor", "--name", "Prof. Meera N", "--password-stdin"])
    user = database.get_user_by_username(db, "MEERA")
    assert user["role"] == "mentor" and user["display_name"] == "Prof. Meera N"
    with pytest.raises(SystemExit):
        manage.main(["create-user", "x", "--role", "student", "--password-stdin"])
    assert "a-very-long-password" not in capsys.readouterr().out
