import pytest

from guardrails import academic_advisories, risk_level_for_prediction

BASE = {
    "attendance": 80,
    "previous_marks": 70,
    "study_hours": 3,
    "assignment_score": 70,
    "internal_score": 70,
    "backlogs": 0,
}


def student(**changes):
    return {**BASE, **changes}


def codes(advisories):
    return [(item["code"], item["severity"]) for item in advisories]


def test_no_advisory_for_ordinary_profile():
    assert academic_advisories(student()) == []


def test_advisory_shape():
    advisory = academic_advisories(student(backlogs=3))[0]
    assert set(advisory) == {"code", "severity", "message"}
    assert advisory["message"] == "3 or more backlogs: check year-back rules and plan clearing them first."


def test_three_backlogs_is_critical():
    assert codes(academic_advisories(student(backlogs=3))) == [("backlogs_critical", "critical")]


def test_two_backlogs_with_low_study_is_warning():
    assert codes(academic_advisories(student(backlogs=2, study_hours=1.5))) == [("backlogs_low_study", "warning")]


def test_two_backlogs_with_enough_study_has_no_advisory():
    assert academic_advisories(student(backlogs=2, study_hours=2)) == []


def test_three_backlogs_does_not_also_trigger_low_study():
    assert codes(academic_advisories(student(backlogs=4, study_hours=1))) == [("backlogs_critical", "critical")]


@pytest.mark.parametrize("attendance,expected", [(75, []), (74.9, [("attendance_shortage", "warning")])])
def test_attendance_line_is_75_percent(attendance, expected):
    assert codes(academic_advisories(student(attendance=attendance))) == expected


def test_attendance_warning_message():
    message = academic_advisories(student(attendance=70))[0]["message"]
    assert message == "Below the 75% attendance line: exam eligibility is at risk."


def test_low_attendance_with_weak_marks_is_critical():
    weak = student(attendance=50, previous_marks=40, assignment_score=40, internal_score=40)
    assert codes(academic_advisories(weak)) == [("attendance_shortage", "critical")]


def test_low_attendance_with_good_marks_is_only_a_warning():
    assert codes(academic_advisories(student(attendance=50))) == [("attendance_shortage", "warning")]


def test_strong_profile_is_info():
    strong = student(attendance=95, previous_marks=90, assignment_score=90, internal_score=90, study_hours=5)
    assert codes(academic_advisories(strong)) == [("strong_profile", "info")]


def test_most_urgent_first():
    both = student(backlogs=2, study_hours=1, attendance=60)
    assert codes(academic_advisories(both)) == [("backlogs_low_study", "warning"), ("attendance_shortage", "warning")]
    worst = student(backlogs=4, attendance=40, previous_marks=30, assignment_score=30, internal_score=30)
    assert [severity for _, severity in codes(academic_advisories(worst))] == ["critical", "critical"]


def test_function_is_pure():
    record = student(backlogs=3)
    copy = dict(record)
    academic_advisories(record)
    assert record == copy


@pytest.mark.parametrize("label,risk", [
    ("Low", "High Risk"),
    ("Average", "Needs Improvement"),
    ("Good", "On Track"),
    ("Excellent", "Low Risk"),
])
def test_risk_levels(label, risk):
    assert risk_level_for_prediction(label) == risk
