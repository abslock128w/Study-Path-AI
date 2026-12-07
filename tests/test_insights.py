"""src/insights.py: every rule checked against numbers worked out by hand."""

import pytest

import insights


def mark(code, semester, total, areas, result=None, title=None):
    return {
        "code": code, "title": title or code, "semester": semester, "areas": areas, "credits": 4,
        "cie": total / 2, "see": total / 2, "total": float(total),
        "result": result or ("pass" if total >= 40 else "fail"),
    }


# A student weak in mathematics: 40, 48 (sem 1-2), 45, 39 fail (sem 3-4).
MATH_WEAK = [
    mark("M1", 1, 40, ["mathematics"]),
    mark("M2", 2, 48, ["mathematics"]),
    mark("M3", 3, 45, ["mathematics"]),
    mark("M4", 4, 39, ["mathematics"], result="fail"),
    mark("P1", 1, 70, ["programming"]),
    mark("P2", 3, 62, ["programming"]),
    mark("D1", 4, 60, ["ai_data", "programming"]),
]


def area(rows, name):
    return next(item for item in insights.areas(rows) if item["area"] == name)


# ---------------------------------------------------------------- rounding

@pytest.mark.parametrize("value,expected", [(42.45, 42.5), (0.25, 0.3), (61.44, 61.4), (-3.45, -3.5)])
def test_round1_is_half_up(value, expected):
    assert insights.round1(value) == expected


@pytest.mark.parametrize("value,expected", [(2.5, 3), (3.5, 4), (43.49, 43), (-3.5, -4)])
def test_round0_is_half_up(value, expected):
    assert insights.round0(value) == expected


# ---------------------------------------------------------------- semesters

def test_semesters_group_and_average():
    result = insights.semesters(MATH_WEAK)
    assert [item["semester"] for item in result] == [1, 2, 3, 4]
    # sem 1: (40 + 70) / 2 = 55; sem 3: (45 + 62) / 2 = 53.5; sem 4: (39 + 60) / 2 = 49.5
    assert [item["average"] for item in result] == [55.0, 48.0, 53.5, 49.5]
    assert [subject["code"] for subject in result[0]["subjects"]] == ["M1", "P1"]


# ---------------------------------------------------------------- areas

def test_area_average_counts_two_area_subjects_in_both():
    # programming: 70, 62, 60 -> 64.0 ; ai_data: 60
    assert area(MATH_WEAK, "programming")["average"] == 64.0
    assert area(MATH_WEAK, "programming")["subjects"] == 3
    assert area(MATH_WEAK, "ai_data")["average"] == 60.0


def test_area_trend_is_least_squares_slope_per_semester():
    # mathematics per semester: (1,40) (2,48) (3,45) (4,39). mean x 2.5, mean y 43.
    # sum dx*dy = (-1.5)(-3) + (-0.5)(5) + (0.5)(2) + (1.5)(-4) = 4.5 - 2.5 + 1 - 6 = -3
    # sum dx^2 = 2.25 + 0.25 + 0.25 + 2.25 = 5  ->  slope -0.6
    math = area(MATH_WEAK, "mathematics")
    assert math["trend"] == -0.6
    assert math["average"] == 43.0  # (40 + 48 + 45 + 39) / 4
    assert math["fails"] == 1
    assert math["level"] == "weak"
    assert math["message"] == "43% across 4 subjects, one not cleared. Falling about 1 point a semester."


def test_trend_is_zero_with_one_semester():
    rows = [mark("A", 3, 70, ["theory"]), mark("B", 3, 50, ["theory"])]
    item = area(rows, "theory")
    assert item["trend"] == 0.0
    assert item["message"] == "60% across 2 subjects."


def test_contract_example_message():
    # Falling 3.5 points a semester: 50, 46.5, 43, 39.5 -> average 44.75 -> 44.8, "45%"
    rows = [mark(f"S{n}", n, value, ["mathematics"]) for n, value in ((1, 50), (2, 46.5), (3, 43), (4, 39.5))]
    rows[-1]["result"] = "fail"
    item = area(rows, "mathematics")
    assert item["trend"] == -3.5
    assert item["message"] == "45% across 4 subjects, one not cleared. Falling about 4 points a semester."


@pytest.mark.parametrize("average,fails,trend,level", [
    (49.9, 0, 0, "weak"),
    (80, 1, 0, "weak"),          # an uncleared fail makes any area weak
    (50, 0, 0, "watch"),
    (59.9, 0, 0, "watch"),
    (70, 0, -5, "watch"),        # falling 5 points a semester
    (80, 0, -5.1, "watch"),
    (75, 0, 0, "strong"),
    (74.9, 0, -4.9, "steady"),
    (60, 0, 3, "steady"),
])
def test_area_level_rules(average, fails, trend, level):
    assert insights.area_level(average, fails, trend) == level


def test_strong_area_message_and_rising_trend():
    rows = [mark("A", 1, 70, ["programming"]), mark("B", 2, 80, ["programming"]), mark("C", 3, 90, ["programming"])]
    item = area(rows, "programming")
    assert item["trend"] == 10.0 and item["level"] == "strong"
    assert item["message"] == "80% across 3 subjects. Rising about 10 points a semester. This is a strength."


def test_areas_without_marks_are_left_out_and_sorted_weakest_first():
    result = insights.areas(MATH_WEAK)
    assert [item["area"] for item in result] == ["mathematics", "ai_data", "programming"]
    assert all(item["label"] for item in result)
    assert insights.area_label("ai_data") == "AI and data"
    assert insights.area_label("language") == "Languages"


# ---------------------------------------------------------------- overall and risk

@pytest.mark.parametrize("average,backlogs,weak,risk", [
    (80, 1, 0, "high"),
    (49.9, 0, 0, "high"),
    (70, 0, 2, "high"),
    (70, 0, 1, "medium"),
    (59.9, 0, 0, "medium"),
    (60, 0, 0, "low"),
    (None, 0, 0, None),
])
def test_overall_risk_rules(average, backlogs, weak, risk):
    assert insights.overall_risk(average, backlogs, weak) == risk


def test_overall_and_backlogs():
    area_rows = insights.areas(MATH_WEAK)
    result = insights.overall(MATH_WEAK, area_rows)
    # (40 + 48 + 45 + 39 + 70 + 62 + 60) / 7 = 364 / 7 = 52.0
    assert result == {"average": 52.0, "backlogs": 1, "risk": "high", "subjects": 7, "pending": 0}
    assert insights.backlogs(MATH_WEAK) == [{"code": "M4", "title": "M4", "semester": 4}]


def test_no_marks():
    profile = insights.build_profile([], [{"code": "X", "title": "X", "semester": 6, "areas": ["theory"]}])
    assert profile["overall"] == {"average": None, "backlogs": 0, "risk": None, "subjects": 0, "pending": 0}
    assert profile["areas"] == [] and profile["forecast"] == [] and profile["semesters"] == []
    assert profile["headline"].startswith("No marks yet.")


# ---------------------------------------------------------------- forecast

def test_forecast_weights_recent_semesters_double():
    # Recent semesters = 3 and 4. Mathematics weighted: (40*1 + 48*1 + 45*2 + 39*2) / 6 = 256 / 6 = 42.667
    # ai_data weighted: 60 (sem 4). Mean of the two areas: (42.667 + 60) / 2 = 51.333
    # expected = 0.6 * 51.333 + 0.4 * 52 = 30.8 + 20.8 = 51.6 -> 52
    current = [{"code": "ML", "title": "Machine Learning", "semester": 6, "areas": ["ai_data", "mathematics"]}]
    [item] = insights.forecast(MATH_WEAK, current)
    assert item["expected"] == 52 and item["low"] == 44 and item["high"] == 60
    assert item["risk"] == "medium"
    assert item["because"] == "It leans on AI and data (your 60%) and mathematics (your 43%)."


def test_forecast_without_marks_in_its_areas_follows_overall_average():
    current = [{"code": "CC", "title": "Cloud", "semester": 6, "areas": ["systems"]},
               {"code": "NA", "title": "No area", "semester": 6, "areas": []}]
    result = insights.forecast(MATH_WEAK, current)
    assert [item["expected"] for item in result] == [52, 52]
    assert result[0]["because"] == "It leans on systems (no marks yet), so this follows your overall average of 52%."
    assert result[1]["because"].startswith("No subject area is recorded")


def test_forecast_skips_marked_subjects_sorts_worst_first_and_clamps():
    rows = [mark("M1", 1, 20, ["mathematics"], result="fail"), mark("P1", 1, 96, ["programming"])]
    current = [
        {"code": "P9", "title": "P9", "semester": 2, "areas": ["programming"]},
        {"code": "M9", "title": "M9", "semester": 2, "areas": ["mathematics"]},
        {"code": "M1", "title": "Already marked", "semester": 2, "areas": ["mathematics"]},
    ]
    result = insights.forecast(rows, current)
    # overall 58. M9: 0.6*20 + 0.4*58 = 35.2 -> 35. P9: 0.6*96 + 0.4*58 = 80.8 -> 81, high 89.
    assert [(item["code"], item["expected"], item["risk"]) for item in result] == [("M9", 35, "high"), ("P9", 81, "low")]
    assert result[1]["high"] == 89 and result[0]["low"] == 27
    rows = [mark("P1", 1, 99, ["programming"])]
    [top] = insights.forecast(rows, [{"code": "P9", "title": "P9", "semester": 2, "areas": ["programming"]}])
    assert top["expected"] == 99 and top["high"] == 100  # never above 100


# ---------------------------------------------------------------- headline

def test_headline_names_the_weakest_area_and_compares_with_the_rest():
    # mathematics 43%; everything else: (70 + 62 + 60) / 3 = 64
    text = insights.build_profile(MATH_WEAK, [])["headline"]
    assert text == "Mathematics is holding you back: 43% across 4 subjects, against 64% everywhere else."


def test_headline_with_two_weak_areas():
    rows = [mark("M1", 1, 30, ["mathematics"]), mark("P1", 1, 45, ["programming"]), mark("T1", 1, 80, ["theory"])]
    text = insights.headline(rows, insights.areas(rows))
    assert text == ("Mathematics is holding you back: 30% across 1 subject, against 63% everywhere else. "
                    "Programming needs work too.")


def test_headline_watch_and_good_cases():
    rows = [mark("M1", 1, 55, ["mathematics"]), mark("P1", 1, 70, ["programming"])]
    assert insights.headline(rows, insights.areas(rows)) == (
        "Mathematics needs watching: 55% across 1 subject. The rest is on track.")
    rows = [mark("M1", 1, 65, ["mathematics"]), mark("P1", 1, 70, ["programming"])]
    assert insights.headline(rows, insights.areas(rows)) == (
        "You are on track: 68% overall and no backlogs. Programming is your strongest area.")
    rows = [mark("M1", 1, 85, ["mathematics"]), mark("P1", 1, 90, ["programming"])]
    assert insights.headline(rows, insights.areas(rows)).startswith("Strong work: 88% overall")


def test_messages_are_never_harsh():
    texts = [insights.build_profile(MATH_WEAK, [])["headline"]]
    texts += [item["message"] for item in insights.areas(MATH_WEAK)]
    for text in texts:
        for word in ("poor", "bad", "fail ", "lazy", "stupid", "worst"):
            assert word not in text.lower()


def test_summarise_for_roster_rows():
    summary = insights.summarise(MATH_WEAK)
    assert summary["average"] == 52.0 and summary["backlogs"] == 1
    assert summary["risk"] == "high" and summary["weak_areas"] == ["mathematics"]
