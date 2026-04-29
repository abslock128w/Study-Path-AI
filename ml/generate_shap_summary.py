from pathlib import Path

import joblib
import matplotlib.pyplot as plt
import pandas as pd
import shap


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"
ML_DIR = BASE_DIR / "ml"
OUTPUT_DIR = BASE_DIR / "reports" / "figures"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


data = pd.read_csv(DATA_PATH)
model = joblib.load(ML_DIR / "student_model.pkl")
weak_subject_encoder = joblib.load(ML_DIR / "weak_subject_encoder.pkl")
learning_style_encoder = joblib.load(ML_DIR / "learning_style_encoder.pkl")

data["weak_subject"] = weak_subject_encoder.transform(data["weak_subject"])
data["learning_style"] = learning_style_encoder.transform(data["learning_style"])

X = data.drop("performance", axis=1)

explainer = shap.TreeExplainer(model)
shap_values = explainer.shap_values(X)

plt.figure()
shap.summary_plot(shap_values, X, show=False)
plt.tight_layout()
plt.savefig(OUTPUT_DIR / "shap_summary.png", dpi=160, bbox_inches="tight")
plt.close()

print("SHAP summary saved in:", OUTPUT_DIR / "shap_summary.png")
