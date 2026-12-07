"""Configuration read from environment variables, with safe defaults.

Everything the app can be tuned with lives here so it is easy to review.
See ``.env.example`` in the project root for the documented list.
"""

from datetime import timedelta
from pathlib import Path
import logging
import os
import secrets

from backend import PROJECT_ROOT

logger = logging.getLogger("studypath.config")

FRONTEND_DIR = PROJECT_ROOT / "frontend"
ML_DIR = PROJECT_ROOT / "ml"


def load_env_file(path=PROJECT_ROOT / ".env"):
    """Load KEY=VALUE lines from a .env file without overriding real env vars.

    A tiny parser instead of python-dotenv: comments (#), blank lines, optional
    ``export`` prefix and matching single/double quotes are supported.
    """
    path = Path(path)
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):]
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)


def _env_flag(name, default=False):
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name, default):
    value = os.environ.get(name)
    if value is None or not value.strip():
        return default
    try:
        return int(value)
    except ValueError as error:
        raise RuntimeError(f"Environment variable {name} must be a whole number.") from error


def _env_list(name):
    value = os.environ.get(name, "")
    return [item.strip().rstrip("/") for item in value.split(",") if item.strip()]


def _project_path(value):
    """Relative paths in settings are relative to the project root, not the cwd."""
    path = Path(value).expanduser()
    return str(path if path.is_absolute() else PROJECT_ROOT / path)


def default_config():
    """Build the configuration dictionary from the current environment."""
    database_path = (
        os.environ.get("STUDYPATH_DB")
        or os.environ.get("STUDENT_PREDICTION_DB")  # name used by the first version
        or str(PROJECT_ROOT / "student_predictions.db")
    )
    https_mode = _env_flag("STUDYPATH_HTTPS")

    return {
        # Server
        "HOST": os.environ.get("HOST", "127.0.0.1"),
        "PORT": _env_int("PORT", 5050),
        "DEBUG": _env_flag("FLASK_DEBUG"),
        "HTTPS_MODE": https_mode,
        "ALLOWED_ORIGINS": _env_list("STUDYPATH_ALLOWED_ORIGINS"),
        # Number of reverse proxies in front of the app (0 = none). Only set this
        # when a proxy really exists, otherwise clients could fake their IP.
        "PROXY_COUNT": _env_int("STUDYPATH_PROXY_COUNT", 0),
        # Host names the app answers to (Flask checks the Host header against
        # them; others get a 400). None = any host.
        "TRUSTED_HOSTS": _env_list("STUDYPATH_TRUSTED_HOSTS") or None,
        # frontend/dev/ holds developer test pages; only served when enabled.
        "SERVE_DEV_PAGES": _env_flag("STUDYPATH_DEV_PAGES"),
        # Paths. DATABASE_URL (PostgreSQL, e.g. Neon) wins over the SQLite file;
        # with it set the app needs no writable disk (see factory.create_app).
        "DATABASE_URL": os.environ.get("DATABASE_URL") or None,
        "DATABASE_PATH": _project_path(database_path),
        "INSTANCE_DIR": _project_path(os.environ.get("STUDYPATH_INSTANCE_DIR") or "instance"),
        "FRONTEND_DIR": str(FRONTEND_DIR),
        # VTU catalogue (subjects.csv, branches.csv) and journey templates.
        "CATALOGUE_DIR": _project_path(os.environ.get("STUDYPATH_CATALOGUE_DIR") or "data/vtu"),
        "JOURNEY_TEMPLATES_PATH": _project_path(
            os.environ.get("STUDYPATH_JOURNEY_TEMPLATES") or "data/journey_templates.json"
        ),
        "MODEL_PATH": str(ML_DIR / "model_package.pkl"),
        "MODEL_MANIFEST_PATH": str(ML_DIR / "model_manifest.json"),
        "METRICS_PATH": str(ML_DIR / "model_metrics.json"),
        # Secrets / sessions. SECRET_KEY None means "load or create instance/secret_key".
        "SECRET_KEY": os.environ.get("SECRET_KEY") or None,
        "SESSION_COOKIE_NAME": "studypath_session",
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "SESSION_COOKIE_SECURE": https_mode,
        "PERMANENT_SESSION_LIFETIME": timedelta(hours=8),
        # First-run account
        "ADMIN_USER": os.environ.get("STUDYPATH_ADMIN_USER") or None,
        "ADMIN_PASSWORD": os.environ.get("STUDYPATH_ADMIN_PASSWORD") or None,
        "MIN_PASSWORD_LENGTH": 10,
        # Brute-force protection
        "LOGIN_MAX_FAILURES": _env_int("STUDYPATH_LOGIN_MAX_FAILURES", 5),
        "LOGIN_LOCK_SECONDS": _env_int("STUDYPATH_LOGIN_LOCK_SECONDS", 15 * 60),
        "LOGIN_IP_MAX_FAILURES": _env_int("STUDYPATH_LOGIN_IP_MAX_FAILURES", 20),
        "LOGIN_IP_WINDOW_SECONDS": 15 * 60,
        # Request size limits. Vercel refuses request bodies over 4.5 MB, so
        # the whole request stays below that; one stored file is at most 4 MiB.
        "MAX_CONTENT_LENGTH": 4_500_000,
        "FILE_MAX_BYTES": 4 * 1024 * 1024,
        # All files of one classroom together (413 storage_full beyond it).
        "FILE_QUOTA_BYTES": _env_int("STUDYPATH_FILE_QUOTA_MB", 200) * 1024 * 1024,
        "MAX_JSON_BYTES": 16 * 1024,
        "BATCH_MAX_ROWS": 20000,
        "BATCH_MAX_COLUMNS": 50,
        "BATCH_MAX_UNZIPPED_BYTES": 25 * 1024 * 1024,
        "HISTORY_MAX_LIMIT": 100,
        # Classrooms
        "MARKS_MAX_ROWS": 20000,
        "ROSTER_MAX_STUDENTS": 2000,
        # Predictions kept in the history table; older ones are deleted.
        "HISTORY_MAX_ROWS": _env_int("STUDYPATH_HISTORY_MAX_ROWS", 5000),
        # Rate limits (flask-limiter syntax). RATELIMIT_ENABLED is read by flask-limiter.
        "RATELIMIT_ENABLED": _env_flag("STUDYPATH_RATELIMIT_ENABLED", True),
        "RATELIMIT_STORAGE_URI": "memory://",
        "RATELIMIT_HEADERS_ENABLED": True,
        "RATE_LIMIT_DEFAULT": "120 per minute",
        "RATE_LIMIT_STATIC": "3000 per minute",
        "RATE_LIMIT_PREDICT": "30 per minute",
        "RATE_LIMIT_SIMULATE": "15 per minute",
        "RATE_LIMIT_LOGIN": os.environ.get("STUDYPATH_RATE_LIMIT_LOGIN") or "5 per minute",
        # Joining a classroom (and changing a password) is limited like a login.
        "RATE_LIMIT_JOIN": os.environ.get("STUDYPATH_RATE_LIMIT_JOIN")
        or os.environ.get("STUDYPATH_RATE_LIMIT_LOGIN") or "5 per minute",
        "RATE_LIMIT_BATCH": "6 per minute",
        "RATE_LIMIT_IMPORT": "10 per minute",
        "RATE_LIMIT_UPLOAD": "20 per minute",
        "RATE_LIMIT_CLASSROOM_READ": "300 per minute",
        "RATE_LIMIT_CLASSROOM_WRITE": "60 per minute",
        # Browser cache lifetime (seconds) for fonts and vendored libraries.
        # Our own pages, scripts, styles and data are always revalidated.
        "STATIC_MAX_AGE": 86400,
    }


def build_config(overrides=None):
    config = default_config()
    if overrides:
        config.update(overrides)
    return config


def load_or_create_secret_key(instance_dir):
    """Return a persistent random secret key stored in instance/secret_key (0600).

    Generated once so sessions survive restarts, never committed (instance/ is
    gitignored), and readable only by the owner.
    """
    instance_dir = Path(instance_dir)
    instance_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    key_path = instance_dir / "secret_key"

    if not key_path.exists():
        _create_secret_key_file(key_path)
    os.chmod(key_path, 0o600)
    key = key_path.read_text(encoding="utf-8").strip()
    if len(key) < 32:
        raise RuntimeError(f"{key_path} is too short; delete it to generate a new key.")
    return key


def _create_secret_key_file(key_path):
    """Create key_path with a new random key, safely if two processes race.

    The key is first written completely to a private temporary file, which is
    then hard-linked to key_path. A link either appears whole or fails because
    the file already exists, so another worker never reads an empty or
    half-written key; if it won the race we simply use its key.
    """
    temp_path = key_path.with_name(f".{key_path.name}.{os.getpid()}.{secrets.token_hex(4)}.tmp")
    descriptor = os.open(temp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(secrets.token_hex(32) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.link(temp_path, key_path)
            logger.info("Generated a new secret key in %s", key_path)
        except FileExistsError:
            pass  # another process created it first
    finally:
        temp_path.unlink(missing_ok=True)


def write_private_file(path, text):
    """Write a file readable only by the owner (mode 0600)."""
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.chmod(path, 0o600)
