"""Login, logout, joining a classroom, password change and the session/CSRF-token endpoint."""

import unicodedata

from flask import Blueprint, current_app, jsonify, request, session
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

import database
from backend import auth
from backend.classrooms import is_code_shaped, normalise_join_code, normalise_usn
from backend.errors import ApiError
from backend.extensions import config_limit, db, limiter
from backend.security import get_csrf_token, require_csrf, rotate_csrf_token
from backend.validation import read_json_object

bp = Blueprint("auth", __name__, url_prefix="/api/auth")

# Every POST in this blueprint (login, logout, join, password) needs the CSRF header.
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
    if len(username) > auth.USERNAME_MAX_LENGTH or any(unicodedata.category(char) == "Cc" for char in username):
        # No account can have such a name (PostgreSQL would even refuse a NUL byte).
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


INVALID_JOIN = "That join code and USN do not match a classroom roster. Check both with your class teacher."
INVITE_REQUIRED = "This account was reset. Enter the personal code your class teacher gave you."
ALREADY_JOINED = "An account for this USN already exists. Sign in, or ask your class teacher to reset access."


def _join_fields(data):
    """Validate the join form; returns (code, usn, password, name, invite)."""
    code, usn, password, name, invite = (data.get(key) for key in ("join_code", "usn", "password", "name", "invite"))
    fields = {}
    if not isinstance(code, str) or not code.strip() or len(code) > 32:
        fields["join_code"] = "Enter the join code from your class teacher."
    if not isinstance(usn, str) or not usn.strip() or len(usn) > 32:
        fields["usn"] = "Enter your USN."
    else:
        try:
            usn = normalise_usn(usn)
        except ValueError as error:
            fields["usn"] = str(error)
    if not isinstance(password, str):
        fields["password"] = "Choose a password."
    else:
        try:
            auth.validate_new_password(password, current_app.config["MIN_PASSWORD_LENGTH"])
        except ValueError as error:
            fields["password"] = str(error)
    if name is not None:
        try:
            name = auth.clean_display_name(name) if isinstance(name, str) and name.strip() else None
        except ValueError as error:
            fields["name"] = str(error)
    if invite is not None and (not isinstance(invite, str) or len(invite) > 32):
        fields["invite"] = "Enter the personal code from your class teacher."
    if fields:
        raise ApiError(400, "validation_error", "Please correct the highlighted fields.", fields=fields)
    invite = normalise_join_code(invite) if invite else ""
    return normalise_join_code(code), usn, password, name, invite


@bp.post("/join")
@limiter.limit(config_limit("RATE_LIMIT_JOIN"))
def join():
    """A student joins a classroom: join code + a USN on its roster -> a new login.

    Throttled exactly like a login (per client, and per USN + client), and the
    attempt is counted before anything is checked, so a wrong personal code
    counts as a failed attempt too. A wrong code and a USN that is not on the
    roster get the same 404, so codes cannot be confirmed with a made-up USN.

    After a reset (students.rejoin_code_hash is set) the class code is not
    enough: the body must also carry "invite", the personal code the class
    teacher was shown. Otherwise a classmate, who knows the class code and can
    guess the USN, could take over the account before its owner returns.
    """
    code, usn, password, name, invite = _join_fields(read_json_object())
    attempt = auth.reserve_attempt("join:" + usn, request.remote_addr or "unknown")
    # Hash first (the slow part), outside the database transaction.
    password_hash = auth.hash_password(password)
    tables = database
    with database.write(db()) as connection:
        classroom = None
        if is_code_shaped(code):
            classroom = connection.execute(
                select(tables.classrooms).where(tables.classrooms.c.join_code == code)
            ).mappings().first()
        if classroom is None:
            raise ApiError(404, "invalid_join", INVALID_JOIN)
        if not classroom["joining_open"]:
            raise ApiError(403, "joining_closed", "Joining this classroom is closed. Ask your class teacher.")
        student = connection.execute(
            select(tables.students).where(
                tables.students.c.classroom_id == classroom["id"], tables.students.c.usn == usn
            )
        ).mappings().first()
        if student is None:
            raise ApiError(404, "invalid_join", INVALID_JOIN)
        taken = connection.execute(
            select(tables.users.c.id).where(database.username_matches(usn))
        ).first()
        if student["user_id"] is not None or taken:
            raise ApiError(409, "already_joined", ALREADY_JOINED)
        if student["rejoin_code_hash"] is not None and not (
                invite and auth.check_password(student["rejoin_code_hash"], invite)):
            raise ApiError(403, "invite_required", INVITE_REQUIRED, fields={"invite": INVITE_REQUIRED})
        display = name or student["name"]
        try:
            user_id = database.insert_user(connection, usn, password_hash, "student", display)
        except IntegrityError:
            # Another join for this USN created the account a moment ago.
            raise ApiError(409, "already_joined", ALREADY_JOINED) from None
        claimed = connection.execute(
            tables.students.update()
            .where(tables.students.c.id == student["id"], tables.students.c.user_id.is_(None))
            .values(user_id=user_id, joined_at=database.utcnow(), rejoin_code_hash=None)
        ).rowcount
        if not claimed:  # another request joined in the meantime
            raise ApiError(409, "already_joined", ALREADY_JOINED)
    auth.clear_attempts(attempt)
    user = {"id": user_id, "username": usn, "role": "student", "display_name": display}
    auth.start_session(user)
    return jsonify({"authenticated": True, "user": auth.public_user(user), "csrf_token": rotate_csrf_token()})


@bp.post("/password")
@limiter.limit(config_limit("RATE_LIMIT_JOIN"))
def change_password():
    """Change your own password. Every other login of the account ends; this one goes on."""
    user = auth.current_user()
    if user is None:
        raise ApiError(401, "auth_required", "Please log in to continue.")
    data = read_json_object()
    current, new = data.get("current_password"), data.get("new_password")
    fields = {}
    if not isinstance(current, str) or not current or len(current) > auth.PASSWORD_MAX_LENGTH:
        fields["current_password"] = "Enter your current password."
    if not isinstance(new, str):
        fields["new_password"] = "Choose a new password."
    else:
        try:
            auth.validate_new_password(new, current_app.config["MIN_PASSWORD_LENGTH"])
        except ValueError as error:
            fields["new_password"] = str(error)
    if fields:
        raise ApiError(400, "validation_error", "Please correct the highlighted fields.", fields=fields)
    auth.check_current_password(user, current, request.remote_addr or "unknown")
    database.update_password(db(), user["id"], auth.hash_password(new))  # ends every login
    csrf = session.get("csrf_token")
    auth.start_session(user)  # a fresh login for this browser only
    if csrf:
        session["csrf_token"] = csrf  # the page's token stays valid
    return jsonify({"ok": True})
