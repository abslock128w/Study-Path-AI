"""Academic advisories shown next to the ML prediction.

These rules used to OVERRIDE the model (cap a prediction to Low, raise it to
Good...). Measured on the 1,000-row held-out set, the overrides changed 94
predictions and were right on only 10% of them, where the model alone was
right on 87% (accuracy 91.8% -> 84.5%). So the rules no longer change the
prediction: they become advice a teacher can act on, and the prediction,
confidence and probabilities are always the model's own.

academic_advisories() is pure (no I/O, no model), so it is easy to unit-test.
"""

PERFORMANCE_ORDER = ["Low", "Average", "Good", "Excellent"]

RISK_LEVELS = {
    "Low": "High Risk",
    "Average": "Needs Improvement",
    "Good": "On Track",
    "Excellent": "Low Risk",
}

ATTENDANCE_REQUIRED = 75  # usual university minimum for exam eligibility


def assessment_average(student):
    """Weighted average of previous marks, assignments and internals (0-100)."""
    return (
        student["previous_marks"] * 0.35
        + student["assignment_score"] * 0.25
        + student["internal_score"] * 0.40
    )


def _advisory(code, severity, message):
    return {"code": code, "severity": severity, "message": message}


def academic_advisories(student):
    """Return a list of {"code", "severity", "message"} for one normalised student.

    severity is "critical", "warning" or "info". Most urgent first.
    """
    advisories = []
    average = assessment_average(student)

    if student["backlogs"] >= 3:
        advisories.append(_advisory(
            "backlogs_critical", "critical",
            "3 or more backlogs: check year-back rules and plan clearing them first.",
        ))
    elif student["backlogs"] >= 2 and student["study_hours"] < 2:
        advisories.append(_advisory(
            "backlogs_low_study", "warning",
            "2 or more backlogs with under 2 study hours a day: set fixed weekly "
            "slots for backlog subjects before new topics.",
        ))

    if student["attendance"] < ATTENDANCE_REQUIRED:
        if student["attendance"] < 55 and average < 50:
            advisories.append(_advisory(
                "attendance_shortage", "critical",
                "Attendance below 55% and a weak assessment average: exam eligibility "
                "is at serious risk; meet the student and agree an attendance plan now.",
            ))
        else:
            advisories.append(_advisory(
                "attendance_shortage", "warning",
                "Below the 75% attendance line: exam eligibility is at risk.",
            ))

    if (
        student["attendance"] >= 90
        and average >= 85
        and student["study_hours"] >= 4
        and student["backlogs"] == 0
    ):
        advisories.append(_advisory(
            "strong_profile", "info",
            "Strong attendance, marks, study time and no backlogs: a candidate for "
            "advanced work or peer mentoring.",
        ))

    severity_rank = {"critical": 0, "warning": 1, "info": 2}
    return sorted(advisories, key=lambda item: severity_rank[item["severity"]])


def risk_level_for_prediction(prediction):
    """Map the performance category to the risk wording shown to teachers."""
    return RISK_LEVELS.get(prediction, "Low Risk")
