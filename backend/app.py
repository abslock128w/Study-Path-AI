from pathlib import Path
import sys

import joblib
import pandas as pd
from flask import Flask, jsonify, request
from flask_cors import CORS


app = Flask(__name__)
CORS(app)

BASE_DIR = Path(__file__).resolve().parent.parent
ML_DIR = BASE_DIR / "ml"
SRC_DIR = BASE_DIR / "src"

sys.path.append(str(SRC_DIR))

from explainability import explain_prediction
from learning_path import build_learning_path
from database import get_recent_predictions, init_db, save_prediction


init_db()

model = joblib.load(ML_DIR / "student_model.pkl")
weak_subject_encoder = joblib.load(ML_DIR / "weak_subject_encoder.pkl")
learning_style_encoder = joblib.load(ML_DIR / "learning_style_encoder.pkl")
performance_encoder = joblib.load(ML_DIR / "performance_encoder.pkl")


@app.route("/")
def home():
    return jsonify({
        "message": "Student Performance Prediction API is running",
        "features": [
            "ML prediction",
            "explainable risk reasons",
            "personalized learning path",
            "prediction history database"
        ]
    })


@app.route("/history")
def history():
    return jsonify({
        "recent_predictions": get_recent_predictions()
    })


@app.route("/predict", methods=["POST"])
def predict():
    data = request.json

    weak_subject = data["weak_subject"]
    learning_style = data["learning_style"]

    input_data = pd.DataFrame([{
        "attendance": float(data["attendance"]),
        "previous_marks": float(data["previous_marks"]),
        "study_hours": float(data["study_hours"]),
        "assignment_score": float(data["assignment_score"]),
        "internal_score": float(data["internal_score"]),
        "backlogs": int(data["backlogs"]),
        "weak_subject": weak_subject_encoder.transform([weak_subject])[0],
        "learning_style": learning_style_encoder.transform([learning_style])[0],
    }])

    prediction_number = model.predict(input_data)[0]

    prediction = performance_encoder.inverse_transform([prediction_number])[0]
    if int(data["backlogs"]) >= 2 and float(data["study_hours"]) < 2:
        prediction = "Average"

    if int(data["backlogs"]) >= 3:
        prediction = "Low"


    reasons = explain_prediction(data)
    learning_path = build_learning_path(prediction, reasons, data)
    prediction_id = save_prediction(data, prediction, reasons, learning_path)

    return jsonify({
        "prediction_id": prediction_id,
        "prediction": prediction,
        "reasons": reasons,
        "learning_path": learning_path
    })


if __name__ == "__main__":
    app.run(debug=True)
