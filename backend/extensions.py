"""Flask extensions shared by the blueprints.

The rate limiter is created here (not inside create_app) so view modules can
decorate their routes with it; create_app() binds it to the app with
limiter.init_app(app), the standard Flask app-factory pattern. Limits are read
from app.config at request time, so tests can change or disable them.

Requests are keyed by the client address (request.remote_addr). Storage is in
memory, which is right for one server process; several processes would need a
shared store such as Redis.
"""

from flask import current_app
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address


def config_limit(config_key):
    """Return a callable that reads a limit string such as '30 per minute'."""
    def read_limit():
        return current_app.config[config_key]
    return read_limit


limiter = Limiter(
    key_func=get_remote_address,
    default_limits=[config_limit("RATE_LIMIT_DEFAULT")],
    storage_uri="memory://",
)
