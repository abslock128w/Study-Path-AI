"""Flask extensions shared by the blueprints.

The rate limiter is created here (not inside create_app) so view modules can
decorate their routes with it; create_app() binds it to the app with
limiter.init_app(app), the standard Flask app-factory pattern. Limits are read
from app.config at request time, so tests can change or disable them.

Requests are keyed by the client address (request.remote_addr), with IPv6
clients grouped by their /64 prefix (see client_bucket). Storage is in memory,
which is right for one server process; several processes would need a shared
store such as Redis.
"""

import ipaddress

from flask import current_app
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address


def client_bucket(address):
    """The key we count a client under: its IPv4 address or its IPv6 /64.

    One IPv6 customer usually gets a whole /64 (2^64 addresses), so counting
    single IPv6 addresses would let one attacker look like billions of
    clients. IPv4-mapped IPv6 addresses (::ffff:1.2.3.4) count as the IPv4
    address. Anything that is not an IP address is used unchanged.
    """
    text = str(address or "unknown")
    try:
        ip = ipaddress.ip_address(text)
    except ValueError:
        return text
    if ip.version == 6:
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        network = ipaddress.IPv6Network((int(ip) >> 64 << 64, 64))
        return str(network)
    return str(ip)


def rate_limit_key():
    return client_bucket(get_remote_address())


def config_limit(config_key):
    """Return a callable that reads a limit string such as '30 per minute'."""
    def read_limit():
        return current_app.config[config_key]
    return read_limit


limiter = Limiter(
    key_func=rate_limit_key,
    default_limits=[config_limit("RATE_LIMIT_DEFAULT")],
    storage_uri="memory://",
)


def db():
    """The database engine of the current app (created in factory.create_app)."""
    return current_app.extensions["db"]
