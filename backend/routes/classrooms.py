"""Catalogue, classrooms, roster, mentors, student profiles and marks (staff API).

Every route needs a login and, for unsafe methods, the CSRF header (checked
once for the blueprint). Who may see what is decided by backend/access.py.
"""

import csv
import io
import secrets

from flask import Blueprint, Response, current_app, jsonify, request
from sqlalchemy import select

import database
from backend import access, auth
from backend import classrooms as service
from backend import journeys as journey_service
from backend.batch import read_csv_table
from backend.catalogue import subjects_for
from backend.errors import ApiError
from backend.extensions import db
from backend.routes.common import (
    catalogue, import_limit, query_text, read_limit, signed_in_with_csrf, write_limit,
)
from backend.validation import NAME_MAX_LENGTH, Form, read_json_object

bp = Blueprint("classrooms", __name__)
bp.before_request(signed_in_with_csrf)

T = database


# --------------------------------------------------------------------------
# Catalogue
# --------------------------------------------------------------------------

def _scheme_arg(required):
    scheme = query_text("scheme", 8).upper()
    if required and not scheme:
        raise ApiError(400, "validation_error", "scheme is required.", fields={"scheme": "Required."})
    return scheme


@bp.get("/api/catalogue/schemes")
@read_limit
def catalogue_schemes():
    return jsonify({"schemes": catalogue().schemes()})


@bp.get("/api/catalogue/branches")
@read_limit
def catalogue_branches():
    scheme = _scheme_arg(required=False)
    branches = [branch for branch in catalogue().branches() if not scheme or branch["scheme"] == scheme]
    return jsonify({"branches": [
        {"code": branch["code"], "name": branch["name"], "scheme": branch["scheme"],
         "stream": branch["stream"], "semesters": branch["semesters"]}
        for branch in branches
    ]})


@bp.get("/api/catalogue/subjects")
@read_limit
def catalogue_subjects():
    scheme = _scheme_arg(required=True)
    branch = query_text("branch", 16).upper()
    if not branch:
        raise ApiError(400, "validation_error", "branch is required.", fields={"branch": "Required."})
    semester = _semester_arg(required=False)
    with database.read(db()) as connection:
        subjects = subjects_for(connection, scheme, branch, semester)
    return jsonify({"subjects": subjects})


@bp.get("/api/journey-templates")
@read_limit
def journey_templates():
    access.require_staff()
    templates = catalogue().templates()
    return jsonify({"templates": [templates[area] for area in templates]})


def _semester_arg(required):
    raw = request.args.get("semester", "").strip()
    if not raw:
        if required:
            raise ApiError(400, "validation_error", "semester is required.", fields={"semester": "Required."})
        return None
    if not raw.isascii() or not raw.isdigit() or not 1 <= int(raw) <= 8:
        raise ApiError(400, "validation_error", "semester must be 1 to 8.", fields={"semester": "Must be 1 to 8."})
    return int(raw)


# --------------------------------------------------------------------------
# Classrooms
# --------------------------------------------------------------------------

def _check_scheme_branch(form, scheme, branch, semester):
    """When branches.csv is loaded, the scheme + branch must exist and offer the semester."""
    known = catalogue().branches()
    if not known or not scheme or not branch:
        return
    item = catalogue().branch(scheme, branch)
    if item is None:
        form.error("branch", f"{branch} is not a branch of the {scheme} scheme.")
    elif semester and semester not in item["semesters"]:
        form.error("semester", f"{branch} ({scheme}) has semesters {item['semesters'][0]}-{item['semesters'][-1]}.")


@bp.get("/api/classrooms")
@read_limit
def list_classrooms():
    user = access.require_staff()
    with database.read(db()) as connection:
        items = [service.classroom_out(connection, classroom, role)
                 for classroom, role in service.classrooms_of(connection, user)]
    return jsonify({"classrooms": items})


@bp.post("/api/classrooms")
@write_limit
def create_classroom():
    user = access.require_teacher()
    form = Form(read_json_object())
    name = form.text("name", NAME_MAX_LENGTH, required=True)
    scheme = (form.text("scheme", 8, required=True) or "").upper().replace(" ", "")
    branch = (form.text("branch", 16, required=True) or "").upper().replace(" ", "")
    semester = form.integer("semester", 1, 8, required=True)
    section = (form.text("section", 10) or "").upper()
    if scheme and not (scheme.isascii() and scheme.isalnum()):
        form.error("scheme", "Letters and digits only, e.g. 2022.")
    if branch and not (branch.isascii() and branch.isalnum()):
        form.error("branch", "Letters and digits only, e.g. CSE.")
    _check_scheme_branch(form, scheme, branch, semester)
    form.check()
    with database.write(db()) as connection:
        classroom = service.create_classroom(connection, user, name, branch, scheme, semester, section)
        body = service.classroom_out(connection, classroom, "class_teacher")
    return jsonify({"classroom": body}), 201


@bp.get("/api/classrooms/<int:classroom_id>")
@read_limit
def get_classroom(classroom_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        return jsonify({
            "classroom": service.classroom_out(connection, classroom, role),
            "summary": service.classroom_summary(connection, classroom, user, role),
        })


@bp.patch("/api/classrooms/<int:classroom_id>")
@write_limit
def update_classroom(classroom_id):
    user = access.require_staff()
    form = Form(read_json_object())
    changes = {}
    if form.has("name"):
        changes["name"] = form.text("name", NAME_MAX_LENGTH, required=True)
    if form.has("semester"):
        changes["semester"] = form.integer("semester", 1, 8, required=True)
    if form.has("section"):
        changes["section"] = (form.text("section", 10) or "").upper()
    if form.has("joining_open"):
        changes["joining_open"] = form.boolean("joining_open")
        if changes["joining_open"] is None:
            form.error("joining_open", "Must be true or false.")
    form.check()
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        if "semester" in changes:
            _check_scheme_branch(form, classroom["scheme"], classroom["branch"], changes["semester"])
            form.check()
        if changes:
            connection.execute(T.classrooms.update().where(T.classrooms.c.id == classroom_id).values(**changes))
        classroom.update(changes)
        return jsonify({"classroom": service.classroom_out(connection, classroom, "class_teacher")})


@bp.post("/api/classrooms/<int:classroom_id>/join-code")
@write_limit
def new_join_code(classroom_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        classroom["join_code"] = service.unused_join_code(connection)
        connection.execute(T.classrooms.update().where(T.classrooms.c.id == classroom_id)
                           .values(join_code=classroom["join_code"]))
        return jsonify({"classroom": service.classroom_out(connection, classroom, "class_teacher")})


@bp.delete("/api/classrooms/<int:classroom_id>")
@write_limit
def delete_classroom(classroom_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        service.delete_classroom(connection, classroom)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Roster
# --------------------------------------------------------------------------

@bp.get("/api/classrooms/<int:classroom_id>/students")
@read_limit
def list_students(classroom_id):
    user = access.require_staff()
    mentor_arg = query_text("mentor", 12)
    mentor = None
    if mentor_arg == "none":
        mentor = "none"
    elif mentor_arg:
        if not mentor_arg.isascii() or not mentor_arg.isdigit():
            raise ApiError(400, "validation_error", "mentor must be a user id or 'none'.")
        mentor = int(mentor_arg)
    risk = query_text("risk", 8) or None
    if risk not in (None, "high", "medium", "low", "none"):
        raise ApiError(400, "validation_error", "risk must be high, medium, low or none.")
    with database.read(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        students = service.roster(connection, classroom, user, role, query_text("q", 64), mentor, risk)
    return jsonify({"students": students})


@bp.post("/api/classrooms/<int:classroom_id>/students")
@write_limit
def add_student(classroom_id):
    user = access.require_staff()
    form = Form(read_json_object())
    usn_text = form.text("usn", 30, required=True)
    name = form.text("name", NAME_MAX_LENGTH, required=True)
    usn = None
    if usn_text:
        try:
            usn = service.normalise_usn(usn_text)
        except ValueError as error:
            form.error("usn", str(error))
    form.check()
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        student = service.add_student(connection, classroom, usn, name, current_app.config["ROSTER_MAX_STUDENTS"])
    return jsonify({"student": service.student_out(student, {})}), 201


@bp.post("/api/classrooms/<int:classroom_id>/students/import")
@import_limit
def import_students(classroom_id):
    user = access.require_staff()
    config = current_app.config
    with database.read(db()) as connection:
        access.classroom_for_class_teacher(connection, user, classroom_id)
    rows = read_csv_table(request.files.get("file"), ("usn", "name"), config["ROSTER_MAX_STUDENTS"],
                          config["BATCH_MAX_COLUMNS"])
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        result = service.import_roster(connection, classroom, rows, config["ROSTER_MAX_STUDENTS"])
    return jsonify(result)


@bp.get("/api/students/<int:student_id>")
@read_limit
def student_profile(student_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        student, classroom, _role = access.student_for_staff(connection, user, student_id)
        return jsonify(service.profile(connection, student, classroom))


@bp.get("/api/students/<int:student_id>/journeys")
@read_limit
def student_journeys(student_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        student, _classroom, _role = access.student_for_staff(connection, user, student_id)
        return jsonify({"journeys": journey_service.student_journeys(connection, student)})


@bp.patch("/api/students/<int:student_id>")
@write_limit
def update_student(student_id):
    user = access.require_staff()
    form = Form(read_json_object())
    changes = {}
    if form.has("name"):
        changes["name"] = form.text("name", NAME_MAX_LENGTH, required=True)
    if form.has("mentor_id"):
        changes["mentor_id"] = None if form.data.get("mentor_id") is None else form.identifier("mentor_id")
    form.check()
    with database.write(db()) as connection:
        student, classroom = access.student_for_class_teacher(connection, user, student_id)
        if changes.get("mentor_id") is not None and changes["mentor_id"] not in service.mentor_ids(
                connection, classroom["id"]):
            raise ApiError(400, "validation_error", "That person is not a mentor of this classroom.",
                           fields={"mentor_id": "Not a mentor of this classroom."})
        if changes:
            connection.execute(T.students.update().where(T.students.c.id == student_id).values(**changes))
        student.update(changes)
        names = service._user_names(connection, [student["mentor_id"]])
        return jsonify({"student": service.student_out(student, names)})


@bp.delete("/api/students/<int:student_id>")
@write_limit
def delete_student(student_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        student, _classroom = access.student_for_class_teacher(connection, user, student_id)
        service.delete_student(connection, student)
    return jsonify({"ok": True})


@bp.post("/api/students/<int:student_id>/reset-access")
@write_limit
def reset_student_access(student_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        student, _classroom = access.student_for_class_teacher(connection, user, student_id)
        service.reset_access(connection, student)
    return jsonify({"ok": True})


# --------------------------------------------------------------------------
# Mentors
# --------------------------------------------------------------------------

@bp.get("/api/classrooms/<int:classroom_id>/mentors")
@read_limit
def list_mentors(classroom_id):
    user = access.require_staff()
    with database.read(db()) as connection:
        classroom, _role = access.classroom_for_staff(connection, user, classroom_id)
        return jsonify({"mentors": service.mentors_out(connection, classroom)})


@bp.post("/api/classrooms/<int:classroom_id>/mentors")
@write_limit
def add_mentor(classroom_id):
    user = access.require_staff()
    config = current_app.config
    form = Form(read_json_object())
    username = form.text("username", auth.USERNAME_MAX_LENGTH, required=True)
    name = form.text("name", NAME_MAX_LENGTH)
    password = form.data.get("password")
    if username:
        try:
            auth.validate_new_username(auth.normalise_username(username))
        except ValueError as error:
            form.error("username", str(error))
    if password is not None:
        if not isinstance(password, str):
            form.error("password", "Must be text.")
        else:
            try:
                auth.validate_new_password(password, config["MIN_PASSWORD_LENGTH"])
            except ValueError as error:
                form.error("password", str(error))
    form.check()

    temporary = None
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        existing = connection.execute(
            select(T.users.c.id, T.users.c.role).where(database.username_matches(username))
        ).mappings().first()
        if existing is None:
            if password is None:
                temporary = secrets.token_urlsafe(12)
            mentor_id = database.insert_user(connection, username, auth.hash_password(password or temporary),
                                             "mentor", name)
            created = True
        elif existing["role"] in ("teacher", "mentor"):
            mentor_id, created = existing["id"], False
        else:
            raise ApiError(409, "role_conflict", "That username belongs to an account that cannot be a mentor.")
        connection.execute(
            database.upsert(connection, T.classroom_mentors)
            .values(classroom_id=classroom["id"], user_id=mentor_id)
            .on_conflict_do_nothing(index_elements=["classroom_id", "user_id"])
        )
        mentor = next(item for item in service.mentors_out(connection, classroom) if item["id"] == mentor_id)
    body = {"mentor": mentor, "created": created}
    if temporary:
        body["temporary_password"] = temporary  # shown once, never stored in clear
    return jsonify(body), 201 if created else 200


@bp.delete("/api/classrooms/<int:classroom_id>/mentors/<int:user_id>")
@write_limit
def remove_mentor(classroom_id, user_id):
    user = access.require_staff()
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        if not service.remove_mentor(connection, classroom, user_id):
            raise access.not_found()
    return jsonify({"ok": True})


@bp.post("/api/classrooms/<int:classroom_id>/mentors/auto-assign")
@write_limit
def auto_assign_mentors(classroom_id):
    user = access.require_staff()
    form = Form(read_json_object() if request.content_length else {})
    group_size = form.integer("group_size", 1, 500, default=20)
    only_unassigned = form.boolean("only_unassigned", default=True)
    form.check()
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        result = service.auto_assign(connection, classroom, group_size, only_unassigned)
    return jsonify(result)


# --------------------------------------------------------------------------
# Marks
# --------------------------------------------------------------------------

@bp.get("/api/classrooms/<int:classroom_id>/marks/template")
@read_limit
def marks_template(classroom_id):
    user = access.require_staff()
    semester = _semester_arg(required=True)
    with database.read(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        rows = list(service.marks_template_rows(connection, classroom, semester))
    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\r\n")
    writer.writerow(["usn", "name", "subject_code", "subject_title", "cie", "see"])
    writer.writerows(rows)
    filename = f"marks-{classroom['branch']}-{classroom['scheme']}-sem{semester}.csv".lower()
    return Response(
        output.getvalue().encode("utf-8"),
        mimetype="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@bp.post("/api/classrooms/<int:classroom_id>/marks/import")
@import_limit
def import_marks(classroom_id):
    user = access.require_staff()
    config = current_app.config
    with database.read(db()) as connection:
        access.classroom_for_class_teacher(connection, user, classroom_id)
    rows = read_csv_table(request.files.get("file"), ("usn", "subject_code", "cie", "see"),
                          config["MARKS_MAX_ROWS"], config["BATCH_MAX_COLUMNS"])
    with database.write(db()) as connection:
        classroom = access.classroom_for_class_teacher(connection, user, classroom_id)
        result = service.import_marks(connection, classroom, rows, user)
    return jsonify(result)


@bp.get("/api/classrooms/<int:classroom_id>/marks")
@read_limit
def marks_grid(classroom_id):
    user = access.require_staff()
    semester = _semester_arg(required=False)
    with database.read(db()) as connection:
        classroom, role = access.classroom_for_staff(connection, user, classroom_id)
        if semester is None:
            semester = max(1, classroom["semester"] - 1)
        return jsonify(service.marks_grid(connection, classroom, user, role, semester))
