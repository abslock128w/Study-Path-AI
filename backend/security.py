"""Cross-cutting HTTP security: request ids, access log, headers, CORS, CSRF.

These run for every request via Flask before/after hooks, so individual views
cannot forget them.
"""

import hmac
import logging
import secrets
import time
import unicodedata

from flask import current_app, g, request, session
from werkzeug.exceptions import NotFound

from backend.errors import ApiError, wants_json_error

# Ids are 32-bit integers in both databases. A larger number in a URL cannot
# name anything, and PostgreSQL would refuse to compare it (a 500), so such
# URLs are simply not found.
MAX_URL_ID = 2**31 - 1

access_logger = logging.getLogger("studypath.access")

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

# No blob: sources: the frontend uses no workers and no blob images. The
# console's CSV export is an <a download> link to a blob: URL, which is a
# download, not an image or worker load, so img-src/worker-src do not apply.
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self'; connect-src 'self'; "
    "object-src 'none'; base-uri 'self'; "
    "form-action 'self'; frame-ancestors 'none'"
)
PERMISSIONS_POLICY = (
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), "
    "magnetometer=(), gyroscope=(), accelerometer=()"
)


# --------------------------------------------------------------------------
# CSRF
# --------------------------------------------------------------------------

def get_csrf_token():
    """Return the CSRF token stored in this browser's session, creating one."""
    token = session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["csrf_token"] = token
    return token


def rotate_csrf_token():
    session["csrf_token"] = secrets.token_urlsafe(32)
    return session["csrf_token"]


def _origin_allowed(origin):
    """Same-origin requests and configured CORS origins are allowed."""
    same_origin = request.host_url.rstrip("/")
    return origin == same_origin or origin in current_app.config["ALLOWED_ORIGINS"]


def require_csrf():
    """Reject unsafe requests without a matching X-CSRF-Token header.

    The token lives in the signed session cookie; a malicious site can make the
    browser send the cookie but cannot read the token to put in the header.
    The Origin check is a second, independent layer.
    """
    if request.method in SAFE_METHODS:
        return
    origin = request.headers.get("Origin")
    if origin and origin != "null" and not _origin_allowed(origin.rstrip("/")):
        raise ApiError(403, "csrf_failed", "Cross-site request blocked.")

    expected = session.get("csrf_token")
    provided = request.headers.get("X-CSRF-Token", "")
    if not expected or not provided or not hmac.compare_digest(
        expected.encode("utf-8"), provided.encode("utf-8")
    ):
        raise ApiError(
            403,
            "csrf_failed",
            "Missing or invalid CSRF token. Refresh the page and try again.",
        )


# --------------------------------------------------------------------------
# Text that is echoed back to teachers (batch upload)
# --------------------------------------------------------------------------

# Bidirectional override characters can visually reorder text ("Trojan Source").
_BIDI_CONTROLS = {chr(code) for code in (*range(0x202A, 0x202F), *range(0x2066, 0x206A))}
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def clean_text(value, max_length=80):
    """Strip control characters, trim and cap the length of a display string."""
    text = "" if value is None else str(value)
    text = "".join(
        char for char in text
        if unicodedata.category(char) != "Cc" and char not in _BIDI_CONTROLS
    )
    return text.strip()[:max_length]


def neutralise_formula(text):
    """Stop spreadsheet apps from running a cell as a formula (CSV injection)."""
    if text.startswith(FORMULA_PREFIXES):
        return "'" + text
    return text


def safe_display_text(value, default, max_length=80):
    text = clean_text(value, max_length)
    if not text:
        return default
    return neutralise_formula(text)


# --------------------------------------------------------------------------
# Hooks
# --------------------------------------------------------------------------

def _is_cors_preflight():
    return (
        request.method == "OPTIONS"
        and "Origin" in request.headers
        and "Access-Control-Request-Method" in request.headers
    )


def register_security(app):
    @app.before_request
    def start_request():
        g.request_id = secrets.token_hex(8)
        g.request_started = time.perf_counter()

        if _is_cors_preflight() and request.path.startswith("/api/"):
            origin = request.headers["Origin"].rstrip("/")
            response = app.response_class(status=204)
            if origin in app.config["ALLOWED_ORIGINS"]:
                _add_cors_headers(response, origin)
                response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, PUT, DELETE"
                response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-CSRF-Token"
                response.headers["Access-Control-Max-Age"] = "600"
            return response
        return None

    @app.before_request
    def reject_out_of_range_ids():
        """One place for every <int:...> in every route: too large means 404."""
        for value in (request.view_args or {}).values():
            if isinstance(value, int) and not isinstance(value, bool) and value > MAX_URL_ID:
                raise NotFound()
        return None

    @app.after_request
    def add_security_headers(response):
        headers = response.headers
        headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
        headers["X-Content-Type-Options"] = "nosniff"
        headers["X-Frame-Options"] = "DENY"
        headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        headers["Permissions-Policy"] = PERMISSIONS_POLICY
        headers["Cross-Origin-Opener-Policy"] = "same-origin"
        headers["Cross-Origin-Resource-Policy"] = "same-origin"
        if app.config["HTTPS_MODE"]:
            headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        if wants_json_error():  # /api/* and the legacy API paths
            headers["Cache-Control"] = "no-store"
            headers["Pragma"] = "no-cache"
        elif response.mimetype == "text/html":
            headers["Cache-Control"] = "no-cache"

        origin = request.headers.get("Origin", "").rstrip("/")
        if origin and origin in app.config["ALLOWED_ORIGINS"] and request.path.startswith("/api/"):
            _add_cors_headers(response, origin)

        if response.status_code != 429:
            # flask-limiter adds Retry-After to every response; it only makes
            # sense on a 429, so drop it elsewhere.
            headers.pop("Retry-After", None)

        headers["X-Request-ID"] = getattr(g, "request_id", "-")
        _log_request(response)
        return response


def _add_cors_headers(response, origin):
    response.headers["Access-Control-Allow-Origin"] = origin
    response.headers["Access-Control-Allow-Credentials"] = "true"
    response.headers.add("Vary", "Origin")


def _log_request(response):
    """One line per request. No bodies, query strings, cookies or credentials."""
    started = getattr(g, "request_started", None)
    duration_ms = (time.perf_counter() - started) * 1000 if started else 0.0
    access_logger.info(
        "request_id=%s method=%s path=%s status=%s duration_ms=%.1f",
        getattr(g, "request_id", "-"),
        request.method,
        clean_text(request.path, 200).replace(" ", "%20"),
        response.status_code,
        duration_ms,
    )
