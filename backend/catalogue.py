"""The VTU catalogue (schemes, branches, subjects), marks rules and journey templates.

Sources (read only):
* data/vtu/branches.csv  scheme,code,name,stream,semesters   (semesters "1;2;...;8")
* data/vtu/subjects.csv  scheme,branch,semester,code,title,credits,type,areas,
                         elective,cie_max,see_max,confidence,source  (areas "a;b")
* data/journey_templates.json  {"templates": [{area, label, title, description, steps: [...]}]}

Any of them may be missing or half written (they are produced by another
tool): a missing file gives an empty catalogue (or the built-in journey
templates) and a logged warning, and bad rows are skipped and counted.

Branches and templates are small and kept in memory. Subjects can be tens of
thousands of rows, so they live in the `subjects` table. The table is
re-filled (in one transaction, with bulk inserts) only when the SHA-256 of
subjects.csv differs from the hash stored with the last sync.
"""

import csv
import hashlib
import io
import json
import logging
import re
import threading
from pathlib import Path

from sqlalchemy import select, text

import database
from insights import AREA_LABELS, AREAS

logger = logging.getLogger("studypath.catalogue")

SEMESTERS = range(1, 9)
STEP_KINDS = ("read", "watch", "practice", "paper", "assignment", "quiz", "meet")
_CODE = re.compile(r"^[A-Z0-9]{1,20}$")
_SCHEME = re.compile(r"^[0-9A-Z]{2,8}$")
_BRANCH = re.compile(r"^[A-Z0-9]{1,16}$")
CATALOGUE_HASH_KEY = "catalogue_subjects_sha256"

# Pass rules per scheme: minimum CIE %, minimum SEE %, minimum total %.
# Taken from VTU's regulations for each scheme (quoted and cited in
# data/vtu/SOURCES.md):
#   2025  CIE 20/50, SEE 18/50, total 40/100   (25OB11.1, 25OB12.0)
#   2022  CIE 20/50, SEE 35 % (17.5/50), total 40/100   (22OB 6.3)
#   2021  CIE 20/50, SEE 18/50, total 40/100   (21OB9.9, 21OB10.1)
#   2018  CIE 16/40, SEE 35 % (21/60), total 40/100   (18OB8.1, 18OB8.9)
# These are the theory-course rules. The stricter minimums some schemes set for
# practicals and projects are not modelled. Schemes not listed use DEFAULT_PASS_RULE.
DEFAULT_PASS_RULE = (40.0, 35.0, 40.0)
PASS_RULES = {
    "2025": (40.0, 36.0, 40.0),
    "2022": (40.0, 35.0, 40.0),
    "2021": (40.0, 36.0, 40.0),
    "2018": (40.0, 35.0, 40.0),
}


# --------------------------------------------------------------------------
# Marks rules
# --------------------------------------------------------------------------

def pass_rule(scheme):
    return PASS_RULES.get(str(scheme), DEFAULT_PASS_RULE)


def grade(cie, see, cie_max, see_max, scheme):
    """Return (total, result) for one subject.

    total is a percentage of the subject's maximum: (cie + see) / (cie_max +
    see_max) x 100, which is simply cie + see for the usual 50 + 50 split.
    Without a SEE mark (see is None, or the subject has no SEE) total =
    cie / cie_max x 100 and only the CIE minimum applies.
    """
    min_cie, min_see, min_total = pass_rule(scheme)
    cie_percent = 100.0 * cie / cie_max if cie_max else 0.0
    if see is None or not see_max:
        total = cie_percent
        passed = cie_percent >= min_cie
    else:
        total = 100.0 * (cie + see) / (cie_max + see_max)
        see_percent = 100.0 * see / see_max
        passed = cie_percent >= min_cie and see_percent >= min_see and total >= min_total
    return round(total, 1), ("pass" if passed else "fail")


# --------------------------------------------------------------------------
# File helpers
# --------------------------------------------------------------------------

def _file_signature(path):
    try:
        stat = Path(path).stat()
    except OSError:
        return None
    return (stat.st_mtime_ns, stat.st_size)


def _read_csv_rows(path):
    """Rows of a CSV file as dicts with lower-case keys, or [] if it is missing."""
    try:
        data = Path(path).read_bytes()
    except FileNotFoundError:
        logger.warning("Catalogue file %s is missing; using an empty catalogue.", path)
        return [], None
    except OSError:
        logger.warning("Catalogue file %s cannot be read; using an empty catalogue.", path)
        return [], None
    digest = hashlib.sha256(data).hexdigest()
    try:
        text_data = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        logger.warning("Catalogue file %s is not UTF-8; using an empty catalogue.", path)
        return [], digest
    reader = csv.DictReader(io.StringIO(text_data))
    rows = []
    for row in reader:
        rows.append({(key or "").strip().lower(): (value or "").strip() for key, value in row.items()
                     if isinstance(value, str)})
    return rows, digest


def _int_or(value, default, low, high):
    try:
        number = int(float(value))
    except (TypeError, ValueError):
        return default
    return number if low <= number <= high else default


def _float_or_none(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if 0 <= number <= 100 else None


def _flag(value):
    return str(value).strip().lower() in {"1", "true", "yes", "y", "elective"}


def parse_areas(value):
    """'mathematics;ai_data' -> ['mathematics', 'ai_data'] (unknown names dropped)."""
    seen = []
    for part in str(value or "").replace(",", ";").split(";"):
        area = part.strip().lower()
        if area in AREA_LABELS and area not in seen:
            seen.append(area)
    return seen[:2]


def parse_subject_row(row):
    """One subjects.csv row as a table row, or None if it is unusable."""
    scheme = row.get("scheme", "").upper()
    branch = row.get("branch", "").upper()
    code = row.get("code", "").upper().replace(" ", "")
    title = " ".join(row.get("title", "").split())[:200]
    semester = _int_or(row.get("semester"), None, 1, 8)
    if not (_SCHEME.match(scheme) and _BRANCH.match(branch) and _CODE.match(code) and title and semester):
        return None
    cie_max = _int_or(row.get("cie_max"), 50, 0, 200)
    see_max = _int_or(row.get("see_max"), 50, 0, 200)
    if cie_max == 0:
        return None
    return {
        "scheme": scheme,
        "branch": branch,
        "semester": semester,
        "code": code,
        "title": title,
        "credits": _float_or_none(row.get("credits")),
        "type": row.get("type", "")[:40],
        "areas": ";".join(parse_areas(row.get("areas"))),
        "elective": _flag(row.get("elective")),
        "cie_max": cie_max,
        "see_max": see_max,
    }


def parse_branch_row(row):
    scheme = row.get("scheme", "").upper()
    code = row.get("code", "").upper()
    name = " ".join(row.get("name", "").split())[:120]
    if not (_SCHEME.match(scheme) and _BRANCH.match(code) and name):
        return None
    semesters = sorted({
        number for number in (_int_or(part, None, 1, 8) for part in row.get("semesters", "").split(";"))
        if number
    })
    return {
        "scheme": scheme,
        "code": code,
        "name": name,
        "stream": row.get("stream", "")[:60],
        "semesters": semesters or list(SEMESTERS),
    }


# --------------------------------------------------------------------------
# Built-in journey templates (used when data/journey_templates.json is missing)
# --------------------------------------------------------------------------

_GENERIC_STEPS = [
    ("Find the gaps", "paper",
     "Take one past VTU paper in {name} with a timer. Mark every question you could not start: that list is your plan."),
    ("Rebuild the basics", "read",
     "Read the chapters behind the questions you marked, slowly, with the textbook or your class notes."),
    ("Watch it explained", "watch",
     "Watch one clear lecture on the hardest topic from your list. Pause and write the key steps down."),
    ("Practise the core problems", "practice",
     "Solve ten typical problems on the topics you marked. Check each answer before moving on."),
    ("Check yourself", "quiz",
     "Answer a short quiz without notes. Anything you get wrong goes back on your list."),
    ("Talk it through", "meet",
     "Meet your mentor for fifteen minutes. Bring your list and one problem you are still stuck on."),
    ("Solve a full paper", "paper",
     "Write a complete previous-year paper in exam conditions and grade it with the scheme of evaluation."),
    ("Apply it", "assignment",
     "Do one assignment or mini-task that uses {name} in a real problem."),
    ("Lock it in", "read",
     "Make a one-page summary of formulas, methods and mistakes to avoid. Revise it the week before the exam."),
]


def builtin_template(area):
    label = AREA_LABELS[area]
    name = label.lower() if area != "ai_data" else "AI and data"
    return {
        "area": area,
        "label": label,
        "title": f"Rebuild your {name}",
        "description": (f"A step-by-step plan to close the gaps in {name}. "
                        "Do one step at a time; the next one opens when you finish."),
        "steps": [
            {"title": title, "description": description.format(name=name), "kind": kind,
             "resource_url": "", "resource_label": ""}
            for title, kind, description in _GENERIC_STEPS
        ],
    }


def is_http_url(value, max_length=500):
    value = str(value or "")
    return len(value) <= max_length and re.match(r"^https?://[^\s/$.?#][^\s]*$", value, re.IGNORECASE) is not None


def _parse_template(item):
    """A template from the JSON file, or None if anything in it is wrong."""
    if not isinstance(item, dict) or item.get("area") not in AREA_LABELS:
        return None
    steps = item.get("steps")
    if not isinstance(steps, list) or not 1 <= len(steps) <= 30:
        return None
    clean_steps = []
    for step in steps:
        if not isinstance(step, dict):
            return None
        title = str(step.get("title") or "").strip()[:160]
        kind = str(step.get("kind") or "").strip()
        url = str(step.get("resource_url") or "").strip()
        if not title or kind not in STEP_KINDS or (url and not is_http_url(url)):
            return None
        clean_steps.append({
            "title": title,
            "description": str(step.get("description") or "").strip()[:2000],
            "kind": kind,
            "resource_url": url,
            "resource_label": str(step.get("resource_label") or "").strip()[:120],
        })
    area = item["area"]
    return {
        "area": area,
        "label": str(item.get("label") or AREA_LABELS[area])[:120],
        "title": str(item.get("title") or builtin_template(area)["title"]).strip()[:160],
        "description": str(item.get("description") or "").strip()[:2000],
        "steps": clean_steps,
    }


def load_templates(path):
    """Templates by area: from the JSON file where valid, built-in otherwise."""
    templates = {area: builtin_template(area) for area in AREAS}
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        logger.warning("Journey templates file %s is missing; using the built-in templates.", path)
        return templates
    except (OSError, ValueError):
        logger.warning("Journey templates file %s cannot be read; using the built-in templates.", path)
        return templates
    items = raw.get("templates") if isinstance(raw, dict) else None
    skipped = 0
    for item in items if isinstance(items, list) else []:
        template = _parse_template(item)
        if template is None:
            skipped += 1
            continue
        templates[template["area"]] = template
    if skipped:
        logger.warning("Skipped %d invalid journey templates in %s.", skipped, path)
    return templates


# --------------------------------------------------------------------------
# The catalogue of one app
# --------------------------------------------------------------------------

class Catalogue:
    """Cached access to branches, subjects (synced to the database) and templates."""

    def __init__(self, catalogue_dir, templates_path):
        self.subjects_path = Path(catalogue_dir) / "subjects.csv"
        self.branches_path = Path(catalogue_dir) / "branches.csv"
        self.templates_path = Path(templates_path)
        self._lock = threading.Lock()
        self._branches = ([], "unset")
        self._templates = ({}, "unset")
        self._synced = {}  # engine id -> file signature last synced in this process

    # ---- branches ----

    def branches(self):
        signature = _file_signature(self.branches_path)
        with self._lock:
            cached, cached_signature = self._branches
            if cached_signature == signature:
                return cached
            rows, _digest = _read_csv_rows(self.branches_path)
            seen, branches = set(), []
            for row in rows:
                branch = parse_branch_row(row)
                if branch and (branch["scheme"], branch["code"]) not in seen:
                    seen.add((branch["scheme"], branch["code"]))
                    branches.append(branch)
            branches.sort(key=lambda item: (item["scheme"], item["code"]))
            self._branches = (branches, signature)
            return branches

    def schemes(self):
        counts = {}
        for branch in self.branches():
            counts[branch["scheme"]] = counts.get(branch["scheme"], 0) + 1
        return [{"scheme": scheme, "branches": counts[scheme]} for scheme in sorted(counts, reverse=True)]

    def branch(self, scheme, code):
        for item in self.branches():
            if item["scheme"] == scheme and item["code"] == code:
                return item
        return None

    # ---- templates ----

    def templates(self):
        signature = _file_signature(self.templates_path)
        with self._lock:
            cached, cached_signature = self._templates
            if cached_signature != signature:
                cached = load_templates(self.templates_path)
                self._templates = (cached, signature)
            return cached

    def template(self, area):
        return self.templates().get(area)

    # ---- subjects ----

    def ensure_synced(self, engine):
        """Re-fill the subjects table if subjects.csv changed since the last sync."""
        signature = _file_signature(self.subjects_path)
        key = id(engine)
        with self._lock:
            if key in self._synced and self._synced[key] == signature:
                return False
            changed = self._sync(engine)
            self._synced[key] = signature
            return changed

    def _sync(self, engine):
        rows, digest = _read_csv_rows(self.subjects_path)
        digest = digest or "missing"
        if database.get_meta(engine, CATALOGUE_HASH_KEY) == digest:
            return False

        parsed, seen, skipped = [], set(), 0
        for row in rows:
            subject = parse_subject_row(row)
            key = subject and (subject["scheme"], subject["branch"], subject["code"])
            if subject is None or key in seen:
                skipped += 1
                continue
            seen.add(key)
            parsed.append(subject)

        with database.write(engine) as connection:
            if connection.dialect.name == "postgresql":
                # Another instance may be syncing the same file right now.
                connection.execute(text("SELECT pg_advisory_xact_lock(4242003)"))
                stored = connection.execute(
                    select(database.meta.c.value).where(database.meta.c.key == CATALOGUE_HASH_KEY)
                ).scalar()
                if stored == digest:
                    return False
            connection.execute(database.subjects.delete())
            for start in range(0, len(parsed), 5000):
                connection.execute(database.subjects.insert(), parsed[start:start + 5000])
            database._set_meta(connection, CATALOGUE_HASH_KEY, digest)
        logger.info("Catalogue synced: %d subjects (%d rows skipped).", len(parsed), skipped)
        return True


def subject_out(row):
    """A subjects-table row (or classroom subject dict) in the API shape."""
    return {
        "code": row["code"],
        "title": row["title"],
        "semester": row["semester"],
        "credits": row["credits"],
        "type": row["type"],
        "areas": [area for area in (row["areas"] or "").split(";") if area],
        "elective": bool(row["elective"]),
        "cie_max": row["cie_max"],
        "see_max": row["see_max"],
    }


def subjects_for(connection, scheme, branch, semester=None):
    """Catalogue subjects of exactly this scheme and branch (optionally one semester)."""
    table = database.subjects
    query = select(table).where(table.c.scheme == scheme, table.c.branch == branch)
    if semester is not None:
        query = query.where(table.c.semester == semester)
    rows = connection.execute(query.order_by(table.c.semester, table.c.code)).mappings().all()
    return [subject_out(row) for row in rows]
