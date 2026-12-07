import json
import logging
import os
import sqlite3
import stat

import pytest

import database
from backend import auth
from backend.model_service import ModelIntegrityError
from tests.conftest import VALID_STUDENT


def test_old_database_file_is_migrated(tmp_path):
    db_path = tmp_path / "old.db"
    with sqlite3.connect(db_path) as connection:
        # Schema of the very first version (no risk_level/confidence/model_name).
        connection.execute(
            """
            CREATE TABLE predictions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                attendance REAL NOT NULL, previous_marks REAL NOT NULL,
                study_hours REAL NOT NULL, assignment_score REAL NOT NULL,
                internal_score REAL NOT NULL, backlogs INTEGER NOT NULL,
                weak_subject TEXT NOT NULL, learning_style TEXT NOT NULL,
                prediction TEXT NOT NULL, reasons TEXT NOT NULL,
                learning_path TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        connection.execute(
            "INSERT INTO predictions (attendance, previous_marks, study_hours, assignment_score,"
            " internal_score, backlogs, weak_subject, learning_style, prediction, reasons, learning_path)"
            " VALUES (80, 70, 3, 70, 70, 0, 'theory', 'mixed', 'Good', 'Reason A | Reason B', 'Step 1 | Step 2')"
        )

    database.init_db(db_path)
    database.init_db(db_path)  # idempotent

    with sqlite3.connect(db_path) as connection:
        columns = {row[1] for row in connection.execute("PRAGMA table_info(predictions)")}
        assert {"risk_level", "confidence", "model_name", "class_probabilities", "reasons_json"} <= columns
        assert connection.execute("PRAGMA user_version").fetchone()[0] == database.SCHEMA_VERSION
        assert connection.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        indexes = {row[1] for row in connection.execute("PRAGMA index_list(predictions)")}
        assert "idx_predictions_created_at" in indexes

    items, total = database.list_predictions(db_path)
    assert total == 1
    assert items[0]["reasons"] == ["Reason A", "Reason B"]
    assert items[0]["learning_path"] == ["Step 1", "Step 2"]
    assert items[0]["created_at"].endswith("Z")


def test_ensure_column_only_accepts_allowlisted_identifiers(tmp_path):
    db_path = tmp_path / "t.db"
    database.init_db(db_path)
    with sqlite3.connect(db_path) as connection:
        cursor = connection.cursor()
        with pytest.raises(ValueError):
            database.ensure_column(cursor, "predictions", "x TEXT; DROP TABLE users; --", "TEXT")
        with pytest.raises(ValueError):
            database.ensure_column(cursor, "users", "password_hash", "TEXT")
        with pytest.raises(ValueError):
            database.ensure_column(cursor, "predictions", "risk_level", "INTEGER")
        with pytest.raises(ValueError):
            database.existing_columns(cursor, "users); DROP TABLE users; --")
        database.ensure_column(cursor, "predictions", "risk_level", "TEXT")  # allowed, no-op


def test_class_probabilities_stored_as_json(tmp_path):
    db_path = tmp_path / "t.db"
    database.init_db(db_path)
    probabilities = {"Low": 0.1, "Average": 0.2, "Good": 0.3, "Excellent": 0.4}
    row_id = database.save_prediction(
        db_path, VALID_STUDENT, "Excellent", [{"reason": "r"}], ["s"], class_probabilities=probabilities
    )
    with sqlite3.connect(db_path) as connection:
        stored = connection.execute("SELECT class_probabilities FROM predictions WHERE id = ?", (row_id,)).fetchone()[0]
    assert json.loads(stored) == probabilities


def test_manifest_mismatch_refuses_to_start(make_app, model_dir, tmp_path):
    bad_manifest = tmp_path / "manifest.json"
    bad_manifest.write_text(json.dumps({"model_package.pkl": {"sha256": "0" * 64}}))
    with pytest.raises(ModelIntegrityError):
        make_app(MODEL_MANIFEST_PATH=str(bad_manifest))


def test_manifest_without_entry_refuses_to_start(make_app, tmp_path):
    bad_manifest = tmp_path / "manifest.json"
    bad_manifest.write_text(json.dumps({"other.pkl": {"sha256": "0" * 64}}))
    with pytest.raises(ModelIntegrityError):
        make_app(MODEL_MANIFEST_PATH=str(bad_manifest))


def test_missing_manifest_refuses_to_start(make_app, tmp_path, monkeypatch):
    monkeypatch.delenv("STUDYPATH_ALLOW_UNVERIFIED_MODEL", raising=False)
    with pytest.raises(ModelIntegrityError):
        make_app(MODEL_MANIFEST_PATH=str(tmp_path / "no-manifest.json"))


def test_unverified_model_only_with_explicit_escape_hatch(make_app, tmp_path, monkeypatch, caplog):
    caplog.set_level(logging.WARNING)
    monkeypatch.setenv("STUDYPATH_ALLOW_UNVERIFIED_MODEL", "1")
    app = make_app(MODEL_MANIFEST_PATH=str(tmp_path / "no-manifest.json"))
    assert app.extensions["model_service"].loaded
    assert "WITHOUT integrity check" in caplog.text


def test_explanations_use_the_verified_bundle_only(app, monkeypatch):
    import explainability

    seen = []

    def spy(student, bundle=None):
        seen.append(bundle)
        return [{"feature": "overall", "reason": "r", "impact": "medium"}]

    monkeypatch.setattr(explainability, "explain_prediction", spy)
    service = app.extensions["model_service"]
    from model_features import normalize_student_record
    service.explain(normalize_student_record(VALID_STUDENT))
    assert seen == [service.bundle] and seen[0] is not None


def test_default_bundle_loader_fails_closed(model_dir, tmp_path, monkeypatch):
    import shutil

    import explainability

    model = tmp_path / "model_package.pkl"
    shutil.copy(model_dir / "model_package.pkl", model)
    manifest = tmp_path / "model_manifest.json"
    monkeypatch.setattr(explainability, "DEFAULT_MODEL_PATH", model)
    monkeypatch.setattr(explainability, "DEFAULT_MANIFEST_PATH", manifest)
    monkeypatch.setattr(explainability, "_default_bundle_cache", {})

    with pytest.raises(RuntimeError):  # no manifest
        explainability.load_default_bundle()
    manifest.write_text(json.dumps({"other.pkl": {"sha256": "0" * 64}}))
    with pytest.raises(RuntimeError):  # no entry
        explainability.load_default_bundle()
    manifest.write_text(json.dumps({"model_package.pkl": {"sha256": "0" * 64}}))
    with pytest.raises(RuntimeError):  # mismatch
        explainability.load_default_bundle()
    shutil.copy(model_dir / "model_manifest.json", manifest)
    assert "model" in explainability.load_default_bundle()


def test_database_file_is_private(tmp_path):
    db_path = tmp_path / "private.db"
    database.init_db(db_path)
    for path in tmp_path.glob("private.db*"):
        assert stat.S_IMODE(os.stat(path).st_mode) == 0o600, path.name

    # An existing, too open file is tightened too.
    os.chmod(db_path, 0o644)
    database.init_db(db_path)
    assert stat.S_IMODE(os.stat(db_path).st_mode) == 0o600


def test_history_is_capped_and_text_stored_once(tmp_path):
    db_path = tmp_path / "cap.db"
    database.init_db(db_path)
    ids = [
        database.save_prediction(db_path, VALID_STUDENT, "Good", [{"reason": f"r{i}"}], ["s"], max_rows=3)
        for i in range(5)
    ]
    items, total = database.list_predictions(db_path)
    assert total == 3
    assert [item["id"] for item in items] == ids[:1:-1]  # the newest three
    assert items[0]["reasons"] == ["r4"] and items[0]["learning_path"] == ["s"]
    with sqlite3.connect(db_path) as connection:
        legacy = connection.execute("SELECT reasons, learning_path FROM predictions").fetchall()
    assert set(legacy) == {("", "")}  # the text lives only in the JSON columns


def test_manage_create_user_and_set_password(tmp_path, monkeypatch, capsys):
    import io

    from backend import manage

    db_path = tmp_path / "manage.db"
    monkeypatch.setenv("STUDYPATH_DB", str(db_path))
    monkeypatch.setenv("STUDYPATH_INSTANCE_DIR", str(tmp_path / "instance"))
    monkeypatch.setenv("SECRET_KEY", "manage-test-secret-0123456789")
    monkeypatch.setattr(manage, "load_env_file", lambda: None)

    monkeypatch.setattr("sys.stdin", io.StringIO("a-very-long-password\n"))
    manage.main(["create-user", "alice", "--password-stdin"])
    user = database.get_user_by_username(db_path, "alice")
    assert user["role"] == "teacher" and user["password_hash"].startswith("scrypt:")

    monkeypatch.setattr("sys.stdin", io.StringIO("short\n"))
    with pytest.raises(SystemExit):
        manage.main(["set-password", "alice", "--password-stdin"])

    monkeypatch.setattr("sys.stdin", io.StringIO("another-long-password\n"))
    manage.main(["set-password", "alice", "--password-stdin"])
    manage.main(["list-users"])
    output = capsys.readouterr().out
    assert "alice" in output
    assert "another-long-password" not in output


def test_set_password_deletes_initial_credentials_of_that_user(tmp_path, monkeypatch, capsys):
    import io

    from backend import manage

    db_path = tmp_path / "manage.db"
    instance = tmp_path / "instance"
    monkeypatch.setenv("STUDYPATH_DB", str(db_path))
    monkeypatch.setenv("STUDYPATH_INSTANCE_DIR", str(instance))
    monkeypatch.setenv("SECRET_KEY", "manage-test-secret-0123456789")
    monkeypatch.setattr(manage, "load_env_file", lambda: None)
    instance.mkdir()
    credentials = instance / "initial_credentials.txt"
    credentials.write_text("StudyPath AI initial teacher account\nusername: teacher\npassword: old-secret-pw\n")

    for name in ("alice", "teacher"):
        monkeypatch.setattr("sys.stdin", io.StringIO("a-very-long-password\n"))
        manage.main(["create-user", name, "--password-stdin"])

    monkeypatch.setattr("sys.stdin", io.StringIO("another-long-password\n"))
    manage.main(["set-password", "alice", "--password-stdin"])
    assert credentials.exists()  # names another account: kept

    # A lockout of "teacher" (from any client) is cleared as well.
    key = auth.username_key("teacher", "manage-test-secret-0123456789")
    for client in ("c1", "c2"):
        for _ in range(5):
            database.reserve_login_attempt(db_path, key, client, 5, 900)
    monkeypatch.setattr("sys.stdin", io.StringIO("another-long-password\n"))
    manage.main(["set-password", "teacher", "--password-stdin"])
    assert not credentials.exists()
    output = capsys.readouterr().out
    assert "Deleted" in output and "old-secret-pw" not in output
    for client in ("c1", "c2"):
        assert database.get_login_throttle(db_path, key, client)["failed_attempts"] == 0
