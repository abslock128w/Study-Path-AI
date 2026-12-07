"""Storage for prediction history, accounts and classrooms (SQLAlchemy Core).

The same code runs on SQLite (local use and tests) and on PostgreSQL (the
hosted version, e.g. Neon). Design rules (worth knowing for the viva):
* Every query is built with SQLAlchemy Core, so values are always sent as
  bound parameters, never pasted into SQL text.
* The only SQL built with an f-string is the SQLite migration helper, and it
  refuses any table/column that is not in the hard-coded allowlist below.
* Callers pass ``db``: an Engine, a database URL or a SQLite file path. One
  engine per database is kept in a small registry (engine_for), so tests can
  use a temporary file or schema and never touch the real database.
* No IP addresses or other personal data of visitors are stored. Passwords
  are stored only as scrypt hashes; login session ids, attempted usernames and
  client addresses (for the login throttle) only as hashes.
* A SQLite database file (and its -wal/-shm companions) is readable by the
  owner only (mode 0600).
* Times are stored as naive UTC datetimes written by Python (not by the
  database clock), so SQLite and PostgreSQL behave the same.
"""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import logging
import os
import re
import threading
import time

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, Column, Date, DateTime, Float, ForeignKey,
    Index, Integer, LargeBinary, MetaData, String, Table, Text, UniqueConstraint,
    create_engine, event, func, select, text,
)
from sqlalchemy.dialects import postgresql as pg_dialect
from sqlalchemy.dialects import sqlite as sqlite_dialect
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.schema import CreateIndex, CreateTable

logger = logging.getLogger("studypath.database")

SCHEMA_VERSION = 5
PERFORMANCE_CLASSES = ["Low", "Average", "Good", "Excellent"]
USER_ROLES = ("teacher", "admin", "mentor", "student")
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
    # Version 5: the personal code a student needs to join again after a reset.
    "students": {
        "rejoin_code_hash": "TEXT",
    },
}
_IDENTIFIER = re.compile(r"^[a-z_][a-z0-9_]*$")


def utcnow():
    """The current time as a naive UTC datetime (what every table stores)."""
    return datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)


# --------------------------------------------------------------------------
# Tables
# --------------------------------------------------------------------------

metadata = MetaData()

predictions = Table(
    "predictions", metadata,
    Column("id", Integer, primary_key=True),
    Column("attendance", Float, nullable=False),
    Column("previous_marks", Float, nullable=False),
    Column("study_hours", Float, nullable=False),
    Column("assignment_score", Float, nullable=False),
    Column("internal_score", Float, nullable=False),
    Column("backlogs", Integer, nullable=False),
    Column("weak_subject", Text, nullable=False),
    Column("learning_style", Text, nullable=False),
    Column("prediction", Text, nullable=False),
    Column("risk_level", Text),
    Column("confidence", Float),
    Column("model_name", Text),
    # Legacy text columns (NOT NULL in old files); new rows store "" here and
    # the real text as JSON in reasons_json / learning_path_json.
    Column("reasons", Text, nullable=False),
    Column("learning_path", Text, nullable=False),
    Column("created_at", DateTime, server_default=func.current_timestamp()),
    Column("class_probabilities", Text),
    Column("reasons_json", Text),
    Column("learning_path_json", Text),
    Index("idx_predictions_created_at", "created_at"),
    Index("idx_predictions_prediction", "prediction"),
    sqlite_autoincrement=True,
)

users = Table(
    "users", metadata,
    Column("id", Integer, primary_key=True),
    Column("username", String(64), nullable=False),
    Column("password_hash", Text, nullable=False),
    Column("role", String(16), nullable=False, server_default="teacher"),
    Column("display_name", String(120)),
    Column("created_at", DateTime, nullable=False, server_default=func.current_timestamp()),
    CheckConstraint(
        "role IN ('teacher', 'admin', 'mentor', 'student')", name="ck_users_role"
    ),
    sqlite_autoincrement=True,
)
# Usernames are unique without regard to case ("Alice" = "alice").
Index("uq_users_username_lower", func.lower(users.c.username), unique=True)

# One row per logged-in browser. Deleting the row ends that login even if
# someone kept a copy of the (signed) cookie.
auth_sessions = Table(
    "auth_sessions", metadata,
    Column("id", Integer, primary_key=True),
    Column("session_hash", String(64), nullable=False, unique=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
    Column("created_at", BigInteger, nullable=False),
    Column("expires_at", BigInteger, nullable=False),
    Index("idx_auth_sessions_expires", "expires_at"),
    Index("idx_auth_sessions_user", "user_id"),
    sqlite_autoincrement=True,
)

# Failed-login counters per (username, client) pair, both stored as keyed
# hashes. Unknown usernames are tracked exactly like real ones, so lockouts
# do not reveal which accounts exist. A lock applies only to the client that
# caused it, so nobody can lock the real teacher out.
login_throttle = Table(
    "login_throttle", metadata,
    Column("username_key", String(64), primary_key=True),
    Column("client_key", String(64), primary_key=True),
    Column("failed_attempts", Integer, nullable=False, server_default="0"),
    Column("locked_until", BigInteger, nullable=False, server_default="0"),
    Column("updated_at", BigInteger, nullable=False),
)

# Small key/value table: schema version, catalogue file hash.
meta = Table(
    "meta", metadata,
    Column("key", String(64), primary_key=True),
    Column("value", Text, nullable=False),
)

# ---- Classrooms ---------------------------------------------------------------

classrooms = Table(
    "classrooms", metadata,
    Column("id", Integer, primary_key=True),
    Column("name", String(120), nullable=False),
    Column("branch", String(16), nullable=False),
    Column("scheme", String(8), nullable=False),
    Column("semester", Integer, nullable=False),
    Column("section", String(10), nullable=False, server_default=""),
    Column("join_code", String(8), nullable=False, unique=True),
    Column("joining_open", Boolean, nullable=False, server_default="1"),
    Column("class_teacher_id", Integer, ForeignKey("users.id"), nullable=False),
    Column("created_at", DateTime, nullable=False),
    Index("idx_classrooms_teacher", "class_teacher_id"),
)

classroom_mentors = Table(
    "classroom_mentors", metadata,
    Column("classroom_id", Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Index("idx_classroom_mentors_user", "user_id"),
)

students = Table(
    "students", metadata,
    Column("id", Integer, primary_key=True),
    Column("classroom_id", Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False),
    Column("usn", String(20), nullable=False),
    Column("name", String(120), nullable=False),
    Column("mentor_id", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="SET NULL"), unique=True),
    Column("joined_at", DateTime),
    # Set when the class teacher resets the student's access: a hash of the
    # one-time personal code they must give at the next join (never the code).
    Column("rejoin_code_hash", Text),
    UniqueConstraint("classroom_id", "usn", name="uq_students_classroom_usn"),
    Index("idx_students_mentor", "mentor_id"),
)

# The VTU catalogue, loaded from data/vtu/subjects.csv (see backend/catalogue.py).
# A subject code is unique within one scheme + branch.
subjects = Table(
    "subjects", metadata,
    Column("id", Integer, primary_key=True),
    Column("scheme", String(8), nullable=False),
    Column("branch", String(16), nullable=False),
    Column("semester", Integer, nullable=False),
    Column("code", String(20), nullable=False),
    Column("title", String(200), nullable=False),
    Column("credits", Float),
    Column("type", String(40), nullable=False, server_default=""),
    Column("areas", String(80), nullable=False, server_default=""),
    Column("elective", Boolean, nullable=False, server_default="0"),
    Column("cie_max", Integer, nullable=False, server_default="50"),
    Column("see_max", Integer, nullable=False, server_default="50"),
    UniqueConstraint("scheme", "branch", "code", name="uq_subjects_scheme_branch_code"),
    Index("idx_subjects_scheme_branch_semester", "scheme", "branch", "semester"),
)

marks = Table(
    "marks", metadata,
    Column("id", Integer, primary_key=True),
    Column("student_id", Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False),
    Column("subject_code", String(20), nullable=False),
    Column("semester", Integer, nullable=False),
    Column("cie", Float, nullable=False),
    Column("see", Float),
    Column("total", Float, nullable=False),
    # "pass", "fail" or "pending" (CIE known, semester-end exam still to come).
    Column("result", String(8), nullable=False),
    Column("exam", String(40)),
    Column("updated_by", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    Column("updated_at", DateTime, nullable=False),
    UniqueConstraint("student_id", "subject_code", name="uq_marks_student_subject"),
)

files = Table(
    "files", metadata,
    Column("id", Integer, primary_key=True),
    Column("classroom_id", Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False),
    Column("name", String(120), nullable=False),
    Column("content_type", String(100), nullable=False),
    Column("size", Integer, nullable=False),
    Column("data", LargeBinary, nullable=False),
    Column("uploaded_by", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    Column("created_at", DateTime, nullable=False),
    Index("idx_files_classroom", "classroom_id"),
)

journeys = Table(
    "journeys", metadata,
    Column("id", Integer, primary_key=True),
    Column("classroom_id", Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False),
    Column("title", String(160), nullable=False),
    Column("area", String(20)),
    Column("description", Text, nullable=False, server_default=""),
    Column("source", String(8), nullable=False, server_default="staff"),
    Column("created_by", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    Column("created_at", DateTime, nullable=False),
    Index("idx_journeys_classroom", "classroom_id"),
)
# At most one built-in ("auto") journey per area in a classroom.
_auto_only = journeys.c.source == "auto"
Index(
    "uq_journeys_auto_area", journeys.c.classroom_id, journeys.c.area, unique=True,
    sqlite_where=_auto_only, postgresql_where=_auto_only,
)

journey_steps = Table(
    "journey_steps", metadata,
    Column("id", Integer, primary_key=True),
    Column("journey_id", Integer, ForeignKey("journeys.id", ondelete="CASCADE"), nullable=False),
    Column("position", Integer, nullable=False),
    Column("title", String(160), nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("kind", String(12), nullable=False),
    Column("resource_url", String(500), nullable=False, server_default=""),
    Column("resource_label", String(120), nullable=False, server_default=""),
    Column("file_id", Integer, ForeignKey("files.id", ondelete="SET NULL")),
    Index("idx_journey_steps_journey", "journey_id", "position"),
)

journey_assignments = Table(
    "journey_assignments", metadata,
    Column("journey_id", Integer, ForeignKey("journeys.id", ondelete="CASCADE"), primary_key=True),
    Column("student_id", Integer, ForeignKey("students.id", ondelete="CASCADE"), primary_key=True),
    Column("assigned_by", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    Column("assigned_at", DateTime, nullable=False),
    Index("idx_journey_assignments_student", "student_id"),
)

step_progress = Table(
    "step_progress", metadata,
    Column("step_id", Integer, ForeignKey("journey_steps.id", ondelete="CASCADE"), primary_key=True),
    Column("student_id", Integer, ForeignKey("students.id", ondelete="CASCADE"), primary_key=True),
    Column("opened_at", DateTime),
    Column("completed_at", DateTime),
    Index("idx_step_progress_student", "student_id"),
)

assignments = Table(
    "assignments", metadata,
    Column("id", Integer, primary_key=True),
    Column("classroom_id", Integer, ForeignKey("classrooms.id", ondelete="CASCADE"), nullable=False),
    Column("title", String(160), nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("subject_code", String(20)),
    Column("link", String(500)),
    Column("file_id", Integer, ForeignKey("files.id", ondelete="SET NULL")),
    Column("due_date", Date),
    Column("audience", String(10), nullable=False),
    Column("created_by", Integer, ForeignKey("users.id", ondelete="SET NULL")),
    Column("created_at", DateTime, nullable=False),
    Index("idx_assignments_classroom", "classroom_id"),
)

assignment_targets = Table(
    "assignment_targets", metadata,
    Column("assignment_id", Integer, ForeignKey("assignments.id", ondelete="CASCADE"), primary_key=True),
    Column("student_id", Integer, ForeignKey("students.id", ondelete="CASCADE"), primary_key=True),
    Index("idx_assignment_targets_student", "student_id"),
)

assignment_status = Table(
    "assignment_status", metadata,
    Column("assignment_id", Integer, ForeignKey("assignments.id", ondelete="CASCADE"), primary_key=True),
    Column("student_id", Integer, ForeignKey("students.id", ondelete="CASCADE"), primary_key=True),
    Column("done_at", DateTime, nullable=False),
)


# --------------------------------------------------------------------------
# Engines
# --------------------------------------------------------------------------

_engines = {}
_engines_lock = threading.Lock()


def normalise_database_url(url):
    """Accept postgres:// and postgresql:// URLs (Neon, Heroku style) for psycopg 3.

    Query options such as sslmode=require and channel_binding=require are kept
    and passed on to libpq unchanged.
    """
    url = str(url).strip()
    for prefix in ("postgres://", "postgresql://", "postgresql+psycopg2://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def is_url(db):
    return "://" in str(db)


def _create_private_file(path):
    """Create the SQLite file ourselves so it is never readable by others,
    not even for a moment. SQLite gives -wal/-shm files the same mode."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        os.close(os.open(path, os.O_WRONLY | os.O_CREAT, 0o600))


def _sqlite_engine(url):
    # hide_parameters: database errors must never carry the values of a
    # statement (password hashes, names) into exception text and so into logs.
    engine = create_engine(url, connect_args={"timeout": 5.0}, hide_parameters=True)

    @event.listens_for(engine, "connect")
    def on_connect(dbapi_connection, _record):
        # Let SQLAlchemy (not the sqlite3 module) decide when a transaction
        # starts, so "BEGIN IMMEDIATE" below really is the first statement.
        dbapi_connection.isolation_level = None
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.execute("PRAGMA busy_timeout = 5000")
        cursor.close()

    @event.listens_for(engine, "begin")
    def on_begin(connection):
        # write() asks for IMMEDIATE: take the write lock before reading, so a
        # read-then-write transaction can never be overtaken by another writer.
        if connection.get_execution_options().get("sqlite_begin") == "IMMEDIATE":
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        else:
            connection.exec_driver_sql("BEGIN")

    return engine


def _postgres_engine(url):
    # Serverless friendly: few connections per process, checked before use
    # (Neon closes idle connections), recycled after 5 minutes. Automatic
    # prepared statements are off so PgBouncer-style poolers work.
    return create_engine(
        url,
        pool_size=2,
        max_overflow=3,
        pool_timeout=15,
        pool_pre_ping=True,
        pool_recycle=300,
        connect_args={"prepare_threshold": None, "connect_timeout": 10},
        hide_parameters=True,  # see _sqlite_engine
    )


def engine_for(db):
    """Return the shared Engine for an Engine, a database URL or a SQLite path."""
    if isinstance(db, Engine):
        return db
    key = normalise_database_url(db) if is_url(db) else str(Path(db))
    with _engines_lock:
        engine = _engines.get(key)
        if engine is None:
            if is_url(key):
                url = make_url(key)
                if url.get_backend_name() == "sqlite":
                    if url.database:
                        _create_private_file(url.database)
                    engine = _sqlite_engine(url)
                elif url.get_backend_name() == "postgresql":
                    engine = _postgres_engine(url)
                else:
                    raise ValueError("Only SQLite and PostgreSQL databases are supported.")
            else:
                _create_private_file(key)
                engine = _sqlite_engine(f"sqlite:///{key}")
            _engines[key] = engine
    return engine


def dispose_engine(db):
    """Close the pooled connections of one database and forget its engine."""
    key = normalise_database_url(db) if is_url(db) else str(Path(db))
    with _engines_lock:
        engine = _engines.pop(key, None)
    if engine is not None:
        engine.dispose()


def dispose_all():
    with _engines_lock:
        engines = list(_engines.values())
        _engines.clear()
    for engine in engines:
        engine.dispose()


def is_sqlite(db):
    return engine_for(db).dialect.name == "sqlite"


@contextmanager
def read(db):
    """A connection for reading; whatever it did is rolled back on exit."""
    with engine_for(db).connect() as connection:
        yield connection


@contextmanager
def write(db):
    """A transaction: commit on success, roll back on error.

    On SQLite it starts with BEGIN IMMEDIATE (the write lock is taken first);
    PostgreSQL ignores the option and uses its normal row locking.
    """
    with engine_for(db).connect() as connection:
        connection.execution_options(sqlite_begin="IMMEDIATE")
        with connection.begin():
            yield connection


def upsert(connection, table):
    """INSERT ... ON CONFLICT for the dialect of this connection."""
    if connection.dialect.name == "postgresql":
        return pg_dialect.insert(table)
    return sqlite_dialect.insert(table)


# --------------------------------------------------------------------------
# SQLite migration helpers (old database files)
# --------------------------------------------------------------------------

def existing_columns(cursor, table_name):
    if table_name not in MIGRATION_COLUMNS or not _IDENTIFIER.match(table_name):
        raise ValueError(f"Table {table_name!r} is not in the migration allowlist.")
    cursor.execute(f"PRAGMA table_info({table_name})")
    return {row[1] for row in cursor.fetchall()}


def ensure_column(cursor, table_name, column_name, column_definition=None):
    """Add a column to an old SQLite file if it is missing.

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


def _sqlite_columns(cursor, table_name):
    cursor.execute("SELECT name FROM pragma_table_info(?)", (table_name,))
    return {row[0] for row in cursor.fetchall()}


def _rebuild_users_table(cursor):
    """Give an old users table the new roles and the display_name column.

    SQLite cannot change a CHECK constraint, so the table is rebuilt the way
    the SQLite manual describes: create the new table, copy every row (ids
    kept, so logins stay valid), drop the old one, rename. Foreign keys are
    switched off meanwhile so auth_sessions rows are not cascaded away.
    """
    new_table = users.to_metadata(MetaData(), name="users_new")
    create_sql = str(CreateTable(new_table).compile(dialect=sqlite_dialect.dialect()))
    cursor.execute("PRAGMA foreign_keys = OFF")
    try:
        cursor.execute("BEGIN IMMEDIATE")
        try:
            cursor.execute("DROP TABLE IF EXISTS users_new")
            cursor.execute(create_sql)
            cursor.execute(
                "INSERT INTO users_new (id, username, password_hash, role, display_name, created_at)"
                " SELECT id, username, password_hash, role, NULL, created_at FROM users"
            )
            cursor.execute("DROP TABLE users")
            cursor.execute("ALTER TABLE users_new RENAME TO users")
            cursor.execute("PRAGMA foreign_key_check")
            if cursor.fetchall():
                raise RuntimeError("Foreign key check failed while migrating the users table.")
            cursor.execute("COMMIT")
        except Exception:
            cursor.execute("ROLLBACK")
            raise
    finally:
        cursor.execute("PRAGMA foreign_keys = ON")
    logger.info("Migrated the users table (new roles and display_name).")


def _migrate_sqlite(engine):
    """Upgrade older SQLite files in place, before create_all()."""
    raw = engine.raw_connection()
    try:
        cursor = raw.cursor()
        # WAL lets the history page read while a prediction is being written.
        cursor.execute("PRAGMA journal_mode = WAL")
        cursor.fetchall()
        tables = {row[0] for row in cursor.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        if "predictions" in tables:
            # Version 1 databases only had the original columns; add the new ones.
            for column_name in MIGRATION_COLUMNS["predictions"]:
                ensure_column(cursor, "predictions", column_name)
        if "login_throttle" in tables and "client_key" not in _sqlite_columns(cursor, "login_throttle"):
            # Version 2 had one counter per username. The table only holds
            # short-lived counters, so it is simply rebuilt.
            cursor.execute("DROP TABLE login_throttle")
        if "users" in tables and "display_name" not in _sqlite_columns(cursor, "users"):
            _rebuild_users_table(cursor)
        if "students" in tables:
            # Version 5 (a reset student needs a personal code to join again).
            for column_name in MIGRATION_COLUMNS["students"]:
                ensure_column(cursor, "students", column_name)
        cursor.close()
    finally:
        raw.close()


def _set_sqlite_user_version(engine):
    raw = engine.raw_connection()
    try:
        raw.cursor().execute(f"PRAGMA user_version = {int(SCHEMA_VERSION)}")
    finally:
        raw.close()


# --------------------------------------------------------------------------
# Schema
# --------------------------------------------------------------------------

def _stored_schema_version(engine):
    try:
        with engine.connect() as connection:
            value = connection.execute(select(meta.c.value).where(meta.c.key == "schema_version")).scalar()
    except SQLAlchemyError:
        return None  # no meta table yet
    return value


def init_db(db):
    """Create missing tables and upgrade older databases. Safe to run often."""
    engine = engine_for(db)
    if engine.dialect.name == "sqlite":
        _migrate_sqlite(engine)
        metadata.create_all(engine)
        # create_all() skips tables that exist; make sure their indexes do too
        # (the rebuilt users table needs its case-insensitive unique index).
        with write(engine) as connection:
            for table in metadata.sorted_tables:
                for index in table.indexes:
                    connection.execute(CreateIndex(index, if_not_exists=True))
        with write(engine) as connection:
            _set_meta(connection, "schema_version", str(SCHEMA_VERSION))
        _set_sqlite_user_version(engine)
        if engine.url.database:
            restrict_permissions(engine.url.database)
        return engine

    # PostgreSQL: a cold start only reads one row when the schema is current.
    if _stored_schema_version(engine) == str(SCHEMA_VERSION):
        return engine
    with engine.begin() as connection:
        # Two instances starting at once must not both create the tables.
        connection.execute(text("SELECT pg_advisory_xact_lock(4242001)"))
        metadata.create_all(connection)
        for statement in POSTGRES_UPGRADES:
            connection.execute(text(statement))
        _set_meta(connection, "schema_version", str(SCHEMA_VERSION))
    return engine


# Changes to tables that already existed in an older PostgreSQL database
# (create_all() only adds missing tables). Fixed statements, no user input;
# each one is harmless when the change is already there.
POSTGRES_UPGRADES = (
    # Version 5
    "ALTER TABLE students ADD COLUMN IF NOT EXISTS rejoin_code_hash TEXT",
    "ALTER TABLE marks ALTER COLUMN result TYPE VARCHAR(8)",
)


def _set_meta(connection, key, value):
    statement = upsert(connection, meta).values(key=key, value=value)
    connection.execute(statement.on_conflict_do_update(index_elements=["key"], set_={"value": value}))


def get_meta(db, key):
    with read(db) as connection:
        return connection.execute(select(meta.c.value).where(meta.c.key == key)).scalar()


def set_meta(db, key, value):
    with write(db) as connection:
        _set_meta(connection, key, value)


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
    db,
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

    with write(db) as connection:
        row_id = connection.execute(
            predictions.insert().values(
                attendance=float(student["attendance"]),
                previous_marks=float(student["previous_marks"]),
                study_hours=float(student["study_hours"]),
                assignment_score=float(student["assignment_score"]),
                internal_score=float(student["internal_score"]),
                backlogs=int(student["backlogs"]),
                weak_subject=student["weak_subject"],
                learning_style=student["learning_style"],
                prediction=prediction,
                risk_level=risk_level,
                confidence=confidence,
                model_name=model_name,
                # The text is stored once, as JSON (see the table comment).
                reasons="",
                learning_path="",
                reasons_json=json.dumps(reason_texts),
                learning_path_json=json.dumps(path_items),
                class_probabilities=json.dumps(class_probabilities or {}),
                created_at=utcnow(),
            )
        ).inserted_primary_key[0]
        if max_rows:
            # Delete everything older than the newest max_rows rows.
            cutoff = connection.execute(
                select(predictions.c.id).order_by(predictions.c.id.desc()).limit(1).offset(int(max_rows))
            ).scalar()
            if cutoff is not None:
                connection.execute(predictions.delete().where(predictions.c.id <= cutoff))
        return int(row_id)


def iso_utc(value):
    """A stored UTC time (datetime or SQLite text) as ISO 8601 with a Z."""
    if not value:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value.replace(microsecond=0).isoformat() + "Z"
    text_value = str(value).strip().replace(" ", "T")
    if not text_value.endswith("Z") and "+" not in text_value[10:]:
        text_value += "Z"
    return text_value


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
    item = {"id": row["id"], "created_at": iso_utc(row["created_at"])}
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


def list_predictions(db, limit=25, offset=0):
    """Return (items, total) for one page of history, newest first."""
    with read(db) as connection:
        total = connection.execute(select(func.count()).select_from(predictions)).scalar()
        rows = connection.execute(
            select(predictions).order_by(predictions.c.id.desc()).limit(int(limit)).offset(int(offset))
        ).mappings().all()
    return [_history_row(row) for row in rows], int(total)


def prediction_stats(db, days=14, today=None):
    """Totals per class, average confidence and a per-day count series."""
    today = today or datetime.now(timezone.utc).date()
    first_day = today - timedelta(days=days - 1)
    day = func.date(predictions.c.created_at)

    with read(db) as connection:
        total = connection.execute(select(func.count()).select_from(predictions)).scalar()
        class_rows = connection.execute(
            select(predictions.c.prediction, func.count().label("n")).group_by(predictions.c.prediction)
        ).all()
        average = connection.execute(
            select(func.avg(predictions.c.confidence)).where(predictions.c.confidence.isnot(None))
        ).scalar()
        daily_rows = connection.execute(
            select(day.label("day"), func.count().label("n"))
            .where(predictions.c.created_at >= datetime.combine(first_day, datetime.min.time()))
            .group_by(day)
        ).all()

    by_class = {label: 0 for label in PERFORMANCE_CLASSES}
    for prediction, count in class_rows:
        if prediction in by_class:
            by_class[prediction] = int(count)

    # SQLite's date() gives text, PostgreSQL's a date: compare as ISO text.
    counts_by_day = {str(row_day)[:10]: int(count) for row_day, count in daily_rows}
    daily = []
    for offset in range(days):
        date_text = (first_day + timedelta(days=offset)).isoformat()
        daily.append({"date": date_text, "count": counts_by_day.get(date_text, 0)})

    return {
        "total_predictions": int(total),
        "by_class": by_class,
        "average_confidence": round(float(average), 2) if average is not None else None,
        "daily": daily,
    }


# --------------------------------------------------------------------------
# Users
# --------------------------------------------------------------------------

USER_COLUMNS = (users.c.id, users.c.username, users.c.role, users.c.display_name, users.c.created_at)


def username_matches(username):
    """Case-insensitive username comparison, done by the database on both sides."""
    return func.lower(users.c.username) == func.lower(username)


def count_users(db):
    with read(db) as connection:
        return int(connection.execute(select(func.count()).select_from(users)).scalar())


def insert_user(connection, username, password_hash, role="teacher", display_name=None):
    """Insert a user inside an existing transaction and return its id."""
    if role not in USER_ROLES:
        raise ValueError(f"Unknown role {role!r}.")
    return int(connection.execute(
        users.insert().values(
            username=username, password_hash=password_hash, role=role,
            display_name=display_name, created_at=utcnow(),
        )
    ).inserted_primary_key[0])


def create_user(db, username, password_hash, role="teacher", display_name=None):
    with write(db) as connection:
        return insert_user(connection, username, password_hash, role, display_name)


def create_first_user(db, username, password_hash, role="teacher"):
    """Create a user only if the table is empty (safe if two processes start)."""
    with write(db) as connection:
        if connection.dialect.name == "postgresql":
            connection.execute(text("SELECT pg_advisory_xact_lock(4242002)"))
        existing = connection.execute(select(func.count()).select_from(users)).scalar()
        if existing:
            return False
        insert_user(connection, username, password_hash, role)
        return True


def get_user_by_username(db, username):
    with read(db) as connection:
        row = connection.execute(
            select(*USER_COLUMNS, users.c.password_hash).where(username_matches(username))
        ).mappings().first()
    return dict(row) if row else None


def get_user(db, user_id):
    with read(db) as connection:
        row = connection.execute(select(*USER_COLUMNS).where(users.c.id == user_id)).mappings().first()
    return dict(row) if row else None


def list_users(db):
    with read(db) as connection:
        rows = connection.execute(select(*USER_COLUMNS).order_by(users.c.id)).mappings().all()
    return [dict(row) for row in rows]


def update_password(db, user_id, password_hash):
    """Change a password and end every existing login of that user."""
    with write(db) as connection:
        connection.execute(users.update().where(users.c.id == user_id).values(password_hash=password_hash))
        connection.execute(auth_sessions.delete().where(auth_sessions.c.user_id == user_id))


def delete_users(connection, user_ids):
    """Delete accounts (their login sessions go with them) inside a transaction."""
    user_ids = [user_id for user_id in user_ids if user_id is not None]
    if not user_ids:
        return 0
    connection.execute(auth_sessions.delete().where(auth_sessions.c.user_id.in_(user_ids)))
    return connection.execute(users.delete().where(users.c.id.in_(user_ids))).rowcount


# --------------------------------------------------------------------------
# Login sessions
# --------------------------------------------------------------------------

def create_auth_session(db, session_hash, user_id, lifetime_seconds, now=None):
    now = int(now if now is not None else time.time())
    with write(db) as connection:
        connection.execute(auth_sessions.delete().where(auth_sessions.c.expires_at <= now))
        connection.execute(auth_sessions.insert().values(
            session_hash=session_hash, user_id=user_id, created_at=now,
            expires_at=now + int(lifetime_seconds),
        ))


def get_session_user(db, session_hash, now=None):
    now = int(now if now is not None else time.time())
    with read(db) as connection:
        row = connection.execute(
            select(users.c.id, users.c.username, users.c.role, users.c.display_name)
            .select_from(auth_sessions.join(users, users.c.id == auth_sessions.c.user_id))
            .where(auth_sessions.c.session_hash == session_hash, auth_sessions.c.expires_at > now)
        ).mappings().first()
    return dict(row) if row else None


def delete_auth_session(db, session_hash):
    with write(db) as connection:
        connection.execute(auth_sessions.delete().where(auth_sessions.c.session_hash == session_hash))


# --------------------------------------------------------------------------
# Failed-login throttle
# --------------------------------------------------------------------------

def get_login_throttle(db, username_key, client_key):
    with read(db) as connection:
        row = connection.execute(
            select(login_throttle.c.failed_attempts, login_throttle.c.locked_until).where(
                login_throttle.c.username_key == username_key,
                login_throttle.c.client_key == client_key,
            )
        ).first()
    if not row:
        return {"failed_attempts": 0, "locked_until": 0}
    return {"failed_attempts": int(row[0]), "locked_until": int(row[1])}


def reserve_login_attempt(db, username_key, client_key, max_failures, lock_seconds, now=None):
    """Check the lock and count this attempt as a failure, in ONE transaction.

    Call it BEFORE checking the password. Returns 0 when the attempt may go
    ahead, or the number of seconds this username stays locked for this
    client. Because the attempt is counted in advance, parallel requests
    cannot all pass the check before any failure is recorded; a successful
    login then removes the counter with clear_login_throttle().

    Atomicity: on SQLite the transaction starts with BEGIN IMMEDIATE (one
    writer at a time). On PostgreSQL the counter row is first created if
    missing (INSERT ... ON CONFLICT DO NOTHING) and then locked with
    SELECT ... FOR UPDATE, so parallel attempts queue on that row.

    The attempt that reaches max_failures sets the lock; each further failure
    after a lock doubles the lock time (capped at 16x), i.e. a backoff.
    """
    now = int(now if now is not None else time.time())
    key_filter = (login_throttle.c.username_key == username_key, login_throttle.c.client_key == client_key)
    with write(db) as connection:
        # Housekeeping: forget stale, unlocked counters after a day.
        connection.execute(login_throttle.delete().where(
            login_throttle.c.updated_at < now - 86400, login_throttle.c.locked_until < now,
        ))
        connection.execute(
            upsert(connection, login_throttle)
            .values(username_key=username_key, client_key=client_key,
                    failed_attempts=0, locked_until=0, updated_at=now)
            .on_conflict_do_nothing(index_elements=["username_key", "client_key"])
        )
        row = connection.execute(
            select(login_throttle.c.failed_attempts, login_throttle.c.locked_until)
            .where(*key_filter).with_for_update()
        ).first()
        if int(row[1]) > now:
            return int(row[1]) - now

        failures = int(row[0]) + 1
        locked_until = 0
        if failures >= max_failures:
            multiplier = 2 ** min(failures - max_failures, 4)
            locked_until = now + int(lock_seconds) * multiplier
        connection.execute(
            login_throttle.update().where(*key_filter)
            .values(failed_attempts=failures, locked_until=locked_until, updated_at=now)
        )
    return 0


def clear_login_throttle(db, username_key, client_key=None):
    """Forget the counter of this username for one client.

    A successful login clears only its own (username, client) row: a lock
    that an attacker earned from another address stays. client_key=None
    clears the username for every client (an administrator resetting a
    password with manage.py).
    """
    query = login_throttle.delete().where(login_throttle.c.username_key == username_key)
    if client_key is not None:
        query = query.where(login_throttle.c.client_key == client_key)
    with write(db) as connection:
        connection.execute(query)
