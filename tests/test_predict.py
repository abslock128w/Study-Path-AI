import json

import pytest

import database
from tests.conftest import CLASSES, VALID_STUDENT


def post_json(client, url, payload):
    return client.post(url, data=json.dumps(payload), content_type="application/json")


# ---------------------------------------------------------------- happy paths

def test_predict_happy_path(client, app):
    response = post_json(client, "/api/predict", VALID_STUDENT)
    assert response.status_code == 200
    body = response.get_json()
    expected_keys = [
        "prediction_id", "prediction", "model_prediction", "risk_level", "confidence",
        "class_probabilities", "reasons", "contributions", "learning_path", "learning_plan",
        "prediction_adjustments", "advisories", "model_name", "model_version",
    ]
    assert set(expected_keys) <= set(body)
    assert body["prediction"] in CLASSES
    assert 0 <= body["confidence"] <= 100
    assert list(body["class_probabilities"]) == CLASSES  # all four, in order
    assert abs(sum(body["class_probabilities"].values()) - 1) < 0.01
    assert isinstance(body["reasons"], list) and body["reasons"]
    assert all(isinstance(step, str) for step in body["learning_path"])
    assert isinstance(body["contributions"], list)
    assert isinstance(body["learning_plan"], list)
    assert body["model_name"] == "Test Logistic Regression"
    # raw JSON key order is preserved too
    raw = response.get_data(as_text=True)
    raw = raw[raw.index('"class_probabilities"'):]
    assert raw.index('"Low"') < raw.index('"Average"') < raw.index('"Good"') < raw.index('"Excellent"')

    items, total = database.list_predictions(app.config["DATABASE_PATH"])
    assert total == 1 and items[0]["id"] == body["prediction_id"]


def test_legacy_predict_alias(client):
    assert post_json(client, "/predict", VALID_STUDENT).status_code == 200


def test_unknown_keys_are_ignored(client):
    response = post_json(client, "/api/predict", {**VALID_STUDENT, "is_admin": True, "extra": [1, 2]})
    assert response.status_code == 200


def test_rules_are_advisories_not_overrides(client):
    # A strong profile with 4 backlogs: the old rules would have forced "Low".
    strong = {**VALID_STUDENT, "attendance": 98, "previous_marks": 95, "assignment_score": 95,
              "internal_score": 95, "study_hours": 7, "backlogs": 4}
    body = post_json(client, "/api/predict", strong).get_json()
    assert body["prediction"] == body["model_prediction"]
    assert body["prediction"] != "Low"  # the model's answer is kept
    assert body["prediction_adjustments"] == []
    assert body["confidence"] == round(body["class_probabilities"][body["prediction"]] * 100, 2)
    assert body["confidence"] == round(max(body["class_probabilities"].values()) * 100, 2)
    assert [a["code"] for a in body["advisories"]] == ["backlogs_critical"]
    assert body["advisories"][0]["severity"] == "critical"
    risk = {"Low": "High Risk", "Average": "Needs Improvement", "Good": "On Track", "Excellent": "Low Risk"}
    assert body["risk_level"] == risk[body["prediction"]]


def test_simulate_happy_path_and_no_history(client, app):
    response = post_json(client, "/api/simulate", {**VALID_STUDENT, "attendance": 60})
    assert response.status_code == 200
    body = response.get_json()
    assert set(body["baseline"]) == {"prediction", "risk_level", "confidence", "class_probabilities", "advisories"}
    assert [a["code"] for a in body["baseline"]["advisories"]] == ["attendance_shortage"]
    # Attendance Recovery lifts attendance to 85, so the shortage advisory disappears.
    assert body["scenarios"][0]["advisories"] == []
    assert [s["name"] for s in body["scenarios"]] == [
        "Attendance Recovery", "Study Habit Upgrade", "Assessment Push", "Full Recovery Plan",
    ]
    assert body["scenarios"][0]["changes"] == {"attendance": 85}
    for scenario in body["scenarios"]:
        assert list(scenario["class_probabilities"]) == CLASSES
    assert database.list_predictions(app.config["DATABASE_PATH"])[1] == 0


def test_contribution_errors_fall_back_to_empty_list(client, monkeypatch):
    import explainability

    def broken(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(explainability, "feature_contributions", broken, raising=False)
    response = post_json(client, "/api/predict", VALID_STUDENT)
    assert response.status_code == 200
    assert response.get_json()["contributions"] == []


def test_learning_plan_used_when_available(client, monkeypatch):
    import learning_path

    plan = [{"title": "Week 1", "detail": "Revise", "category": "study", "horizon": "week"}]
    monkeypatch.setattr(learning_path, "build_learning_plan", lambda *a: plan, raising=False)
    assert post_json(client, "/api/predict", VALID_STUDENT).get_json()["learning_plan"] == plan


# ---------------------------------------------------------------- validation

def test_missing_fields_reported_per_field(client):
    response = post_json(client, "/api/predict", {"attendance": 80})
    assert response.status_code == 400
    body = response.get_json()
    assert body["code"] == "validation_error"
    assert set(body["fields"]) == set(VALID_STUDENT) - {"attendance"}


@pytest.mark.parametrize("field,value", [
    ("attendance", True),
    ("attendance", 101),
    ("attendance", -1),
    ("attendance", "nan"),
    ("attendance", "Infinity"),
    ("attendance", "abc"),
    ("attendance", [80]),
    ("attendance", {"v": 80}),
    ("previous_marks", 10**30),
    ("study_hours", 13),
    ("backlogs", 1.5),
    ("backlogs", False),
    ("weak_subject", "astrology"),
    ("weak_subject", 5),
    ("learning_style", "x" * 500),
])
def test_bad_values_rejected_with_field_message(client, field, value):
    response = post_json(client, "/api/predict", {**VALID_STUDENT, field: value})
    assert response.status_code == 400
    body = response.get_json()
    assert body["code"] == "validation_error"
    assert field in body["fields"]
    assert list(body["fields"]) == [field]


@pytest.mark.parametrize("raw", ["NaN", "Infinity", "-Infinity"])
def test_json_nan_and_infinity_literals_rejected(client, raw):
    body = '{"attendance": %s, "previous_marks": 70, "study_hours": 3, "assignment_score": 70,' \
           ' "internal_score": 70, "backlogs": 0, "weak_subject": "theory", "learning_style": "mixed"}' % raw
    response = client.post("/api/predict", data=body, content_type="application/json")
    assert response.status_code == 400
    assert response.get_json()["code"] == "invalid_json"


@pytest.mark.parametrize("payload", ["[1, 2]", '"text"', "42", "null", "{broken"])
def test_body_must_be_a_json_object(client, payload):
    response = client.post("/api/predict", data=payload, content_type="application/json")
    assert response.status_code == 400
    assert response.get_json()["code"] == "invalid_json"


def test_wrong_content_type_is_415(client):
    response = client.post("/api/predict", data="attendance=80", content_type="application/x-www-form-urlencoded")
    assert response.status_code == 415
    assert response.get_json()["code"] == "unsupported_media_type"


def test_large_json_body_is_413(client):
    response = post_json(client, "/api/predict", {**VALID_STUDENT, "padding": "x" * 20000})
    assert response.status_code == 413
    assert response.get_json()["code"] == "payload_too_large"


def test_model_unavailable_returns_503(make_app, tmp_path):
    app = make_app(MODEL_PATH=str(tmp_path / "missing.pkl"))
    client = app.test_client()
    assert client.get("/api/health").get_json()["model_loaded"] is False
    response = post_json(client, "/api/predict", VALID_STUDENT)
    assert response.status_code == 503
    assert response.get_json()["code"] == "model_unavailable"


def test_health_and_model_info(client):
    health = client.get("/api/health").get_json()
    assert health == {
        "status": "ok", "model_loaded": True,
        "model_name": "Test Logistic Regression", "model_version": "test-1",
    }
    info = client.get("/api/model").get_json()
    assert info["classes"] == CLASSES
    assert info["metrics"] == {"best_model": "Test Logistic Regression"}
    assert "attendance" in info["feature_columns"]
    assert client.get("/model-info").status_code == 200
    assert client.get("/health").status_code == 200


class CallCounter:
    def __init__(self, result):
        self.calls = 0
        self.result = result

    def __call__(self, *args, **kwargs):
        self.calls += 1
        return self.result


def spy_explanations(monkeypatch):
    import explainability

    spies = {
        "explain_prediction": CallCounter([{"feature": "overall", "reason": "model reason", "impact": "medium"}]),
        "feature_contributions": CallCounter([]),
        "quick_reasons": CallCounter([{"feature": "overall", "reason": "quick reason", "impact": "medium"}]),
    }
    for name, spy in spies.items():
        monkeypatch.setattr(explainability, name, spy, raising=False)
    return spies


def test_predict_uses_model_explanations(client, monkeypatch):
    spies = spy_explanations(monkeypatch)
    body = post_json(client, "/api/predict", VALID_STUDENT).get_json()
    assert body["reasons"][0]["reason"] == "model reason"
    assert spies["explain_prediction"].calls == 1
    assert spies["feature_contributions"].calls == 1
    assert spies["quick_reasons"].calls == 0


def test_simulate_computes_no_explanations(client, monkeypatch):
    spies = spy_explanations(monkeypatch)
    assert post_json(client, "/api/simulate", VALID_STUDENT).status_code == 200
    assert all(spy.calls == 0 for spy in spies.values())


def test_batch_uses_quick_reasons_only(teacher_client, monkeypatch):
    import io

    spies = spy_explanations(monkeypatch)
    header = "attendance,previous_marks,study_hours,assignment_score,internal_score,backlogs,weak_subject,learning_style"
    rows = "\n".join(["85,78,4,80,76,0,maths,visual"] * 5)
    response = teacher_client.post(
        "/api/batch",
        data={"file": (io.BytesIO(f"{header}\n{rows}\n".encode()), "a.csv")},
        content_type="multipart/form-data",
        headers={"X-CSRF-Token": teacher_client.csrf},
    )
    assert response.status_code == 200
    assert response.get_json()["results"][0]["top_reasons"] == ["quick reason"]
    assert spies["quick_reasons"].calls == 5
    assert spies["explain_prediction"].calls == 0
    assert spies["feature_contributions"].calls == 0


def test_batch_falls_back_to_explain_prediction_without_quick_reasons(app, monkeypatch):
    import explainability

    spies = spy_explanations(monkeypatch)
    monkeypatch.delattr(explainability, "quick_reasons")
    service = app.extensions["model_service"]
    from model_features import normalize_student_record
    result = service.predict_students([normalize_student_record(VALID_STUDENT)], reasons="quick")[0]
    assert result["reasons"][0]["reason"] == "model reason"
    assert spies["explain_prediction"].calls == 1


# ---------------------------------------------------------------- history storage

def test_predict_reports_saved(client):
    body = post_json(client, "/api/predict", VALID_STUDENT).get_json()
    assert body["saved"] is True and isinstance(body["prediction_id"], int)


def test_history_save_failure_still_returns_the_prediction(client, monkeypatch, caplog):
    import sqlite3

    def broken_save(*args, **kwargs):
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(database, "save_prediction", broken_save)
    response = post_json(client, "/api/predict", VALID_STUDENT)
    assert response.status_code == 200
    body = response.get_json()
    assert body["saved"] is False and body["prediction_id"] is None
    assert body["prediction"] in CLASSES
    assert "Could not save the prediction" in caplog.text


def test_history_is_capped_by_config(make_app):
    app = make_app(HISTORY_MAX_ROWS=3)
    client = app.test_client()
    ids = [post_json(client, "/api/predict", VALID_STUDENT).get_json()["prediction_id"] for _ in range(5)]
    items, total = database.list_predictions(app.config["DATABASE_PATH"])
    assert total == 3
    assert [item["id"] for item in items] == ids[:1:-1]


def test_history_max_rows_from_environment(monkeypatch):
    from backend.config import build_config

    monkeypatch.setenv("STUDYPATH_HISTORY_MAX_ROWS", "42")
    assert build_config()["HISTORY_MAX_ROWS"] == 42
    monkeypatch.delenv("STUDYPATH_HISTORY_MAX_ROWS")
    assert build_config()["HISTORY_MAX_ROWS"] == 5000


# ---------------------------------------------------------------- number syntax

@pytest.mark.parametrize("value", ["８０", "٨٠", "1_0", "0x10", "1e", ".", "+", "80 %", " 80", "inf", "nan"])
def test_only_plain_ascii_numbers_accepted_as_text(client, value):
    response = post_json(client, "/api/predict", {**VALID_STUDENT, "attendance": value})
    assert response.status_code == 400
    assert response.get_json()["fields"] == {"attendance": "attendance must be a number."}


@pytest.mark.parametrize("value", ["80", " 80 ", "\t80.5\n", "+80", "8e1", ".8e2", "80."])
def test_plain_ascii_number_text_accepted(client, value):
    assert post_json(client, "/api/predict", {**VALID_STUDENT, "attendance": value}).status_code == 200


def test_model_info_hides_library_versions(make_app, model_dir, tmp_path):
    import json as json_module

    metrics = tmp_path / "metrics.json"
    metrics.write_text(json_module.dumps({"best_model": "X", "library_versions": {"numpy": "2.5.5"}}))
    client = make_app(METRICS_PATH=str(metrics)).test_client()
    info = client.get("/api/model").get_json()
    assert info["metrics"] == {"best_model": "X"}
