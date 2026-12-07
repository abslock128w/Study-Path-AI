"""Serves the frontend (HTML pages and static assets) from frontend/.

Rules: only existing files inside frontend/ are served, no path segment may
start with '.', symlinks that point outside frontend/ are refused, and only
known file types are served, each with an explicit MIME type (ES modules need
text/javascript). Unknown paths return a plain 404, never index.html.
The developer test pages in frontend/dev/ are only served when
SERVE_DEV_PAGES is on (STUDYPATH_DEV_PAGES=1).
"""

from pathlib import Path

from flask import Blueprint, abort, current_app, send_file
from werkzeug.routing import PathConverter

from backend.extensions import config_limit, limiter

bp = Blueprint("pages", __name__)

MIME_TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".map": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".bin": "application/octet-stream",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".webmanifest": "application/manifest+json",
}

LONG_LIVED_SUFFIXES = {".woff2", ".woff", ".ttf"}


class FrontendPathConverter(PathConverter):
    """Like <path:...> but never matches /api/..., so unknown API URLs give a
    JSON 404 (and not a 405 from this GET-only catch-all route)."""

    regex = r"(?!api(?:/|$))[^/].*?"


def resolve_frontend_file(relative_path):
    """Return the absolute Path of a servable file, or None."""
    if not relative_path or "\\" in relative_path or "\x00" in relative_path:
        return None
    parts = relative_path.split("/")
    if any(part == "" or part.startswith(".") for part in parts):
        return None  # no '..', no dotfiles/dot-directories, no '//' tricks
    # lower(): macOS and Windows file systems ignore case, so DEV/ is dev/ too.
    if parts[0].lower() == "dev" and not current_app.config.get("SERVE_DEV_PAGES"):
        return None

    root = Path(current_app.config["FRONTEND_DIR"]).resolve()
    candidate = (root / Path(*parts)).resolve()
    if not candidate.is_relative_to(root) or not candidate.is_file():
        return None
    if candidate.suffix.lower() not in MIME_TYPES:
        return None
    return candidate


def serve_frontend_file(relative_path):
    path = resolve_frontend_file(relative_path)
    if path is None:
        abort(404)
    suffix = path.suffix.lower()
    # Fonts and the vendored libraries never change under the same name, so the
    # browser may keep them. Everything else (our own pages, scripts, styles and
    # data) is revalidated on every load with its ETag: an unchanged file costs
    # a tiny 304, and an edited file shows up on the next refresh.
    long_lived = suffix in LONG_LIVED_SUFFIXES or relative_path.startswith("vendor/")
    max_age = current_app.config["STATIC_MAX_AGE"] if long_lived else 0
    return send_file(path, mimetype=MIME_TYPES[suffix], max_age=max_age, conditional=True)


@bp.get("/")
@limiter.limit(config_limit("RATE_LIMIT_STATIC"))
def index():
    return serve_frontend_file("index.html")


@bp.get("/console")
@limiter.limit(config_limit("RATE_LIMIT_STATIC"))
def console():
    return serve_frontend_file("console.html")


# The classroom pages (404 until their HTML files exist).
APP_PAGES = {"login": "login.html", "join": "join.html", "me": "me.html", "classroom": "classroom.html"}


@bp.get("/login", endpoint="login_page", defaults={"page": "login"})
@bp.get("/join", endpoint="join_page", defaults={"page": "join"})
@bp.get("/me", endpoint="me_page", defaults={"page": "me"})
@bp.get("/classroom", endpoint="classroom_page", defaults={"page": "classroom"})
@limiter.limit(config_limit("RATE_LIMIT_STATIC"))
def app_page(page):
    return serve_frontend_file(APP_PAGES[page])


@bp.get("/<frontend_path:filename>")
@limiter.limit(config_limit("RATE_LIMIT_STATIC"))
def static_file(filename):
    return serve_frontend_file(filename)
