"""Login, logout and the session/CSRF-token endpoint."""

from flask import Blueprint, jsonify, request

from backend import auth
from backend.errors import ApiError
from backend.extensions import config_limit, limiter
from backend.security import get_csrf_token, require_csrf, rotate_csrf_token
from backend.validation import read_json_object

bp = Blueprint("auth", __name__, url_prefix="/api/auth")

# Every POST in this blueprint (login, logout) needs the CSRF header.
bp.before_request(require_csrf)


@bp.get("/session")
def session_info():
    user = auth.current_user()
    return jsonify({
        "authenticated": user is not None,
        "user": auth.public_user(user),
        "csrf_token": get_csrf_token(),
    })


@bp.post("/login")
@limiter.limit(config_limit("RATE_LIMIT_LOGIN"))
def login():
    data = read_json_object()
    username, password = data.get("username"), data.get("password")

    fields = {}
    if not isinstance(username, str) or not username.strip():
        fields["username"] = "Username is required."
    if not isinstance(password, str) or not password:
        fields["password"] = "Password is required."
    elif len(password) > auth.PASSWORD_MAX_LENGTH:
        fields["password"] = "Password is too long."
    if fields:
        raise ApiError(400, "validation_error", "Please enter your username and password.", fields=fields)

    username = auth.normalise_username(username)
    if len(username) > auth.USERNAME_MAX_LENGTH:
        raise ApiError(401, "invalid_credentials", auth.INVALID_CREDENTIALS)

    user = auth.authenticate(username, password, request.remote_addr or "unknown")
    auth.start_session(user)
    return jsonify({
        "authenticated": True,
        "user": auth.public_user(user),
        "csrf_token": rotate_csrf_token(),
    })


@bp.post("/logout")
def logout():
    auth.end_session()
    # A fresh anonymous token so the page can log in again without reloading.
    return jsonify({"authenticated": False, "csrf_token": get_csrf_token()})
