"""The student's own API (/api/me...). A student only ever sees their own data:
every query starts from the student row linked to the signed-in account."""

from flask import Blueprint, jsonify
from sqlalchemy import select

import database
from backend import access
from backend import classrooms as classroom_service
from backend import journeys as service
from backend.errors import ApiError
from backend.extensions import db
from backend.routes.common import catalogue, read_limit, signed_in_with_csrf, write_limit
from backend.validation import read_json_object

bp = Blueprint("student", __name__, url_prefix="/api/me")
bp.before_request(signed_in_with_csrf)

T = database


@bp.get("")
@read_limit
def me():
    user = access.require_student()
    with database.read(db()) as connection:
        student, classroom = access.student_of_user(connection, user)
        return jsonify(classroom_service.profile(connection, student, classroom))


@bp.get("/journeys")
@read_limit
def my_journeys():
    user = access.require_student()
    with database.write(db()) as connection:
        student, classroom = access.student_of_user(connection, user)
        # Weak areas without a journey get the built-in one first.
        service.ensure_auto_journeys(connection, student, classroom, catalogue())
        return jsonify({"journeys": service.student_journeys(connection, student)})


@bp.post("/steps/<int:step_id>/open")
@write_limit
def open_step(step_id):
    user = access.require_student()
    with database.write(db()) as connection:
        student, _classroom = access.student_of_user(connection, user)
        _journey, step = service.student_step(connection, student, step_id)
        if step["status"] == "locked":
            raise ApiError(409, "step_locked", "Finish the earlier steps first.")
        service.record_progress(connection, student, step_id, opened=True)
    return jsonify({"ok": True})


@bp.post("/steps/<int:step_id>/complete")
@write_limit
def complete_step(step_id):
    user = access.require_student()
    with database.write(db()) as connection:
        student, _classroom = access.student_of_user(connection, user)
        journey, step = service.student_step(connection, student, step_id)
        if step["status"] != "current":
            raise ApiError(409, "step_locked", "Only the current step can be marked as done.")
        service.record_progress(connection, student, step_id, completed=True)
        journey = next(item for item in service.student_journeys(connection, student) if item["id"] == journey["id"])
    return jsonify({"journey": journey})


@bp.get("/assignments")
@read_limit
def my_assignments():
    user = access.require_student()
    with database.read(db()) as connection:
        student, classroom = access.student_of_user(connection, user)
        return jsonify({"assignments": service.student_assignments(connection, student, classroom)})


@bp.post("/assignments/<int:assignment_id>/done")
@write_limit
def assignment_done(assignment_id):
    user = access.require_student()
    data = read_json_object()
    done = data.get("done")
    if not isinstance(done, bool):
        raise ApiError(400, "validation_error", "done must be true or false.", fields={"done": "Must be true or false."})
    with database.write(db()) as connection:
        student, classroom = access.student_of_user(connection, user)
        row = connection.execute(
            select(T.assignments).where(T.assignments.c.id == assignment_id, access.assignment_visible_to_student(student))
        ).mappings().first()
        if row is None:
            raise access.not_found()
        status = T.assignment_status
        if done:
            connection.execute(
                database.upsert(connection, status)
                .values(assignment_id=assignment_id, student_id=student["id"], done_at=database.utcnow())
                .on_conflict_do_nothing(index_elements=["assignment_id", "student_id"])
            )
        else:
            connection.execute(status.delete().where(
                status.c.assignment_id == assignment_id, status.c.student_id == student["id"]
            ))
        item = service.assignments_out(connection, classroom, [dict(row)], student=student)[0]
    return jsonify({"assignment": item})
