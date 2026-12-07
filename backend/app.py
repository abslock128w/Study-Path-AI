from pathlib import Path
import json
import sys

import joblib
import pandas as pd
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS


app = Flask(__name__)
CORS(app)

BASE_DIR = Path(__file__).resolve().parent.parent
ML_DIR = BASE_DIR / "ml"
SRC_DIR = BASE_DIR / "src"
FRONTEND_DIR = BASE_DIR / "frontend"
MODEL_PACKAGE_PATH = ML_DIR / "model_package.pkl"
METRICS_PATH = ML_DIR / "model_metrics.json"
MAX_UPLOAD_ROWS = 20000

sys.path.append(str(SRC_DIR))

from database import get_recent_predictions, init_db, save_prediction
from explainability import explain_prediction
from learning_path import build_learning_path
from model_features import RAW_INPUT_COLUMNS, build_feature_frame, normalize_student_record


PERFORMANCE_ORDER = ["Low", "Average", "Good", "Excellent"]
PERFORMANCE_RANK = {label: index for index, label in enumerate(PERFORMANCE_ORDER)}


init_db()


def load_json_file(path):
    if not path.exists():
        return {}
    with open(path, "r", encoding="utf-8") as file:
        return json.load(file)


def load_model_assets():
    if MODEL_PACKAGE_PATH.exists():
        bundle = joblib.load(MODEL_PACKAGE_PATH)
        return {
            "engine": "model_package",
            "version": bundle.get("version", "2.0"),
            "model_name": bundle.get("model_name", "Best Model"),
            "model": bundle["model"],
            "performance_encoder": bundle["performance_encoder"],
            "weak_subject_encoder": None,
            "learning_style_encoder": None,
            "feature_columns": bundle.get("feature_columns", RAW_INPUT_COLUMNS),
            "classes": bundle.get("classes", bundle["performance_encoder"].classes_.tolist()),
        }

    return {
        "engine": "legacy_encoders",
        "version": "1.0",
        "model_name": "Legacy Random Forest / XGBoost",
        "model": joblib.load(ML_DIR / "student_model.pkl"),
        "performance_encoder": joblib.load(ML_DIR / "performance_encoder.pkl"),
        "weak_subject_encoder": joblib.load(ML_DIR / "weak_subject_encoder.pkl"),
        "learning_style_encoder": joblib.load(ML_DIR / "learning_style_encoder.pkl"),
        "feature_columns": RAW_INPUT_COLUMNS,
        "classes": joblib.load(ML_DIR / "performance_encoder.pkl").classes_.tolist(),
    }


MODEL_ASSETS = load_model_assets()
MODEL_METRICS = load_json_file(METRICS_PATH)


def label_from_encoded_prediction(value):
    if isinstance(value, str):
        return value
    return MODEL_ASSETS["performance_encoder"].inverse_transform([int(value)])[0]


def class_probabilities(probabilities):
    if probabilities is None:
        return {}

    classes = MODEL_ASSETS["performance_encoder"].classes_.tolist()
    return {
        label: round(float(probability), 4)
        for label, probability in zip(classes, probabilities)
    }


def prediction_confidence(prediction, probabilities):
    probability_map = class_probabilities(probabilities)
    if prediction in probability_map:
        return round(probability_map[prediction] * 100, 2)
    if probabilities is not None and len(probabilities):
        return round(float(max(probabilities)) * 100, 2)
    return None


def cap_prediction(prediction, maximum_label):
    if PERFORMANCE_RANK.get(prediction, 0) > PERFORMANCE_RANK[maximum_label]:
        return maximum_label
    return prediction


def floor_prediction(prediction, minimum_label):
    if PERFORMANCE_RANK.get(prediction, 0) < PERFORMANCE_RANK[minimum_label]:
        return minimum_label
    return prediction


def apply_academic_guardrails(prediction, student):
    adjusted_prediction = prediction
    notes = []
    assessment_average = (
        student["previous_marks"] * 0.35
        + student["assignment_score"] * 0.25
        + student["internal_score"] * 0.40
    )

    if student["backlogs"] >= 3:
        adjusted_prediction = cap_prediction(adjusted_prediction, "Low")
        notes.append("Capped to Low because 3 or more backlogs are a critical academic risk.")
    elif student["backlogs"] >= 2 and student["study_hours"] < 2:
        adjusted_prediction = cap_prediction(adjusted_prediction, "Average")
        notes.append("Capped to Average because multiple backlogs and low study time need recovery first.")

    if student["attendance"] < 55 and assessment_average < 50:
        adjusted_prediction = cap_prediction(adjusted_prediction, "Low")
        notes.append("Capped to Low because both attendance and assessment average are weak.")

    if (
        student["attendance"] >= 90
        and assessment_average >= 85
        and student["study_hours"] >= 4
        and student["backlogs"] == 0
    ):
        adjusted_prediction = floor_prediction(adjusted_prediction, "Good")
        notes.append("Raised minimum to Good because attendance, marks, study time, and backlog status are strong.")

    return adjusted_prediction, notes


def risk_level_for_prediction(prediction):
    if prediction == "Low":
        return "High Risk"
    if prediction == "Average":
        return "Needs Improvement"
    if prediction == "Good":
        return "On Track"
    return "Low Risk"


def legacy_feature_frame(student):
    return pd.DataFrame([{
        "attendance": student["attendance"],
        "previous_marks": student["previous_marks"],
        "study_hours": student["study_hours"],
        "assignment_score": student["assignment_score"],
        "internal_score": student["internal_score"],
        "backlogs": student["backlogs"],
        "weak_subject": MODEL_ASSETS["weak_subject_encoder"].transform([student["weak_subject"]])[0],
        "learning_style": MODEL_ASSETS["learning_style_encoder"].transform([student["learning_style"]])[0],
    }])


def model_input_frame(student):
    if MODEL_ASSETS["engine"] == "model_package":
        return build_feature_frame([student])
    return legacy_feature_frame(student)


def run_model_prediction(student):
    input_frame = model_input_frame(student)
    encoded_prediction = MODEL_ASSETS["model"].predict(input_frame)[0]
    model_prediction = label_from_encoded_prediction(encoded_prediction)

    probabilities = None
    if hasattr(MODEL_ASSETS["model"], "predict_proba"):
        probabilities = MODEL_ASSETS["model"].predict_proba(input_frame)[0]

    return model_prediction, probabilities


def predict_student_record(data):
    student = normalize_student_record(data)
    model_prediction, probabilities = run_model_prediction(student)
    prediction, guardrail_notes = apply_academic_guardrails(model_prediction, student)
    reasons = explain_prediction(student)
    learning_path = build_learning_path(prediction, reasons, student)

    return {
        "student": student,
        "prediction": prediction,
        "model_prediction": model_prediction,
        "risk_level": risk_level_for_prediction(prediction),
        "confidence": prediction_confidence(prediction, probabilities),
        "class_probabilities": class_probabilities(probabilities),
        "reasons": reasons,
        "learning_path": learning_path,
        "prediction_adjustments": guardrail_notes,
        "model_name": MODEL_ASSETS["model_name"],
        "model_version": MODEL_ASSETS["version"],
    }


def upload_row_to_student(row):
    return {
        "attendance": row["attendance"],
        "previous_marks": row["previous_marks"],
        "study_hours": row["study_hours"],
        "assignment_score": row["assignment_score"],
        "internal_score": row["internal_score"],
        "backlogs": row["backlogs"],
        "weak_subject": row["weak_subject"],
        "learning_style": row["learning_style"],
    }


def api_status_payload():
    return {
        "message": "Student Performance Prediction API is running",
        "model_name": MODEL_ASSETS["model_name"],
        "model_version": MODEL_ASSETS["version"],
        "model_engine": MODEL_ASSETS["engine"],
        "classes": MODEL_ASSETS["classes"],
        "features": [
            "validated ML prediction",
            "confidence and class probabilities",
            "explainable risk reasons",
            "personalized learning path",
            "batch CSV/Excel prediction",
            "prediction history database",
        ],
    }


@app.route("/")
def serve_frontend():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/api")
def api_home():
    return jsonify(api_status_payload())


@app.route("/health")
def health():
    return jsonify({
        "status": "ok",
        "model_loaded": MODEL_ASSETS["model"] is not None,
        "model_name": MODEL_ASSETS["model_name"],
        "model_version": MODEL_ASSETS["version"],
    })


@app.route("/model-info")
def model_info():
    return jsonify({
        "model_name": MODEL_ASSETS["model_name"],
        "model_version": MODEL_ASSETS["version"],
        "model_engine": MODEL_ASSETS["engine"],
        "classes": MODEL_ASSETS["classes"],
        "feature_columns": MODEL_ASSETS["feature_columns"],
        "metrics": MODEL_METRICS,
    })


@app.route("/history")
def history():
    return jsonify({
        "recent_predictions": get_recent_predictions()
    })


@app.route("/predict", methods=["POST"])
def predict():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Request body must be valid JSON."}), 400

    try:
        result = predict_student_record(data)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400

    prediction_id = save_prediction(
        result["student"],
        result["prediction"],
        result["reasons"],
        result["learning_path"],
        risk_level=result["risk_level"],
        confidence=result["confidence"],
        model_name=result["model_name"],
    )

    return jsonify({
        "prediction_id": prediction_id,
        "prediction": result["prediction"],
        "model_prediction": result["model_prediction"],
        "risk_level": result["risk_level"],
        "confidence": result["confidence"],
        "class_probabilities": result["class_probabilities"],
        "reasons": result["reasons"],
        "learning_path": result["learning_path"],
        "prediction_adjustments": result["prediction_adjustments"],
        "model_name": result["model_name"],
        "model_version": result["model_version"],
    })


@app.route("/simulate-improvement", methods=["POST"])
def simulate_improvement():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Request body must be valid JSON."}), 400

    try:
        baseline_student = normalize_student_record(data)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400

    scenarios = [
        {
            "name": "Attendance Recovery",
            "description": "Raise attendance to at least 85% while keeping other signals the same.",
            "changes": {"attendance": max(baseline_student["attendance"], 85)},
        },
        {
            "name": "Study Habit Upgrade",
            "description": "Move daily study time to at least 4 focused hours.",
            "changes": {"study_hours": max(baseline_student["study_hours"], 4)},
        },
        {
            "name": "Assessment Push",
            "description": "Improve assignment and internal scores by 12 points, capped at 100.",
            "changes": {
                "assignment_score": min(baseline_student["assignment_score"] + 12, 100),
                "internal_score": min(baseline_student["internal_score"] + 12, 100),
            },
        },
        {
            "name": "Full Recovery Plan",
            "description": "Combine attendance, study-time, and assessment improvements.",
            "changes": {
                "attendance": max(baseline_student["attendance"], 85),
                "study_hours": max(baseline_student["study_hours"], 4),
                "assignment_score": min(baseline_student["assignment_score"] + 12, 100),
                "internal_score": min(baseline_student["internal_score"] + 12, 100),
            },
        },
    ]

    baseline = predict_student_record(baseline_student)
    simulated_results = []

    for scenario in scenarios:
        scenario_student = dict(baseline_student)
        scenario_student.update(scenario["changes"])
        result = predict_student_record(scenario_student)
        simulated_results.append({
            "name": scenario["name"],
            "description": scenario["description"],
            "changes": scenario["changes"],
            "prediction": result["prediction"],
            "risk_level": result["risk_level"],
            "confidence": result["confidence"],
            "class_probabilities": result["class_probabilities"],
        })

    return jsonify({
        "baseline": {
            "prediction": baseline["prediction"],
            "risk_level": baseline["risk_level"],
            "confidence": baseline["confidence"],
            "class_probabilities": baseline["class_probabilities"],
        },
        "scenarios": simulated_results,
        "model_name": MODEL_ASSETS["model_name"],
        "model_version": MODEL_ASSETS["version"],
    })


@app.route("/upload-csv", methods=["POST"])
def upload_csv():
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded."}), 400

    uploaded_file = request.files["file"]

    if uploaded_file.filename == "":
        return jsonify({"error": "Please choose a CSV or Excel file."}), 400

    filename = uploaded_file.filename.lower()
    if not filename.endswith((".csv", ".xlsx", ".xls")):
        return jsonify({"error": "Only CSV and Excel (.xlsx, .xls) files are supported."}), 400

    try:
        data = pd.read_csv(uploaded_file) if filename.endswith(".csv") else pd.read_excel(uploaded_file)
    except Exception:
        return jsonify({"error": "Could not read the uploaded file. Please check the format."}), 400

    data.columns = [column.strip().lower() for column in data.columns]
    missing_columns = [
        column for column in RAW_INPUT_COLUMNS
        if column not in data.columns
    ]

    if missing_columns:
        return jsonify({
            "error": "Uploaded file is missing required columns.",
            "missing_columns": missing_columns,
            "required_columns": RAW_INPUT_COLUMNS,
        }), 400

    if len(data) > MAX_UPLOAD_ROWS:
        return jsonify({
            "error": f"Upload is too large. Maximum supported rows: {MAX_UPLOAD_ROWS}."
        }), 400

    results = []

    for index, row in data.iterrows():
        try:
            result = predict_student_record(upload_row_to_student(row))

            results.append({
                "row": int(index + 1),
                "name": str(row.get("name", f"Student {index + 1}")),
                "usn": str(row.get("usn", "-")),
                "department": str(row.get("department", "-")),
                "semester": str(row.get("semester", "-")),
                "prediction": result["prediction"],
                "model_prediction": result["model_prediction"],
                "risk_level": result["risk_level"],
                "confidence": result["confidence"],
                "top_reasons": [reason["reason"] for reason in result["reasons"]],
                "learning_path": result["learning_path"],
                "prediction_adjustments": result["prediction_adjustments"],
            })
        except ValueError as error:
            results.append({
                "row": int(index + 1),
                "name": str(row.get("name", f"Student {index + 1}")),
                "usn": str(row.get("usn", "-")),
                "department": str(row.get("department", "-")),
                "semester": str(row.get("semester", "-")),
                "prediction": "Error",
                "model_prediction": "Error",
                "risk_level": "Invalid Row",
                "confidence": None,
                "top_reasons": [str(error)],
                "learning_path": [],
                "prediction_adjustments": [],
            })

    valid_confidences = [
        item["confidence"] for item in results
        if isinstance(item.get("confidence"), (int, float))
    ]
    summary = {
        "total_students": len(results),
        "low": sum(1 for item in results if item["prediction"] == "Low"),
        "average": sum(1 for item in results if item["prediction"] == "Average"),
        "good": sum(1 for item in results if item["prediction"] == "Good"),
        "excellent": sum(1 for item in results if item["prediction"] == "Excellent"),
        "invalid": sum(1 for item in results if item["prediction"] == "Error"),
        "average_confidence": round(sum(valid_confidences) / len(valid_confidences), 2)
        if valid_confidences else None,
    }

    return jsonify({
        "summary": summary,
        "model_name": MODEL_ASSETS["model_name"],
        "model_version": MODEL_ASSETS["version"],
        "results": results,
    })


@app.route("/<path:frontend_path>")
def serve_frontend_asset(frontend_path):
    requested_file = FRONTEND_DIR / frontend_path
    if requested_file.is_file():
        return send_from_directory(FRONTEND_DIR, frontend_path)
    return send_from_directory(FRONTEND_DIR, "index.html")


if __name__ == "__main__":
    app.run(debug=True)
