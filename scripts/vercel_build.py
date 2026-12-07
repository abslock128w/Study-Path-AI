"""Copy the static frontend files into public/ for hosting on Vercel.

Vercel serves everything in public/ straight from its CDN, without starting the
Python function. The folder has to be uploaded ready-made, so this runs on your
machine just before a deployment (scripts/deploy_vercel.sh does both). Without
public/ the site still works: Flask serves the same files, only slower.

The HTML pages are left out on purpose: they are served by Flask, which adds
the security headers (CSP and friends). Only the standard library is used.

    python3 scripts/vercel_build.py
"""

from pathlib import Path
import shutil

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND = PROJECT_ROOT / "frontend"
PUBLIC = PROJECT_ROOT / "public"

# Folders of frontend/ that hold only static files.
STATIC_FOLDERS = ("css", "js", "vendor", "assets")
# The file types Flask would serve (backend/routes/pages.py), minus HTML.
STATIC_SUFFIXES = {
    ".js", ".mjs", ".css", ".json", ".map", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp",
    ".ico", ".woff2", ".woff", ".ttf", ".bin", ".txt", ".csv", ".webmanifest",
}


def static_files(frontend=FRONTEND):
    """Yield (source path, path relative to frontend/) for every file to publish."""
    for folder in STATIC_FOLDERS:
        root = frontend / folder
        if not root.is_dir():
            continue
        for path in sorted(root.rglob("*")):
            relative = path.relative_to(frontend)
            if any(part.startswith(".") for part in relative.parts):
                continue
            if path.is_symlink() or not path.is_file():
                continue
            if path.suffix.lower() in STATIC_SUFFIXES:
                yield path, relative


def build(frontend=FRONTEND, public=PUBLIC):
    if public.exists():
        shutil.rmtree(public)
    count = 0
    for source, relative in static_files(frontend):
        target = public / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        count += 1
    return count


if __name__ == "__main__":
    print(f"Copied {build()} static files to {PUBLIC.relative_to(PROJECT_ROOT)}/")
