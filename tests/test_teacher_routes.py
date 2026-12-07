from datetime import datetime, timezone

import pytest

import database
from tests.conftest import VALID_STUDENT

REASONS = [{"reason": "Attendance is low | very low"}, {"reason": "Second reason"}]


def add_predictions(app, count, prediction="Good"):
    for index in range(count):
        database.save_prediction(
            app.config["DATABASE_PATH"], VALID_STUDENT, prediction, REASONS,
            ["Step one", f"Step {index}"], risk_level="On Track", confidence=60.0 + index % 10,
            model_name="Test", class_probabilities={"Low": 0.1, "Average": 0.2, "Good": 0.6, "Excellent": 0.1},
        )


@pytest.mark.parametrize("method,url", [
    ("get", "/api/history"),
    ("get", "/api/stats"),
    ("post", "/api/batch"),
    ("get", "/history"),
    ("post", "/upload-csv"),
])
def test_teacher_routes_require_login(client, method, url):
    response = getattr(client, method)(url)
    assert response.status_code == 401
    assert response.get_json()["code"] == "auth_required"


def test_unsafe_teacher_request_requires_csrf(teacher_client):
    response = teacher_client.post("/api/batch", data={})
    assert response.status_code == 403
    assert response.get_json()["code"] == "csrf_failed"


def test_history_pagination(teacher_client, app):
    add_predictions(app, 30)
    first = teacher_client.get("/api/history?limit=10&offset=0").get_json()
    assert first["total"] == 30 and first["limit"] == 10 and first["offset"] == 0
    assert len(first["items"]) == 10
    second = teacher_client.get("/api/history?limit=10&offset=10").get_json()
    assert {item["id"] for item in first["items"]}.isdisjoint(item["id"] for item in second["items"])
    assert first["items"][0]["id"] > first["items"][-1]["id"]  # newest first

    item = first["items"][0]
    for key in [*VALID_STUDENT, "id", "created_at", "prediction", "risk_level", "confidence", "model_name"]:
        assert key in item
    assert item["reasons"] == ["Attendance is low | very low", "Second reason"]  # stored as JSON, not split
    assert item["learning_path"][0] == "Step one"
    created = datetime.fromisoformat(item["created_at"].replace("Z", "+00:00"))
    assert created.tzinfo is not None

    capped = teacher_client.get("/api/history?limit=5000").get_json()
    assert capped["limit"] == 100
    assert teacher_client.get("/api/history?limit=abc").status_code == 400
    assert teacher_client.get("/api/history").get_json()["limit"] == 25


def test_stats(teacher_client, app):
    add_predictions(app, 3, "Good")
    add_predictions(app, 2, "Low")
    body = teacher_client.get("/api/stats").get_json()
    assert body["total_predictions"] == 5
    assert body["by_class"] == {"Low": 2, "Average": 0, "Good": 3, "Excellent": 0}
    assert list(body["by_class"]) == ["Low", "Average", "Good", "Excellent"]
    assert isinstance(body["average_confidence"], float)
    assert len(body["daily"]) == 14
    today = datetime.now(timezone.utc).date().isoformat()
    assert body["daily"][-1] == {"date": today, "count": 5}


def test_stats_empty_database(teacher_client):
    body = teacher_client.get("/api/stats").get_json()
    assert body["total_predictions"] == 0
    assert body["average_confidence"] is None
