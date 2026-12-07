"""Insights from a student's VTU marks: weak areas, risk and a forecast.

Pure functions: no Flask, no database. They take plain lists of dicts and
return the pieces of the Profile answer (docs/classroom-api.md, section 5).
Every rule is written out here so a teacher (or an examiner) can check it
by hand; nothing is learned or hidden.

A mark, as these functions expect it:
    {"code": "BMATS101", "title": "Mathematics-I", "semester": 1,
     "areas": ["mathematics"], "credits": 4,
     "cie": 21, "see": 18, "total": 39.0, "result": "fail"}
``total`` is already a percentage (0-100) of the subject's maximum marks.
``result`` is "pass", "fail" or "pending": the CIE is in but the semester-end
exam (SEE) is still to come. A pending mark is not a backlog, but its total
(the CIE percentage, "provisional": True) does count in every average, area
and forecast: it is the earliest warning there is.

A current-semester subject (for the forecast):
    {"code": "BCS602", "title": "Machine Learning", "semester": 6,
     "areas": ["ai_data", "mathematics"], "elective": False}
"""

from decimal import ROUND_HALF_UP, Decimal

AREA_LABELS = {
    "mathematics": "Mathematics",
    "programming": "Programming",
    "ai_data": "AI and data",
    "systems": "Systems",
    "theory": "Theory",
    "electronics": "Electronics",
    "electrical": "Electrical",
    "mechanical": "Mechanical",
    "civil": "Civil",
    "science": "Science",
    "language": "Languages",
    "management": "Management",
    "project": "Projects",
}
AREAS = tuple(AREA_LABELS)

# How an area reads in the middle of a sentence ("It leans on mathematics").
_AREA_IN_SENTENCE = {
    "mathematics": "mathematics",
    "programming": "programming",
    "ai_data": "AI and data",
    "systems": "systems",
    "theory": "theory",
    "electronics": "electronics",
    "electrical": "electrical engineering",
    "mechanical": "mechanical engineering",
    "civil": "civil engineering",
    "science": "science",
    "language": "languages",
    "management": "management",
    "project": "project work",
}

# Thresholds (percent), from the contract.
WEAK_BELOW = 50
WATCH_BELOW = 60
STRONG_FROM = 75
FALLING_TREND = -5
FORECAST_AREA_WEIGHT = 0.6
FORECAST_OVERALL_WEIGHT = 0.4
FORECAST_SPREAD = 8
RECENT_SEMESTERS = 2  # the latest two semesters with marks count double

_LEVEL_ORDER = {"weak": 0, "watch": 1, "steady": 2, "strong": 3}
_NUMBER_WORDS = {1: "one", 2: "two", 3: "three", 4: "four", 5: "five"}


# --------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------

def round1(value):
    """Round half up to one decimal (Python's round() rounds 0.25 to 0.2)."""
    return float(Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def round0(value):
    """Round half up to a whole number."""
    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def mean(values):
    values = list(values)
    return sum(values) / len(values) if values else None


def area_label(area):
    return AREA_LABELS.get(area, area)


def area_in_sentence(area):
    return _AREA_IN_SENTENCE.get(area, area)


def _count_word(number):
    return _NUMBER_WORDS.get(number, str(number))


def _plural(number, word):
    return f"{number} {word}" if number == 1 else f"{number} {word}s"


def _slope(points):
    """Least-squares slope of (x, y) points; 0 with fewer than two x values."""
    if len({x for x, _ in points}) < 2:
        return 0.0
    mean_x = mean(x for x, _ in points)
    mean_y = mean(y for _, y in points)
    numerator = sum((x - mean_x) * (y - mean_y) for x, y in points)
    denominator = sum((x - mean_x) ** 2 for x, _ in points)
    return numerator / denominator


def _failed(mark):
    return mark.get("result") == "fail"


def _pending(mark):
    return mark.get("result") == "pending"


def _waiting_text(count):
    """'1 subject still waiting for the semester-end exam' (count > 0)."""
    return f"{_plural(count, 'subject')} still waiting for the semester-end exam"


# --------------------------------------------------------------------------
# Semesters
# --------------------------------------------------------------------------

def semesters(marks):
    """Marks grouped by semester, each with its average, oldest first."""
    by_semester = {}
    for mark in marks:
        by_semester.setdefault(int(mark["semester"]), []).append(mark)
    result = []
    for semester in sorted(by_semester):
        rows = sorted(by_semester[semester], key=lambda mark: mark["code"])
        result.append({
            "semester": semester,
            "average": round1(mean(mark["total"] for mark in rows)),
            "subjects": [
                {
                    "code": mark["code"],
                    "title": mark.get("title") or mark["code"],
                    "areas": list(mark.get("areas") or []),
                    "credits": mark.get("credits"),
                    "cie": mark["cie"],
                    "see": mark.get("see"),
                    "total": mark["total"],
                    "result": mark["result"],
                    "provisional": bool(mark.get("provisional")),
                }
                for mark in rows
            ],
        })
    return result


# --------------------------------------------------------------------------
# Areas
# --------------------------------------------------------------------------

def area_level(average, fails, trend):
    """weak / watch / strong / steady, checked in that order."""
    if average < WEAK_BELOW or fails > 0:
        return "weak"
    if average < WATCH_BELOW or trend <= FALLING_TREND:
        return "watch"
    if average >= STRONG_FROM:
        return "strong"
    return "steady"


def area_message(average, subjects, fails, trend, semester_count, level, pending=0):
    """One plain sentence or two, e.g.
    "43% across 4 subjects, one not cleared. Falling about 4 points a semester."
    Pending subjects are named as such, so the sentence never implies a result
    that has not happened yet.
    """
    message = f"{round0(average)}% across {_plural(subjects, 'subject')}"
    if fails:
        message += f", {_count_word(fails)} not cleared"
    if pending:
        message += f", {_count_word(pending)} still waiting for the semester-end exam"
    message += "."
    if semester_count >= 2:
        points = round0(abs(trend))
        if trend <= -0.5:
            message += f" Falling about {_plural(max(points, 1), 'point')} a semester."
        elif trend >= 0.5:
            message += f" Rising about {_plural(max(points, 1), 'point')} a semester."
        else:
            message += " Holding steady."
    if level == "strong":
        message += " This is a strength."
    return message


def areas(marks):
    """One entry per area that has marks, weakest average first.

    A subject with two areas counts in both. The trend is the least-squares
    slope of the area's per-semester averages (points per semester).
    """
    per_area = {}
    for mark in marks:
        for area in mark.get("areas") or []:
            per_area.setdefault(area, []).append(mark)

    result = []
    for area, rows in per_area.items():
        # Rounded first, so the level, the message and the number shown agree.
        average = round1(mean(mark["total"] for mark in rows))
        fails = sum(1 for mark in rows if _failed(mark))
        pending = sum(1 for mark in rows if _pending(mark))
        by_semester = {}
        for mark in rows:
            by_semester.setdefault(int(mark["semester"]), []).append(mark["total"])
        semester_count = len(by_semester)
        trend = _slope([(semester, mean(totals)) for semester, totals in by_semester.items()])
        trend = round1(trend) if semester_count >= 2 else 0.0
        level = area_level(average, fails, trend)
        result.append({
            "area": area,
            "label": area_label(area),
            "average": average,
            "subjects": len(rows),
            "fails": fails,
            "trend": trend,
            "level": level,
            "message": area_message(average, len(rows), fails, trend, semester_count, level, pending),
        })
    result.sort(key=lambda item: (item["average"], item["area"]))
    return result


def weak_areas(area_rows):
    return [item["area"] for item in area_rows if item["level"] == "weak"]


# --------------------------------------------------------------------------
# Overall, backlogs
# --------------------------------------------------------------------------

def backlogs(marks):
    """Subjects not cleared (a later pass replaces the mark, so a fail is open).

    A pending mark (SEE still to come) is not a backlog."""
    return [
        {"code": mark["code"], "title": mark.get("title") or mark["code"], "semester": int(mark["semester"])}
        for mark in sorted(marks, key=lambda mark: (int(mark["semester"]), mark["code"]))
        if _failed(mark)
    ]


def overall_risk(average, backlog_count, weak_count):
    if average is None:
        return None
    if backlog_count > 0 or average < WEAK_BELOW or weak_count >= 2:
        return "high"
    if weak_count == 1 or average < WATCH_BELOW:
        return "medium"
    return "low"


def overall(marks, area_rows):
    average = mean(mark["total"] for mark in marks)
    backlog_count = sum(1 for mark in marks if _failed(mark))
    return {
        "average": round1(average) if average is not None else None,
        "backlogs": backlog_count,
        "risk": overall_risk(average, backlog_count, len(weak_areas(area_rows))),
        "subjects": len(marks),
        "pending": sum(1 for mark in marks if _pending(mark)),
    }


# --------------------------------------------------------------------------
# Forecast
# --------------------------------------------------------------------------

def _recent_semesters(marks):
    return set(sorted({int(mark["semester"]) for mark in marks})[-RECENT_SEMESTERS:])


def weighted_area_average(marks, area, recent):
    """Mean of the area's totals, marks from recent semesters counted twice."""
    weighted, weights = 0.0, 0
    for mark in marks:
        if area in (mark.get("areas") or []):
            weight = 2 if int(mark["semester"]) in recent else 1
            weighted += weight * mark["total"]
            weights += weight
    return weighted / weights if weights else None


def forecast_risk(expected):
    if expected < WEAK_BELOW:
        return "high"
    if expected < WATCH_BELOW:
        return "medium"
    return "low"


def _because(subject_areas, area_averages, overall_average):
    if not subject_areas:
        return (f"No subject area is recorded for it, so this follows your overall average "
                f"of {round0(overall_average)}%.")
    parts = []
    for area in subject_areas:
        name = area_in_sentence(area)
        if area in area_averages:
            parts.append(f"{name} (your {round0(area_averages[area])}%)")
        else:
            parts.append(f"{name} (no marks yet)")
    joined = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]
    if not any(area in area_averages for area in subject_areas):
        return f"It leans on {joined}, so this follows your overall average of {round0(overall_average)}%."
    return f"It leans on {joined}."


def forecast(marks, current_subjects, area_rows=None):
    """Expected result for each current-semester subject without a mark.

    expected = 0.6 x (mean over the subject's areas of the student's
    recency-weighted area average) + 0.4 x overall average; when none of
    its areas has marks, expected = overall average. low/high = expected
    -/+ 8 (kept within 0-100). Worst first. An estimate, not a prediction
    of the exam.
    """
    if not marks:
        return []
    area_rows = area_rows if area_rows is not None else areas(marks)
    overall_average = mean(mark["total"] for mark in marks)
    area_averages = {item["area"]: item["average"] for item in area_rows}
    recent = _recent_semesters(marks)
    marked_codes = {mark["code"] for mark in marks}

    result = []
    for subject in current_subjects:
        if subject["code"] in marked_codes:
            continue
        subject_areas = list(subject.get("areas") or [])
        weighted = [weighted_area_average(marks, area, recent) for area in subject_areas]
        weighted = [value for value in weighted if value is not None]
        if weighted:
            raw = FORECAST_AREA_WEIGHT * mean(weighted) + FORECAST_OVERALL_WEIGHT * overall_average
        else:
            raw = overall_average
        expected = round0(raw)
        result.append({
            "code": subject["code"],
            "title": subject.get("title") or subject["code"],
            "semester": subject.get("semester"),
            "areas": subject_areas,
            "elective": bool(subject.get("elective")),
            "expected": expected,
            "low": max(0, expected - FORECAST_SPREAD),
            "high": min(100, expected + FORECAST_SPREAD),
            "risk": forecast_risk(expected),
            "because": _because(subject_areas, area_averages, overall_average),
        })
    result.sort(key=lambda item: (item["expected"], item["code"]))
    return result


# --------------------------------------------------------------------------
# Headline
# --------------------------------------------------------------------------

def headline(marks, area_rows):
    """One kind, direct sentence for the top of the student's page."""
    if not marks:
        return "No marks yet. Once your class teacher uploads them, you will see here where you stand."

    weak = [item for item in area_rows if item["level"] == "weak"]
    if weak:
        worst = min(weak, key=lambda item: (item["average"], -item["subjects"], item["area"]))
        others = [mark["total"] for mark in marks if worst["area"] not in (mark.get("areas") or [])]
        text = (f"{worst['label']} is holding you back: {round0(worst['average'])}% across "
                f"{_plural(worst['subjects'], 'subject')}")
        if others:
            text += f", against {round0(mean(others))}% everywhere else"
        text += "."
        rest = [item for item in weak if item is not worst]
        if len(rest) == 1:
            text += f" {rest[0]['label']} needs work too."
        elif rest:
            text += f" {len(rest)} other areas need work too."
        return text

    watch = [item for item in area_rows if item["level"] == "watch"]
    if watch:
        first = min(watch, key=lambda item: (item["average"], item["area"]))
        return (f"{first['label']} needs watching: {round0(first['average'])}% across "
                f"{_plural(first['subjects'], 'subject')}. The rest is on track.")

    average = mean(mark["total"] for mark in marks)
    waiting = sum(1 for mark in marks if _pending(mark))
    if average >= STRONG_FROM:
        if waiting:
            # Not "nothing pending": some results are not in yet.
            return (f"Strong work so far: {round0(average)}% overall, with {_waiting_text(waiting)}. "
                    "Keep the rhythm going.")
        return f"Strong work: {round0(average)}% overall and nothing pending. Keep the rhythm going."
    text = f"You are on track: {round0(average)}% overall and no backlogs"
    if waiting:
        text = f"You are on track so far: {round0(average)}% overall and no backlogs, with {_waiting_text(waiting)}"
    text += "."
    if area_rows:
        best = max(area_rows, key=lambda item: (item["average"], item["area"]))
        text += f" {best['label']} is your strongest area."
    return text


# --------------------------------------------------------------------------
# Entry points
# --------------------------------------------------------------------------

def build_profile(marks, current_subjects):
    """headline, overall, semesters, areas, backlogs and forecast in one go."""
    area_rows = areas(marks)
    return {
        "headline": headline(marks, area_rows),
        "overall": overall(marks, area_rows),
        "semesters": semesters(marks),
        "areas": area_rows,
        "backlogs": backlogs(marks),
        "forecast": forecast(marks, current_subjects, area_rows),
    }


def summarise(marks):
    """The short version used for roster rows and classroom summaries."""
    area_rows = areas(marks)
    summary = overall(marks, area_rows)
    return {
        "average": summary["average"],
        "backlogs": summary["backlogs"],
        "risk": summary["risk"],
        "weak_areas": weak_areas(area_rows),
        "areas": area_rows,
    }
