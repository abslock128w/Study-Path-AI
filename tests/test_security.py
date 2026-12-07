import json
import os

import pytest

from backend.security import CONTENT_SECURITY_POLICY
from tests.conftest import VALID_STUDENT


def assert_security_headers(response):
    headers = response.headers
    assert headers["Content-Security-Policy"] == CONTENT_SECURITY_POLICY
    assert "frame-ancestors 'none'" in headers["Content-Security-Policy"]
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["X-Frame-Options"] == "DENY"
    assert headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert "camera=()" in headers["Permissions-Policy"]
    assert "geolocation=()" in headers["Permissions-Policy"]
    assert headers["Cross-Origin-Opener-Policy"] == "same-origin"
    assert headers["Cross-Origin-Resource-Policy"] == "same-origin"
    assert headers["X-Request-ID"]
    assert "Strict-Transport-Security" not in headers  # HTTP mode


@pytest.mark.parametrize("url", ["/api/health", "/", "/js/app.js", "/missing", "/api/missing"])
def test_security_headers_everywhere(client, url):
    assert_security_headers(client.get(url))


def test_cache_control(client):
    assert client.get("/api/health").headers["Cache-Control"] == "no-store"
    assert client.get("/api/missing").headers["Cache-Control"] == "no-store"
    assert client.get("/").headers["Cache-Control"] == "no-cache"
    # Our own code is revalidated on every load; fonts and vendored libraries are kept.
    assert client.get("/css/site.css").headers["Cache-Control"].startswith("no-cache")
    assert "max-age=86400" in client.get("/vendor/gsap/gsap.min.js").headers["Cache-Control"]


def test_no_wildcard_cors_by_default(client):
    response = client.get("/api/health", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in response.headers


def test_configured_cors_origin(make_app):
    client = make_app(ALLOWED_ORIGINS=["http://localhost:5173"]).test_client()
    response = client.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:5173"
    preflight = client.options(
        "/api/predict",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST"},
    )
    assert preflight.status_code == 204
    assert "X-CSRF-Token" in preflight.headers["Access-Control-Allow-Headers"]
    other = client.options(
        "/api/predict",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "Access-Control-Allow-Origin" not in other.headers


# ---------------------------------------------------------------- static files

@pytest.mark.parametrize("url,mimetype", [
    ("/", "text/html"),
    ("/console", "text/html"),
    ("/index.html", "text/html"),
    ("/js/app.js", "text/javascript"),
    ("/css/site.css", "text/css"),
    ("/assets/fonts/a.woff2", "font/woff2"),
    ("/assets/data/cohort.bin", "application/octet-stream"),
    ("/assets/data/cohort.json", "application/json"),
    ("/assets/favicon.svg", "image/svg+xml"),
])
def test_static_mime_types(client, url, mimetype):
    response = client.get(url)
    assert response.status_code == 200
    assert response.mimetype == mimetype


@pytest.mark.parametrize("url", [
    "/../outside.txt",
    "/%2e%2e/outside.txt",
    "/js/../../outside.txt",
    "/js/%2e%2e/%2e%2e/outside.txt",
    "/..%2foutside.txt",
    "/.secret",
    "/js/.hidden",
    "/notes.py",            # extension not on the allowlist
    "/js",                  # a directory
    "/does-not-exist.html",
    "/some/client/route",   # no SPA fallback to index.html
    "//etc/passwd",
    "/js%5capp.js",
])
def test_static_traversal_and_unknown_paths_are_plain_404(client, url):
    response = client.get(url)
    assert response.status_code == 404
    assert response.mimetype == "text/plain"
    assert b"<title>index</title>" not in response.data


def test_symlink_outside_frontend_refused(client, frontend_dir, tmp_path):
    os.symlink(tmp_path / "outside.txt", frontend_dir / "link.txt")
    assert client.get("/link.txt").status_code == 404


def test_unknown_api_paths_are_json_404(client):
    for method in ("get", "post", "delete"):
        response = getattr(client, method)("/api/does-not-exist")
        assert response.status_code == 404
        assert response.get_json() == {"error": "The requested resource was not found.", "code": "not_found"}


def test_wrong_method_is_json_405(client):
    response = client.get("/api/predict")
    assert response.status_code == 405
    assert response.get_json()["code"] == "method_not_allowed"


# ---------------------------------------------------------------- errors / limits

def test_unexpected_error_is_generic_and_has_request_id(make_app, caplog):
    app = make_app()
    app.extensions["model_service"].predict_one = lambda student: (_ for _ in ()).throw(
        RuntimeError("secret internal detail /etc/passwd")
    )
    client = app.test_client()
    response = client.post("/api/predict", json=VALID_STUDENT)
    assert response.status_code == 500
    body = response.get_json()
    assert body["code"] == "internal_error"
    assert "secret" not in json.dumps(body)
    assert body["request_id"] == response.headers["X-Request-ID"]
    assert body["request_id"] in caplog.text


def test_rate_limit_returns_json_429(make_app):
    app = make_app(RATELIMIT_ENABLED=True, RATE_LIMIT_PREDICT="2 per minute")
    client = app.test_client()
    for _ in range(2):
        response = client.post("/api/predict", json=VALID_STUDENT)
        assert response.status_code == 200
        assert "Retry-After" not in response.headers
    limited = client.post("/api/predict", json=VALID_STUDENT)
    assert limited.status_code == 429
    assert limited.get_json()["code"] == "rate_limited"
    assert int(limited.headers["Retry-After"]) > 0
    assert_security_headers(limited)
    # other endpoints have their own budget
    assert client.get("/api/health").status_code == 200


def test_login_rate_limit(make_app):
    from tests.conftest import login

    app = make_app(RATELIMIT_ENABLED=True, RATE_LIMIT_LOGIN="2 per minute")
    client = app.test_client()
    login(client, password="wrong-password")
    login(client, password="wrong-password")
    assert login(client).status_code == 429


def test_request_log_has_no_body_or_credentials(client, caplog):
    import logging

    caplog.set_level(logging.INFO, logger="studypath.access")
    from tests.conftest import login
    login(client, password="super-secret-attempt")
    access_lines = [r.getMessage() for r in caplog.records if r.name == "studypath.access"]
    assert any("path=/api/auth/login" in line and "status=401" in line for line in access_lines)
    assert "super-secret-attempt" not in caplog.text


def test_static_json_is_revalidated_and_legacy_api_is_not_stored(client):
    response = client.get("/assets/data/cohort.json")
    assert response.headers["Cache-Control"].startswith("no-cache")
    assert response.headers.get("ETag")
    assert client.get("/health").headers["Cache-Control"] == "no-store"


def test_csp_and_permissions_policy_have_no_obsolete_entries(client):
    headers = client.get("/").headers
    assert "blob:" not in headers["Content-Security-Policy"]
    assert "worker-src" not in headers["Content-Security-Policy"]
    assert "interest-cohort" not in headers["Permissions-Policy"]


# ---------------------------------------------------------------- dev pages / hosts

def test_dev_pages_hidden_unless_enabled(make_app, frontend_dir):
    (frontend_dir / "dev").mkdir()
    (frontend_dir / "dev" / "page.html").write_text("<!doctype html><title>dev</title>")
    client = make_app().test_client()
    for url in ("/dev/page.html", "/DEV/page.html", "/Dev/page.html"):
        assert client.get(url).status_code == 404
    enabled = make_app(SERVE_DEV_PAGES=True).test_client()
    assert enabled.get("/dev/page.html").status_code == 200


def test_dev_pages_flag_from_environment(monkeypatch):
    from backend.config import build_config

    assert build_config()["SERVE_DEV_PAGES"] is False
    monkeypatch.setenv("STUDYPATH_DEV_PAGES", "1")
    assert build_config()["SERVE_DEV_PAGES"] is True


def test_trusted_hosts(make_app, monkeypatch):
    from backend.config import build_config

    assert build_config()["TRUSTED_HOSTS"] is None
    monkeypatch.setenv("STUDYPATH_TRUSTED_HOSTS", "studypath.test, www.studypath.test")
    assert build_config()["TRUSTED_HOSTS"] == ["studypath.test", "www.studypath.test"]

    client = make_app().test_client()
    assert client.get("/api/health", base_url="http://studypath.test:5050").status_code == 200
    assert client.get("/api/health", base_url="http://evil.test").status_code == 400


# ---------------------------------------------------------------- rate limit keys

def test_client_bucket_groups_ipv6_by_64():
    from backend.extensions import client_bucket

    assert client_bucket("203.0.113.7") == "203.0.113.7"
    assert client_bucket("::ffff:203.0.113.7") == "203.0.113.7"
    assert client_bucket("2001:db8:1:2:3:4:5:6") == client_bucket("2001:db8:1:2::9") == "2001:db8:1:2::/64"
    assert client_bucket("2001:db8:1:3::9") != client_bucket("2001:db8:1:2::9")
    assert client_bucket(None) == "unknown"


def test_rate_limit_counts_an_ipv6_64_as_one_client(make_app):
    app = make_app(RATELIMIT_ENABLED=True, RATE_LIMIT_PREDICT="2 per minute")

    def predict_from(address):
        client = app.test_client()
        client.environ_base["REMOTE_ADDR"] = address
        return client.post("/api/predict", json=VALID_STUDENT).status_code

    assert predict_from("2001:db8:0:5::1") == 200
    assert predict_from("2001:db8:0:5::2") == 200
    assert predict_from("2001:db8:0:5::3") == 429
    assert predict_from("2001:db8:0:6::1") == 200


# ---------------------------------------------------------------- debug guards / dev server

def test_debug_mode_refused_under_flask_run(make_app, monkeypatch):
    monkeypatch.setenv("FLASK_RUN_FROM_CLI", "true")
    with pytest.raises(RuntimeError, match="flask run"):
        make_app(DEBUG=True)
    assert make_app(DEBUG=False)  # flask run without debug is fine
    monkeypatch.delenv("FLASK_RUN_FROM_CLI")
    assert make_app(DEBUG=True)  # python backend/app.py with debug (loopback checked in main)


def test_main_refuses_debug_on_non_loopback_host(monkeypatch):
    from backend import app as app_module

    class FakeApp:
        config = {"HOST": "0.0.0.0", "PORT": 5050, "DEBUG": True}

        def run(self, **kwargs):
            raise AssertionError("must not start")

    monkeypatch.setattr(app_module, "create_app", lambda: FakeApp())
    with pytest.raises(SystemExit):
        app_module.main()

    started = {}
    FakeApp.config = {"HOST": "127.0.0.1", "PORT": 5050, "DEBUG": True}
    FakeApp.run = lambda self, **kwargs: started.update(kwargs)
    app_module.main()
    assert started["debug"] is True and started["request_handler"] is app_module.QuietRequestHandler


@pytest.mark.parametrize("host,expected", [
    ("127.0.0.1", True), ("localhost", True), ("::1", True), ("127.8.9.1", True),
    ("0.0.0.0", False), ("192.168.1.5", False), ("example.com", False), ("::", False),
])
def test_is_loopback(host, expected):
    from backend.app import is_loopback

    assert is_loopback(host) is expected


def test_dev_server_handler_has_timeout_and_logs_no_client_address(caplog):
    import logging

    from backend.app import QuietRequestHandler

    assert QuietRequestHandler.timeout == 20
    handler = QuietRequestHandler.__new__(QuietRequestHandler)  # no socket needed
    handler.client_address = ("198.51.100.77", 54321)
    caplog.set_level(logging.INFO)
    handler.log_error("code %d, message %s", 400, "Bad request syntax")
    handler.log_message("%s", "something happened")
    handler.log_request(200, 10)
    assert "Bad request syntax" in caplog.text and "something happened" in caplog.text
    assert "198.51.100.77" not in caplog.text
