"""Engine plumbing, the users-table migration and the serverless (DATABASE_URL) mode."""

import logging
import sqlite3

import pytest
from sqlalchemy import inspect

import database
from backend import auth
from tests.conftest import TEACHER_PASSWORD, TEACHER_USER, login


@pytest.mark.parametrize("url,expected", [
    ("postgres://u:p@ep-x.neon.tech/db?sslmode=require",
     "postgresql+psycopg://u:p@ep-x.neon.tech/db?sslmode=require"),
    ("postgresql://u:p@host/db?sslmode=require&channel_binding=require",
     "postgresql+psycopg://u:p@host/db?sslmode=require&channel_binding=require"),
    ("postgresql+psycopg2://u@host/db", "postgresql+psycopg://u@host/db"),
    ("postgresql+psycopg://u@host/db", "postgresql+psycopg://u@host/db"),
    ("sqlite:////tmp/x.db", "sqlite:////tmp/x.db"),
])
def test_database_url_normalisation(url, expected):
    assert database.normalise_database_url(url) == expected


def test_neon_url_builds_a_small_pre_pinged_pool():
    engine = database.engine_for("postgres://user:secret@ep-example.neon.tech/app?sslmode=require")
    try:
        assert engine.dialect.name == "postgresql" and engine.dialect.driver == "psycopg"
        assert engine.pool.size() == 2 and engine.pool._pre_ping is True
        assert engine.url.query["sslmode"] == "require"
    finally:
        database.dispose_engine("postgres://user:secret@ep-example.neon.tech/app?sslmode=require")


def test_engine_registry_reuses_engines(tmp_path):
    path = tmp_path / "one.db"
    assert database.engine_for(path) is database.engine_for(str(path))
    assert database.engine_for(database.engine_for(path)) is database.engine_for(path)
    with pytest.raises(ValueError):
        database.engine_for("mysql://u@h/db")


def test_all_tables_are_created(app):
    names = set(inspect(app.extensions["db"]).get_table_names())
    assert {
        "predictions", "users", "auth_sessions", "login_throttle", "meta", "classrooms", "classroom_mentors",
        "students", "subjects", "marks", "files", "journeys", "journey_steps", "journey_assignments",
        "step_progress", "assignments", "assignment_targets", "assignment_status",
    } <= names
    assert database.get_meta(app.extensions["db"], "schema_version") == str(database.SCHEMA_VERSION)


def test_usernames_are_unique_regardless_of_case(app):
    engine = app.extensions["db"]
    with pytest.raises(Exception):
        database.create_user(engine, TEACHER_USER.upper(), "hash", "teacher")
    with pytest.raises(ValueError):
        database.create_user(engine, "x", "hash", "superuser")


def test_old_users_table_is_rebuilt_with_rows_kept(tmp_path):
    db_path = tmp_path / "old.db"
    password_hash = auth.hash_password(TEACHER_PASSWORD)
    with sqlite3.connect(db_path) as connection:
        connection.executescript(
            """
            CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'teacher' CHECK (role IN ('teacher', 'admin')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE auth_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_hash TEXT NOT NULL UNIQUE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            );
            """
        )
        connection.execute("INSERT INTO users (id, username, password_hash, role) VALUES (7, 'Alice', ?, 'admin')",
                           (password_hash,))
        connection.execute("INSERT INTO auth_sessions (session_hash, user_id, created_at, expires_at)"
                           " VALUES ('h', 7, 1, 99999999999)")

    database.init_db(db_path)
    database.init_db(db_path)  # idempotent

    user = database.get_user_by_username(db_path, "ALICE")
    assert user["id"] == 7 and user["role"] == "admin" and user["password_hash"] == password_hash
    assert user["display_name"] is None and user["created_at"] is not None
    assert database.get_session_user(db_path, "h")["username"] == "Alice"  # logins survive
    database.create_user(db_path, "mentor1", "hash", "mentor", "Prof. M")
    database.create_user(db_path, "1SP23CS001", "hash", "student")
    with pytest.raises(Exception):
        database.create_user(db_path, "alice", "hash", "teacher")  # still unique without case
    with sqlite3.connect(db_path) as connection:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("INSERT INTO users (username, password_hash, role) VALUES ('z', 'h', 'root')")
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
        assert connection.execute("PRAGMA user_version").fetchone()[0] == database.SCHEMA_VERSION


def test_reserve_login_attempt_counts_and_locks(app):
    engine = app.extensions["db"]
    for attempt in range(3):
        assert database.reserve_login_attempt(engine, "u", "c", 3, 60, now=1000) == 0
    assert database.reserve_login_attempt(engine, "u", "c", 3, 60, now=1001) == 59
    assert database.get_login_throttle(engine, "u", "c") == {"failed_attempts": 3, "locked_until": 1060}
    assert database.reserve_login_attempt(engine, "u", "c", 3, 60, now=1061) == 0  # backoff doubles
    assert database.get_login_throttle(engine, "u", "c")["locked_until"] == 1061 + 120
    database.clear_login_throttle(engine, "u")
    assert database.get_login_throttle(engine, "u", "c")["failed_attempts"] == 0


# ---------------------------------------------------------------- serverless mode

def test_database_url_requires_secret_key_from_environment(make_app, tmp_path):
    with pytest.raises(RuntimeError, match="SECRET_KEY must be set"):
        make_app(DATABASE_URL=f"sqlite:///{tmp_path / 'url.db'}", SECRET_KEY=None)
    assert not (tmp_path / "instance").exists()


def test_database_url_mode_writes_nothing_under_instance(make_app, tmp_path, caplog):
    caplog.set_level(logging.WARNING)
    app = make_app(DATABASE_URL=f"sqlite:///{tmp_path / 'url.db'}", ADMIN_USER=None, ADMIN_PASSWORD=None)
    assert "No accounts exist yet" in caplog.text
    assert database.count_users(app.extensions["db"]) == 0
    assert not (tmp_path / "instance").exists()
    assert app.test_client().get("/api/auth/session").status_code == 200


def test_database_url_mode_seeds_the_admin_from_environment(make_app, tmp_path):
    app = make_app(DATABASE_URL=f"sqlite:///{tmp_path / 'url.db'}")
    assert login(app.test_client()).status_code == 200
    assert not (tmp_path / "instance").exists()


def test_create_app_twice_on_one_database_is_safe(make_app):
    first = make_app()
    second = make_app()
    assert database.count_users(second.extensions["db"]) == 1
    assert first.extensions["db"] is second.extensions["db"]
