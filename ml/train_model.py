from pathlib import Path

import json
import joblib
import pandas as pd

from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder

from xgboost import XGBClassifier


# Find project paths safely
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"
MODEL_DIR = BASE_DIR / "ml"


# Load dataset
data = pd.read_csv(DATA_PATH)

print("Dataset loaded successfully")
print(data.head())
print("\nTotal rows:", len(data))


# Encode text columns into numbers
weak_subject_encoder = LabelEncoder()
learning_style_encoder = LabelEncoder()
performance_encoder = LabelEncoder()

data["weak_subject"] = weak_subject_encoder.fit_transform(data["weak_subject"])
data["learning_style"] = learning_style_encoder.fit_transform(data["learning_style"])
data["performance"] = performance_encoder.fit_transform(data["performance"])


# Split input features and output label
X = data.drop("performance", axis=1)
y = data["performance"]


# Split into training and testing data
X_train, X_test, y_train, y_test = train_test_split(
    X,
    y,
    test_size=0.25,
    random_state=42,
    stratify=y
)


models = {
    "Random Forest": RandomForestClassifier(n_estimators=150, random_state=42),
    "XGBoost": XGBClassifier(
        n_estimators=150,
        learning_rate=0.1,
        max_depth=3,
        eval_metric="mlogloss",
        random_state=42
    ),
}

results = {}
trained_models = {}

for model_name, model in models.items():
    model.fit(X_train, y_train)
    prediction = model.predict(X_test)
    accuracy = accuracy_score(y_test, prediction)
    f1 = f1_score(y_test, prediction, average="weighted")

    results[model_name] = {
        "accuracy": round(accuracy * 100, 2),
        "f1_score": round(f1 * 100, 2),
        "confusion_matrix": confusion_matrix(y_test, prediction).tolist(),
    }
    trained_models[model_name] = model

    print(f"\n================ {model_name} ================")
    print("Accuracy:", results[model_name]["accuracy"], "%")
    print("F1 Score:", results[model_name]["f1_score"], "%")
    print("Confusion Matrix:")
    print(confusion_matrix(y_test, prediction))
    print("Classification Report:")
    print(classification_report(y_test, prediction))


# Choose best model by F1-score first, then accuracy
best_model_name = max(
    results,
    key=lambda name: (results[name]["f1_score"], results[name]["accuracy"])
)
best_model = trained_models[best_model_name]

print("\nBest Model:", best_model_name)


# Save model and encoders
joblib.dump(best_model, MODEL_DIR / "student_model.pkl")
joblib.dump(weak_subject_encoder, MODEL_DIR / "weak_subject_encoder.pkl")
joblib.dump(learning_style_encoder, MODEL_DIR / "learning_style_encoder.pkl")
joblib.dump(performance_encoder, MODEL_DIR / "performance_encoder.pkl")

with open(MODEL_DIR / "model_metrics.json", "w", encoding="utf-8") as file:
    json.dump({
        "best_model": best_model_name,
        "results": results,
        "classes": performance_encoder.classes_.tolist(),
        "features": X.columns.tolist(),
    }, file, indent=2)

print("\nModel saved as:", MODEL_DIR / "student_model.pkl")
print("Metrics saved as:", MODEL_DIR / "model_metrics.json")
print("Encoders saved successfully")
