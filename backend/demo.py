"""Demo data: one classroom (CSE 6A) with 60 invented students. Used by `manage.py seed-demo`.

Everything here is invented and deterministic (a fixed random seed), except
the passwords, which are random and written only to
<instance>/demo_credentials.txt (mode 0600); they are never printed.

The demo only touches its own rows: the accounts demo.teacher and
demo.mentor1-3, the classrooms whose class teacher is demo.teacher, and the
student accounts of those classrooms. `--reset` removes exactly those.
"""

import random
import secrets
from datetime import timedelta
from pathlib import Path

from sqlalchemy import select

import database
import insights
from backend import auth
from backend import classrooms as classroom_service
from backend import journeys as journey_service
from backend.catalogue import Catalogue, grade, subjects_for
from backend.config import write_private_file

SEED = 2026
TEACHER = ("demo.teacher", "Dr. Anand Rao")
MENTORS = [("demo.mentor1", "Prof. Meera Nair"), ("demo.mentor2", "Prof. Ravi Kulkarni"),
           ("demo.mentor3", "Prof. Sunita Hegde")]
CLASSROOM = {"name": "CSE 6A", "branch": "CSE", "scheme": "2022", "semester": 6, "section": "A"}

FIRST_NAMES = [
    "Aarav", "Aditi", "Akash", "Ananya", "Arjun", "Bhavana", "Chetan", "Deepa", "Divya", "Farhan",
    "Gautam", "Harini", "Ishaan", "Jyothi", "Karthik", "Kavya", "Lakshmi", "Manoj", "Meghana", "Mohan",
    "Nandini", "Nikhil", "Pallavi", "Pooja", "Pranav", "Rahul", "Rakshitha", "Rohan", "Sahana", "Sanjay",
    "Shreya", "Siddharth", "Sneha", "Srinivas", "Swathi", "Tanvi", "Tejas", "Usha", "Varun", "Vidya",
    "Vikram", "Yamini", "Zoya", "Abhishek", "Amrutha", "Darshan", "Gowri", "Hemanth", "Keerthi", "Madhu",
    "Naveen", "Prajwal", "Rashmi", "Sandeep", "Shilpa", "Sumanth", "Tharun", "Vaishnavi", "Yashas", "Nisha",
]
LAST_NAMES = [
    "Rao", "Shetty", "Nair", "Kumar", "Patil", "Hegde", "Iyer", "Reddy", "Gowda", "Kulkarni",
    "Bhat", "Naik", "Joshi", "Menon", "Pai", "Kamath", "Desai", "Prasad", "Murthy", "Shenoy",
]

# Used only when the catalogue has no 2022 CSE subjects. Clearly marked.
PLACEHOLDER_SUBJECTS = [
    (1, "PHMAT101", "Mathematics I (placeholder)", "mathematics"),
    (1, "PHPRG102", "Programming in C (placeholder)", "programming"),
    (1, "PHSCI103", "Applied Physics (placeholder)", "science"),
    (1, "PHENG104", "Communicative English (placeholder)", "language"),
    (2, "PHMAT201", "Mathematics II (placeholder)", "mathematics"),
    (2, "PHPRG202", "Python Programming (placeholder)", "programming"),
    (2, "PHELE203", "Basic Electronics (placeholder)", "electronics"),
    (2, "PHSCI204", "Applied Chemistry (placeholder)", "science"),
    (3, "PHMAT301", "Discrete Mathematics (placeholder)", "mathematics;theory"),
    (3, "PHPRG302", "Data Structures (placeholder)", "programming"),
    (3, "PHSYS303", "Digital Logic (placeholder)", "systems;electronics"),
    (3, "PHSYS304", "Operating Systems (placeholder)", "systems"),
    (4, "PHPRG401", "Design and Analysis of Algorithms (placeholder)", "programming;theory"),
    (4, "PHDAT402", "Database Systems (placeholder)", "ai_data;programming"),
    (4, "PHSYS403", "Microcontrollers (placeholder)", "electronics;systems"),
    (4, "PHMAT404", "Probability and Statistics (placeholder)", "mathematics;ai_data"),
    (5, "PHSYS501", "Computer Networks (placeholder)", "systems"),
    (5, "PHTHE502", "Theory of Computation (placeholder)", "theory;mathematics"),
    (5, "PHMGT503", "Software Engineering (placeholder)", "management"),
    (5, "PHDAT504", "Artificial Intelligence (placeholder)", "ai_data"),
    (6, "PHDAT601", "Machine Learning (placeholder)", "ai_data;mathematics"),
    (6, "PHSYS602", "Cloud Computing (placeholder)", "systems"),
    (6, "PHPRG603", "Full Stack Development (placeholder)", "programming"),
    (6, "PHPRJ604", "Project Phase I (placeholder)", "project"),
]

# Profiles: (how many students, base ability, offsets per area)
PROFILES = [
    (12, 66, {"mathematics": -26, "theory": -10}),      # clearly weak in mathematics
    (10, 66, {"programming": -25, "ai_data": -8}),      # clearly weak in programming
    (4, 47, {}),                                        # struggling everywhere: backlogs
    (10, 84, {}),                                       # strong everywhere
    (24, 70, {}),                                       # in between
]
JOINED = 5


def _password():
    return secrets.token_urlsafe(12)


def _find_user(connection, username):
    row = connection.execute(
        select(database.users).where(database.username_matches(username))
    ).mappings().first()
    return dict(row) if row else None


def remove_demo(connection):
    """Delete the demo classrooms (with their student accounts) and the demo staff accounts."""
    teacher = _find_user(connection, TEACHER[0])
    removed = 0
    if teacher is not None and teacher["role"] == "teacher":
        for classroom in connection.execute(
            select(database.classrooms).where(database.classrooms.c.class_teacher_id == teacher["id"])
        ).mappings().all():
            classroom_service.delete_classroom(connection, dict(classroom))
            removed += 1
    staff_ids = []
    for username, role in [(TEACHER[0], "teacher")] + [(name, "mentor") for name, _ in MENTORS]:
        user = _find_user(connection, username)
        if user is not None and user["role"] == role:
            staff_ids.append(user["id"])
    database.delete_users(connection, staff_ids)
    return removed


def _catalogue_subjects(connection):
    """2022 CSE subjects for semesters 1-6, or the placeholder list (added to the subjects table)."""
    subjects = subjects_for(connection, CLASSROOM["scheme"], CLASSROOM["branch"])
    if subjects:
        return subjects, False
    connection.execute(database.subjects.insert(), [
        {"scheme": CLASSROOM["scheme"], "branch": CLASSROOM["branch"], "semester": semester, "code": code,
         "title": title, "credits": 3.0, "type": "theory", "areas": areas, "elective": False,
         "cie_max": 100 if areas == "project" else 50, "see_max": 0 if areas == "project" else 50}
        for semester, code, title, areas in PLACEHOLDER_SUBJECTS
    ])
    return subjects_for(connection, CLASSROOM["scheme"], CLASSROOM["branch"]), True


def _taken_subjects(subjects, semester):
    """Every core subject of a semester plus its first elective (everyone takes the same one)."""
    chosen = [subject for subject in subjects if subject["semester"] == semester and not subject["elective"]]
    electives = sorted((s for s in subjects if s["semester"] == semester and s["elective"]), key=lambda s: s["code"])
    return chosen + electives[:1]


def _students(rng):
    names, used = [], set()
    while len(names) < 60:
        name = f"{rng.choice(FIRST_NAMES)} {rng.choice(LAST_NAMES)}"
        if name not in used:
            used.add(name)
            names.append(name)
    profiles = [profile for count, *profile in PROFILES for _ in range(count)]
    rng.shuffle(profiles)
    return [
        {"usn": f"1SP23CS{index + 1:03}", "name": names[index], "base": profiles[index][0],
         "offsets": profiles[index][1],
         "areas": {area: rng.gauss(0, 3) for area in insights.AREAS}}
        for index in range(60)
    ]


def _mark(rng, student, subject):
    areas = subject["areas"] or ["project"]
    ability = sum(student["base"] + student["offsets"].get(area, 0) + student["areas"][area] for area in areas)
    percent = max(5.0, min(98.0, ability / len(areas) + rng.gauss(0, 4)))
    cie = round(max(0, min(subject["cie_max"], percent / 100 * subject["cie_max"] + rng.gauss(1, 1.5))))
    see = None
    if subject["see_max"]:
        see = round(max(0, min(subject["see_max"], percent / 100 * subject["see_max"] + rng.gauss(-0.5, 2))))
    return cie, see


def seed_demo(config, db, reset=False, out=print):
    """Create the demo classroom. Returns the path of the credentials file."""
    engine = database.engine_for(db)
    Catalogue(config["CATALOGUE_DIR"], config["JOURNEY_TEMPLATES_PATH"]).ensure_synced(engine)
    rng = random.Random(SEED)
    credentials = []

    with database.write(engine) as connection:
        if reset:
            removed = remove_demo(connection)
            out(f"Removed {removed} previous demo classroom(s) and the demo accounts.")
        elif _find_user(connection, TEACHER[0]) is not None:
            raise SystemExit("Demo data already exists. Run seed-demo --reset to recreate it.")

        teacher_password = _password()
        teacher_id = database.insert_user(connection, TEACHER[0], auth.hash_password(teacher_password),
                                          "teacher", TEACHER[1])
        credentials.append(("class teacher", TEACHER[0], teacher_password))
        mentor_ids = []
        for username, name in MENTORS:
            password = _password()
            mentor_ids.append(database.insert_user(connection, username, auth.hash_password(password),
                                                   "mentor", name))
            credentials.append(("mentor", username, password))

        classroom = classroom_service.create_classroom(
            connection, {"id": teacher_id}, CLASSROOM["name"], CLASSROOM["branch"], CLASSROOM["scheme"],
            CLASSROOM["semester"], CLASSROOM["section"],
        )
        for mentor_id in mentor_ids:
            connection.execute(database.classroom_mentors.insert().values(
                classroom_id=classroom["id"], user_id=mentor_id))

        subjects, placeholder = _catalogue_subjects(connection)
        people = _students(rng)
        student_ids = []
        for index, person in enumerate(people):
            student_ids.append(int(connection.execute(database.students.insert().values(
                classroom_id=classroom["id"], usn=person["usn"], name=person["name"],
                mentor_id=mentor_ids[index // 20],
            )).inserted_primary_key[0]))

        now = database.utcnow()
        rows = []
        for person, student_id in zip(people, student_ids):
            for semester in range(1, CLASSROOM["semester"]):
                for subject in _taken_subjects(subjects, semester):
                    cie, see = _mark(rng, person, subject)
                    total, result = grade(cie, see, subject["cie_max"], subject["see_max"], CLASSROOM["scheme"])
                    rows.append({"student_id": student_id, "subject_code": subject["code"], "semester": semester,
                                 "cie": cie, "see": see, "total": total, "result": result, "exam": "Demo",
                                 "updated_by": teacher_id, "updated_at": now})
        if rows:
            connection.execute(database.marks.insert(), rows)

        # Five students have already joined (one of each kind, where possible).
        joined = []
        for count_before in (0, 12, 22, 26, 36):
            index = next(i for i, person in enumerate(people)
                         if _profile_index(person) == _profile_of_position(count_before) and i not in joined)
            joined.append(index)
        for index in joined[:JOINED]:
            person, student_id = people[index], student_ids[index]
            if _find_user(connection, person["usn"]) is not None:
                continue  # never take over an existing account
            password = _password()
            user_id = database.insert_user(connection, person["usn"], auth.hash_password(password),
                                           "student", person["name"])
            connection.execute(database.students.update().where(database.students.c.id == student_id)
                               .values(user_id=user_id, joined_at=now))
            credentials.append(("student", person["usn"], password))

        # One staff-made journey for everyone weak in mathematics.
        journey_id = journey_service.create_journey(
            connection, classroom, teacher_id, "Mathematics, one step at a time", "mathematics",
            "Six short steps to close the gaps from semesters 1 to 5 before the semester-end exams.",
            [
                {"title": "Find your gaps", "kind": "paper", "description":
                 "Solve last year's Mathematics paper in 3 hours. Circle every question you could not start.",
                 "resource_url": "https://vtu.ac.in/", "resource_label": "VTU model question papers"},
                {"title": "Revisit the basics", "kind": "read", "description":
                 "Re-read the chapters behind your circled questions, with worked examples.",
                 "resource_url": "", "resource_label": ""},
                {"title": "Watch one clear lecture", "kind": "watch", "description":
                 "Pick the hardest topic and watch one lecture on it. Write the key steps down.",
                 "resource_url": "https://nptel.ac.in/courses", "resource_label": "NPTEL courses"},
                {"title": "Practise 20 problems", "kind": "practice", "description":
                 "Ten easy, ten exam-level. Check each answer before the next.",
                 "resource_url": "", "resource_label": ""},
                {"title": "Meet your mentor", "kind": "meet", "description":
                 "Bring your list and the one problem you are still stuck on.",
                 "resource_url": "", "resource_label": ""},
                {"title": "Full paper, timed", "kind": "paper", "description":
                 "Write a complete paper in exam conditions and grade it with the scheme.",
                 "resource_url": "https://vtu.ac.in/", "resource_label": "VTU model question papers"},
            ],
        )
        journey = journey_service.journey_row(connection, journey_id)
        result = journey_service.assign_journey(connection, journey, classroom, {"id": teacher_id},
                                                "class_teacher", [], "mathematics", False)

        # Two assignments: one for the class, one for mentor 1's group.
        current = [subject for subject in subjects if subject["semester"] == CLASSROOM["semester"]]
        connection.execute(database.assignments.insert().values(
            classroom_id=classroom["id"], title="Unit 1 problem sheet",
            description="Solve problems 1 to 15 and bring your answers to the next class.",
            subject_code=current[0]["code"] if current else None, link=None, file_id=None,
            due_date=(now + timedelta(days=14)).date(), audience="class", created_by=teacher_id, created_at=now,
        ))
        mentee_ids = student_ids[:20]
        assignment2 = connection.execute(database.assignments.insert().values(
            classroom_id=classroom["id"], title="Weekly check-in",
            description="Write three lines on what went well this week and one thing you are stuck on.",
            subject_code=None, link="https://example.org/check-in", file_id=None,
            due_date=(now + timedelta(days=7)).date(), audience="mentees", created_by=mentor_ids[0],
            created_at=now,
        )).inserted_primary_key[0]
        connection.execute(database.assignment_targets.insert(),
                           [{"assignment_id": assignment2, "student_id": sid} for sid in mentee_ids])

    path = Path(config["INSTANCE_DIR"]) / "demo_credentials.txt"
    lines = ["StudyPath AI demo accounts (invented people; keep this file private)", "",
             f"Classroom: {CLASSROOM['name']}  join code: {classroom['join_code']}", ""]
    lines += [f"{role:<14} {username:<14} {password}" for role, username, password in credentials]
    write_private_file(path, "\n".join(lines) + "\n")

    out(f"Created classroom {CLASSROOM['name']!r} (id {classroom['id']}) with 60 students, "
        f"3 mentors and {len(rows)} marks{' on PLACEHOLDER subjects (no 2022 CSE catalogue found)' if placeholder else ''}.")
    out(f"{len(credentials) - 4} students have joined; the mathematics journey went to {result['assigned']} students.")
    out(f"Logins (with random passwords) were written to {path} (mode 0600).")
    return path


def _profile_index(person):
    """Which PROFILES entry a generated student came from (by base ability and offsets)."""
    for index, (_count, base, offsets) in enumerate(PROFILES):
        if person["base"] == base and person["offsets"] == offsets:
            return index
    return None


def _profile_of_position(position):
    total = 0
    for index, (count, *_rest) in enumerate(PROFILES):
        total += count
        if position < total:
            return index
    return len(PROFILES) - 1
