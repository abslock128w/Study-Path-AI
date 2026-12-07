"""Classrooms, rosters, mentors and marks: the data work behind routes/classrooms.py.

Functions here take an open connection (from database.read/write) and
already-checked access (see backend/access.py); they never look at the
request themselves, so they are easy to test and to reuse (seed-demo).
"""

import re
import secrets

from sqlalchemy import func, or_, select

import database
import insights
from backend import auth
from backend.catalogue import grade, subjects_for
from backend.errors import ApiError
from backend.security import safe_display_text
from backend.validation import parse_strict_number

T = database

JOIN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no I, L, O, 0, 1
JOIN_CODE_LENGTH = 8
_USN = re.compile(r"^[A-Z0-9]{4,20}$")
EXAM_MAX_LENGTH = 40
MAX_REPORTED_ERRORS = 1000


# --------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------

def new_join_code():
    return "".join(secrets.choice(JOIN_CODE_ALPHABET) for _ in range(JOIN_CODE_LENGTH))


def normalise_join_code(value):
    """Typed codes may have spaces, dashes or lower case: 'abcd-efgh' -> 'ABCDEFGH'."""
    return re.sub(r"[\s-]", "", str(value or "")).upper()


def normalise_usn(value):
    """Upper-case USN without spaces, or raise ValueError."""
    usn = re.sub(r"\s", "", str(value or "")).upper()
    if not _USN.match(usn):
        raise ValueError("USN must be 4-20 letters and digits, e.g. 1AB22CS001.")
    return usn


def unused_join_code(connection):
    for _ in range(20):
        code = new_join_code()
        taken = connection.execute(
            select(T.classrooms.c.id).where(T.classrooms.c.join_code == code)
        ).first()
        if not taken:
            return code
    raise RuntimeError("Could not find an unused join code.")


def display_name(user_row):
    if not user_row:
        return None
    return user_row.get("display_name") or user_row.get("username")


def _user_names(connection, user_ids):
    user_ids = {user_id for user_id in user_ids if user_id}
    if not user_ids:
        return {}
    rows = connection.execute(
        select(T.users.c.id, T.users.c.username, T.users.c.display_name).where(T.users.c.id.in_(user_ids))
    ).mappings()
    return {row["id"]: display_name(dict(row)) for row in rows}


# --------------------------------------------------------------------------
# Classrooms
# --------------------------------------------------------------------------

def classroom_out(connection, classroom, role):
    """The Classroom shape. join_code only for the class teacher."""
    students = T.students
    counts = connection.execute(
        select(func.count(), func.count(students.c.user_id)).where(students.c.classroom_id == classroom["id"])
    ).first()
    mentor_count = connection.execute(
        select(func.count()).select_from(T.classroom_mentors)
        .where(T.classroom_mentors.c.classroom_id == classroom["id"])
    ).scalar()
    teacher = _user_names(connection, [classroom["class_teacher_id"]]).get(classroom["class_teacher_id"])
    result = {
        "id": classroom["id"],
        "name": classroom["name"],
        "branch": classroom["branch"],
        "scheme": classroom["scheme"],
        "semester": classroom["semester"],
        "section": classroom["section"],
        "my_role": role,
        "class_teacher": teacher,
        "student_count": int(counts[0]),
        "joined_count": int(counts[1]),
        "mentor_count": int(mentor_count),
        "joining_open": bool(classroom["joining_open"]),
    }
    if role == "class_teacher":
        result["join_code"] = classroom["join_code"]
    return result


def classrooms_of(connection, user):
    """(classroom, role) pairs the user works in, class-teacher ones first."""
    owned = []
    if user["role"] in auth.TEACHER_ROLES:
        owned = connection.execute(
            select(T.classrooms).where(T.classrooms.c.class_teacher_id == user["id"]).order_by(T.classrooms.c.id)
        ).mappings().all()
    mentored = connection.execute(
        select(T.classrooms)
        .join(T.classroom_mentors, T.classroom_mentors.c.classroom_id == T.classrooms.c.id)
        .where(T.classroom_mentors.c.user_id == user["id"])
        .order_by(T.classrooms.c.id)
    ).mappings().all()
    owned_ids = {row["id"] for row in owned}
    return [(dict(row), "class_teacher") for row in owned] + [
        (dict(row), "mentor") for row in mentored if row["id"] not in owned_ids
    ]


def create_classroom(connection, user, name, branch, scheme, semester, section):
    values = {
        "name": name, "branch": branch, "scheme": scheme, "semester": semester,
        "section": section or "", "join_code": unused_join_code(connection),
        "joining_open": True, "class_teacher_id": user["id"], "created_at": database.utcnow(),
    }
    classroom_id = connection.execute(T.classrooms.insert().values(**values)).inserted_primary_key[0]
    return {"id": int(classroom_id), **values}


def delete_classroom(connection, classroom):
    """Delete a classroom, everything in it, and its students' logins."""
    student_users = [
        row[0] for row in connection.execute(
            select(T.students.c.user_id).where(
                T.students.c.classroom_id == classroom["id"], T.students.c.user_id.isnot(None)
            )
        )
    ]
    _delete_classroom_rows(connection, classroom["id"])
    database.delete_users(connection, student_users)


def _delete_classroom_rows(connection, classroom_id):
    """Explicit deletes in dependency order (does not rely on ON DELETE CASCADE)."""
    student_ids = select(T.students.c.id).where(T.students.c.classroom_id == classroom_id)
    journey_ids = select(T.journeys.c.id).where(T.journeys.c.classroom_id == classroom_id)
    assignment_ids = select(T.assignments.c.id).where(T.assignments.c.classroom_id == classroom_id)
    step_ids = select(T.journey_steps.c.id).where(T.journey_steps.c.journey_id.in_(journey_ids))
    connection.execute(T.step_progress.delete().where(T.step_progress.c.step_id.in_(step_ids)))
    connection.execute(T.journey_assignments.delete().where(T.journey_assignments.c.journey_id.in_(journey_ids)))
    connection.execute(T.journey_steps.delete().where(T.journey_steps.c.journey_id.in_(journey_ids)))
    connection.execute(T.journeys.delete().where(T.journeys.c.classroom_id == classroom_id))
    connection.execute(T.assignment_status.delete().where(T.assignment_status.c.assignment_id.in_(assignment_ids)))
    connection.execute(T.assignment_targets.delete().where(T.assignment_targets.c.assignment_id.in_(assignment_ids)))
    connection.execute(T.assignments.delete().where(T.assignments.c.classroom_id == classroom_id))
    connection.execute(T.files.delete().where(T.files.c.classroom_id == classroom_id))
    connection.execute(T.marks.delete().where(T.marks.c.student_id.in_(student_ids)))
    connection.execute(T.students.delete().where(T.students.c.classroom_id == classroom_id))
    connection.execute(T.classroom_mentors.delete().where(T.classroom_mentors.c.classroom_id == classroom_id))
    connection.execute(T.classrooms.delete().where(T.classrooms.c.id == classroom_id))


# --------------------------------------------------------------------------
# Subjects and marks of a classroom
# --------------------------------------------------------------------------

def subject_index(connection, classroom):
    """{code: subject} for exactly the classroom's scheme and branch."""
    return {
        subject["code"]: subject
        for subject in subjects_for(connection, classroom["scheme"], classroom["branch"])
    }


def marks_by_student(connection, student_ids, index):
    """{student_id: [mark for insights]}; marks of codes outside the catalogue are left out."""
    result = {student_id: [] for student_id in student_ids}
    if not student_ids:
        return result
    rows = connection.execute(
        select(T.marks).where(T.marks.c.student_id.in_(list(student_ids)))
    ).mappings()
    for row in rows:
        subject = index.get(row["subject_code"])
        if subject is None:
            continue
        result[row["student_id"]].append({
            "code": row["subject_code"],
            "title": subject["title"],
            "semester": row["semester"],
            "areas": subject["areas"],
            "credits": subject["credits"],
            "cie": _number(row["cie"]),
            "see": _number(row["see"]),
            "total": row["total"],
            "result": row["result"],
        })
    return result


def _number(value):
    """30.0 -> 30, 30.5 -> 30.5, None -> None (marks read nicer as whole numbers)."""
    if value is None:
        return None
    return int(value) if float(value).is_integer() else float(value)


def current_subjects(index, classroom):
    return [subject for subject in index.values() if subject["semester"] == classroom["semester"]]


# --------------------------------------------------------------------------
# Roster rows and profiles
# --------------------------------------------------------------------------

def journey_progress(connection, student_ids):
    """{student_id: {assigned, steps_done, steps_total}} over assigned journeys."""
    result = {student_id: {"assigned": 0, "steps_done": 0, "steps_total": 0} for student_id in student_ids}
    if not student_ids:
        return result
    ids = list(student_ids)
    assigned = connection.execute(
        select(T.journey_assignments.c.student_id, T.journey_assignments.c.journey_id)
        .where(T.journey_assignments.c.student_id.in_(ids))
    ).all()
    journey_ids = {journey_id for _, journey_id in assigned}
    step_counts = dict(connection.execute(
        select(T.journey_steps.c.journey_id, func.count())
        .where(T.journey_steps.c.journey_id.in_(journey_ids)).group_by(T.journey_steps.c.journey_id)
    ).all()) if journey_ids else {}
    for student_id, journey_id in assigned:
        result[student_id]["assigned"] += 1
        result[student_id]["steps_total"] += int(step_counts.get(journey_id, 0))
    done = connection.execute(
        select(T.step_progress.c.student_id, func.count())
        .select_from(
            T.step_progress
            .join(T.journey_steps, T.journey_steps.c.id == T.step_progress.c.step_id)
            .join(T.journey_assignments, (T.journey_assignments.c.journey_id == T.journey_steps.c.journey_id)
                  & (T.journey_assignments.c.student_id == T.step_progress.c.student_id))
        )
        .where(T.step_progress.c.student_id.in_(ids), T.step_progress.c.completed_at.isnot(None))
        .group_by(T.step_progress.c.student_id)
    ).all()
    for student_id, count in done:
        result[student_id]["steps_done"] = int(count)
    return result


def student_out(student, mentor_names):
    """The basic student shape (POST/PATCH answers)."""
    mentor_id = student.get("mentor_id")
    return {
        "id": student["id"],
        "usn": student["usn"],
        "name": student["name"],
        "joined": student.get("user_id") is not None,
        "mentor": {"id": mentor_id, "name": mentor_names.get(mentor_id)} if mentor_id else None,
    }


def students_query(classroom, user, role):
    query = select(T.students).where(T.students.c.classroom_id == classroom["id"])
    if role != "class_teacher":
        query = query.where(T.students.c.mentor_id == user["id"])
    return query.order_by(T.students.c.usn)


def roster(connection, classroom, user, role, search=None, mentor=None, risk=None):
    """StudentSummary rows. mentor: a user id, 'none' or None; risk: high/medium/low/none."""
    query = students_query(classroom, user, role)
    if search:
        pattern = "%" + search.lower().replace("\\", "").replace("%", "").replace("_", "") + "%"
        query = query.where(or_(func.lower(T.students.c.usn).like(pattern),
                                func.lower(T.students.c.name).like(pattern)))
    if mentor == "none":
        query = query.where(T.students.c.mentor_id.is_(None))
    elif mentor is not None:
        query = query.where(T.students.c.mentor_id == mentor)
    rows = [dict(row) for row in connection.execute(query).mappings()]
    ids = [row["id"] for row in rows]
    index = subject_index(connection, classroom)
    all_marks = marks_by_student(connection, ids, index)
    progress = journey_progress(connection, ids)
    names = _user_names(connection, [row["mentor_id"] for row in rows])

    result = []
    for row in rows:
        summary = insights.summarise(all_marks[row["id"]])
        if risk == "none" and summary["risk"] is not None:
            continue
        if risk in ("high", "medium", "low") and summary["risk"] != risk:
            continue
        result.append({
            **student_out(row, names),
            "average": summary["average"],
            "backlogs": summary["backlogs"],
            "weak_areas": summary["weak_areas"],
            "risk": summary["risk"],
            "journeys": progress[row["id"]],
        })
    return result


def classroom_summary(connection, classroom, user, role):
    """Numbers for the classroom page; a mentor's cover only their mentees."""
    rows = [dict(row) for row in connection.execute(students_query(classroom, user, role)).mappings()]
    index = subject_index(connection, classroom)
    all_marks = marks_by_student(connection, [row["id"] for row in rows], index)
    risk_counts = {"high": 0, "medium": 0, "low": 0}
    weak_counts, averages, semesters = {}, [], set()
    for marks_list in all_marks.values():
        if not marks_list:
            continue
        summary = insights.summarise(marks_list)
        averages.append(summary["average"])
        risk_counts[summary["risk"]] += 1
        for area in summary["weak_areas"]:
            weak_counts[area] = weak_counts.get(area, 0) + 1
        semesters.update(mark["semester"] for mark in marks_list)
    return {
        "with_marks": len(averages),
        "average": insights.round1(insights.mean(averages)) if averages else None,
        "risk": risk_counts,
        "weak_areas": [
            {"area": area, "label": insights.area_label(area), "students": count}
            for area, count in sorted(weak_counts.items(), key=lambda item: (-item[1], item[0]))
        ],
        "marks_semesters": sorted(semesters),
    }


def profile(connection, student, classroom):
    """The Profile shape for one student."""
    index = subject_index(connection, classroom)
    marks_list = marks_by_student(connection, [student["id"]], index)[student["id"]]
    mentor_names = _user_names(connection, [student["mentor_id"]])
    body = insights.build_profile(marks_list, current_subjects(index, classroom))
    return {
        "student": {
            "id": student["id"],
            "usn": student["usn"],
            "name": student["name"],
            "classroom": {
                "id": classroom["id"], "name": classroom["name"], "branch": classroom["branch"],
                "scheme": classroom["scheme"], "semester": classroom["semester"], "section": classroom["section"],
            },
            "mentor": ({"id": student["mentor_id"], "name": mentor_names.get(student["mentor_id"])}
                       if student["mentor_id"] else None),
        },
        **body,
    }


# --------------------------------------------------------------------------
# Roster changes
# --------------------------------------------------------------------------

def student_count(connection, classroom_id):
    return int(connection.execute(
        select(func.count()).select_from(T.students).where(T.students.c.classroom_id == classroom_id)
    ).scalar())


def add_student(connection, classroom, usn, name, max_students):
    if student_count(connection, classroom["id"]) >= max_students:
        raise ApiError(409, "classroom_full", f"A classroom can have at most {max_students} students.")
    exists = connection.execute(
        select(T.students.c.id).where(T.students.c.classroom_id == classroom["id"], T.students.c.usn == usn)
    ).first()
    if exists:
        raise ApiError(409, "duplicate_usn", "This USN is already on the roster.", fields={"usn": "Already on the roster."})
    student_id = connection.execute(
        T.students.insert().values(classroom_id=classroom["id"], usn=usn, name=name)
    ).inserted_primary_key[0]
    return {"id": int(student_id), "usn": usn, "name": name, "mentor_id": None, "user_id": None}


def mentor_ids(connection, classroom_id):
    return {
        row[0] for row in connection.execute(
            select(T.classroom_mentors.c.user_id).where(T.classroom_mentors.c.classroom_id == classroom_id)
        )
    }


def import_roster(connection, classroom, rows, max_students):
    """Add or update students from CSV rows (usn, name[, mentor]). Bad rows are reported, not fatal."""
    existing = {
        row["usn"]: dict(row) for row in connection.execute(
            select(T.students).where(T.students.c.classroom_id == classroom["id"])
        ).mappings()
    }
    mentors = {
        row["username"].lower(): row["id"] for row in connection.execute(
            select(T.users.c.id, T.users.c.username)
            .join(T.classroom_mentors, T.classroom_mentors.c.user_id == T.users.c.id)
            .where(T.classroom_mentors.c.classroom_id == classroom["id"])
        ).mappings()
    }
    added = updated = 0
    errors = []
    for row in rows:
        try:
            usn = normalise_usn(row.get("usn"))
            name = auth.clean_display_name(row.get("name"))
        except ValueError as error:
            errors.append({"row": row["_row"], "error": str(error)})
            continue
        mentor_text = (row.get("mentor") or "").strip()
        mentor_id = None
        if mentor_text:
            mentor_id = mentors.get(mentor_text.lower())
            if mentor_id is None:
                errors.append({"row": row["_row"], "error": "The mentor "
                               f"{safe_display_text(mentor_text, '-', 64)!r} is not a mentor of this classroom."})
                continue
        if usn in existing:
            changes = {"name": name}
            if mentor_id is not None:
                changes["mentor_id"] = mentor_id
            connection.execute(T.students.update().where(T.students.c.id == existing[usn]["id"]).values(**changes))
            updated += 1
            continue
        if len(existing) >= max_students:
            errors.append({"row": row["_row"], "error": f"The classroom is full ({max_students} students)."})
            continue
        student_id = connection.execute(
            T.students.insert().values(classroom_id=classroom["id"], usn=usn, name=name, mentor_id=mentor_id)
        ).inserted_primary_key[0]
        existing[usn] = {"id": student_id, "usn": usn}
        added += 1
    return {"added": added, "updated": updated, "errors": errors[:MAX_REPORTED_ERRORS],
            "error_count": len(errors)}


def delete_student(connection, student):
    """Remove a student, everything recorded for them, and their login."""
    student_id = student["id"]
    for table in (T.step_progress, T.journey_assignments, T.assignment_status, T.assignment_targets, T.marks):
        connection.execute(table.delete().where(table.c.student_id == student_id))
    connection.execute(T.students.delete().where(T.students.c.id == student_id))
    database.delete_users(connection, [student["user_id"]])


def reset_access(connection, student):
    """Delete the student's login (and its sessions) so they can join again. Progress is kept."""
    connection.execute(
        T.students.update().where(T.students.c.id == student["id"]).values(user_id=None, joined_at=None)
    )
    database.delete_users(connection, [student["user_id"]])


# --------------------------------------------------------------------------
# Mentors
# --------------------------------------------------------------------------

def mentors_out(connection, classroom):
    rows = connection.execute(
        select(T.users.c.id, T.users.c.username, T.users.c.display_name)
        .join(T.classroom_mentors, T.classroom_mentors.c.user_id == T.users.c.id)
        .where(T.classroom_mentors.c.classroom_id == classroom["id"])
        .order_by(T.users.c.id)
    ).mappings().all()
    counts = dict(connection.execute(
        select(T.students.c.mentor_id, func.count())
        .where(T.students.c.classroom_id == classroom["id"], T.students.c.mentor_id.isnot(None))
        .group_by(T.students.c.mentor_id)
    ).all())
    return [
        {"id": row["id"], "username": row["username"], "name": display_name(dict(row)),
         "student_count": int(counts.get(row["id"], 0))}
        for row in rows
    ]


def remove_mentor(connection, classroom, user_id):
    connection.execute(
        T.students.update()
        .where(T.students.c.classroom_id == classroom["id"], T.students.c.mentor_id == user_id)
        .values(mentor_id=None)
    )
    return connection.execute(T.classroom_mentors.delete().where(
        T.classroom_mentors.c.classroom_id == classroom["id"], T.classroom_mentors.c.user_id == user_id
    )).rowcount


def auto_assign(connection, classroom, group_size, only_unassigned):
    """Split students between the mentors in USN order, as evenly as possible.

    Each mentor ends with at most group_size mentees. The number each mentor
    receives is found by always giving the next student to the mentor with
    the fewest mentees; then consecutive USN blocks are handed out in mentor
    order, so every mentor gets a contiguous run of USNs.
    """
    mentors = mentors_out(connection, classroom)
    if not mentors:
        raise ApiError(400, "no_mentors", "Add at least one mentor first.")
    query = select(T.students.c.id).where(T.students.c.classroom_id == classroom["id"])
    if only_unassigned:
        query = query.where(T.students.c.mentor_id.is_(None))
    pool = [row[0] for row in connection.execute(query.order_by(T.students.c.usn))]
    current = {mentor["id"]: (mentor["student_count"] if only_unassigned else 0) for mentor in mentors}

    receive = {mentor["id"]: 0 for mentor in mentors}
    for _ in pool:
        open_mentors = [mentor["id"] for mentor in mentors
                        if current[mentor["id"]] + receive[mentor["id"]] < group_size]
        if not open_mentors:
            break
        chosen = min(open_mentors, key=lambda mentor_id: current[mentor_id] + receive[mentor_id])
        receive[chosen] += 1

    if not only_unassigned:
        connection.execute(
            T.students.update().where(T.students.c.classroom_id == classroom["id"]).values(mentor_id=None)
        )
    position = assigned = 0
    for mentor in mentors:
        block = pool[position:position + receive[mentor["id"]]]
        position += len(block)
        if block:
            connection.execute(T.students.update().where(T.students.c.id.in_(block)).values(mentor_id=mentor["id"]))
            assigned += len(block)
    groups = [{"mentor": mentor["name"], "students": mentor["student_count"]}
              for mentor in mentors_out(connection, classroom)]
    return {"assigned": assigned, "unassigned": len(pool) - assigned, "groups": groups}


# --------------------------------------------------------------------------
# Marks
# --------------------------------------------------------------------------

def _mark_value(text_value, maximum, label):
    try:
        return parse_strict_number(text_value, 0, maximum)
    except ValueError:
        raise ValueError(f"{label} must be a number from 0 to {maximum}.") from None


def import_marks(connection, classroom, rows, user):
    """Upsert marks from CSV rows (usn, subject_code, cie, see[, semester, subject_title, exam]).

    Rows with both CIE and SEE empty are skipped (counted in "skipped"), so
    the downloaded template can be uploaded back with blanks left in it.

    The subject must be in the classroom's scheme + branch catalogue; CIE and
    SEE are checked against that subject's maxima. A re-upload updates the
    row. Bad rows are reported and skipped; the rest are saved.
    """
    index = subject_index(connection, classroom)
    roster_ids = {
        row["usn"]: row["id"] for row in connection.execute(
            select(T.students.c.id, T.students.c.usn).where(T.students.c.classroom_id == classroom["id"])
        ).mappings()
    }
    existing = {
        (row[0], row[1]) for row in connection.execute(
            select(T.marks.c.student_id, T.marks.c.subject_code)
            .where(T.marks.c.student_id.in_(list(roster_ids.values())))
        )
    } if roster_ids else set()

    errors, unknown, pending = [], [], {}
    skipped = 0
    now = database.utcnow()
    for row in rows:
        if not (row.get("cie") or "").strip() and not (row.get("see") or "").strip():
            # A template row left blank (an elective the student did not take): not an error.
            skipped += 1
            continue
        usn_text = (row.get("usn") or "").strip()
        code = re.sub(r"\s", "", row.get("subject_code") or "").upper()
        echo = {"row": row["_row"], "usn": safe_display_text(usn_text, "-", 40),
                "subject_code": safe_display_text(code, "-", 40)}
        student_id = roster_ids.get(re.sub(r"\s", "", usn_text).upper())
        if student_id is None:
            errors.append({**echo, "code": "unknown_student", "error": "This USN is not on the roster."})
            continue
        subject = index.get(code)
        if subject is None:
            if code and echo["subject_code"] not in unknown:
                unknown.append(echo["subject_code"])
            errors.append({**echo, "code": "unknown_subject", "error":
                           f"Not a subject of the {classroom['branch']} {classroom['scheme']} scheme catalogue."})
            continue
        try:
            cie = _mark_value(row.get("cie"), subject["cie_max"], "CIE")
            see_text = (row.get("see") or "").strip()
            see = None
            if see_text:
                if not subject["see_max"]:
                    raise ValueError("This subject has no SEE; leave the SEE column empty.")
                see = _mark_value(see_text, subject["see_max"], "SEE")
            exam = safe_display_text(row.get("exam"), "", EXAM_MAX_LENGTH) or None
        except ValueError as error:
            errors.append({**echo, "code": "invalid_mark", "error": str(error)})
            continue
        total, result = grade(cie, see, subject["cie_max"], subject["see_max"], classroom["scheme"])
        pending[(student_id, code)] = {
            "student_id": student_id, "subject_code": code, "semester": subject["semester"],
            "cie": cie, "see": see, "total": total, "result": result, "exam": exam,
            "updated_by": user["id"], "updated_at": now,
        }

    if pending:
        statement = database.upsert(connection, T.marks)
        statement = statement.on_conflict_do_update(
            index_elements=["student_id", "subject_code"],
            set_={name: statement.excluded[name] for name in
                  ("semester", "cie", "see", "total", "result", "exam", "updated_by", "updated_at")},
        )
        values = list(pending.values())
        for start in range(0, len(values), 2000):
            connection.execute(statement, values[start:start + 2000])

    updated = sum(1 for key in pending if key in existing)
    return {
        "imported": len(pending) - updated,
        "updated": updated,
        "skipped": skipped,
        "errors": errors[:MAX_REPORTED_ERRORS],
        "error_count": len(errors),
        "unknown_subjects": unknown[:200],
    }


def marks_grid(connection, classroom, user, role, semester):
    index = subject_index(connection, classroom)
    semester_subjects = [subject for subject in index.values() if subject["semester"] == semester]
    codes = {subject["code"] for subject in semester_subjects}
    rows = [dict(row) for row in connection.execute(students_query(classroom, user, role)).mappings()]
    by_student = {row["id"]: {} for row in rows}
    if rows and codes:
        marks_rows = connection.execute(
            select(T.marks).where(T.marks.c.student_id.in_(list(by_student)), T.marks.c.subject_code.in_(codes))
        ).mappings()
        for mark in marks_rows:
            by_student[mark["student_id"]][mark["subject_code"]] = {
                "cie": _number(mark["cie"]), "see": _number(mark["see"]),
                "total": mark["total"], "result": mark["result"],
            }
    return {
        "semester": semester,
        "subjects": [{"code": s["code"], "title": s["title"], "areas": s["areas"],
                      "cie_max": s["cie_max"], "see_max": s["see_max"]} for s in semester_subjects],
        "rows": [{"student_id": row["id"], "usn": row["usn"], "name": row["name"], "marks": by_student[row["id"]]}
                 for row in rows],
    }


def marks_template_rows(connection, classroom, semester):
    """Rows for the CSV template: every student x every subject of that semester, existing marks filled in."""
    grid = marks_grid(connection, classroom, None, "class_teacher", semester)
    titles = {subject["code"]: subject["title"] for subject in grid["subjects"]}
    for row in grid["rows"]:
        for code, title in titles.items():
            mark = row["marks"].get(code) or {}
            yield [
                row["usn"],
                safe_display_text(row["name"], "", 120),
                code,
                safe_display_text(title, "", 200),
                "" if mark.get("cie") is None else mark["cie"],
                "" if mark.get("see") is None else mark["see"],
            ]
