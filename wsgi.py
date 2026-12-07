"""Hosting entry point: a WSGI ``app`` at the project root.

Vercel's Python runtime finds this file by its name and serves the whole site
through it. Any other WSGI server can use it too:  gunicorn wsgi:app

Needs DATABASE_URL (PostgreSQL, e.g. Neon) and SECRET_KEY in the environment.
See docs/deploy.md.
"""

import os
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

# Settings that are always right on Vercel, so they do not have to be typed
# into the dashboard. A value set there still wins.
HOSTED_DEFAULTS = {
    # Vercel terminates HTTPS and passes the visitor's address on in one hop.
    "STUDYPATH_HTTPS": "1",
    "STUDYPATH_PROXY_COUNT": "1",
    # A whole class signs in from one college network address, so the
    # per-address limits are wider than on a laptop. Each account still locks
    # after five wrong passwords.
    "STUDYPATH_RATE_LIMIT_LOGIN": "60 per minute",
    "STUDYPATH_RATE_LIMIT_JOIN": "60 per minute",
    "STUDYPATH_LOGIN_IP_MAX_FAILURES": "100",
}

if os.environ.get("VERCEL"):
    for name, value in HOSTED_DEFAULTS.items():
        os.environ.setdefault(name, value)

from backend.factory import create_app  # noqa: E402

app = create_app()
