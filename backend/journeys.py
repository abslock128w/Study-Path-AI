"""Journeys, assignments and files: the data work behind routes/journeys.py and routes/student.py.

Like backend/classrooms.py, functions take an open connection and objects
whose access was already checked with backend/access.py.
"""

import io
import re
import unicodedata
import zipfile
from datetime import timedelta
from urllib.parse import quote

from sqlalchemy import and_, exists, func, select
from sqlalchemy.exc import IntegrityError

import database
import insights
from backend import access
from backend.catalogue import STEP_KINDS, URL_RULE, is_http_url
from backend.classrooms import _user_names, marks_by_student, subject_index
from backend.errors import ApiError
from backend.security import clean_text
from backend.validation import DESCRIPTION_MAX_LENGTH, NAME_MAX_LENGTH, TITLE_MAX_LENGTH, URL_MAX_LENGTH

T = database
MAX_STEPS = 30
AUTO_ASSIGNER = "StudyPath"
# A file uploaded but never attached to a step or an assignment is deleted
# at the next upload in its classroom once it is this old.
UNUSED_FILE_GRACE = timedelta(hours=24)


# --------------------------------------------------------------------------
# Files
# --------------------------------------------------------------------------

# extension -> (content type we serve, how the content is checked)
FILE_TYPES = {
    ".pdf": ("application/pdf", "pdf"),
    ".png": ("image/png", "png"),
    ".jpg": ("image/jpeg", "jpg"),
    ".jpeg": ("image/jpeg", "jpg"),
    ".docx": ("application/octet-stream", "word/"),
    ".pptx": ("application/octet-stream", "ppt/"),
    ".xlsx": ("application/octet-stream", "xl/"),
    ".txt": ("application/octet-stream", "text"),
    ".csv": ("application/octet-stream", "text"),
}


def clean_file_name(filename):
    """The last path part, without control characters, at most 120 characters (extension kept)."""
    name = re.split(r"[\\/]", str(filename or ""))[-1]
    name = unicodedata.normalize("NFC", clean_text(name, 400)).strip(" .")
    if len(name) > NAME_MAX_LENGTH:
        stem, dot, extension = name.rpartition(".")
        if dot and len(extension) <= 10:
            name = stem[: NAME_MAX_LENGTH - len(extension) - 1] + "." + extension
        else:
            name = name[:NAME_MAX_LENGTH]
    return name or "file"


def _content_matches(data, check):
    if check == "pdf":
        return data.startswith(b"%PDF-")
    if check == "png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if check == "jpg":
        return data.startswith(b"\xff\xd8\xff")
    if check == "text":
        if b"\x00" in data:
            return False
        try:
            data.decode("utf-8-sig")
        except UnicodeDecodeError:
            return False
        return True
    # Office files are zip archives with [Content_Types].xml and a word/,
    # ppt/ or xl/ folder. Only the central directory is read (no unzipping).
    if not data.startswith(b"PK\x03\x04"):
        return False
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = archive.namelist()
    except Exception:
        return False
    return "[Content_Types].xml" in names and any(name.startswith(check) for name in names)


def _unreferenced():
    """WHERE clause: files no journey step and no assignment points to."""
    return and_(
        ~exists(select(T.journey_steps.c.id).where(T.journey_steps.c.file_id == T.files.c.id)),
        ~exists(select(T.assignments.c.id).where(T.assignments.c.file_id == T.files.c.id)),
    )


def drop_unused_files(connection, file_ids):
    """Delete those of these files that nothing points to any more (their last reference went)."""
    file_ids = {file_id for file_id in file_ids if file_id}
    if file_ids:
        connection.execute(T.files.delete().where(T.files.c.id.in_(file_ids), _unreferenced()))


def _purge_stale_files(connection, classroom_id):
    """Delete this classroom's files that were never attached (or were left over) for a day."""
    cutoff = database.utcnow() - UNUSED_FILE_GRACE
    connection.execute(T.files.delete().where(
        T.files.c.classroom_id == classroom_id, T.files.c.created_at < cutoff, _unreferenced(),
    ))


def store_file(connection, classroom, user, file_storage, max_bytes, quota_bytes):
    """Check an upload (extension AND content) and keep it in the files table.

    The classroom's files together may use at most quota_bytes (413
    storage_full); old unused files are cleared out first.
    """
    if file_storage is None or not file_storage.filename:
        raise ApiError(400, "no_file", "No file uploaded.", fields={"file": "Choose a file."})
    name = clean_file_name(file_storage.filename)
    extension = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if extension not in FILE_TYPES:
        raise ApiError(415, "unsupported_file_type",
                       "Allowed files: PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx), text, CSV, PNG and JPG.")
    data = file_storage.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise ApiError(413, "file_too_large", f"A file can be at most {max_bytes // (1024 * 1024)} MB.")
    if not data:
        raise ApiError(400, "empty_file", "The uploaded file is empty.")
    content_type, check = FILE_TYPES[extension]
    if not _content_matches(data, check):
        raise ApiError(415, "file_content_mismatch", "The file's content does not match its extension.")
    # Lock the classroom row (PostgreSQL; SQLite already holds the write
    # lock), so two uploads at once cannot both fit under the quota.
    connection.execute(select(T.classrooms.c.id).where(T.classrooms.c.id == classroom["id"]).with_for_update())
    _purge_stale_files(connection, classroom["id"])
    used = connection.execute(
        select(func.coalesce(func.sum(T.files.c.size), 0)).where(T.files.c.classroom_id == classroom["id"])
    ).scalar()
    if int(used) + len(data) > quota_bytes:
        raise ApiError(413, "storage_full",
                       "This class has used its file space. Delete old assignments or files first.")
    file_id = connection.execute(T.files.insert().values(
        classroom_id=classroom["id"], name=name, content_type=content_type, size=len(data), data=data,
        uploaded_by=user["id"], created_at=database.utcnow(),
    )).inserted_primary_key[0]
    return {"id": int(file_id), "name": name, "size": len(data), "url": f"/api/files/{int(file_id)}"}


def file_out(file_id, name, size):
    if file_id is None:
        return None
    return {"id": file_id, "name": name, "size": size, "url": f"/api/files/{file_id}"}


def content_disposition(name):
    """attachment; an ASCII fallback name and the exact UTF-8 name (RFC 6266 / 5987)."""
    fallback = re.sub(r"[^A-Za-z0-9._-]", "_", name)[:NAME_MAX_LENGTH] or "file"
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(name, safe='')}"


def file_ids_of_classroom(connection, classroom_id, file_ids):
    """Raise a validation error unless every id is a file of this classroom."""
    file_ids = {file_id for file_id in file_ids if file_id is not None}
    if not file_ids:
        return
    found = {row[0] for row in connection.execute(
        select(T.files.c.id).where(T.files.c.id.in_(file_ids), T.files.c.classroom_id == classroom_id)
    )}
    if found != file_ids:
        raise ApiError(400, "validation_error", "A file was not found in this classroom.",
                       fields={"file_id": "Upload the file to this classroom first."})


# --------------------------------------------------------------------------
# Steps
# --------------------------------------------------------------------------

def parse_steps(value, minimum=1):
    """Validate a list of steps from JSON. Returns clean dicts (id kept if sent)."""
    if not isinstance(value, list) or not minimum <= len(value) <= MAX_STEPS:
        raise ApiError(400, "validation_error", f"A journey needs {minimum} to {MAX_STEPS} steps.",
                       fields={"steps": f"Send {minimum} to {MAX_STEPS} steps."})
    fields, steps = {}, []
    for number, item in enumerate(value, start=1):
        prefix = f"steps[{number}]"
        if not isinstance(item, dict):
            fields[prefix] = "Each step must be an object."
            continue
        title = item.get("title")
        description = item.get("description") or ""
        kind = item.get("kind")
        url = item.get("resource_url") or ""
        label = item.get("resource_label") or ""
        step_id, file_id = item.get("id"), item.get("file_id")
        if not isinstance(title, str) or not title.strip() or len(title.strip()) > TITLE_MAX_LENGTH:
            fields[f"{prefix}.title"] = f"A title of 1-{TITLE_MAX_LENGTH} characters is required."
        if not isinstance(description, str) or len(description) > DESCRIPTION_MAX_LENGTH:
            fields[f"{prefix}.description"] = f"At most {DESCRIPTION_MAX_LENGTH} characters."
        if kind not in STEP_KINDS:
            fields[f"{prefix}.kind"] = "Must be one of: " + ", ".join(STEP_KINDS) + "."
        if not isinstance(url, str) or (url.strip() and not is_http_url(url.strip(), URL_MAX_LENGTH)):
            fields[f"{prefix}.resource_url"] = URL_RULE
        if not isinstance(label, str) or len(label) > NAME_MAX_LENGTH:
            fields[f"{prefix}.resource_label"] = f"At most {NAME_MAX_LENGTH} characters."
        for name, number_value in (("id", step_id), ("file_id", file_id)):
            if number_value is not None and (isinstance(number_value, bool) or not isinstance(number_value, int)
                                             or not 1 <= number_value <= 2**31 - 1):
                fields[f"{prefix}.{name}"] = "Must be an id."
        steps.append({
            "id": step_id,
            "title": " ".join(clean_text(title if isinstance(title, str) else "", 400).split()),
            "description": "\n".join(clean_text(line, DESCRIPTION_MAX_LENGTH)
                                     for line in str(description).replace("\r\n", "\n").split("\n")).strip(),
            "kind": kind,
            "resource_url": url.strip() if isinstance(url, str) else "",
            "resource_label": " ".join(clean_text(label, 400).split()) if isinstance(label, str) else "",
            "file_id": file_id,
        })
    if fields:
        raise ApiError(400, "validation_error", "Please correct the highlighted steps.", fields=fields)
    return steps


def steps_of(connection, journey_ids):
    """{journey_id: [step]} in position order, with file name/size (never the bytes)."""
    result = {journey_id: [] for journey_id in journey_ids}
    if not journey_ids:
        return result
    rows = connection.execute(
        select(T.journey_steps, T.files.c.name.label("file_name"), T.files.c.size.label("file_size"))
        .select_from(T.journey_steps.outerjoin(T.files, T.files.c.id == T.journey_steps.c.file_id))
        .where(T.journey_steps.c.journey_id.in_(list(journey_ids)))
        .order_by(T.journey_steps.c.journey_id, T.journey_steps.c.position, T.journey_steps.c.id)
    ).mappings()
    for row in rows:
        result[row["journey_id"]].append({
            "id": row["id"],
            "position": row["position"],
            "title": row["title"],
            "description": row["description"],
            "kind": row["kind"],
            "resource_url": row["resource_url"],
            "resource_label": row["resource_label"],
            "file": file_out(row["file_id"], row["file_name"], row["file_size"]),
        })
    return result


def replace_steps(connection, journey, steps):
    """The list is the new order. Steps sent with their id keep progress; the rest are deleted.

    A file that was attached only to a step that is removed (or now points to
    another file) is deleted with it.
    """
    old_files = dict(connection.execute(
        select(T.journey_steps.c.id, T.journey_steps.c.file_id).where(T.journey_steps.c.journey_id == journey["id"])
    ).all())
    current = set(old_files)
    sent_ids = [step["id"] for step in steps if step["id"] is not None]
    if any(step_id not in current for step_id in sent_ids) or len(sent_ids) != len(set(sent_ids)):
        raise ApiError(400, "validation_error", "A step id does not belong to this journey.",
                       fields={"steps": "Unknown or repeated step id."})
    file_ids_of_classroom(connection, journey["classroom_id"], [step["file_id"] for step in steps])
    removed = current - set(sent_ids)
    if removed:
        connection.execute(T.step_progress.delete().where(T.step_progress.c.step_id.in_(removed)))
        connection.execute(T.journey_steps.delete().where(T.journey_steps.c.id.in_(removed)))
    for position, step in enumerate(steps, start=1):
        values = {key: step[key] for key in ("title", "description", "kind", "resource_url", "resource_label",
                                             "file_id")}
        values["position"] = position
        if step["id"] is not None:
            connection.execute(T.journey_steps.update().where(T.journey_steps.c.id == step["id"]).values(**values))
        else:
            connection.execute(T.journey_steps.insert().values(journey_id=journey["id"], **values))
    drop_unused_files(connection, old_files.values())


# --------------------------------------------------------------------------
# Journeys (staff)
# --------------------------------------------------------------------------

def create_journey(connection, classroom, user_id, title, area, description, steps, source="staff"):
    journey_id = connection.execute(T.journeys.insert().values(
        classroom_id=classroom["id"], title=title, area=area, description=description or "",
        source=source, created_by=user_id, created_at=database.utcnow(),
    )).inserted_primary_key[0]
    journey = {"id": int(journey_id), "classroom_id": classroom["id"]}
    if steps:
        replace_steps(connection, journey, [{**step, "id": None, "file_id": step.get("file_id")} for step in steps])
    return int(journey_id)


def journey_row(connection, journey_id):
    row = connection.execute(select(T.journeys).where(T.journeys.c.id == journey_id)).mappings().first()
    return dict(row) if row else None


def _assignment_counts(connection, journey_ids, mentee_of=None):
    """({journey_id: (assigned students, students who finished every step)}, {journey_id: steps})."""
    if not journey_ids:
        return {}, {}
    query = (select(T.journey_assignments.c.journey_id, T.journey_assignments.c.student_id)
             .where(T.journey_assignments.c.journey_id.in_(list(journey_ids))))
    if mentee_of is not None:
        query = query.join(T.students, T.students.c.id == T.journey_assignments.c.student_id).where(
            T.students.c.mentor_id == mentee_of)
    pairs = connection.execute(query).all()
    step_totals = dict(connection.execute(
        select(T.journey_steps.c.journey_id, func.count())
        .where(T.journey_steps.c.journey_id.in_(list(journey_ids))).group_by(T.journey_steps.c.journey_id)
    ).all())
    done = {}
    if pairs:
        rows = connection.execute(
            select(T.journey_steps.c.journey_id, T.step_progress.c.student_id, func.count())
            .select_from(T.step_progress.join(T.journey_steps, T.journey_steps.c.id == T.step_progress.c.step_id))
            .where(T.journey_steps.c.journey_id.in_(list(journey_ids)), T.step_progress.c.completed_at.isnot(None))
            .group_by(T.journey_steps.c.journey_id, T.step_progress.c.student_id)
        ).all()
        done = {(journey_id, student_id): int(count) for journey_id, student_id, count in rows}
    result = {}
    for journey_id, student_id in pairs:
        assigned, completed = result.get(journey_id, (0, 0))
        total = int(step_totals.get(journey_id, 0))
        finished = total > 0 and done.get((journey_id, student_id), 0) >= total
        result[journey_id] = (assigned + 1, completed + (1 if finished else 0))
    return result, step_totals


def journey_list(connection, classroom, user, role):
    rows = [dict(row) for row in connection.execute(
        select(T.journeys).where(T.journeys.c.classroom_id == classroom["id"]).order_by(T.journeys.c.id)
    ).mappings()]
    ids = [row["id"] for row in rows]
    counts, step_totals = _assignment_counts(connection, ids, None if role == "class_teacher" else user["id"])
    names = _user_names(connection, [row["created_by"] for row in rows])
    return [
        {
            "id": row["id"], "title": row["title"], "area": row["area"], "description": row["description"],
            "source": row["source"],
            "created_by": names.get(row["created_by"]) or (AUTO_ASSIGNER if row["source"] == "auto" else None),
            "steps": int(step_totals.get(row["id"], 0)),
            "assigned": counts.get(row["id"], (0, 0))[0],
            "completed": counts.get(row["id"], (0, 0))[1],
            "mine": row["created_by"] == user["id"],
        }
        for row in rows
    ]


def journey_detail(connection, journey, user, role):
    """Staff view: steps (no status) and who it is assigned to (a mentor: only mentees)."""
    steps = steps_of(connection, [journey["id"]])[journey["id"]]
    step_ids = [step["id"] for step in steps]
    query = (select(T.students.c.id, T.students.c.usn, T.students.c.name)
             .join(T.journey_assignments, T.journey_assignments.c.student_id == T.students.c.id)
             .where(T.journey_assignments.c.journey_id == journey["id"]).order_by(T.students.c.usn))
    if role != "class_teacher":
        query = query.where(T.students.c.mentor_id == user["id"])
    students = connection.execute(query).mappings().all()
    done = {}
    if step_ids and students:
        done = dict(connection.execute(
            select(T.step_progress.c.student_id, func.count())
            .where(T.step_progress.c.step_id.in_(step_ids), T.step_progress.c.completed_at.isnot(None))
            .group_by(T.step_progress.c.student_id)
        ).all())
    names = _user_names(connection, [journey["created_by"]])
    return {
        "id": journey["id"], "title": journey["title"], "area": journey["area"],
        "description": journey["description"], "source": journey["source"],
        "created_by": names.get(journey["created_by"]) or (AUTO_ASSIGNER if journey["source"] == "auto" else None),
        "mine": journey["created_by"] == user["id"],
        "steps": steps,
        "assignments": [
            {"student_id": row["id"], "usn": row["usn"], "name": row["name"],
             "done": int(done.get(row["id"], 0)), "total": len(steps)}
            for row in students
        ],
    }


def delete_journey(connection, journey):
    step_ids = select(T.journey_steps.c.id).where(T.journey_steps.c.journey_id == journey["id"])
    file_ids = [row[0] for row in connection.execute(
        select(T.journey_steps.c.file_id).where(T.journey_steps.c.journey_id == journey["id"])
    )]
    connection.execute(T.step_progress.delete().where(T.step_progress.c.step_id.in_(step_ids)))
    connection.execute(T.journey_steps.delete().where(T.journey_steps.c.journey_id == journey["id"]))
    connection.execute(T.journey_assignments.delete().where(T.journey_assignments.c.journey_id == journey["id"]))
    connection.execute(T.journeys.delete().where(T.journeys.c.id == journey["id"]))
    drop_unused_files(connection, file_ids)


def weak_students(connection, classroom, student_rows, area):
    index = subject_index(connection, classroom)
    all_marks = marks_by_student(connection, [row["id"] for row in student_rows], index, classroom["scheme"])
    return [row for row in student_rows if area in insights.summarise(all_marks[row["id"]])["weak_areas"]]


def assign_journey(connection, journey, classroom, user, role, student_ids, weak_area, everyone):
    """Assign to listed students, to everyone weak in an area, and/or to everyone (a mentor: mentees only)."""
    chosen = {row["id"]: row for row in access.students_for_staff(connection, user, classroom, role, student_ids)}
    if weak_area or everyone:
        pool = [dict(row) for row in connection.execute(
            select(T.students).where(
                T.students.c.classroom_id == classroom["id"],
                *([] if role == "class_teacher" else [T.students.c.mentor_id == user["id"]]),
            )
        ).mappings()]
        if everyone:
            chosen.update({row["id"]: row for row in pool})
        elif weak_area:
            chosen.update({row["id"]: row for row in weak_students(connection, classroom, pool, weak_area)})
    now = database.utcnow()
    # The read of who already has it and the insert are two statements: a
    # parallel assignment can slip in between and the primary key refuses
    # the duplicate. Then the savepoint is undone and the counts done again.
    for attempt in range(3):
        try:
            with connection.begin_nested():
                already = {row[0] for row in connection.execute(
                    select(T.journey_assignments.c.student_id)
                    .where(T.journey_assignments.c.journey_id == journey["id"])
                )}
                new_ids = [student_id for student_id in chosen if student_id not in already]
                if new_ids:
                    connection.execute(T.journey_assignments.insert(), [
                        {"journey_id": journey["id"], "student_id": student_id, "assigned_by": user["id"],
                         "assigned_at": now}
                        for student_id in new_ids
                    ])
            break
        except IntegrityError:
            if attempt == 2:
                raise
    return {"assigned": len(new_ids), "already": len(chosen) - len(new_ids)}


# --------------------------------------------------------------------------
# Journeys (student)
# --------------------------------------------------------------------------

# A student who is weak everywhere should not open their page to eight journeys:
# the built-in ones cover only their weakest areas. Staff can always assign more.
AUTO_JOURNEY_AREAS = 3


def ensure_auto_journeys(connection, student, classroom, catalogue):
    """Give the student the built-in journey of each of their weakest areas (at most
    AUTO_JOURNEY_AREAS, lowest average first) that has no journey assigned."""
    index = subject_index(connection, classroom)
    marks_list = marks_by_student(connection, [student["id"]], index, classroom["scheme"])[student["id"]]
    weak = insights.summarise(marks_list)["weak_areas"]
    if not weak:
        return 0
    covered = {row[0] for row in connection.execute(
        select(T.journeys.c.area)
        .join(T.journey_assignments, T.journey_assignments.c.journey_id == T.journeys.c.id)
        .where(T.journey_assignments.c.student_id == student["id"])
    )}
    added = 0
    for area in weak[:AUTO_JOURNEY_AREAS]:
        if area in covered:
            continue
        journey_id = _auto_journey(connection, classroom, area, catalogue)
        connection.execute(
            database.upsert(connection, T.journey_assignments)
            .values(journey_id=journey_id, student_id=student["id"], assigned_by=None, assigned_at=database.utcnow())
            .on_conflict_do_nothing(index_elements=["journey_id", "student_id"])
        )
        added += 1
    return added


def _auto_journey(connection, classroom, area, catalogue):
    """The classroom's built-in journey for an area, created from the template if needed."""
    query = select(T.journeys.c.id).where(
        T.journeys.c.classroom_id == classroom["id"], T.journeys.c.area == area, T.journeys.c.source == "auto"
    )
    existing = connection.execute(query).scalar()
    if existing:
        return existing
    template = catalogue.template(area)
    # A nested transaction: if another request created it a moment ago, the
    # unique index (one auto journey per area) stops us and we use theirs.
    try:
        with connection.begin_nested():
            return create_journey(connection, classroom, None, template["title"], area,
                                  template["description"], template["steps"], source="auto")
    except IntegrityError:
        existing = connection.execute(query).scalar()
        if existing:
            return existing
        raise


def student_journeys(connection, student):
    """Journeys assigned to the student, with step status (done / current / locked)."""
    rows = connection.execute(
        select(T.journeys, T.journey_assignments.c.assigned_by, T.journey_assignments.c.assigned_at)
        .join(T.journey_assignments, T.journey_assignments.c.journey_id == T.journeys.c.id)
        .where(T.journey_assignments.c.student_id == student["id"])
        .order_by(T.journey_assignments.c.assigned_at, T.journeys.c.id)
    ).mappings().all()
    ids = [row["id"] for row in rows]
    steps = steps_of(connection, ids)
    progress = {}
    all_step_ids = [step["id"] for journey_steps in steps.values() for step in journey_steps]
    if all_step_ids:
        for row in connection.execute(
            select(T.step_progress).where(
                T.step_progress.c.student_id == student["id"], T.step_progress.c.step_id.in_(all_step_ids)
            )
        ).mappings():
            progress[row["step_id"]] = row
    names = _user_names(connection, [row["assigned_by"] for row in rows])
    return [_student_journey(dict(row), steps[row["id"]], progress, names) for row in rows]


def _student_journey(journey, steps, progress, names):
    current_found = False
    out_steps, done = [], 0
    for step in steps:
        record = progress.get(step["id"])
        completed = record["completed_at"] if record else None
        if completed:
            status = "done"
            done += 1
        elif not current_found:
            status = "current"
            current_found = True
        else:
            status = "locked"
        out_steps.append({
            **step, "status": status,
            "opened_at": database.iso_utc(record["opened_at"]) if record else None,
            "completed_at": database.iso_utc(completed),
        })
    return {
        "id": journey["id"], "title": journey["title"], "area": journey["area"],
        "description": journey["description"], "source": journey["source"],
        "assigned_by": names.get(journey["assigned_by"]) or AUTO_ASSIGNER,
        "done": done, "total": len(steps), "steps": out_steps,
    }


def student_step(connection, student, step_id):
    """(journey of the step as the student sees it, step) or 404 if not assigned to them."""
    journey_id = connection.execute(
        select(T.journey_steps.c.journey_id)
        .join(T.journey_assignments, T.journey_assignments.c.journey_id == T.journey_steps.c.journey_id)
        .where(T.journey_steps.c.id == step_id, T.journey_assignments.c.student_id == student["id"])
    ).scalar()
    if journey_id is None:
        raise access.not_found()
    journey = next(item for item in student_journeys(connection, student) if item["id"] == journey_id)
    step = next(item for item in journey["steps"] if item["id"] == step_id)
    return journey, step


def record_progress(connection, student, step_id, opened=False, completed=False):
    now = database.utcnow()
    values = {"step_id": step_id, "student_id": student["id"], "opened_at": now,
              "completed_at": now if completed else None}
    statement = database.upsert(connection, T.step_progress).values(**values)
    updates = {}
    if completed:
        updates["completed_at"] = now
        updates["opened_at"] = func.coalesce(T.step_progress.c.opened_at, now)
    elif opened:
        updates["opened_at"] = func.coalesce(T.step_progress.c.opened_at, now)
    connection.execute(statement.on_conflict_do_update(index_elements=["step_id", "student_id"], set_=updates))


# --------------------------------------------------------------------------
# Assignments
# --------------------------------------------------------------------------

def _subject_titles(connection, classroom, codes):
    codes = {code for code in codes if code}
    if not codes:
        return {}
    return {
        row[0]: row[1] for row in connection.execute(
            select(T.subjects.c.code, T.subjects.c.title).where(
                T.subjects.c.scheme == classroom["scheme"], T.subjects.c.branch == classroom["branch"],
                T.subjects.c.code.in_(codes),
            )
        )
    }


def assignments_out(connection, classroom, rows, student=None, mentee_of=None):
    """Assignment shapes. With student: "done"; otherwise done_count/target_count
    (a mentor's counts cover only their mentees)."""
    ids = [row["id"] for row in rows]
    files = {}
    file_ids = {row["file_id"] for row in rows if row["file_id"]}
    if file_ids:
        files = {row[0]: (row[1], row[2]) for row in connection.execute(
            select(T.files.c.id, T.files.c.name, T.files.c.size).where(T.files.c.id.in_(file_ids))
        )}
    titles = _subject_titles(connection, classroom, [row["subject_code"] for row in rows])
    names = _user_names(connection, [row["created_by"] for row in rows])

    if student is not None:
        done_ids = {row[0] for row in connection.execute(
            select(T.assignment_status.c.assignment_id).where(
                T.assignment_status.c.student_id == student["id"], T.assignment_status.c.assignment_id.in_(ids)
            )
        )} if ids else set()
    else:
        counts = _assignment_target_counts(connection, classroom, rows, mentee_of)

    result = []
    for row in rows:
        file_name, file_size = files.get(row["file_id"], (None, None))
        item = {
            "id": row["id"], "title": row["title"], "description": row["description"],
            "subject": ({"code": row["subject_code"], "title": titles.get(row["subject_code"], row["subject_code"])}
                        if row["subject_code"] else None),
            "link": row["link"] or None,
            "file": file_out(row["file_id"], file_name, file_size) if row["file_id"] else None,
            "due_date": row["due_date"].isoformat() if row["due_date"] else None,
            "audience": row["audience"],
            "created_by": names.get(row["created_by"]),
            "created_at": database.iso_utc(row["created_at"]),
        }
        if student is not None:
            item["done"] = row["id"] in done_ids
        else:
            item["done_count"], item["target_count"] = counts.get(row["id"], (0, 0))
        result.append(item)
    return result


def _assignment_target_counts(connection, classroom, rows, mentee_of):
    """{assignment_id: (done, targets)}."""
    if not rows:
        return {}
    student_query = select(T.students.c.id).where(T.students.c.classroom_id == classroom["id"])
    if mentee_of is not None:
        student_query = student_query.where(T.students.c.mentor_id == mentee_of)
    visible = {row[0] for row in connection.execute(student_query)}
    ids = [row["id"] for row in rows]
    targets = {}
    for assignment_id, student_id in connection.execute(
        select(T.assignment_targets.c.assignment_id, T.assignment_targets.c.student_id)
        .where(T.assignment_targets.c.assignment_id.in_(ids))
    ):
        targets.setdefault(assignment_id, set()).add(student_id)
    done = {}
    for assignment_id, student_id in connection.execute(
        select(T.assignment_status.c.assignment_id, T.assignment_status.c.student_id)
        .where(T.assignment_status.c.assignment_id.in_(ids))
    ):
        done.setdefault(assignment_id, set()).add(student_id)
    result = {}
    for row in rows:
        audience = visible if row["audience"] == "class" else targets.get(row["id"], set()) & visible
        result[row["id"]] = (len(done.get(row["id"], set()) & audience), len(audience))
    return result


def staff_assignments(connection, classroom, user, role):
    query = select(T.assignments).where(T.assignments.c.classroom_id == classroom["id"])
    if role != "class_teacher":
        query = query.where(access.assignment_visible_to_mentor(user))
    rows = [dict(row) for row in connection.execute(
        query.order_by(T.assignments.c.created_at.desc(), T.assignments.c.id.desc())
    ).mappings()]
    out = assignments_out(connection, classroom, rows, mentee_of=None if role == "class_teacher" else user["id"])
    for item, row in zip(out, rows):
        item["mine"] = row["created_by"] == user["id"]
    return out


def student_assignments(connection, student, classroom):
    rows = [dict(row) for row in connection.execute(
        select(T.assignments).where(access.assignment_visible_to_student(student))
        .order_by(T.assignments.c.created_at.desc(), T.assignments.c.id.desc())
    ).mappings()]
    return assignments_out(connection, classroom, rows, student=student)


def delete_assignment(connection, assignment):
    connection.execute(T.assignment_status.delete().where(T.assignment_status.c.assignment_id == assignment["id"]))
    connection.execute(T.assignment_targets.delete().where(T.assignment_targets.c.assignment_id == assignment["id"]))
    connection.execute(T.assignments.delete().where(T.assignments.c.id == assignment["id"]))
    drop_unused_files(connection, [assignment["file_id"]])  # unless a step still uses it

