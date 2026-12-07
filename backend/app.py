"""Entry point for the StudyPath AI backend.

Run it either way:
    .venv/bin/python backend/app.py
    .venv/bin/flask --app backend/app.py run --port 5050

The real work happens in backend/factory.py (create_app). This file only
loads .env, and when run directly, starts the development server using the
HOST / PORT / FLASK_DEBUG settings. `flask --app` finds create_app() here.
"""

from pathlib import Path
import ipaddress
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))  # needed for `python backend/app.py`

from werkzeug.serving import WSGIRequestHandler  # noqa: E402

from backend.config import load_env_file  # noqa: E402
from backend.factory import create_app  # noqa: E402,F401  (used by `flask --app`)

load_env_file()


class QuietRequestHandler(WSGIRequestHandler):
    """Development-server handler that hides version numbers in the Server
    header and skips Werkzeug's own access line (it logs client IPs and query
    strings; our access log in security.py already records each request)."""

    def version_string(self):
        return "StudyPath"

    def log_request(self, code="-", size="-"):
        pass


def is_loopback(host):
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def main():
    app = create_app()
    host, port, debug = app.config["HOST"], app.config["PORT"], app.config["DEBUG"]
    if debug and not is_loopback(host):
        # The Werkzeug debugger can run code; never expose it on the network.
        raise SystemExit("Refusing to run with FLASK_DEBUG=1 on a non-loopback HOST.")
    app.run(host=host, port=port, debug=debug, request_handler=QuietRequestHandler)


if __name__ == "__main__":
    main()
