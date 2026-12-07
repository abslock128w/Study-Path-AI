"""Journeys, assignments and files (staff API), and the file download for everyone.

Login and CSRF are checked once for the blueprint; access per object in
backend/access.py.
"""

from flask import Blueprint, Response, current_app, jsonify, request
from sqlalchemy import select

import database
from backend import access
from backend import journeys as service
from backend.errors import ApiError
from backend.extensions import db
from backend.routes.common import catalogue, read_limit, signed_in_with_csrf, upload_limit, write_limit
from insights import AREAS as AREA_CHOICES
from backend.validation import DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH, Form, read_json_object

bp = Blueprint("journeys", __name__)
bp.before_request(signed_in_with_csrf)

T = database


# --------------------------------------------------------------------------
# Journeys
# --------------------------------------------------------------------------

@bp.get("/api/classrooms/<int:classroom_id>/journeys")
@read_limit
def list_journeys(classroom_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        return jsonify({"journeys": service.journey_list(connection, classroom, user, role)})


@bp.post("/api/classrooms/<int:classroom_id>/journeys")
@write_limit
def create_journey(classroom_id):
    user = access.require_staff()
    form = Form(read_json_object())
    template_area = form.choice("template", AREA_CHOICES)
    template = catalogue().template(template_area) if template_area else None
    title = form.text("title", TITLE_MAX_LENGTH, required=template is None)
    area = form.choice("area", AREA_CHOICES)
    description = form.text("description", DESCRIPTION_MAX_LENGTH, default="", multiline=True)
    form.check()
    if form.has("steps") and form.data.get("steps") is not None:
        steps = service.parse_steps(form.data["steps"], minimum=1)
    elif template:
        steps = template["steps"]
    else:
        steps = []
    if template:
        title = title or template["title"]
        area = area or template["area"]
        description = description or template["description"]
    with database.write(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        service.file_ids_of_classroom(connection, classroom["id"], [step.get("file_id") for step in steps])
        journey_id = service.create_journey(connection, classroom, user["id"], title, area, description, steps)
        journey = service.journey_row(connection, journey_id)
        return jsonify({"journey": service.journey_detail(connection, journey, user, role)}), 201


@bp.get("/api/journeys/<int:journey_id>")
@read_limit
def get_journey(journey_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        journey, _classroom, role = access.journey_for_staff(connection, user, journey_id)
        return jsonify({"journey": service.journey_detail(connection, journey, user, role)})


@bp.patch("/api/journeys/<int:journey_id>")
@write_limit
def update_journey(journey_id):
    user = access.require_staff()
    form = Form(read_json_object())
    changes = {}
    if form.has("title"):
        changes["title"] = form.text("title", TITLE_MAX_LENGTH, required=True)
    if form.has("area"):
        changes["area"] = form.choice("area", AREA_CHOICES)
    if form.has("description"):
        changes["description"] = form.text("description", DESCRIPTION_MAX_LENGTH, default="", multiline=True)
    form.check()
    with database.write(db()) as connection:
        journey, _classroom, role = access.journey_for_staff(connection, user, journey_id, edit=True)
        if journey["source"] == "auto" and "area" in changes and changes["area"] != journey["area"]:
            raise ApiError(400, "validation_error", "The area of a built-in journey cannot change.",
                           fields={"area": "Fixed for built-in journeys."})
        if changes:
            connection.execute(T.journeys.update().where(T.journeys.c.id == journey_id).values(**changes))
        journey.update(changes)
        return jsonify({"journey": service.journey_detail(connection, journey, user, role)})


@bp.put("/api/journeys/<int:journey_id>/steps")
@write_limit
def replace_steps(journey_id):
    user = access.require_staff()
    data = read_json_object()
    steps = service.parse_steps(data.get("steps"), minimum=1)
    with database.write(db()) as connection:
        journey, _classroom, role = access.journey_for_staff(connection, user, journey_id, edit=True)
        service.replace_steps(connection, journey, steps)
        return jsonify({"journey": service.journey_detail(connection, journey, user, role)})


@bp.delete("/api/journeys/<int:journey_id>")
@write_limit
def delete_journey(journey_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        journey, _classroom, _role = access.journey_for_staff(connection, user, journey_id, edit=True)
        service.delete_journey(connection, journey)
    return jsonify({"ok": True})


@bp.post("/api/journeys/<int:journey_id>/assign")
@write_limit
def assign_journey(journey_id):
    user = access.require_staff()
    form = Form(read_json_object())
    student_ids = form.id_list("student_ids")
    weak_area = form.choice("weak_area", AREA_CHOICES)
    everyone = form.boolean("everyone", default=False)
    form.check()
    if not (student_ids or weak_area or everyone):
        raise ApiError(400, "validation_error", "Choose students, a weak area or everyone.",
                       fields={"student_ids": "Choose who gets this journey."})
    with database.write(db()) as connection:
        journey, classroom, role = access.journey_for_staff(connection, user, journey_id)
        result = service.assign_journey(connection, journey, classroom, user, role, student_ids, weak_area, everyone)
    return jsonify(result)


@bp.delete("/api/journeys/<int:journey_id>/assign/<int:student_id>")
@write_limit
def unassign_journey(journey_id, student_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        journey, classroom, role = access.journey_for_staff(connection, user, journey_id)
        access.students_for_staff(connection, user, classroom, role, [student_id])
        deleted = connection.execute(T.journey_assignments.delete().where(
            T.journey_assignments.c.journey_id == journey["id"], T.journey_assignments.c.student_id == student_id
        )).rowcount
        if not deleted:
            raise access.not_found()
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Assignments
# --------------------------------------------------------------------------

@bp.get("/api/classrooms/<int:classroom_id>/assignments")
@read_limit
def list_assignments(classroom_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        return jsonify({"assignments": service.staff_assignments(connection, classroom, user, role)})


def _assignment_targets(connection, classroom, user, role, audience, form):
    """Student ids for audience 'mentees' / 'students' (None for 'class')."""
    if audience == "class":
        if role != "class_teacher":
            raise access.forbidden("Only the class teacher can post to the whole class.")
        return None
    if audience == "students":
        ids = form.id_list("student_ids")
        form.check()
        if not ids:
            raise ApiError(400, "validation_error", "Choose at least one student.",
                           fields={"student_ids": "Choose at least one student."})
        return [row["id"] for row in access.students_for_staff(connection, user, classroom, role, ids)]
    # mentees: the caller's own mentees; the class teacher may name a mentor's group with mentor_id.
    mentor_id = user["id"]
    if role == "class_teacher" and form.data.get("mentor_id"):
        mentor_id = form.identifier("mentor_id")
        form.check()
        if not access.is_mentor_of(connection, mentor_id, classroom["id"]):
            raise ApiError(400, "validation_error", "That person is not a mentor of this classroom.",
                           fields={"mentor_id": "Not a mentor of this classroom."})
    ids = [row[0] for row in connection.execute(
        select(T.students.c.id).where(T.students.c.classroom_id == classroom["id"], T.students.c.mentor_id == mentor_id)
    )]
    if not ids:
        raise ApiError(400, "no_mentees", "There are no mentees in that group yet.")
    return ids


@bp.post("/api/classrooms/<int:classroom_id>/assignments")
@upload_limit
def create_assignment(classroom_id):
    user = access.require_staff()
    form = Form(request.form)
    title = form.text("title", TITLE_MAX_LENGTH, required=True)
    description = form.text("description", DESCRIPTION_MAX_LENGTH, default="", multiline=True)
    subject_code = (form.text("subject_code", 20) or "").upper().replace(" ", "") or None
    link = form.url("link") or None
    due_date = form.date("due_date")
    audience = form.choice("audience", ("class", "mentees", "students"), required=True)
    form.check()
    upload = request.files.get("file")
    with database.write(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        if subject_code and not connection.execute(select(T.subjects.c.id).where(
            T.subjects.c.scheme == classroom["scheme"], T.subjects.c.branch == classroom["branch"],
            T.subjects.c.code == subject_code,
        )).first():
            raise ApiError(400, "validation_error", "Not a subject of this classroom.",
                           fields={"subject_code": "Not in this classroom's catalogue."})
        targets = _assignment_targets(connection, classroom, user, role, audience, form)
        file_id = None
        if upload is not None and upload.filename:
            file_id = service.store_file(connection, classroom, user, upload, current_app.config["FILE_MAX_BYTES"],
                                         current_app.config["FILE_QUOTA_BYTES"])["id"]
        assignment_id = connection.execute(T.assignments.insert().values(
            classroom_id=classroom["id"], title=title, description=description, subject_code=subject_code,
            link=link, file_id=file_id, due_date=due_date, audience=audience, created_by=user["id"],
            created_at=database.utcnow(),
        )).inserted_primary_key[0]
        if targets:
            connection.execute(T.assignment_targets.insert(),
                               [{"assignment_id": assignment_id, "student_id": sid} for sid in targets])
        return jsonify({"assignment": _staff_assignment(connection, classroom, user, role, assignment_id)}), 201


def _staff_assignment(connection, classroom, user, role, assignment_id):
    row = dict(connection.execute(select(T.assignments).where(T.assignments.c.id == assignment_id)).mappings().one())
    item = service.assignments_out(connection, classroom, [row],
                                   mentee_of=None if role == "class_teacher" else user["id"])[0]
    item["mine"] = row["created_by"] == user["id"]
    return item


@bp.patch("/api/assignments/<int:assignment_id>")
@write_limit
def update_assignment(assignment_id):
    user = access.require_staff()
    form = Form(read_json_object())
    changes = {}
    if form.has("title"):
        changes["title"] = form.text("title", TITLE_MAX_LENGTH, required=True)
    if form.has("description"):
        changes["description"] = form.text("description", DESCRIPTION_MAX_LENGTH, default="", multiline=True)
    if form.has("link"):
        changes["link"] = form.url("link") or None
    if form.has("due_date"):
        changes["due_date"] = form.date("due_date")
    form.check()
    with database.write(db()) as connection:
        assignment, classroom, role = access.assignment_for_staff(connection, user, assignment_id, edit=True)
        if changes:
            connection.execute(T.assignments.update().where(T.assignments.c.id == assignment_id).values(**changes))
        return jsonify({"assignment": _staff_assignment(connection, classroom, user, role, assignment["id"])})


@bp.delete("/api/assignments/<int:assignment_id>")
@write_limit
def delete_assignment(assignment_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        assignment, _classroom, _role = access.assignment_for_staff(connection, user, assignment_id, edit=True)
        service.delete_assignment(connection, assignment)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Files
# --------------------------------------------------------------------------

@bp.post("/api/classrooms/<int:classroom_id>/files")
@upload_limit
def upload_file(classroom_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        classroom, _role = access.classroom_for_staff(connection, user, classroom_id)
        stored = service.store_file(connection, classroom, user, request.files.get("file"),
                                    current_app.config["FILE_MAX_BYTES"], current_app.config["FILE_QUOTA_BYTES"])
    return jsonify({"file": stored}), 201


@bp.get("/api/files/<int:file_id>")
@read_limit
def download_file(file_id):
    user = access.require_user()
    with database.read(db()) as connection:
        stored = access.file_for_user(connection, user, file_id)
    response = Response(bytes(stored["data"]), mimetype=stored["content_type"])
    response.headers["Content-Disposition"] = service.content_disposition(stored["name"])
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response
