"""The hosting files (Vercel + Neon) stay consistent with the app."""

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

from backend.routes import pages

ROOT = Path(__file__).resolve().parent.parent


def load_build_script():
    spec = importlib.util.spec_from_file_location("vercel_build", ROOT / "scripts" / "vercel_build.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def requirement_names(path):
    names = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            names.append(line.split("==")[0].split("[")[0].lower())
    return names


def test_runtime_requirements_are_pinned_and_free_of_training_packages():
    lines = [
        line.split("#", 1)[0].strip()
        for line in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines()
    ]
    lines = [line for line in lines if line]
    assert lines and all("==" in line for line in lines)
    names = set(requirement_names(ROOT / "requirements.txt"))
    assert {"flask", "sqlalchemy", "psycopg", "scikit-learn"} <= names
    assert not names & {"catboost", "xgboost", "matplotlib", "pytest"}
    assert "-r requirements.txt" in (ROOT / "requirements-dev.txt").read_text(encoding="utf-8")


def test_vercel_config_points_at_the_entry_point_and_build_step():
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    assert list(config["functions"]) == ["wsgi.py"]
    assert (ROOT / "wsgi.py").is_file()
    # public/ has to be uploaded ready-made (Vercel does not pick up files a
    # build command creates there), so the deploy script builds it first.
    assert "buildCommand" not in config
    deploy = (ROOT / "scripts" / "deploy_vercel.sh").read_text(encoding="utf-8")
    assert deploy.index("scripts/vercel_build.py") < deploy.index("vercel deploy")
    assert "public/" not in (ROOT / ".vercelignore").read_text(encoding="utf-8").split()
    # The page files the function serves must stay inside its bundle.
    excluded = config["functions"]["wsgi.py"]["excludeFiles"]
    for needed in ("frontend/**", "data/**", "ml/**", "src/**", "backend/**"):
        assert needed not in excluded


def test_secrets_and_local_data_are_never_uploaded():
    ignored = (ROOT / ".vercelignore").read_text(encoding="utf-8").split()
    for entry in (".env", ".env.*", "instance/", "*.db", ".venv/", ".claude/"):
        assert entry in ignored


def test_build_step_publishes_what_flask_would_serve_except_pages(tmp_path):
    build = load_build_script()
    assert build.STATIC_SUFFIXES == set(pages.MIME_TYPES) - {".html"}

    frontend = tmp_path / "frontend"
    for name in ("css/site.css", "js/app/ui.js", "assets/fonts/a.woff2", "vendor/gsap/gsap.min.js"):
        (frontend / name).parent.mkdir(parents=True, exist_ok=True)
        (frontend / name).write_text("x", encoding="utf-8")
    for name in ("index.html", "dev/kit.js", "js/.secret.js", "js/notes.md", "css/page.html"):
        (frontend / name).parent.mkdir(parents=True, exist_ok=True)
        (frontend / name).write_text("x", encoding="utf-8")

    public = tmp_path / "public"
    assert build.build(frontend, public) == 4
    published = sorted(str(p.relative_to(public)) for p in public.rglob("*") if p.is_file())
    assert published == ["assets/fonts/a.woff2", "css/site.css", "js/app/ui.js", "vendor/gsap/gsap.min.js"]


def test_every_real_static_file_is_published():
    build = load_build_script()
    published = {str(relative) for _, relative in build.static_files()}
    for folder in build.STATIC_FOLDERS:
        for path in (ROOT / "frontend" / folder).rglob("*"):
            if path.is_file() and not any(part.startswith(".") for part in path.relative_to(ROOT).parts):
                assert str(path.relative_to(ROOT / "frontend")) in published, path


def run_entry_point(tmp_path, extra_env, settings=("HTTPS_MODE", "PROXY_COUNT", "RATE_LIMIT_LOGIN", "RATE_LIMIT_JOIN",
                                                   "LOGIN_IP_MAX_FAILURES", "SESSION_COOKIE_SECURE")):
    """Import wsgi.py in a fresh process and report the settings it ended up with."""
    env = {
        "PATH": os.environ.get("PATH", ""),
        "DATABASE_URL": f"sqlite:///{tmp_path / 'hosted.db'}",
        "SECRET_KEY": "test-secret-key-for-the-entry-point",
        **extra_env,
    }
    code = f"import json, wsgi; c = wsgi.app.config; print(json.dumps([c[name] for name in {list(settings)!r}]))"
    result = subprocess.run(
        [sys.executable, "-W", "ignore", "-c", code], cwd=ROOT, env=env, capture_output=True, text=True, timeout=120,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    return json.loads(result.stdout.strip().splitlines()[-1])


def test_entry_point_uses_hosted_defaults_on_vercel(tmp_path):
    assert run_entry_point(tmp_path, {"VERCEL": "1"}) == [True, 1, "60 per minute", "60 per minute", 100, True]


def test_entry_point_keeps_dashboard_values_and_local_defaults(tmp_path):
    hosted = run_entry_point(tmp_path, {"VERCEL": "1", "STUDYPATH_RATE_LIMIT_LOGIN": "9 per minute"})
    assert hosted[2] == "9 per minute"
    assert run_entry_point(tmp_path, {}) == [False, 0, "5 per minute", "5 per minute", 20, False]


VERCEL_SYSTEM_VARIABLES = {
    "VERCEL": "1",
    "VERCEL_PROJECT_PRODUCTION_URL": "studypath.vercel.app",
    "VERCEL_URL": "studypath-abc123-team.vercel.app",
    "VERCEL_BRANCH_URL": "https://studypath-git-main-team.vercel.app/",
}


def test_entry_point_trusts_only_the_vercel_host_names(tmp_path):
    hosts = run_entry_point(tmp_path, VERCEL_SYSTEM_VARIABLES, settings=("TRUSTED_HOSTS",))[0]
    assert hosts == ["studypath.vercel.app", "studypath-abc123-team.vercel.app", "studypath-git-main-team.vercel.app"]
    # Only the variables that exist are used.
    only_url = run_entry_point(tmp_path, {"VERCEL": "1", "VERCEL_URL": "one.vercel.app"}, settings=("TRUSTED_HOSTS",))
    assert only_url == [["one.vercel.app"]]


def test_entry_point_keeps_a_trusted_host_list_from_the_dashboard(tmp_path):
    env = {**VERCEL_SYSTEM_VARIABLES, "STUDYPATH_TRUSTED_HOSTS": "studypath.example.edu"}
    assert run_entry_point(tmp_path, env, settings=("TRUSTED_HOSTS",)) == [["studypath.example.edu"]]
    # Not on Vercel (or no host names known): any host, as before.
    assert run_entry_point(tmp_path, {"VERCEL_URL": "x.vercel.app"}, settings=("TRUSTED_HOSTS",)) == [None]
    assert run_entry_point(tmp_path, {"VERCEL": "1"}, settings=("TRUSTED_HOSTS",)) == [None]
