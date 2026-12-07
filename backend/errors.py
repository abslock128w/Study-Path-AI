"""JSON error responses.

Every API error has the same shape: {"error": "<message>", "code": "<code>"}
plus an optional "fields" dict for form validation. Unexpected exceptions are
logged with a request id and the client only gets a generic message and that
id, so stack traces and internal details never leak.

Database errors are logged without their message: a driver's message can quote
the row it refused (PostgreSQL: "Failing row contains (..., scrypt:...)").
Only the exception type, the SQL text (with placeholders, no values) and the
traceback lines are written.
"""

import logging
import traceback

from flask import g, jsonify, request
from sqlalchemy.exc import IntegrityError, StatementError
from werkzeug.exceptions import HTTPException

logger = logging.getLogger("studypath.errors")

# Paths from the first version of the API that should also get JSON errors.
LEGACY_API_PATHS = {"/health", "/model-info", "/predict", "/simulate-improvement", "/history", "/upload-csv"}

HTTP_ERROR_CODES = {
    400: ("bad_request", "The request could not be understood."),
    401: ("auth_required", "Please log in to continue."),
    403: ("forbidden", "You are not allowed to do that."),
    404: ("not_found", "The requested resource was not found."),
    405: ("method_not_allowed", "This method is not allowed for this URL."),
    413: ("payload_too_large", "The request is too large."),
    415: ("unsupported_media_type", "Unsupported content type."),
    429: ("rate_limited", "Too many requests. Please slow down and try again shortly."),
    503: ("service_unavailable", "The service is temporarily unavailable."),
}


class ApiError(Exception):
    """Raise this from a view to return a JSON error with a given status."""

    def __init__(self, status, code, message, fields=None, extra=None, headers=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields
        self.extra = extra or {}
        self.headers = headers or {}


def error_response(status, code, message, fields=None, extra=None, headers=None):
    payload = {"error": message, "code": code}
    if fields:
        payload["fields"] = fields
    if extra:
        payload.update(extra)
    response = jsonify(payload)
    response.status_code = status
    for name, value in (headers or {}).items():
        response.headers[name] = value
    return response


def _safe_message(error):
    """What the log may say about one exception in the chain."""
    if isinstance(error, StatementError):
        statement = " ".join(str(error.statement or "").split())[:500]
        return f"database error in statement: {statement}"
    module = type(error).__module__ or ""
    if module.split(".")[0] in ("sqlite3", "psycopg", "psycopg2"):
        # The driver's own error: its text may contain row values.
        return f"sqlstate={getattr(error, 'sqlstate', None) or '-'}"
    return str(error)


def safe_traceback(error):
    """The traceback of error and its causes, without database messages or values."""
    chain, seen, current = [], set(), error
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        chain.append(current)
        current = current.__cause__ or current.__context__
    parts = []
    for item in reversed(chain):
        parts.append("Traceback (most recent call last):\n")
        parts.extend(traceback.format_tb(item.__traceback__))
        parts.append(f"{type(item).__module__}.{type(item).__qualname__}: {_safe_message(item)}\n")
    return "".join(parts)


def wants_json_error():
    path = request.path
    return path == "/api" or path.startswith("/api/") or path in LEGACY_API_PATHS


def register_error_handlers(app):
    @app.errorhandler(ApiError)
    def handle_api_error(error):
        return error_response(
            error.status, error.code, error.message, error.fields, error.extra, error.headers
        )

    @app.errorhandler(HTTPException)
    def handle_http_exception(error):
        status = error.code or 500
        if status >= 500:
            return handle_unexpected_error(error)

        if not wants_json_error():
            # Pages and static files get a plain-text error, never index.html.
            response = error.get_response()
            response.set_data(f"{status} {error.name}\n")
            response.mimetype = "text/plain"
            return response

        code, message = HTTP_ERROR_CODES.get(status, ("http_error", error.name))
        headers = {}
        if status == 405 and getattr(error, "valid_methods", None):
            headers["Allow"] = ", ".join(error.valid_methods)
        if status == 429:
            # flask-limiter adds Retry-After itself; keep the limit text out of the body.
            message = HTTP_ERROR_CODES[429][1]
        return error_response(status, code, message, headers=headers)

    @app.errorhandler(IntegrityError)
    def handle_integrity_error(error):
        """Two requests changed the same thing at once and the database refused one.

        Routes catch the races they expect (and answer their own 409); this is
        the safety net for the rest, so a collision is never a 500.
        """
        request_id = getattr(g, "request_id", "-")
        logger.warning("Write conflict request_id=%s\n%s", request_id, safe_traceback(error))
        if not wants_json_error():
            return handle_unexpected_error(error)
        return error_response(409, "conflict", "Someone else changed this at the same moment. Please try again.")

    @app.errorhandler(Exception)
    def handle_unexpected_error(error):
        request_id = getattr(g, "request_id", "-")
        logger.error("Unhandled error request_id=%s\n%s", request_id, safe_traceback(error))
        if wants_json_error():
            return error_response(
                500,
                "internal_error",
                "An unexpected error occurred. Please try again later.",
                extra={"request_id": request_id},
            )
        response = app.response_class(
            f"500 Internal Server Error (request id {request_id})\n",
            status=500,
            mimetype="text/plain",
        )
        return response
