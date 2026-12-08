"""Public API: no login needed.

CSRF note: /api/predict and /api/simulate are intentionally NOT CSRF-protected.
They do not use the session or cookies for anything, so a forged cross-site
request gains nothing it could not get by calling the API directly. Instead
they require a JSON content type (a plain HTML form cannot send one without a
CORS preflight, which we refuse) and are rate limited per client address.
"""

import logging
import time

from flask import Blueprint, current_app, jsonify

import database
from backend.errors import ApiError
from backend.extensions import config_limit, db, limiter
from backend.model_service import ModelUnavailableError
from backend.validation import read_json_object, validate_student

bp = Blueprint("public", __name__)
logger = logging.getLogger("studypath.public")

# Entries of model_metrics.json that are not published by /api/model
# (exact library versions only help an attacker pick exploits).
PRIVATE_METRIC_KEYS = ("library_versions",)


def model_service():
    return current_app.extensions["model_service"]


def require_model():
    service = model_service()
    if not service.loaded:
        raise ApiError(503, "model_unavailable", "The prediction model is not available right now.")
    return service


@bp.get("/api/health")
@bp.get("/health")  # legacy alias
def health():
    service = model_service()
    return jsonify({
        "status": "ok",
        "model_loaded": service.loaded,
        "model_name": service.model_name,
        "model_version": service.version,
    })


@bp.get("/api/model")
@bp.get("/model-info")  # legacy alias
def model_info():
    service = model_service()
    return jsonify({
        "model_name": service.model_name,
        "model_version": service.version,
        "classes": service.classes,
        "feature_columns": service.feature_columns,
        "metrics": {key: value for key, value in service.metrics.items() if key not in PRIVATE_METRIC_KEYS},
    })


@bp.post("/api/predict")
@bp.post("/predict")  # legacy alias
@limiter.limit(config_limit("RATE_LIMIT_PREDICT"))
def predict():
    student = validate_student(read_json_object())
    service = require_model()
    started = time.perf_counter()
    try:
        result = service.predict_one(student)
    except ModelUnavailableError:
        raise ApiError(503, "model_unavailable", "The prediction model is not available right now.") from None
    model_ms = (time.perf_counter() - started) * 1000

    # Saving to the teacher's history is a side effect: if it fails, the
    # student still gets the prediction we already computed ("saved": false).
    try:
        prediction_id = database.save_prediction(
            db(),
            student,
            result["prediction"],
            result["reasons"],
            result["learning_path"],
            risk_level=result["risk_level"],
            confidence=result["confidence"],
            model_name=service.model_name,
            class_probabilities=result["class_probabilities"],
            max_rows=current_app.config["HISTORY_MAX_ROWS"],
        )
    except Exception:
        logger.exception("Could not save the prediction to history")
        prediction_id = None

    response = jsonify({
        "prediction_id": prediction_id,
        "saved": prediction_id is not None,
        "prediction": result["prediction"],
        "model_prediction": result["model_prediction"],
        "risk_level": result["risk_level"],
        "confidence": result["confidence"],
        "class_probabilities": result["class_probabilities"],
        "reasons": result["reasons"],
        "contributions": result["contributions"],
        "learning_path": result["learning_path"],
        "learning_plan": result["learning_plan"],
        "prediction_adjustments": result["prediction_adjustments"],
        "advisories": result["advisories"],
        "model_name": service.model_name,
        "model_version": service.version,
    })
    # How long the model and its explanation took, visible in the browser's network panel.
    response.headers["Server-Timing"] = f"model;dur={model_ms:.1f}"
    return response


def improvement_scenarios(student):
    """The four 'what if' plans shown to the student (same as the first version)."""
    better_attendance = max(student["attendance"], 85)
    better_study = max(student["study_hours"], 4)
    better_assignment = min(student["assignment_score"] + 12, 100)
    better_internal = min(student["internal_score"] + 12, 100)
    return [
        {
            "name": "Attendance Recovery",
            "description": "Raise attendance to at least 85% while keeping other signals the same.",
            "changes": {"attendance": better_attendance},
        },
        {
            "name": "Study Habit Upgrade",
            "description": "Move daily study time to at least 4 focused hours.",
            "changes": {"study_hours": better_study},
        },
        {
            "name": "Assessment Push",
            "description": "Improve assignment and internal scores by 12 points, capped at 100.",
            "changes": {"assignment_score": better_assignment, "internal_score": better_internal},
        },
        {
            "name": "Full Recovery Plan",
            "description": "Combine attendance, study-time, and assessment improvements.",
            "changes": {
                "attendance": better_attendance,
                "study_hours": better_study,
                "assignment_score": better_assignment,
                "internal_score": better_internal,
            },
        },
    ]


def _summary(result):
    return {
        "prediction": result["prediction"],
        "risk_level": result["risk_level"],
        "confidence": result["confidence"],
        "class_probabilities": result["class_probabilities"],
        "advisories": result["advisories"],
    }


@bp.post("/api/simulate")
@bp.post("/simulate-improvement")  # legacy alias
@limiter.limit(config_limit("RATE_LIMIT_SIMULATE"))
def simulate():
    student = validate_student(read_json_object())
    service = require_model()
    scenarios = improvement_scenarios(student)

    # Baseline + 4 scenarios go through the model in a single call.
    students = [student] + [{**student, **scenario["changes"]} for scenario in scenarios]
    try:
        results = service.predict_students(students, reasons=None)  # no explanations needed
    except ModelUnavailableError:
        raise ApiError(503, "model_unavailable", "The prediction model is not available right now.") from None

    return jsonify({
        "baseline": _summary(results[0]),
        "scenarios": [
            {
                "name": scenario["name"],
                "description": scenario["description"],
                "changes": scenario["changes"],
                **_summary(result),
            }
            for scenario, result in zip(scenarios, results[1:])
        ],
        "model_name": service.model_name,
        "model_version": service.version,
    })
