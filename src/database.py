"""SQLite storage for prediction history and teacher accounts.

Design rules (worth knowing for the viva):
* Every query uses ``?`` placeholders, never string formatting with user data.
* The only SQL built with an f-string is the schema-migration helper, and it
  refuses any table/column that is not in the hard-coded allowlist below.
* The database path is always passed in by the caller, so tests can use a
  temporary file and never touch the real ``student_predictions.db``.
* No IP addresses or other personal data are stored. Passwords are stored only
  as scrypt hashes; login session ids, attempted usernames and client
  addresses (for the login throttle) only as hashes.
* The database file (and its -wal/-shm companions) is made readable by the
  owner only (mode 0600).
"""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import os
import re
import sqlite3
import time


SCHEMA_VERSION = 3
PERFORMANCE_CLASSES = ["Low", "Average", "Good", "Excellent"]
RAW_INPUT_FIELDS = [
    "attendance",
    "previous_marks",
    "study_hours",
    "assignment_score",
    "internal_score",
    "backlogs",
    "weak_subject",
    "learning_style",
]

# Columns added to tables after the first release. ensure_column() only accepts
# entries from this allowlist, because SQLite cannot use placeholders for
# identifiers in PRAGMA / ALTER TABLE statements.
MIGRATION_COLUMNS = {
    "predictions": {
        "risk_level": "TEXT",
        "confidence": "REAL",
        "model_name": "TEXT",
        "class_probabilities": "TEXT",
        "reasons_json": "TEXT",
        "learning_path_json": "TEXT",
    },
}
_IDENTIFIER = re.compile(r"^[a-z_][a-z0-9_]*$")


# --------------------------------------------------------------------------
# Connection helper
# --------------------------------------------------------------------------

@contextmanager
def connect(db_path):
    """Open a connection, commit on success, roll back on error, always close."""
    connection = sqlite3.connect(str(db_path), timeout=5.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def existing_columns(cursor, table_name):
    if table_name not in MIGRATION_COLUMNS or not _IDENTIFIER.match(table_name):
        raise ValueError(f"Table {table_name!r} is not in the migration allowlist.")
    cursor.execute(f"PRAGMA table_info({table_name})")
    return {row[1] for row in cursor.fetchall()}


def ensure_column(cursor, table_name, column_name, column_definition=None):
    """Add a column to an old database file if it is missing.

    Only identifiers from MIGRATION_COLUMNS are accepted, so this f-string SQL
    can never receive user input.
    """
    allowed = MIGRATION_COLUMNS.get(table_name, {})
    if column_name not in allowed or not _IDENTIFIER.match(column_name):
        raise ValueError(f"Column {table_name}.{column_name} is not in the migration allowlist.")
    definition = allowed[column_name]
    if column_definition is not None and column_definition != definition:
        raise ValueError(f"Column definition for {table_name}.{column_name} must be {definition!r}.")
    if column_name not in existing_columns(cursor, table_name):
        cursor.execute(f"ALTER TABLE {table_name} ADD COLUMN {column_name} {definition}")


# --------------------------------------------------------------------------
# Schema and migrations
# --------------------------------------------------------------------------

def init_db(db_path):
    """Create tables and upgrade older database files in place."""
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if not db_path.exists():
        # Create the file ourselves so it is never readable by others, not
        # even for a moment. SQLite gives -wal/-shm files the same mode.
        os.close(os.open(db_path, os.O_WRONLY | os.O_CREAT, 0o600))

    with connect(db_path) as connection:
        # WAL lets the history page read while a prediction is being written.
        connection.execute("PRAGMA journal_mode = WAL")
        cursor = connection.cursor()
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS predictions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                attendance REAL NOT NULL,
                previous_marks REAL NOT NULL,
                study_hours REAL NOT NULL,
                assignment_score REAL NOT NULL,
                internal_score REAL NOT NULL,
                backlogs INTEGER NOT NULL,
                weak_subject TEXT NOT NULL,
                learning_style TEXT NOT NULL,
                prediction TEXT NOT NULL,
                risk_level TEXT,
                confidence REAL,
                model_name TEXT,
                reasons TEXT NOT NULL,
                learning_path TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        # Version 1 databases only had the original columns; add the new ones.
        for column_name in MIGRATION_COLUMNS["predictions"]:
            ensure_column(cursor, "predictions", column_name)

        cursor.execute(
            "CREATE INDEX IF NOT EXISTS idx_predictions_created_at ON predictions(created_at)"
        )
        cursor.execute(
            "CREATE INDEX IF NOT EXISTS idx_predictions_prediction ON predictions(prediction)"
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'teacher' CHECK (role IN ('teacher', 'admin')),
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        # One row per logged-in browser. Deleting the row ends that login even
        # if someone kept a copy of the (signed) cookie.
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS auth_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_hash TEXT NOT NULL UNIQUE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            )
            """
        )
        cursor.execute(
            "CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at)"
        )
        # Failed-login counters per (username, client) pair, both stored as
        # keyed hashes. Unknown usernames are tracked exactly like real ones,
        # so lockouts do not reveal which accounts exist. A lock applies only
        # to the client that caused it, so nobody can lock the real teacher out.
        throttle_columns = {row[1] for row in cursor.execute("PRAGMA table_info(login_throttle)")}
        if throttle_columns and "client_key" not in throttle_columns:
            # Version 2 had one counter per username. The table only holds
            # short-lived counters, so it is simply rebuilt.
            cursor.execute("DROP TABLE login_throttle")
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS login_throttle (
                username_key TEXT NOT NULL,
                client_key TEXT NOT NULL,
                failed_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (username_key, client_key)
            )
            """
        )
        cursor.execute(f"PRAGMA user_version = {int(SCHEMA_VERSION)}")

    restrict_permissions(db_path)


def restrict_permissions(db_path):
    """chmod 0600 the database and its WAL files; ignored where chmod fails."""
    for path in (Path(db_path), Path(f"{db_path}-wal"), Path(f"{db_path}-shm")):
        try:
            if path.exists():
                os.chmod(path, 0o600)
        except OSError:
            pass


# --------------------------------------------------------------------------
# Prediction history
# --------------------------------------------------------------------------

def save_prediction(
    db_path,
    student,
    prediction,
    reasons,
    learning_path,
    risk_level=None,
    confidence=None,
    model_name=None,
    class_probabilities=None,
    max_rows=None,
):
    """Insert one prediction and return its id.

    max_rows (if given) caps the table: the oldest rows beyond it are deleted
    in the same transaction, so anonymous predictions cannot grow it forever.
    """
    reason_texts = [str(item["reason"]) for item in reasons]
    path_items = [str(item) for item in learning_path]

    with connect(db_path) as connection:
        cursor = connection.execute(
            """
            INSERT INTO predictions (
                attendance, previous_marks, study_hours, assignment_score,
                internal_score, backlogs, weak_subject, learning_style,
                prediction, risk_level, confidence, model_name,
                reasons, learning_path,
                reasons_json, learning_path_json, class_probabilities
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                float(student["attendance"]),
                float(student["previous_marks"]),
                float(student["study_hours"]),
                float(student["assignment_score"]),
                float(student["internal_score"]),
                int(student["backlogs"]),
                student["weak_subject"],
                student["learning_style"],
                prediction,
                risk_level,
                confidence,
                model_name,
                # The text is stored once, as JSON. The legacy text columns are
                # NOT NULL in old files, so they get "" (old rows keep theirs
                # and are still read by _json_list_or_split).
                "",
                "",
                json.dumps(reason_texts),
                json.dumps(path_items),
                json.dumps(class_probabilities or {}),
            ),
        )
        row_id = cursor.lastrowid
        if max_rows:
            # Delete everything older than the newest max_rows rows.
            connection.execute(
                """
                DELETE FROM predictions
                WHERE id <= (SELECT id FROM predictions ORDER BY id DESC LIMIT 1 OFFSET ?)
                """,
                (int(max_rows),),
            )
        return row_id


def _sqlite_time_to_iso(value):
    """SQLite CURRENT_TIMESTAMP is UTC 'YYYY-MM-DD HH:MM:SS'; return ISO 8601."""
    if not value:
        return None
    text = str(value).strip().replace(" ", "T")
    if not text.endswith("Z") and "+" not in text[10:]:
        text += "Z"
    return text


def _json_list_or_split(json_text, legacy_text):
    if json_text:
        try:
            value = json.loads(json_text)
            if isinstance(value, list):
                return [str(item) for item in value]
        except ValueError:
            pass
    if not legacy_text:
        return []
    return [part for part in str(legacy_text).split(" | ") if part]


def _history_row(row):
    item = {"id": row["id"], "created_at": _sqlite_time_to_iso(row["created_at"])}
    for field in RAW_INPUT_FIELDS:
        item[field] = row[field]
    item.update({
        "prediction": row["prediction"],
        "risk_level": row["risk_level"],
        "confidence": row["confidence"],
        "model_name": row["model_name"],
        "reasons": _json_list_or_split(row["reasons_json"], row["reasons"]),
        "learning_path": _json_list_or_split(row["learning_path_json"], row["learning_path"]),
    })
    return item


def list_predictions(db_path, limit=25, offset=0):
    """Return (items, total) for one page of history, newest first."""
    with connect(db_path) as connection:
        total = connection.execute("SELECT COUNT(*) FROM predictions").fetchone()[0]
        rows = connection.execute(
            """
            SELECT id, created_at, attendance, previous_marks, study_hours,
                   assignment_score, internal_score, backlogs, weak_subject,
                   learning_style, prediction, risk_level, confidence, model_name,
                   reasons, learning_path, reasons_json, learning_path_json
            FROM predictions
            ORDER BY id DESC
            LIMIT ? OFFSET ?
            """,
            (int(limit), int(offset)),
        ).fetchall()
    return [_history_row(row) for row in rows], int(total)


def prediction_stats(db_path, days=14, today=None):
    """Totals per class, average confidence and a per-day count series."""
    today = today or datetime.now(timezone.utc).date()
    first_day = today - timedelta(days=days - 1)

    with connect(db_path) as connection:
        total = connection.execute("SELECT COUNT(*) FROM predictions").fetchone()[0]
        class_rows = connection.execute(
            "SELECT prediction, COUNT(*) AS n FROM predictions GROUP BY prediction"
        ).fetchall()
        average = connection.execute(
            "SELECT AVG(confidence) FROM predictions WHERE confidence IS NOT NULL"
        ).fetchone()[0]
        daily_rows = connection.execute(
            """
            SELECT date(created_at) AS day, COUNT(*) AS n
            FROM predictions
            WHERE created_at >= ?
            GROUP BY day
            """,
            (first_day.isoformat() + " 00:00:00",),
        ).fetchall()

    by_class = {label: 0 for label in PERFORMANCE_CLASSES}
    for row in class_rows:
        if row["prediction"] in by_class:
            by_class[row["prediction"]] = int(row["n"])

    counts_by_day = {row["day"]: int(row["n"]) for row in daily_rows}
    daily = []
    for offset in range(days):
        day = (first_day + timedelta(days=offset)).isoformat()
        daily.append({"date": day, "count": counts_by_day.get(day, 0)})

    return {
        "total_predictions": int(total),
        "by_class": by_class,
        "average_confidence": round(float(average), 2) if average is not None else None,
        "daily": daily,
    }


# --------------------------------------------------------------------------
# Users
# --------------------------------------------------------------------------

def count_users(db_path):
    with connect(db_path) as connection:
        return int(connection.execute("SELECT COUNT(*) FROM users").fetchone()[0])


def create_user(db_path, username, password_hash, role="teacher"):
    with connect(db_path) as connection:
        cursor = connection.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
            (username, password_hash, role),
        )
        return cursor.lastrowid


def create_first_user(db_path, username, password_hash, role="teacher"):
    """Create a user only if the table is empty (safe if two processes start)."""
    with connect(db_path) as connection:
        connection.execute("BEGIN IMMEDIATE")
        existing = connection.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if existing:
            return False
        connection.execute(
            "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
            (username, password_hash, role),
        )
        return True


def get_user_by_username(db_path, username):
    with connect(db_path) as connection:
        row = connection.execute(
            "SELECT id, username, password_hash, role, created_at FROM users WHERE username = ?",
            (username,),
        ).fetchone()
    return dict(row) if row else None


def list_users(db_path):
    with connect(db_path) as connection:
        rows = connection.execute(
            "SELECT id, username, role, created_at FROM users ORDER BY id"
        ).fetchall()
    return [dict(row) for row in rows]


def update_password(db_path, user_id, password_hash):
    """Change a password and end every existing login of that user."""
    with connect(db_path) as connection:
        connection.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?", (password_hash, user_id)
        )
        connection.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user_id,))


# --------------------------------------------------------------------------
# Login sessions
# --------------------------------------------------------------------------

def create_auth_session(db_path, session_hash, user_id, lifetime_seconds, now=None):
    now = int(now if now is not None else time.time())
    with connect(db_path) as connection:
        connection.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (now,))
        connection.execute(
            """
            INSERT INTO auth_sessions (session_hash, user_id, created_at, expires_at)
            VALUES (?, ?, ?, ?)
            """,
            (session_hash, user_id, now, now + int(lifetime_seconds)),
        )


def get_session_user(db_path, session_hash, now=None):
    now = int(now if now is not None else time.time())
    with connect(db_path) as connection:
        row = connection.execute(
            """
            SELECT users.id, users.username, users.role
            FROM auth_sessions
            JOIN users ON users.id = auth_sessions.user_id
            WHERE auth_sessions.session_hash = ? AND auth_sessions.expires_at > ?
            """,
            (session_hash, now),
        ).fetchone()
    return dict(row) if row else None


def delete_auth_session(db_path, session_hash):
    with connect(db_path) as connection:
        connection.execute("DELETE FROM auth_sessions WHERE session_hash = ?", (session_hash,))


# --------------------------------------------------------------------------
# Failed-login throttle
# --------------------------------------------------------------------------

def get_login_throttle(db_path, username_key, client_key):
    with connect(db_path) as connection:
        row = connection.execute(
            """
            SELECT failed_attempts, locked_until FROM login_throttle
            WHERE username_key = ? AND client_key = ?
            """,
            (username_key, client_key),
        ).fetchone()
    if not row:
        return {"failed_attempts": 0, "locked_until": 0}
    return {"failed_attempts": int(row["failed_attempts"]), "locked_until": int(row["locked_until"])}


def reserve_login_attempt(db_path, username_key, client_key, max_failures, lock_seconds, now=None):
    """Check the lock and count this attempt as a failure, in ONE transaction.

    Call it BEFORE checking the password. Returns 0 when the attempt may go
    ahead, or the number of seconds this username stays locked for this
    client. Because the attempt is counted in advance, parallel requests
    cannot all pass the check before any failure is recorded; a successful
    login then removes the counter with clear_login_throttle().

    The attempt that reaches max_failures sets the lock; each further failure
    after a lock doubles the lock time (capped at 16x), i.e. a backoff.
    """
    now = int(now if now is not None else time.time())
    with connect(db_path) as connection:
        connection.execute("BEGIN IMMEDIATE")  # take the write lock before reading
        # Housekeeping: forget stale, unlocked counters after a day.
        connection.execute(
            "DELETE FROM login_throttle WHERE updated_at < ? AND locked_until < ?",
            (now - 86400, now),
        )
        row = connection.execute(
            """
            SELECT failed_attempts, locked_until FROM login_throttle
            WHERE username_key = ? AND client_key = ?
            """,
            (username_key, client_key),
        ).fetchone()
        if row and int(row["locked_until"]) > now:
            return int(row["locked_until"]) - now

        failures = (int(row["failed_attempts"]) if row else 0) + 1
        locked_until = 0
        if failures >= max_failures:
            multiplier = 2 ** min(failures - max_failures, 4)
            locked_until = now + int(lock_seconds) * multiplier
        connection.execute(
            """
            INSERT INTO login_throttle (username_key, client_key, failed_attempts, locked_until, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(username_key, client_key) DO UPDATE SET
                failed_attempts = excluded.failed_attempts,
                locked_until = excluded.locked_until,
                updated_at = excluded.updated_at
            """,
            (username_key, client_key, failures, locked_until, now),
        )
    return 0


def clear_login_throttle(db_path, username_key):
    """Forget every counter of this username, from every client."""
    with connect(db_path) as connection:
        connection.execute("DELETE FROM login_throttle WHERE username_key = ?", (username_key,))
