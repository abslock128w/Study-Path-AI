"""Shared test fixtures.

Every test app uses a temporary database, a temporary instance/ folder, a
temporary frontend/ folder and a small model trained here, so the tests never
touch student_predictions.db, instance/ or the real ML artefacts (which other
people may be regenerating while the tests run).

PostgreSQL: set STUDYPATH_TEST_DATABASE_URL (e.g.
postgresql://user@localhost:5544/studypath_test) and every test app uses a
fresh, uniquely named schema in that database, dropped after the test.
Without it the tests use a temporary SQLite file.
"""

from pathlib import Path
import hashlib
import json
import os
import secrets
import sys

import joblib
import numpy as np
import pandas as pd
import pytest
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, OneHotEncoder, StandardScaler

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import backend  # noqa: E402,F401  (puts src/ on sys.path)
import database  # noqa: E402
from backend.factory import create_app  # noqa: E402
from model_features import (  # noqa: E402
    CATEGORICAL_FEATURES,
    MODEL_FEATURES,
    NUMERIC_FEATURES,
    RAW_INPUT_COLUMNS,
    build_feature_frame,
)

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
TEST_SECRET = "test-secret-key-0123456789abcdef0123456789"
TEACHER_USER = "teacher1"
TEACHER_PASSWORD = "correct-horse-battery-staple"
CLASSES = ["Low", "Average", "Good", "Excellent"]

VALID_STUDENT = {
    "attendance": 82,
    "previous_marks": 71,
    "study_hours": 3.5,
    "assignment_score": 74,
    "internal_score": 69,
    "backlogs": 0,
    "weak_subject": "mathematics",
    "learning_style": "visual",
}


def _synthetic_students(count, seed):
    rng = np.random.default_rng(seed)
    students = []
    for _ in range(count):
        students.append({
            "attendance": float(rng.integers(30, 101)),
            "previous_marks": float(rng.integers(20, 101)),
            "study_hours": float(round(rng.uniform(0, 8), 1)),
            "assignment_score": float(rng.integers(10, 101)),
            "internal_score": float(rng.integers(10, 101)),
            "backlogs": int(rng.integers(0, 5)),
            "weak_subject": str(rng.choice(["mathematics", "programming", "database", "theory"])),
            "learning_style": str(rng.choice(["visual", "practice", "reading", "mixed"])),
        })
    return students


def _label(student):
    score = (
        student["previous_marks"] * 0.35 + student["assignment_score"] * 0.25
        + student["internal_score"] * 0.40 + student["attendance"] * 0.2
        + student["study_hours"] * 3 - student["backlogs"] * 8
    )
    if score < 70:
        return "Low"
    if score < 88:
        return "Average"
    if score < 102:
        return "Good"
    return "Excellent"


@pytest.fixture(scope="session")
def model_dir(tmp_path_factory):
    """Train a tiny model with the same bundle layout as ml/model_package.pkl."""
    directory = tmp_path_factory.mktemp("model")
    students = _synthetic_students(600, seed=7)
    labels = [_label(student) for student in students]
    encoder = LabelEncoder().fit(CLASSES)

    pipeline = Pipeline([
        ("preprocessor", ColumnTransformer([
            ("num", StandardScaler(), NUMERIC_FEATURES),
            ("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL_FEATURES),
        ])),
        ("model", LogisticRegression(max_iter=2000)),
    ])
    pipeline.fit(build_feature_frame(students), encoder.transform(labels))

    bundle = {
        "version": "test-1",
        "model_name": "Test Logistic Regression",
        "model": pipeline,
        "performance_encoder": encoder,
        "feature_columns": MODEL_FEATURES,
        "classes": CLASSES,
        "explainer_background": pd.DataFrame(students[:64], columns=RAW_INPUT_COLUMNS),
    }
    model_path = directory / "model_package.pkl"
    joblib.dump(bundle, model_path)
    digest = hashlib.sha256(model_path.read_bytes()).hexdigest()
    (directory / "model_manifest.json").write_text(json.dumps({"model_package.pkl": {"sha256": digest}}))
    (directory / "model_metrics.json").write_text(json.dumps({"best_model": "Test Logistic Regression"}))
    return directory


@pytest.fixture
def frontend_dir(tmp_path):
    directory = tmp_path / "frontend"
    (directory / "js").mkdir(parents=True)
    (directory / "css").mkdir()
    (directory / "assets" / "fonts").mkdir(parents=True)
    (directory / "assets" / "data").mkdir(parents=True)
    (directory / "index.html").write_text("<!doctype html><title>index</title>")
    (directory / "console.html").write_text("<!doctype html><title>console</title>")
    (directory / "js" / "app.js").write_text("export const x = 1;")
    (directory / "css" / "site.css").write_text("body{}")
    (directory / "assets" / "fonts" / "a.woff2").write_bytes(b"wOF2fake")
    (directory / "assets" / "data" / "cohort.bin").write_bytes(b"\x00\x01")
    (directory / "assets" / "data" / "cohort.json").write_text("{}")
    (directory / "assets" / "favicon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
    (directory / "vendor" / "gsap").mkdir(parents=True)
    (directory / "vendor" / "gsap" / "gsap.min.js").write_text("/* vendored */")
    (directory / ".secret").write_text("hidden")
    (directory / "notes.py").write_text("print('not served')")
    (tmp_path / "outside.txt").write_text("outside")
    return directory


TEST_DATABASE_URL = os.environ.get("STUDYPATH_TEST_DATABASE_URL") or None
_admin_engine = None


def _postgres_admin():
    global _admin_engine
    if _admin_engine is None:
        from sqlalchemy import create_engine
        from sqlalchemy.pool import NullPool

        _admin_engine = create_engine(
            database.normalise_database_url(TEST_DATABASE_URL), poolclass=NullPool,
            isolation_level="AUTOCOMMIT",
        )
    return _admin_engine


@pytest.fixture(autouse=True)
def test_database_url():
    """None (SQLite) or a PostgreSQL URL whose search_path is a fresh schema."""
    if not TEST_DATABASE_URL:
        yield None
        database.dispose_all()
        return
    from sqlalchemy import text
    from sqlalchemy.engine import make_url

    schema = "test_" + secrets.token_hex(6)
    with _postgres_admin().connect() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    url = make_url(database.normalise_database_url(TEST_DATABASE_URL)).update_query_dict(
        {"options": f"-csearch_path={schema}"}
    )
    yield url.render_as_string(hide_password=False)
    database.dispose_all()
    with _postgres_admin().connect() as connection:
        connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))


@pytest.fixture
def make_app(tmp_path, model_dir, frontend_dir, test_database_url):
    """Build an isolated app; pass overrides to change settings for one test.

    DATABASE_URL=None forces the local SQLite mode (instance/ files) even
    in a PostgreSQL test run.
    """
    def factory(**overrides):
        config = {
            "DATABASE_URL": test_database_url,
            "TESTING": True,
            "SECRET_KEY": TEST_SECRET,
            "DATABASE_PATH": str(tmp_path / "test.db"),
            "INSTANCE_DIR": str(tmp_path / "instance"),
            "FRONTEND_DIR": str(frontend_dir),
            "MODEL_PATH": str(model_dir / "model_package.pkl"),
            "MODEL_MANIFEST_PATH": str(model_dir / "model_manifest.json"),
            "METRICS_PATH": str(model_dir / "model_metrics.json"),
            "ADMIN_USER": TEACHER_USER,
            "ADMIN_PASSWORD": TEACHER_PASSWORD,
            "RATELIMIT_ENABLED": False,
            "ALLOWED_ORIGINS": [],
            "CATALOGUE_DIR": str(FIXTURES_DIR / "vtu"),
            "JOURNEY_TEMPLATES_PATH": str(FIXTURES_DIR / "journey_templates.json"),
        }
        config.update(overrides)
        return create_app(config)
    return factory


@pytest.fixture
def app(make_app):
    return make_app()


@pytest.fixture
def client(app):
    return app.test_client()


def csrf_token(client):
    return client.get("/api/auth/session").get_json()["csrf_token"]


def login(client, username=TEACHER_USER, password=TEACHER_PASSWORD):
    token = csrf_token(client)
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
        headers={"X-CSRF-Token": token},
    )
    return response


@pytest.fixture
def teacher_client(client):
    """A client logged in as a teacher; .csrf holds the current CSRF token."""
    response = login(client)
    assert response.status_code == 200, response.get_json()
    client.csrf = response.get_json()["csrf_token"]
    return client


def db_of(app):
    """The database engine of a test app."""
    return app.extensions["db"]


@pytest.fixture
def fast_hashing(monkeypatch):
    """Cheaper scrypt parameters for tests that create many accounts.

    Only the cost changes (it is stored in each hash); the code path is the
    same, so the classroom tests stay fast without testing anything less.
    """
    from werkzeug.security import generate_password_hash

    from backend import auth

    monkeypatch.setattr(
        auth, "hash_password", lambda password: generate_password_hash(password, method="scrypt:1024:8:1")
    )
