"""Shared pieces of the classroom blueprints: login + CSRF check, rate limits, catalogue."""

from flask import current_app, request

from backend import access
from backend.extensions import config_limit, db, limiter
from backend.security import clean_text, require_csrf


def signed_in_with_csrf():
    """before_request of every classroom blueprint: a login first, then CSRF on unsafe methods.

    Because it runs for the whole blueprint, a new route cannot forget it.
    """
    access.require_user()
    require_csrf()
    catalogue().ensure_synced(db())


def catalogue():
    return current_app.extensions["catalogue"]


def read_limit(view):
    return limiter.limit(config_limit("RATE_LIMIT_CLASSROOM_READ"))(view)


def write_limit(view):
    return limiter.limit(config_limit("RATE_LIMIT_CLASSROOM_WRITE"))(view)


def import_limit(view):
    return limiter.limit(config_limit("RATE_LIMIT_IMPORT"))(view)


def upload_limit(view):
    return limiter.limit(config_limit("RATE_LIMIT_UPLOAD"))(view)


def query_text(name, max_length=64):
    """A query-string value, trimmed, capped, without control characters.

    (A NUL byte would otherwise reach PostgreSQL, which refuses it with an error.)
    """
    return clean_text(request.args.get(name, ""), max_length)
