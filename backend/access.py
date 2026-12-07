"""Who may see and change what in the classroom feature. Written once, used everywhere.

Rules (docs/classroom-api.md, section 2):
* Access is decided per classroom. The class teacher is
  classrooms.class_teacher_id; a mentor is a row in classroom_mentors.
* A mentor sees only their own mentees (students.mentor_id = mentor).
* Anything that does not exist OR is not yours answers 404 not_found, so
  ids cannot be probed. 403 forbidden is used only when the caller can
  already see the thing (a mentor of the classroom asking for a
  class-teacher action, or editing a journey someone else wrote) or when
  the role can never use the endpoint (a student on a staff endpoint).

Every helper takes an open connection, so a route can check access and do
its work in the same transaction.
"""

from sqlalchemy import and_, exists, or_, select

import database
from backend import auth
from backend.errors import ApiError

T = database  # short alias for the tables below


def not_found():
    return ApiError(404, "not_found", "The requested resource was not found.")


def forbidden(message="You are not allowed to do that."):
    return ApiError(403, "forbidden", message)


# --------------------------------------------------------------------------
# Who is calling
# --------------------------------------------------------------------------

def require_user():
    user = auth.current_user()
    if user is None:
        raise ApiError(401, "auth_required", "Please log in to continue.")
    return user


def require_staff():
    user = require_user()
    if user["role"] not in auth.STAFF_ROLES:
        raise forbidden("This is for teachers and mentors.")
    return user


def require_teacher():
    """Teachers and admins: may create classrooms."""
    user = require_user()
    if user["role"] not in auth.TEACHER_ROLES:
        raise forbidden("Only teachers can do this.")
    return user


def require_student():
    user = require_user()
    if user["role"] != "student":
        raise forbidden("This is for students.")
    return user


# --------------------------------------------------------------------------
# Classrooms
# --------------------------------------------------------------------------

def _row(connection, query):
    row = connection.execute(query).mappings().first()
    return dict(row) if row else None


def is_mentor_of(connection, user_id, classroom_id):
    return connection.execute(
        select(T.classroom_mentors.c.user_id).where(
            T.classroom_mentors.c.classroom_id == classroom_id,
            T.classroom_mentors.c.user_id == user_id,
        )
    ).first() is not None


def classroom_role(connection, user, classroom):
    """'class_teacher', 'mentor' or None for this user in this classroom."""
    if user["role"] not in auth.STAFF_ROLES:
        return None
    if classroom["class_teacher_id"] == user["id"] and user["role"] in auth.TEACHER_ROLES:
        return "class_teacher"
    if is_mentor_of(connection, user["id"], classroom["id"]):
        return "mentor"
    return None


def classroom_for_staff(connection, user, classroom_id):
    """(classroom, role) if the user is its class teacher or one of its mentors; else 404."""
    classroom = _row(connection, select(T.classrooms).where(T.classrooms.c.id == classroom_id))
    role = classroom_role(connection, user, classroom) if classroom else None
    if role is None:
        raise not_found()
    return classroom, role


def classroom_for_class_teacher(connection, user, classroom_id):
    """The classroom if the user is its class teacher. A mentor of it gets 403, anyone else 404."""
    classroom, role = classroom_for_staff(connection, user, classroom_id)
    if role != "class_teacher":
        raise forbidden("Only the class teacher can do this.")
    return classroom


def mentee_filter(user, role):
    """A WHERE clause on students limiting a mentor to their mentees (None for a class teacher)."""
    if role == "class_teacher":
        return None
    return T.students.c.mentor_id == user["id"]


# --------------------------------------------------------------------------
# Students
# --------------------------------------------------------------------------

def student_for_staff(connection, user, student_id):
    """(student, classroom, role): class teacher sees all, a mentor only their mentees; else 404."""
    student = _row(connection, select(T.students).where(T.students.c.id == student_id))
    if student is None:
        raise not_found()
    classroom = _row(connection, select(T.classrooms).where(T.classrooms.c.id == student["classroom_id"]))
    role = classroom_role(connection, user, classroom)
    if role == "class_teacher" or (role == "mentor" and student["mentor_id"] == user["id"]):
        return student, classroom, role
    raise not_found()


def student_for_class_teacher(connection, user, student_id):
    student, classroom, role = student_for_staff(connection, user, student_id)
    if role != "class_teacher":
        raise forbidden("Only the class teacher can do this.")
    return student, classroom


def students_for_staff(connection, user, classroom, role, student_ids):
    """The students with these ids that the user may work with; 404 if any is not theirs."""
    if not student_ids:
        return []
    query = select(T.students).where(
        T.students.c.classroom_id == classroom["id"], T.students.c.id.in_(student_ids)
    )
    limit = mentee_filter(user, role)
    if limit is not None:
        query = query.where(limit)
    rows = [dict(row) for row in connection.execute(query).mappings()]
    if len(rows) != len(set(student_ids)):
        raise not_found()
    return rows


def student_of_user(connection, user):
    """(student, classroom) of a signed-in student account; 404 if it has none."""
    student = _row(connection, select(T.students).where(T.students.c.user_id == user["id"]))
    if student is None:
        raise not_found()
    classroom = _row(connection, select(T.classrooms).where(T.classrooms.c.id == student["classroom_id"]))
    return student, classroom


# --------------------------------------------------------------------------
# Journeys and assignments
# --------------------------------------------------------------------------

def journey_for_staff(connection, user, journey_id, edit=False):
    """(journey, classroom, role). Any staff of the classroom may view it.

    Editing: the class teacher edits every journey (auto ones too); a mentor
    only the journeys they created (403 for the others).
    """
    journey = _row(connection, select(T.journeys).where(T.journeys.c.id == journey_id))
    if journey is None:
        raise not_found()
    classroom, role = classroom_for_staff(connection, user, journey["classroom_id"])
    if edit and role != "class_teacher" and journey["created_by"] != user["id"]:
        raise forbidden("Mentors can only change journeys they created.")
    return journey, classroom, role


def assignment_visible_to_mentor(user):
    """Assignments a mentor sees: their own, class-wide ones, and any that target a mentee."""
    targets_mentee = exists(
        select(T.assignment_targets.c.student_id)
        .select_from(T.assignment_targets.join(T.students, T.students.c.id == T.assignment_targets.c.student_id))
        .where(T.assignment_targets.c.assignment_id == T.assignments.c.id, T.students.c.mentor_id == user["id"])
    )
    return or_(
        T.assignments.c.created_by == user["id"],
        T.assignments.c.audience == "class",
        targets_mentee,
    )


def assignment_for_staff(connection, user, assignment_id, edit=False):
    """(assignment, classroom, role); the class teacher edits all, a mentor only their own."""
    assignment = _row(connection, select(T.assignments).where(T.assignments.c.id == assignment_id))
    if assignment is None:
        raise not_found()
    classroom, role = classroom_for_staff(connection, user, assignment["classroom_id"])
    if role == "mentor":
        visible = connection.execute(
            select(T.assignments.c.id).where(
                T.assignments.c.id == assignment_id, assignment_visible_to_mentor(user)
            )
        ).first()
        if visible is None:
            raise not_found()
        if edit and assignment["created_by"] != user["id"]:
            raise forbidden("Mentors can only change assignments they created.")
    return assignment, classroom, role


def assignment_visible_to_student(student):
    """WHERE clause: assignments a student sees (class-wide, or targeted at them)."""
    targeted = exists(
        select(T.assignment_targets.c.student_id).where(
            T.assignment_targets.c.assignment_id == T.assignments.c.id,
            T.assignment_targets.c.student_id == student["id"],
        )
    )
    return and_(
        T.assignments.c.classroom_id == student["classroom_id"],
        or_(T.assignments.c.audience == "class", targeted),
    )


# --------------------------------------------------------------------------
# Files
# --------------------------------------------------------------------------

def file_for_user(connection, user, file_id):
    """The file row if this user may download it; else 404.

    Staff: class teacher or any mentor of the file's classroom.
    Students: the file belongs to a step of a journey assigned to them, or
    to an assignment they can see.
    """
    stored = _row(connection, select(T.files).where(T.files.c.id == file_id))
    if stored is None:
        raise not_found()
    if user["role"] in auth.STAFF_ROLES:
        classroom_for_staff(connection, user, stored["classroom_id"])
        return stored
    if user["role"] != "student":
        raise not_found()
    student, _classroom = student_of_user(connection, user)
    if student["classroom_id"] != stored["classroom_id"]:
        raise not_found()
    in_journey = connection.execute(
        select(T.journey_steps.c.id)
        .select_from(T.journey_steps.join(
            T.journey_assignments, T.journey_assignments.c.journey_id == T.journey_steps.c.journey_id
        ))
        .where(T.journey_steps.c.file_id == file_id, T.journey_assignments.c.student_id == student["id"])
    ).first()
    if in_journey:
        return stored
    in_assignment = connection.execute(
        select(T.assignments.c.id).where(T.assignments.c.file_id == file_id, assignment_visible_to_student(student))
    ).first()
    if in_assignment:
        return stored
    raise not_found()
