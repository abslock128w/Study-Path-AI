"""Teacher accounts: password checks, brute-force protection, login sessions.

How a login works:
1. The browser sends username + password + the CSRF token.
2. We look the user up and ALWAYS run one scrypt password check (against a
   dummy hash if the user does not exist), so the response time does not
   reveal whether a username exists.
3. Before the (slow) password check, the attempt is counted in advance, both
   per (username, client) pair in the database (keyed by HMACs of the name
   and of the client address) and per client address in memory. Checking the
   limit and counting the attempt happen in one atomic step, so many parallel
   requests cannot all slip under the limit. Too many failures lock further
   attempts from THAT client for a while; there is no account-wide lock, so an
   attacker cannot lock the real teacher out from another address. A
   successful login clears only its own (username, client) counter and takes
   back its own reservation from the per-address count; earlier failures from
   that address stay until their window ends (so an attacker cannot reset the
   per-address count by signing in to their own account in between).
4. On success the old session is thrown away, a new random login id is
   created and stored (hashed) in the auth_sessions table, and its value is
   put in the signed session cookie. Logging out deletes that row, so a copied
   cookie stops working immediately.
"""

from collections import OrderedDict, deque, namedtuple
from pathlib import Path
import hashlib
import hmac
import logging
import re
import secrets
import threading
import time

from flask import current_app, g, session
from werkzeug.security import check_password_hash, generate_password_hash

import database
from backend.config import write_private_file
from backend.errors import ApiError
from backend.extensions import client_bucket, db

logger = logging.getLogger("studypath.auth")

# Teachers and admins use the batch console and create classrooms.
ROLES = ("teacher", "admin")
TEACHER_ROLES = ROLES
# Everyone who works with a classroom from the staff side.
STAFF_ROLES = ("teacher", "admin", "mentor")
# Roles manage.py may create (students only ever join through a classroom).
CREATABLE_ROLES = ("teacher", "admin", "mentor")
HOME_PAGES = {"student": "/me", "mentor": "/classroom", "teacher": "/classroom", "admin": "/classroom"}
DISPLAY_NAME_MAX_LENGTH = 120
USERNAME_MAX_LENGTH = 64
PASSWORD_MAX_LENGTH = 1024
INVALID_CREDENTIALS = "Invalid username or password."

_dummy_hash = None
_dummy_lock = threading.Lock()


def hash_password(password):
    return generate_password_hash(password, method="scrypt")


def check_password(stored_hash, password):
    """True if password matches a hash made by hash_password (also used for rejoin codes)."""
    return check_password_hash(stored_hash, password)


def dummy_password_hash():
    """A real scrypt hash of a random password, used for unknown usernames."""
    global _dummy_hash
    with _dummy_lock:
        if _dummy_hash is None:
            _dummy_hash = hash_password(secrets.token_urlsafe(32))
    return _dummy_hash


def normalise_username(username):
    return str(username).strip()


def validate_new_password(password, min_length):
    if len(password) < min_length:
        raise ValueError(f"Password must be at least {min_length} characters long.")
    if len(password) > PASSWORD_MAX_LENGTH:
        raise ValueError("Password is too long.")


def validate_new_username(username):
    """The loose check any typed username must pass before it is looked up."""
    if not username or len(username) > USERNAME_MAX_LENGTH:
        raise ValueError(f"Username must be 1-{USERNAME_MAX_LENGTH} characters.")
    if not all(char.isalnum() or char in "._-" for char in username):
        raise ValueError("Username may only contain letters, digits, '.', '_' and '-'.")


# A new staff account: plain ASCII that reads the same everywhere (no look-alike
# Unicode letters), and never something that could be mistaken for a student.
STAFF_USERNAME = re.compile(r"^[a-z][a-z0-9._-]{2,39}$")
# A VTU USN: digit, 2 letters (college), 2 digits (year), 2-3 letters (branch), 3 digits.
USN_SHAPE = re.compile(r"^[0-9][a-z]{2}[0-9]{2}[a-z]{2,3}[0-9]{3}$", re.IGNORECASE)


def validate_staff_username(username):
    """The username for a NEW teacher, mentor or admin account, in lower case.

    3-40 characters: lower-case letters, digits, '.', '_' and '-', starting
    with a letter, and not shaped like a USN (student usernames are USNs).
    Raises ValueError with a message for the form.
    """
    username = normalise_username(username).lower()
    if USN_SHAPE.match(username):
        raise ValueError("A staff username cannot look like a USN.")
    if not STAFF_USERNAME.match(username):
        raise ValueError("Use letters, digits, dots, underscores or hyphens.")
    return username


# --------------------------------------------------------------------------
# Brute-force protection
# --------------------------------------------------------------------------

def username_key(username, secret_key):
    """Keyed hash of the attempted username (case-insensitive)."""
    return hmac.new(
        secret_key.encode("utf-8"), username.lower().encode("utf-8"), hashlib.sha256
    ).hexdigest()


def client_key(client, secret_key):
    """Keyed hash of the client address (bucket), so raw addresses are never stored."""
    return hmac.new(secret_key.encode("utf-8"), client.encode("utf-8"), hashlib.sha256).hexdigest()


class IpFailureTracker:
    """Counts recent failed logins per client address, in memory only.

    Addresses are never written to disk; entries expire after the window.
    At most max_entries clients are tracked. Above that, the least recently
    active clients are forgotten first (their entries are the oldest, so
    usually already expired). The table is never wiped as a whole, so an
    attacker cannot reset everybody's counters by flooding it.
    """

    def __init__(self, max_entries=10000):
        self.max_entries = max_entries
        # client -> deque of attempt times; least recently active first.
        self._failures = OrderedDict()
        self._lock = threading.Lock()

    def _prune(self, key, now, window):
        attempts = self._failures.get(key)
        while attempts and attempts[0] <= now - window:
            attempts.popleft()
        if attempts is not None and not attempts:
            del self._failures[key]

    def reserve(self, key, max_failures, window, now=None):
        """Check the limit and count this attempt, in one locked step.

        Returns 0 when the attempt may go ahead (it is already counted as a
        failure; clear() forgets it after a successful login), or the number
        of seconds until this client may try again.
        """
        now = now if now is not None else time.time()
        with self._lock:
            self._prune(key, now, window)
            attempts = self._failures.get(key)
            if attempts and len(attempts) >= max_failures:
                return max(1, int(attempts[0] + window - now))
            if attempts is None:
                attempts = self._failures[key] = deque()
            attempts.append(now)
            self._failures.move_to_end(key)
            self._evict(now, window)
        return 0

    def _evict(self, now, window):
        # Expired entries sit at the front (least recently active first).
        while self._failures:
            oldest_key, attempts = next(iter(self._failures.items()))
            if attempts[-1] > now - window:
                break
            del self._failures[oldest_key]
        while len(self._failures) > self.max_entries:
            self._failures.popitem(last=False)

    def release(self, key, stamp):
        """Take back one reserved attempt (it turned out to be a success).

        Only that attempt is removed: earlier failures from the same client
        stay counted until their window ends.
        """
        with self._lock:
            attempts = self._failures.get(key)
            if attempts is None:
                return
            try:
                attempts.remove(stamp)
            except ValueError:
                return  # already expired or evicted
            if not attempts:
                del self._failures[key]

    def clear(self, key):
        with self._lock:
            self._failures.pop(key, None)

    def __len__(self):
        return len(self._failures)


# --------------------------------------------------------------------------
# Login / logout
# --------------------------------------------------------------------------

def _session_hash(session_id):
    return hashlib.sha256(session_id.encode("utf-8")).hexdigest()


def authenticate(username, password, client_address):
    """Check credentials. Returns the user dict or raises ApiError (401/429)."""
    attempt = reserve_attempt(username, client_address)

    user = database.get_user_by_username(db(), username)
    # Exactly one scrypt check on every path keeps the timing the same.
    stored_hash = user["password_hash"] if user else dummy_password_hash()
    password_ok = check_password_hash(stored_hash, password)

    if user is None or not password_ok:
        # The failure was already counted by the two reservations above.
        logger.info("Failed login attempt")
        raise ApiError(401, "invalid_credentials", INVALID_CREDENTIALS)

    # Success: forget this username's failures from THIS client only.
    clear_attempts(attempt)
    return user


# One counted attempt: what clear_attempts() needs to undo it after a success.
Attempt = namedtuple("Attempt", "name_key client_key client stamp")


def reserve_attempt(name, client_address):
    """Count one attempt (login, join, password change) BEFORE checking it.

    1. Per client, across all names (memory).
    2. Per (name, client) in the database, inside one transaction, so at most
       LOGIN_MAX_FAILURES guesses are ever evaluated per lock period, even
       in parallel.
    Raises ApiError(429) when locked. Returns an Attempt for
    clear_attempts() after a success.
    """
    config = current_app.config
    tracker = current_app.extensions["ip_failure_tracker"]
    client = client_bucket(client_address)
    stamp = time.time()

    ip_wait = tracker.reserve(
        client, config["LOGIN_IP_MAX_FAILURES"], config["LOGIN_IP_WINDOW_SECONDS"], now=stamp
    )
    if ip_wait:
        raise ApiError(
            429, "too_many_attempts",
            "Too many failed attempts from this device. Please wait and try again.",
            headers={"Retry-After": str(ip_wait)},
        )

    name_key = username_key(name, config["SECRET_KEY"])
    hashed_client = client_key(client, config["SECRET_KEY"])
    wait = database.reserve_login_attempt(
        db(), name_key, hashed_client, config["LOGIN_MAX_FAILURES"], config["LOGIN_LOCK_SECONDS"],
    )
    if wait:
        # Locked for this client: the secret is not even checked.
        raise ApiError(
            429, "account_locked",
            "Too many failed attempts for this account. Please try again later.",
            headers={"Retry-After": str(wait)},
        )
    return Attempt(name_key, hashed_client, client, stamp)


def clear_attempts(attempt):
    """After a success: clear the (name, client) counter and un-count this one attempt.

    The per-client failure count is NOT wiped: otherwise anyone could guess
    across many names and reset the count by signing in to their own account.
    """
    database.clear_login_throttle(db(), attempt.name_key, attempt.client_key)
    current_app.extensions["ip_failure_tracker"].release(attempt.client, attempt.stamp)


def check_current_password(user, password, client_address):
    """For a password change: the same throttling as a login."""
    attempt = reserve_attempt(user["username"], client_address)
    stored = database.get_user_by_username(db(), user["username"])
    stored_hash = stored["password_hash"] if stored else dummy_password_hash()
    password_ok = check_password_hash(stored_hash, password)
    if stored is None or not password_ok:
        raise ApiError(401, "invalid_credentials", "Your current password is not correct.",
                       fields={"current_password": "Not correct."})
    clear_attempts(attempt)


def start_session(user):
    """Replace the current session with a fresh logged-in one (prevents fixation)."""
    config = current_app.config
    session.clear()
    session_id = secrets.token_urlsafe(32)
    lifetime = int(config["PERMANENT_SESSION_LIFETIME"].total_seconds())
    database.create_auth_session(db(), _session_hash(session_id), user["id"], lifetime)
    session.permanent = True
    session["auth_session"] = session_id
    logger.info("User logged in user_id=%s", user["id"])


def end_session():
    session_id = session.get("auth_session")
    if session_id:
        database.delete_auth_session(db(), _session_hash(session_id))
    session.clear()


def current_user():
    """The logged-in user for this request, or None. Cached on flask.g."""
    if "current_user" in g:
        return g.current_user
    user = None
    session_id = session.get("auth_session")
    if isinstance(session_id, str) and session_id:
        user = database.get_session_user(db(), _session_hash(session_id))
        if user is None:
            # Expired or revoked login: forget it but keep the CSRF token.
            session.pop("auth_session", None)
    g.current_user = user
    return user


def public_user(user):
    """The User shape of the API: who is signed in and where their home page is."""
    if not user:
        return None
    return {
        "username": user["username"],
        "role": user["role"],
        "display_name": user.get("display_name") or user["username"],
        "home": HOME_PAGES.get(user["role"], "/"),
    }


def clean_display_name(value):
    """A person's name for display: control characters removed, 1-120 characters."""
    from backend.security import clean_text  # local import: security imports errors only

    name = " ".join(clean_text(value, DISPLAY_NAME_MAX_LENGTH * 2).split())
    if not name:
        raise ValueError("Name is required.")
    if len(name) > DISPLAY_NAME_MAX_LENGTH:
        raise ValueError(f"Name must be at most {DISPLAY_NAME_MAX_LENGTH} characters.")
    return name


# --------------------------------------------------------------------------
# First run
# --------------------------------------------------------------------------

def seed_initial_user(config, engine):
    """Create the first account if the users table is empty.

    STUDYPATH_ADMIN_USER / STUDYPATH_ADMIN_PASSWORD win if both are set.
    Otherwise create 'teacher' with a random password written to
    instance/initial_credentials.txt (mode 0600). The password is never logged.
    With DATABASE_URL (serverless, no writable disk) no file is written: the
    app starts without an account and logs a warning instead.
    """
    if database.count_users(engine):
        return None

    username, password = config.get("ADMIN_USER"), config.get("ADMIN_PASSWORD")
    if username and password:
        try:
            username = validate_staff_username(username)
        except ValueError as error:
            raise RuntimeError(f"STUDYPATH_ADMIN_USER: {error}") from None
        try:
            validate_new_password(password, config["MIN_PASSWORD_LENGTH"])
        except ValueError as error:
            raise RuntimeError(f"STUDYPATH_ADMIN_PASSWORD: {error}") from None
        if database.create_first_user(engine, username, hash_password(password), "teacher"):
            logger.info("Created initial teacher account %r from environment variables.", username)
        return None

    if config.get("DATABASE_URL"):
        logger.warning(
            "No accounts exist yet. Set STUDYPATH_ADMIN_USER and STUDYPATH_ADMIN_PASSWORD "
            "(or run backend/manage.py create-user against this database) to create the first teacher."
        )
        return None

    username = "teacher"
    password = secrets.token_urlsafe(18)
    if not database.create_first_user(engine, username, hash_password(password), "teacher"):
        return None
    credentials_path = Path(config["INSTANCE_DIR"]) / "initial_credentials.txt"
    write_private_file(
        credentials_path,
        "StudyPath AI initial teacher account\n"
        f"username: {username}\n"
        f"password: {password}\n"
        "Change it with: .venv/bin/python backend/manage.py set-password teacher\n"
        "then delete this file.\n",
    )
    logger.warning("Created initial teacher account 'teacher'; its password is in %s", credentials_path)
    return credentials_path
