"""Entry point for the StudyPath AI backend.

Run it with:
    .venv/bin/python backend/app.py

The real work happens in backend/factory.py (create_app). This file only
loads .env and starts the development server using the HOST / PORT /
FLASK_DEBUG settings. Debug mode is refused on a non-loopback HOST, and
create_app() refuses debug mode under `flask run` (which would skip that
check and start the Werkzeug debugger).
"""

from pathlib import Path
import ipaddress
import logging
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))  # needed for `python backend/app.py`

from werkzeug.serving import WSGIRequestHandler  # noqa: E402

from backend.config import load_env_file  # noqa: E402
from backend.security import clean_text  # noqa: E402
from backend.factory import create_app  # noqa: E402

load_env_file()


server_logger = logging.getLogger("studypath.server")


class QuietRequestHandler(WSGIRequestHandler):
    """Development-server request handler with safer defaults.

    * The Server header does not show version numbers.
    * A connection that sends nothing for `timeout` seconds is closed, so
      half-open or stalled clients cannot each hold a server thread forever.
    * Werkzeug's own access line is skipped (our access log in security.py
      already records each request), and its other log lines (errors such as
      bad request syntax or timeouts) go to our logger WITHOUT the client
      address that Werkzeug normally puts in front of them.
    """

    timeout = 20

    def version_string(self):
        return "StudyPath"

    def log_request(self, code="-", size="-"):
        pass

    def log_error(self, format, *args):
        self.log("error", format, *args)

    def log_message(self, format, *args):
        self.log("info", format, *args)

    def log(self, type, message, *args):
        text = message % args if args else message
        level = logging.WARNING if type == "error" else logging.INFO
        server_logger.log(level, "%s", clean_text(text, 300))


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
