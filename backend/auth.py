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
   successful login clears the counters.
4. On success the old session is thrown away, a new random login id is
   created and stored (hashed) in the auth_sessions table, and its value is
   put in the signed session cookie. Logging out deletes that row, so a copied
   cookie stops working immediately.
"""

from collections import OrderedDict, deque
from pathlib import Path
import hashlib
import hmac
import logging
import secrets
import threading
import time

from flask import current_app, g, session
from werkzeug.security import check_password_hash, generate_password_hash

import database
from backend.config import write_private_file
from backend.errors import ApiError
from backend.extensions import client_bucket

logger = logging.getLogger("studypath.auth")

ROLES = ("teacher", "admin")
USERNAME_MAX_LENGTH = 64
PASSWORD_MAX_LENGTH = 1024
INVALID_CREDENTIALS = "Invalid username or password."

_dummy_hash = None
_dummy_lock = threading.Lock()


def hash_password(password):
    return generate_password_hash(password, method="scrypt")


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
    if not username or len(username) > USERNAME_MAX_LENGTH:
        raise ValueError(f"Username must be 1-{USERNAME_MAX_LENGTH} characters.")
    if not all(char.isalnum() or char in "._-" for char in username):
        raise ValueError("Username may only contain letters, digits, '.', '_' and '-'.")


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
    config = current_app.config
    db_path = config["DATABASE_PATH"]
    tracker = current_app.extensions["ip_failure_tracker"]
    client = client_bucket(client_address)

    # 1. Per client, across all usernames (memory). Counted before the check.
    ip_wait = tracker.reserve(
        client, config["LOGIN_IP_MAX_FAILURES"], config["LOGIN_IP_WINDOW_SECONDS"]
    )
    if ip_wait:
        raise ApiError(
            429, "too_many_attempts",
            "Too many failed logins from this device. Please wait and try again.",
            headers={"Retry-After": str(ip_wait)},
        )

    # 2. Per (username, client) in the database. Also counted BEFORE the slow
    #    scrypt check, inside one transaction, so at most LOGIN_MAX_FAILURES
    #    guesses are ever evaluated per lock period, even in parallel.
    name_key = username_key(username, config["SECRET_KEY"])
    wait = database.reserve_login_attempt(
        db_path, name_key, client_key(client, config["SECRET_KEY"]),
        config["LOGIN_MAX_FAILURES"], config["LOGIN_LOCK_SECONDS"],
    )
    if wait:
        # Locked for this client: the password is not even checked.
        raise ApiError(
            429, "account_locked",
            "Too many failed attempts for this account. Please try again later.",
            headers={"Retry-After": str(wait)},
        )

    user = database.get_user_by_username(db_path, username)
    # Exactly one scrypt check on every path keeps the timing the same.
    stored_hash = user["password_hash"] if user else dummy_password_hash()
    password_ok = check_password_hash(stored_hash, password)

    if user is None or not password_ok:
        # The failure was already counted by the two reservations above.
        logger.info("Failed login attempt")
        raise ApiError(401, "invalid_credentials", INVALID_CREDENTIALS)

    # Success: forget the failures of this username from every client.
    database.clear_login_throttle(db_path, name_key)
    tracker.clear(client)
    return user


def start_session(user):
    """Replace the current session with a fresh logged-in one (prevents fixation)."""
    config = current_app.config
    session.clear()
    session_id = secrets.token_urlsafe(32)
    lifetime = int(config["PERMANENT_SESSION_LIFETIME"].total_seconds())
    database.create_auth_session(config["DATABASE_PATH"], _session_hash(session_id), user["id"], lifetime)
    session.permanent = True
    session["auth_session"] = session_id
    logger.info("User logged in user_id=%s", user["id"])


def end_session():
    session_id = session.get("auth_session")
    if session_id:
        database.delete_auth_session(current_app.config["DATABASE_PATH"], _session_hash(session_id))
    session.clear()


def current_user():
    """The logged-in user for this request, or None. Cached on flask.g."""
    if "current_user" in g:
        return g.current_user
    user = None
    session_id = session.get("auth_session")
    if isinstance(session_id, str) and session_id:
        user = database.get_session_user(current_app.config["DATABASE_PATH"], _session_hash(session_id))
        if user is None:
            # Expired or revoked login: forget it but keep the CSRF token.
            session.pop("auth_session", None)
    g.current_user = user
    return user


def public_user(user):
    return {"username": user["username"], "role": user["role"]} if user else None


# --------------------------------------------------------------------------
# First run
# --------------------------------------------------------------------------

def seed_initial_user(config):
    """Create the first account if the users table is empty.

    STUDYPATH_ADMIN_USER / STUDYPATH_ADMIN_PASSWORD win if both are set.
    Otherwise create 'teacher' with a random password written to
    instance/initial_credentials.txt (mode 0600). The password is never logged.
    """
    db_path = config["DATABASE_PATH"]
    if database.count_users(db_path):
        return None

    username, password = config.get("ADMIN_USER"), config.get("ADMIN_PASSWORD")
    if username and password:
        username = normalise_username(username)
        validate_new_username(username)
        try:
            validate_new_password(password, config["MIN_PASSWORD_LENGTH"])
        except ValueError as error:
            raise RuntimeError(f"STUDYPATH_ADMIN_PASSWORD: {error}") from None
        if database.create_first_user(db_path, username, hash_password(password), "teacher"):
            logger.info("Created initial teacher account %r from environment variables.", username)
        return None

    username = "teacher"
    password = secrets.token_urlsafe(18)
    if not database.create_first_user(db_path, username, hash_password(password), "teacher"):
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
