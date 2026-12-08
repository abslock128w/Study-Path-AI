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
    # A function gets one virtual CPU. The maths library would otherwise start
    # one thread per core of the host machine and they would wait on each other.
    "OPENBLAS_NUM_THREADS": "1",
    "OMP_NUM_THREADS": "1",
}


def vercel_hosts(environ):
    """The deployment's own host names from Vercel's system variables (no scheme).

    VERCEL_PROJECT_PRODUCTION_URL: the production domain; VERCEL_URL: this
    deployment's unique URL; VERCEL_BRANCH_URL: the branch preview URL. Only
    the ones that exist are used.
    """
    hosts = []
    for name in ("VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL", "VERCEL_BRANCH_URL"):
        value = environ.get(name, "").strip()
        host = value.split("://", 1)[-1].split("/", 1)[0].strip()
        if host and host not in hosts:
            hosts.append(host)
    return hosts


if os.environ.get("VERCEL"):
    for name, value in HOSTED_DEFAULTS.items():
        os.environ.setdefault(name, value)
    # Answer only to this deployment's names (a Host header naming anything
    # else gets 400). A list typed into the dashboard, e.g. with a custom
    # domain, wins.
    if not os.environ.get("STUDYPATH_TRUSTED_HOSTS", "").strip() and vercel_hosts(os.environ):
        os.environ["STUDYPATH_TRUSTED_HOSTS"] = ",".join(vercel_hosts(os.environ))

from backend.factory import create_app  # noqa: E402

app = create_app()
