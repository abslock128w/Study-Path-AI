FEATURE_LABELS = {
    "attendance": "Attendance",
    "previous_marks": "Previous semester marks",
    "study_hours": "Study hours",
    "assignment_score": "Assignment score",
    "internal_score": "Internal assessment",
    "backlogs": "Backlogs",
    "weak_subject": "Weak subject",
    "learning_style": "Learning style",
}


def explain_prediction(student):
    reasons = []

    attendance = float(student["attendance"])
    previous_marks = float(student["previous_marks"])
    study_hours = float(student["study_hours"])
    assignment_score = float(student["assignment_score"])
    internal_score = float(student["internal_score"])
    backlogs = int(student["backlogs"])

    if attendance < 75:
        reasons.append({
            "feature": "attendance",
            "reason": "Attendance is below the recommended 75% level.",
            "impact": "high" if attendance < 60 else "medium",
        })

    if previous_marks < 60:
        reasons.append({
            "feature": "previous_marks",
            "reason": "Previous semester marks show weak academic foundation.",
            "impact": "high" if previous_marks < 45 else "medium",
        })

    if study_hours < 2.5:
        reasons.append({
            "feature": "study_hours",
            "reason": "Daily study hours are low compared with expected preparation time.",
            "impact": "high" if study_hours < 1.5 else "medium",
        })

    if assignment_score < 60:
        reasons.append({
            "feature": "assignment_score",
            "reason": "Assignment score indicates incomplete practice or late submissions.",
            "impact": "medium",
        })

    if internal_score < 60:
        reasons.append({
            "feature": "internal_score",
            "reason": "Internal assessment marks are below target.",
            "impact": "medium",
        })

    if backlogs >= 1:
        reasons.append({
            "feature": "backlogs",
            "reason": "Backlogs increase academic risk and reduce preparation time.",
            "impact": "high" if backlogs >= 2 else "medium",
        })

    if not reasons:
        reasons.append({
            "feature": "overall",
            "reason": "Academic indicators are strong across attendance, marks, and study habits.",
            "impact": "positive",
        })

    impact_rank = {"high": 0, "medium": 1, "positive": 2}
    return sorted(reasons, key=lambda item: impact_rank.get(item["impact"], 3))[:3]
