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
