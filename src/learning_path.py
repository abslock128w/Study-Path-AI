"""Personalised, time-ordered learning plan for one student.

``build_learning_plan(prediction, reasons, student)`` returns 4 to 7 steps
``{"title", "detail", "category", "horizon"}`` ordered as a timeline
(This week -> Weeks 1-2 -> Weeks 3-4 -> Ongoing). Every step quotes the
student's own numbers and a concrete target. The rules follow common Indian
engineering-college practice: 75% attendance eligibility, internal assessment
(CIE) marks, and supplementary exams for backlogs. They are advice for a
mentor conversation, not an automatic verdict.

``build_learning_path`` (the older API) returns the same plan as strings.
"""
from __future__ import annotations

import math


ATTENDANCE_MINIMUM = 75
HORIZON_ORDER = ["This week", "Weeks 1-2", "Weeks 3-4", "Ongoing"]
CATEGORIES = {"attendance", "study", "assessment", "backlog", "subject", "style", "overall"}

SUBJECT_PRACTICE = {
    "mathematics": (
        "Mathematics: 10 problems a day",
        "Keep a formula sheet and a mistake notebook. Each day solve 10 problems (5 standard, 5 from "
        "previous-year papers); every Sunday redo the problems you got wrong that week.",
    ),
    "programming": (
        "Programming: one program a day from scratch",
        "Rewrite one lab program a day without looking at the solution, then trace its output by hand. "
        "Twice a week, debug a broken snippet or solve one easy online problem.",
    ),
    "database": (
        "Database: SQL and design practice",
        "Write 10 SQL queries every alternate day (joins, GROUP BY, sub-queries) and normalise one small "
        "schema to 3NF each week. Revise transactions and ER diagrams before each internal.",
    ),
    "theory": (
        "Theory subjects: active recall and answer writing",
        "Make one-page notes per unit, test yourself from them without looking, and write two "
        "previous-year long answers a week with a diagram and keywords; get one checked by a faculty member.",
    ),
}

STYLE_ADVICE = {
    "visual": "Start each topic with a diagram, flowchart or short video, then close the book and redraw it from memory.",
    "practice": "Learn through solved examples, lab work and quizzes; end every session with 3 to 5 questions done without notes.",
    "reading": "Read the textbook section, write a short summary in your own words, then turn it into flash cards for recall.",
    "mixed": "Rotate a short video, your notes and a quiz for each topic, and finish every week with a self-test.",
}

OVERALL_MILESTONE = {
    "Low": ("Recovery checkpoint with your mentor",
            "At the end of week 4, take a full-length mock internal paper, compare it with this plan's targets "
            "and agree the next month's plan with your mentor or class advisor."),
    "Average": ("Timed previous-year paper",
                "At the end of week 4, write one previous-year end-semester paper under exam timing and list the "
                "three topics that cost the most marks; they become next month's focus."),
    "Good": ("Push from Good towards Excellent",
             "Attempt one full previous-year paper per subject under exam timing before the next internal; "
             "the gap to Excellent is usually in the long, high-mark questions."),
    "Excellent": ("Protect the Excellent band",
                  "Keep the routine; add one timed paper a week and spend time on the hardest questions or on "
                  "helping classmates (explaining a topic is strong revision)."),
}


def _step(title, detail, category, horizon, priority):
    assert category in CATEGORIES and horizon in HORIZON_ORDER
    return {"title": title, "detail": detail, "category": category, "horizon": horizon, "_priority": priority}


def _next_target(value, floor, step=10, cap=95):
    """Next realistic target: at least `floor`, otherwise current value + step."""
    return int(min(cap, max(floor, math.ceil((value + step) / 5) * 5)))


def _reason_rank(reasons):
    rank = {}
    for index, item in enumerate(reasons or []):
        if isinstance(item, dict) and item.get("impact") in ("high", "medium"):
            rank.setdefault(item.get("feature"), index)
    return rank


def build_learning_plan(prediction, reasons, student):
    """Return 4-7 concrete steps ordered as a timeline (see module docstring)."""
    attendance = float(student["attendance"])
    previous_marks = float(student["previous_marks"])
    study_hours = float(student["study_hours"])
    assignment = float(student["assignment_score"])
    internal = float(student["internal_score"])
    backlogs = int(student["backlogs"])
    weak_subject = str(student.get("weak_subject", "theory"))
    style = str(student.get("learning_style", "mixed"))
    prediction = prediction if prediction in OVERALL_MILESTONE else "Average"

    flagged = _reason_rank(reasons)  # features the model says are pulling the grade down
    boost = lambda feature: -10 if feature in flagged else 0  # noqa: E731

    steps = []

    # --- attendance -------------------------------------------------------
    if attendance < ATTENDANCE_MINIMUM:
        per_40 = math.ceil(40 * (ATTENDANCE_MINIMUM - attendance) / (100 - ATTENDANCE_MINIMUM))
        steps.append(_step(
            f"Get attendance from {attendance:.0f}% back above {ATTENDANCE_MINIMUM}%",
            f"Below {ATTENDANCE_MINIMUM}% you risk not being allowed to write the end-semester exam. Attend every "
            f"class from today: for every 40 classes held so far you need about {per_40} more classes without a "
            f"single absence to reach {ATTENDANCE_MINIMUM}%. Meet your class advisor this week to confirm the exact "
            f"shortage and whether any condonation applies.",
            "attendance", "This week", 0 + boost("attendance"),
        ))
    elif attendance < 85 and "attendance" in flagged:
        steps.append(_step(
            f"Build an attendance buffer above 85% (now {attendance:.0f}%)",
            f"You are above the {ATTENDANCE_MINIMUM}% line but with little margin; one illness can push you under. "
            "Do not miss any class for the next four weeks and copy notes for any missed lecture the same day.",
            "attendance", "Ongoing", 30 + boost("attendance"),
        ))

    # --- backlogs ---------------------------------------------------------
    if backlogs >= 1:
        detail = (
            f"You have {backlogs} pending backlog{'s' if backlogs > 1 else ''}. Register for the next supplementary "
            f"exam, clear at most two at a time starting with the one whose exam is soonest, and block two "
            f"90-minute slots a week per backlog subject (weekends work best) using its previous-year papers."
        )
        if backlogs >= 3:
            detail += (" With three or more, check your university's year-back / carry-over limit with your "
                       "mentor this week, because it can block progression to the next year.")
        steps.append(_step(
            f"Backlog clearance plan ({backlogs} pending)", detail,
            "backlog", "This week" if backlogs >= 3 else "Weeks 1-2", (2 if backlogs >= 2 else 12) + boost("backlogs"),
        ))

    # --- internal assessment ----------------------------------------------
    if internal < 60 or "internal_score" in flagged:
        target = _next_target(internal, 60)
        steps.append(_step(
            f"Raise internal assessment marks from {internal:.0f}% to {target}%",
            "Internal marks carry the most weight in the prediction. Before the next internal test, solve the "
            "last two years' internal papers for every unit, write answers under time, and redo every wrong "
            "question within 24 hours.",
            "assessment", "Weeks 1-2", (4 if internal < 50 else 14) + boost("internal_score"),
        ))

    # --- assignments --------------------------------------------------------
    if assignment < 60 or "assignment_score" in flagged:
        target = _next_target(assignment, 75)
        steps.append(_step(
            f"Clear pending assignments (score {assignment:.0f}%, target {target}%)",
            "List every pending or late assignment today and submit them in order of deadline this week. "
            "From now on start each new assignment the day it is given and keep one day's margin before the deadline.",
            "assessment", "This week", (6 if assignment < 45 else 16) + boost("assignment_score"),
        ))

    # --- study habits -------------------------------------------------------
    if study_hours < 2.5 or "study_hours" in flagged:
        target = min(3.5, max(3.0, round(study_hours + 1.0, 1)))
        steps.append(_step(
            f"Increase self-study from {study_hours:.1f} h to {target:.1f} h a day",
            f"Add 30 minutes every three days until you reach {target:.1f} hours. Use 50-minute focused blocks "
            "with the phone in another room, and put the first block on your weakest subject.",
            "study", "Weeks 1-2", 8 + boost("study_hours"),
        ))
    elif study_hours >= 6 and internal < 60:
        steps.append(_step(
            f"Make {study_hours:.1f} study hours count",
            f"You already study {study_hours:.1f} h a day but internal marks are {internal:.0f}%. Replace half "
            "of the re-reading with closed-book recall and timed questions, and check answers against the marking scheme.",
            "study", "Weeks 1-2", 9,
        ))

    # --- foundation ---------------------------------------------------------
    if previous_marks < 55 or "previous_marks" in flagged:
        steps.append(_step(
            f"Fill prerequisite gaps (previous semester {previous_marks:.0f}%)",
            "Pick the two previous-semester topics that the current subjects build on most, revise them from "
            "your old notes or NPTEL lectures, and solve 10 basic questions on each before moving on.",
            "subject", "Weeks 1-2", 18 + boost("previous_marks"),
        ))

    # --- weak subject (always) ----------------------------------------------
    title, detail = SUBJECT_PRACTICE.get(weak_subject, SUBJECT_PRACTICE["theory"])
    steps.append(_step(title, detail, "subject", "Weeks 3-4", 15))

    # --- overall milestone (always) -----------------------------------------
    title, detail = OVERALL_MILESTONE[prediction]
    steps.append(_step(title, detail, "overall", "Weeks 3-4", 10))

    # --- learning style (filler, lowest priority) ----------------------------
    steps.append(_step(
        f"Study format you prefer ({style})",
        STYLE_ADVICE.get(style, STYLE_ADVICE["mixed"]) + " Any format works if it ends with testing yourself.",
        "style", "Ongoing", 40,
    ))
    if prediction in ("Good", "Excellent") and backlogs == 0 and attendance >= ATTENDANCE_MINIMUM:
        steps.append(_step(
            "Keep the habits that are working",
            f"Attendance {attendance:.0f}%, {study_hours:.1f} h of study a day and internals at {internal:.0f}%: "
            "keep these steady through the semester and review this plan after every internal assessment.",
            "overall", "Ongoing", 35,
        ))

    if len(steps) < 4:
        steps.append(_step(
            "Weekly self-check against these numbers",
            f"Every Sunday note your attendance (now {attendance:.0f}%), study hours (now {study_hours:.1f} h/day) "
            f"and latest internal marks (now {internal:.0f}%); if any one slips for two weeks, revisit this plan with your mentor.",
            "overall", "Ongoing", 45,
        ))

    # Keep the 7 most important, at least 4, then order as a timeline.
    steps.sort(key=lambda s: s["_priority"])
    chosen = steps[:7]
    chosen.sort(key=lambda s: (HORIZON_ORDER.index(s["horizon"]), s["_priority"]))
    return [{k: v for k, v in s.items() if k != "_priority"} for s in chosen]


def build_learning_path(prediction, reasons, student):
    """Older API: the same plan as plain strings ("<horizon>: <title>. <detail>")."""
    return [
        f"{step['horizon']}: {step['title']}. {step['detail']}"
        for step in build_learning_plan(prediction, reasons, student)
    ]
