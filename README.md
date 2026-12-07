# Student Performance Prediction and Personalized Learning Path

This project predicts student performance using academic and engagement features, then recommends a personalized learning path with explainable reasons.

## Features

- Predicts performance category: Low, Average, Good, Excellent
- Compares Random Forest, Extra Trees, Histogram Gradient Boosting, and a soft-voting ensemble
- Uses explainability-style reason generation for every student
- Recommends personalized study actions based on weak subject, risk level, and learning style
- Provides a Flask API connected to an HTML/CSS/JavaScript frontend
- Returns prediction confidence, class probabilities, risk level, and validation errors
- Stores prediction history in a local database

## Tech Stack

- Python, Pandas, NumPy
- Scikit-learn, optional XGBoost
- Flask, Flask-CORS
- HTML, CSS, JavaScript
- SHAP-ready explainability layer
- SQLite for local prediction history, MySQL-ready for final deployment

## Project Flow

1. Collect student data
2. Preprocess categorical and numerical features
3. Train and compare ML models
4. Save best model and encoders
5. Accept student input from frontend
6. Predict performance through Flask API
7. Generate top risk reasons
8. Recommend a personalized learning path
9. Store prediction history in database

## Run Locally

Install dependencies:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

Train model:

```bash
.venv/bin/python ml/train_model.py
```

Run backend:

```bash
.venv/bin/python backend/app.py
```

Open the connected frontend:

```text
http://127.0.0.1:5000/
```

You can still open `frontend/index.html` directly, but the connected Flask URL is recommended because it serves the frontend and backend from one running app.

Generate EDA and SHAP figures:

```bash
cd ml
python generate_simple_graphs.py
python generate_eda.py
python generate_shap_summary.py
```

View recent prediction history:

```text
http://127.0.0.1:5000/history
```

View model health and metrics:

```text
http://127.0.0.1:5000/health
http://127.0.0.1:5000/model-info
```

## Resume Summary

Built an end-to-end ML web app to predict student performance using attendance, marks, study hours, assignments, and academic background. Compared Random Forest and XGBoost models, then generated explainable risk reasons and personalized learning recommendations through a Flask web application.
