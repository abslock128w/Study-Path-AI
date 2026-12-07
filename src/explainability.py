FEATURE_LABELS = {
    "attendance": "Attendance",
    "previous_marks": "Previous semester marks",
    "study_hours": "Study hours",
    "assignment_score": "Assignment score",
    "internal_score": "Internal assessment",
    "backlogs": "Backlogs",
    "weak_subject": "Weak subject",
    "learning_style": "Learning style",
    "overall": "Overall profile",
}


def add_reason(reasons, feature, reason, impact, recommendation):
    reasons.append({
        "feature": feature,
        "label": FEATURE_LABELS.get(feature, feature.replace("_", " ").title()),
        "reason": reason,
        "impact": impact,
        "recommendation": recommendation,
    })


def explain_prediction(student):
    reasons = []

    attendance = float(student["attendance"])
    previous_marks = float(student["previous_marks"])
    study_hours = float(student["study_hours"])
    assignment_score = float(student["assignment_score"])
    internal_score = float(student["internal_score"])
    backlogs = int(student["backlogs"])

    assessment_average = previous_marks * 0.35 + assignment_score * 0.25 + internal_score * 0.40

    if attendance < 75:
        add_reason(
            reasons,
            "attendance",
            "Attendance is below the recommended 75% level.",
            "high" if attendance < 60 else "medium",
            "Attend upcoming classes, collect missed notes, and close attendance gaps before assessments.",
        )
    elif attendance >= 90:
        add_reason(
            reasons,
            "attendance",
            "Attendance is strong and supports consistent concept exposure.",
            "positive",
            "Keep the same routine and use class notes as the first revision source.",
        )

    if previous_marks < 60:
        add_reason(
            reasons,
            "previous_marks",
            "Previous semester marks show a weak academic foundation.",
            "high" if previous_marks < 45 else "medium",
            "Revise prerequisite topics before starting advanced units.",
        )
    elif previous_marks >= 82:
        add_reason(
            reasons,
            "previous_marks",
            "Previous marks show a strong academic base.",
            "positive",
            "Move into higher-order questions and previous-year papers.",
        )

    if study_hours < 2.5:
        add_reason(
            reasons,
            "study_hours",
            "Daily study hours are low compared with expected preparation time.",
            "high" if study_hours < 1.5 else "medium",
            "Increase focused study time in 30-minute steps until reaching 3 hours per day.",
        )
    elif study_hours >= 5:
        add_reason(
            reasons,
            "study_hours",
            "Study hours are strong enough for advanced practice.",
            "positive",
            "Protect the routine and use part of the time for timed tests.",
        )

    if assignment_score < 60:
        add_reason(
            reasons,
            "assignment_score",
            "Assignment score indicates incomplete practice or late submissions.",
            "medium",
            "Finish pending assignments early and review mistakes with solved examples.",
        )

    if internal_score < 60:
        add_reason(
            reasons,
            "internal_score",
            "Internal assessment marks are below target.",
            "medium",
            "Attempt unit-wise tests and correct errors within 24 hours.",
        )

    if assessment_average < 50:
        add_reason(
            reasons,
            "overall",
            "Combined assessment average is in a high-risk range.",
            "high",
            "Use a recovery timetable before attempting full syllabus revision.",
        )

    if backlogs >= 1:
        add_reason(
            reasons,
            "backlogs",
            "Backlogs increase academic risk and reduce preparation time.",
            "high" if backlogs >= 2 else "medium",
            "Reserve fixed weekly slots for backlog recovery and mentor review.",
        )

    if not reasons:
        add_reason(
            reasons,
            "overall",
            "Academic indicators are strong across attendance, marks, and study habits.",
            "positive",
            "Focus on consistency, mock tests, and advanced question practice.",
        )

    impact_rank = {"high": 0, "medium": 1, "positive": 2}
    return sorted(reasons, key=lambda item: impact_rank.get(item["impact"], 3))[:4]
