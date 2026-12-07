"""JSON error responses.

Every API error has the same shape: {"error": "<message>", "code": "<code>"}
plus an optional "fields" dict for form validation. Unexpected exceptions are
logged with a request id and the client only gets a generic message and that
id, so stack traces and internal details never leak.
"""

import logging

from flask import g, jsonify, request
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

    @app.errorhandler(Exception)
    def handle_unexpected_error(error):
        request_id = getattr(g, "request_id", "-")
        logger.error("Unhandled error request_id=%s", request_id, exc_info=error)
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
