import logging
import os
import stat
import threading
from pathlib import Path

import database
from backend import auth
from backend.errors import ApiError
from tests.conftest import TEACHER_PASSWORD, TEACHER_USER, csrf_token, login

ATTACKER_IP = "203.0.113.66"
TEACHER_IP = "198.51.100.20"


def client_from(app, address):
    """A test client whose requests come from the given client address."""
    client = app.test_client()
    client.environ_base["REMOTE_ADDR"] = address
    return client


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
    assert body["user"] == {
        "username": TEACHER_USER, "role": "teacher", "display_name": TEACHER_USER, "home": "/classroom",
    }
    assert body["csrf_token"] and body["csrf_token"] != old_token

    cookie = response.headers["Set-Cookie"]
    assert "studypath_session=" in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=Lax" in cookie
    assert "Secure" not in cookie  # only with STUDYPATH_HTTPS=1

    session = client.get("/api/auth/session").get_json()
    assert session["authenticated"] is True
    assert session["csrf_token"] == body["csrf_token"]


def test_secure_cookie_and_hsts_in_https_mode(make_app, monkeypatch):
    # Through the real config loading: STUDYPATH_HTTPS alone must switch on both.
    monkeypatch.setenv("STUDYPATH_HTTPS", "1")
    app = make_app()
    assert app.config["HTTPS_MODE"] is True and app.config["SESSION_COOKIE_SECURE"] is True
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
    locked = login(client)  # from the SAME client even the right password is refused
    assert locked.status_code == 429
    assert locked.get_json()["code"] == "account_locked"
    assert int(locked.headers["Retry-After"]) > 0


def test_attacker_lockout_does_not_block_the_teacher_elsewhere(app):
    attacker = client_from(app, ATTACKER_IP)
    for _ in range(10):
        login(attacker, password="wrong-password")
    assert login(attacker).status_code == 429

    # The real teacher, from a clean address, still gets in with the right password...
    teacher = client_from(app, TEACHER_IP)
    assert login(teacher).status_code == 200
    # ...and that success clears only the teacher's own counter: the attacker stays locked.
    assert login(attacker).status_code == 429


def test_lock_is_per_client_and_stored_hashed(app):
    attacker = client_from(app, ATTACKER_IP)
    for _ in range(5):
        login(attacker, password="wrong-password")
    secret = app.config["SECRET_KEY"]
    name_key = auth.username_key(TEACHER_USER, secret)
    throttle = database.get_login_throttle(
        app.extensions["db"], name_key, auth.client_key(ATTACKER_IP, secret)
    )
    assert throttle["failed_attempts"] == 5 and throttle["locked_until"] > 0
    other = database.get_login_throttle(
        app.extensions["db"], name_key, auth.client_key(TEACHER_IP, secret)
    )
    assert other == {"failed_attempts": 0, "locked_until": 0}
    for path in Path(app.config["DATABASE_PATH"]).parent.glob("test.db*"):
        assert ATTACKER_IP.encode() not in path.read_bytes()


def test_parallel_guesses_cannot_exceed_the_failure_limit(make_app, monkeypatch):
    """40 simultaneous wrong guesses from one client: only LOGIN_MAX_FAILURES are checked."""
    app = make_app(LOGIN_IP_MAX_FAILURES=1000)  # test the database lock, not the IP limit
    evaluated = []
    real_check = auth.check_password_hash

    def slow_check(stored, password):
        evaluated.append(password)
        return real_check(stored, password)

    monkeypatch.setattr(auth, "check_password_hash", slow_check)
    barrier = threading.Barrier(40)
    statuses = []

    def attempt(index):
        with app.test_request_context():
            barrier.wait()
            try:
                auth.authenticate(TEACHER_USER, f"guess-{index}", ATTACKER_IP)
                statuses.append(200)
            except ApiError as error:
                statuses.append(error.status)

    threads = [threading.Thread(target=attempt, args=(index,)) for index in range(40)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert len(evaluated) == app.config["LOGIN_MAX_FAILURES"] == 5
    assert statuses.count(401) == 5 and statuses.count(429) == 35


def test_ip_tracker_reserve_is_atomic():
    tracker = auth.IpFailureTracker()
    barrier = threading.Barrier(40)
    results = []

    def attempt():
        barrier.wait()
        results.append(tracker.reserve("203.0.113.1", 3, 900))

    threads = [threading.Thread(target=attempt) for _ in range(40)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert results.count(0) == 3


def test_ip_tracker_evicts_expired_then_oldest_instead_of_clearing():
    tracker = auth.IpFailureTracker(max_entries=10)
    for index in range(5):
        tracker.reserve(f"192.0.2.{index}", 3, 900, now=0)  # expired by t=1000
    for _ in range(3):
        tracker.reserve(ATTACKER_IP, 3, 900, now=1000)  # now blocked
    for index in range(20):
        tracker.reserve(f"198.51.100.{index}", 3, 900, now=1001 + index)

    # Never wiped: the table stays full and the most recent clients are kept.
    assert len(tracker) == 10
    assert tracker.reserve("198.51.100.19", 2, 900, now=1030) == 0  # still known (1 earlier attempt)
    assert tracker.reserve("198.51.100.19", 2, 900, now=1031) > 0


def test_ip_tracker_keeps_blocked_client_while_expired_entries_are_dropped():
    tracker = auth.IpFailureTracker(max_entries=10)
    for index in range(5):
        tracker.reserve(f"192.0.2.{index}", 3, 900, now=0)
    for _ in range(3):
        tracker.reserve(ATTACKER_IP, 3, 900, now=1000)
    for index in range(9):
        tracker.reserve(f"198.51.100.{index}", 3, 900, now=1001)
    assert len(tracker) == 10  # the five expired entries went first
    assert tracker.reserve(ATTACKER_IP, 3, 900, now=1002) > 0  # still blocked


def test_ipv6_clients_are_grouped_by_64_prefix(make_app):
    app = make_app(LOGIN_IP_MAX_FAILURES=3)
    for index in range(3):
        client = client_from(app, f"2001:db8:0:7::{index + 1}")
        login(client, username=f"user{index}", password="wrong-password")
    same_prefix = client_from(app, "2001:db8:0:7:ffff:ffff:ffff:ffff")
    response = login(same_prefix, username="user9", password="wrong-password")
    assert response.status_code == 429
    assert response.get_json()["code"] == "too_many_attempts"
    other_prefix = client_from(app, "2001:db8:0:8::1")
    assert login(other_prefix).status_code == 200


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
    db_path = app.extensions["db"]
    user = database.get_user_by_username(db_path, TEACHER_USER)
    database.update_password(db_path, user["id"], auth.hash_password("another-long-password"))
    assert teacher_client.get("/api/history").status_code == 401


def test_passwords_are_stored_as_scrypt_hashes(app):
    user = database.get_user_by_username(app.extensions["db"], TEACHER_USER)
    assert user["password_hash"].startswith("scrypt:")
    assert TEACHER_PASSWORD not in user["password_hash"]


def test_first_run_generates_credentials_file(make_app, tmp_path, caplog):
    caplog.set_level(logging.INFO)
    app = make_app(ADMIN_USER=None, ADMIN_PASSWORD=None, DATABASE_URL=None)  # local mode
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
    users = database.list_users(app.extensions["db"])
    assert [user["username"] for user in users] == [TEACHER_USER]


def test_old_login_throttle_table_is_migrated(tmp_path):
    import sqlite3

    db_path = tmp_path / "old.db"
    with sqlite3.connect(db_path) as connection:
        connection.execute(
            "CREATE TABLE login_throttle (username_key TEXT PRIMARY KEY, failed_attempts INTEGER NOT NULL"
            " DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)"
        )
        connection.execute("INSERT INTO login_throttle VALUES ('k', 9, 9999999999, 1)")
    database.init_db(db_path)
    with sqlite3.connect(db_path) as connection:
        columns = [row[1] for row in connection.execute("PRAGMA table_info(login_throttle)")]
        primary_key = [row[1] for row in connection.execute("PRAGMA table_info(login_throttle)") if row[5]]
        rows = connection.execute("SELECT COUNT(*) FROM login_throttle").fetchone()[0]
    assert "client_key" in columns
    assert primary_key == ["username_key", "client_key"]
    assert rows == 0  # the old account-wide lock is gone
    assert database.reserve_login_attempt(db_path, "k", "c", 5, 60) == 0


def test_secret_key_file_created_with_0600(make_app, tmp_path):
    make_app(SECRET_KEY=None, DATABASE_URL=None)  # local mode keeps the key in instance/
    key_file = tmp_path / "instance" / "secret_key"
    assert key_file.exists()
    assert stat.S_IMODE(os.stat(key_file).st_mode) == 0o600


def test_secret_key_creation_race_gives_every_worker_the_same_key(tmp_path):
    from backend.config import load_or_create_secret_key

    instance = tmp_path / "race-instance"
    barrier = threading.Barrier(16)
    keys = []

    def worker():
        barrier.wait()
        keys.append(load_or_create_secret_key(instance))

    threads = [threading.Thread(target=worker) for _ in range(16)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(keys) == 16 and len(set(keys)) == 1 and len(keys[0]) == 64
    assert sorted(path.name for path in instance.iterdir()) == ["secret_key"]  # no temp files left
    assert stat.S_IMODE(os.stat(instance / "secret_key").st_mode) == 0o600


def test_empty_secret_key_file_is_refused(tmp_path):
    import pytest

    from backend.config import load_or_create_secret_key

    (tmp_path / "secret_key").write_text("")
    with pytest.raises(RuntimeError):
        load_or_create_secret_key(tmp_path)
