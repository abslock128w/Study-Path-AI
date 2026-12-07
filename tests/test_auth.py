import logging
import os
import stat

import database
from backend import auth
from tests.conftest import TEACHER_PASSWORD, TEACHER_USER, csrf_token, login


def test_session_endpoint_for_anonymous_visitor(client):
    response = client.get("/api/auth/session")
    body = response.get_json()
    assert body["authenticated"] is False
    assert body["user"] is None
    assert len(body["csrf_token"]) >= 32
    # same token while the session lasts
    assert client.get("/api/auth/session").get_json()["csrf_token"] == body["csrf_token"]


def test_login_success_rotates_token_and_sets_secure_cookie(client):
    old_token = csrf_token(client)
    response = client.post(
        "/api/auth/login",
        json={"username": TEACHER_USER, "password": TEACHER_PASSWORD},
        headers={"X-CSRF-Token": old_token},
    )
    assert response.status_code == 200
    body = response.get_json()
    assert body["authenticated"] is True
    assert body["user"] == {"username": TEACHER_USER, "role": "teacher"}
    assert body["csrf_token"] and body["csrf_token"] != old_token

    cookie = response.headers["Set-Cookie"]
    assert "studypath_session=" in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=Lax" in cookie
    assert "Secure" not in cookie  # only with STUDYPATH_HTTPS=1

    session = client.get("/api/auth/session").get_json()
    assert session["authenticated"] is True
    assert session["csrf_token"] == body["csrf_token"]


def test_secure_cookie_and_hsts_in_https_mode(make_app):
    app = make_app(HTTPS_MODE=True, SESSION_COOKIE_SECURE=True)
    client = app.test_client()
    response = client.get("/api/auth/session", base_url="https://localhost")
    assert "Secure" in response.headers["Set-Cookie"]
    assert response.headers["Strict-Transport-Security"].startswith("max-age=")


def test_username_is_case_insensitive(client):
    assert login(client, username=TEACHER_USER.upper()).status_code == 200


def test_wrong_password_and_unknown_user_look_identical(client):
    wrong = login(client, password="not-the-password")
    unknown = login(client, username="nobody-here")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.get_json() == unknown.get_json() == {
        "error": "Invalid username or password.", "code": "invalid_credentials",
    }


def test_unknown_user_still_runs_a_password_hash(client, monkeypatch):
    calls = []
    real_check = auth.check_password_hash

    def counting_check(stored, password):
        calls.append(stored)
        return real_check(stored, password)

    monkeypatch.setattr(auth, "check_password_hash", counting_check)
    login(client, username="ghost")
    assert len(calls) == 1 and calls[0].startswith("scrypt:")


def test_login_requires_csrf(client):
    response = client.post("/api/auth/login", json={"username": TEACHER_USER, "password": TEACHER_PASSWORD})
    assert response.status_code == 403
    assert response.get_json()["code"] == "csrf_failed"

    csrf_token(client)
    response = client.post(
        "/api/auth/login",
        json={"username": TEACHER_USER, "password": TEACHER_PASSWORD},
        headers={"X-CSRF-Token": "wrong-token"},
    )
    assert response.status_code == 403


def test_login_rejects_cross_site_origin(client):
    token = csrf_token(client)
    response = client.post(
        "/api/auth/login",
        json={"username": TEACHER_USER, "password": TEACHER_PASSWORD},
        headers={"X-CSRF-Token": token, "Origin": "https://evil.example"},
    )
    assert response.status_code == 403


def test_login_validation(client):
    token = csrf_token(client)
    response = client.post("/api/auth/login", json={"username": ""}, headers={"X-CSRF-Token": token})
    assert response.status_code == 400
    assert set(response.get_json()["fields"]) == {"username", "password"}


def test_lockout_after_repeated_failures(client):
    for _ in range(5):
        assert login(client, password="wrong-password").status_code == 401
    locked = login(client)  # even the right password is refused while locked
    assert locked.status_code == 429
    assert locked.get_json()["code"] == "account_locked"
    assert int(locked.headers["Retry-After"]) > 0


def test_lockout_applies_to_unknown_usernames_too(client):
    for _ in range(5):
        login(client, username="ghost-user", password="wrong-password")
    response = login(client, username="ghost-user", password="wrong-password")
    assert response.status_code == 429
    assert response.get_json()["code"] == "account_locked"


def test_successful_login_resets_failure_count(client):
    for _ in range(4):
        login(client, password="wrong-password")
    assert login(client).status_code == 200
    for _ in range(4):
        login(client, password="wrong-password")
    assert login(client).status_code == 200


def test_per_ip_limit_across_usernames(make_app):
    app = make_app(LOGIN_IP_MAX_FAILURES=3)
    client = app.test_client()
    for index in range(3):
        login(client, username=f"user{index}", password="wrong-password")
    response = login(client)
    assert response.status_code == 429
    assert response.get_json()["code"] == "too_many_attempts"


def test_logout_ends_session_and_revokes_cookie(teacher_client):
    stolen_cookie = teacher_client.get_cookie("studypath_session").value
    assert teacher_client.get("/api/history").status_code == 200

    response = teacher_client.post("/api/auth/logout", headers={"X-CSRF-Token": teacher_client.csrf})
    assert response.status_code == 200
    assert response.get_json()["authenticated"] is False
    assert teacher_client.get("/api/history").status_code == 401

    # Replaying the old cookie no longer works because the server-side login row is gone.
    teacher_client.set_cookie("studypath_session", stolen_cookie)
    assert teacher_client.get("/api/history").status_code == 401


def test_logout_requires_csrf(teacher_client):
    assert teacher_client.post("/api/auth/logout").status_code == 403


def test_password_change_ends_existing_sessions(teacher_client, app):
    db_path = app.config["DATABASE_PATH"]
    user = database.get_user_by_username(db_path, TEACHER_USER)
    database.update_password(db_path, user["id"], auth.hash_password("another-long-password"))
    assert teacher_client.get("/api/history").status_code == 401


def test_passwords_are_stored_as_scrypt_hashes(app):
    user = database.get_user_by_username(app.config["DATABASE_PATH"], TEACHER_USER)
    assert user["password_hash"].startswith("scrypt:")
    assert TEACHER_PASSWORD not in user["password_hash"]


def test_first_run_generates_credentials_file(make_app, tmp_path, caplog):
    caplog.set_level(logging.INFO)
    app = make_app(ADMIN_USER=None, ADMIN_PASSWORD=None)
    credentials = tmp_path / "instance" / "initial_credentials.txt"
    assert credentials.exists()
    assert stat.S_IMODE(os.stat(credentials).st_mode) == 0o600
    text = credentials.read_text()
    password = text.split("password: ")[1].split("\n")[0]
    assert len(password) >= 20
    assert password not in caplog.text
    assert "initial_credentials.txt" in caplog.text

    client = app.test_client()
    assert login(client, username="teacher", password=password).status_code == 200


def test_seeding_only_happens_once(make_app, app):
    make_app(ADMIN_USER="someone-else", ADMIN_PASSWORD="another-long-password")
    users = database.list_users(app.config["DATABASE_PATH"])
    assert [user["username"] for user in users] == [TEACHER_USER]


def test_secret_key_file_created_with_0600(make_app, tmp_path):
    make_app(SECRET_KEY=None)
    key_file = tmp_path / "instance" / "secret_key"
    assert key_file.exists()
    assert stat.S_IMODE(os.stat(key_file).st_mode) == 0o600
