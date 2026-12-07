"""The application factory.

create_app() builds a fully configured Flask app. Tests call it with
config_overrides (temporary database, test secret key, rate limits off...), so
every test gets an isolated app and the real database is never touched.
"""

import logging
import os
from pathlib import Path

from flask import Flask
from werkzeug.middleware.proxy_fix import ProxyFix

import database
from backend import auth
from backend.batch import InMemoryUploadRequest
from backend.catalogue import Catalogue
from backend.config import build_config, load_or_create_secret_key
from backend.errors import register_error_handlers
from backend.extensions import limiter
from backend.model_service import ModelService
from backend.routes import auth as auth_routes
from backend.routes import classrooms, journeys, pages, public, student, teacher
from backend.security import register_security


def configure_logging(debug):
    """Plain one-line logs to stderr, unless the host app configured logging."""
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(
            level=logging.DEBUG if debug else logging.INFO,
            format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        )


def create_app(config_overrides=None):
    config = build_config(config_overrides)
    if config["DEBUG"] and os.environ.get("FLASK_RUN_FROM_CLI") == "true":
        # `flask run --debug` starts the Werkzeug debugger (it can run code and
        # its /console page would shadow ours) without our loopback check.
        raise RuntimeError(
            "Debug mode is not supported with `flask run`. "
            "Use `.venv/bin/python backend/app.py` with FLASK_DEBUG=1 instead."
        )
    configure_logging(config["DEBUG"])

    app = Flask("backend", static_folder=None)  # pages.py serves frontend/ itself
    app.request_class = InMemoryUploadRequest
    app.config.update(config)
    serverless = bool(app.config.get("DATABASE_URL"))
    if not app.config.get("SECRET_KEY"):
        if serverless:
            # With DATABASE_URL the app must not depend on a writable disk, so
            # it cannot keep a generated key in instance/secret_key.
            raise RuntimeError(
                "SECRET_KEY must be set in the environment when DATABASE_URL is used. "
                "Generate one with: python -c \"import secrets; print(secrets.token_hex(32))\""
            )
        app.config["SECRET_KEY"] = load_or_create_secret_key(app.config["INSTANCE_DIR"])
    if len(app.config["SECRET_KEY"]) < 16:
        raise RuntimeError("SECRET_KEY must be at least 16 characters long.")

    # Keep JSON keys in the order we write them (class_probabilities must be
    # Low, Average, Good, Excellent).
    app.json.sort_keys = False

    if app.config["PROXY_COUNT"]:
        count = int(app.config["PROXY_COUNT"])
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=count, x_proto=count, x_host=count)

    # Storage and accounts
    if serverless:
        engine = database.engine_for(app.config["DATABASE_URL"])
    else:
        Path(app.config["DATABASE_PATH"]).parent.mkdir(parents=True, exist_ok=True)
        engine = database.engine_for(app.config["DATABASE_PATH"])
    database.init_db(engine)
    app.extensions["db"] = engine
    auth.seed_initial_user(app.config, engine)
    app.extensions["ip_failure_tracker"] = auth.IpFailureTracker()
    # VTU catalogue and journey templates: read lazily, synced to the
    # subjects table on first use and whenever subjects.csv changes.
    app.extensions["catalogue"] = Catalogue(app.config["CATALOGUE_DIR"], app.config["JOURNEY_TEMPLATES_PATH"])

    # Model (raises ModelIntegrityError on a hash mismatch: we refuse to start)
    app.extensions["model_service"] = app.config.get("MODEL_SERVICE") or ModelService.from_files(
        app.config["MODEL_PATH"], app.config["MODEL_MANIFEST_PATH"], app.config["METRICS_PATH"]
    )

    # HTTP layers. register_security first so every request (even one that
    # is rate limited) gets a request id, security headers and a log line.
    register_security(app)
    limiter.init_app(app)
    register_error_handlers(app)

    app.url_map.converters["frontend_path"] = pages.FrontendPathConverter
    app.register_blueprint(public.bp)
    app.register_blueprint(auth_routes.bp)
    app.register_blueprint(teacher.bp)
    app.register_blueprint(classrooms.bp)
    app.register_blueprint(journeys.bp)
    app.register_blueprint(student.bp)
    app.register_blueprint(pages.bp)
    return app
