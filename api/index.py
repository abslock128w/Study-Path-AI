"""Serverless entry point (Vercel's Python runtime looks for a WSGI `app` here).

Needs DATABASE_URL (PostgreSQL, e.g. Neon) and SECRET_KEY in the environment;
STUDYPATH_ADMIN_USER / STUDYPATH_ADMIN_PASSWORD create the first teacher. Behind
Vercel's proxy also set STUDYPATH_PROXY_COUNT=1 and STUDYPATH_HTTPS=1.
"""

from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.factory import create_app  # noqa: E402

app = create_app()
