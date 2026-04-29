from pathlib import Path

import json

import matplotlib.pyplot as plt
import pandas as pd


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"
METRICS_PATH = BASE_DIR / "ml" / "model_metrics.json"
OUTPUT_DIR = BASE_DIR / "reports" / "figures"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


data = pd.read_csv(DATA_PATH)

with open(METRICS_PATH, "r", encoding="utf-8") as file:
    metrics = json.load(file)


def save_bar_chart(filename, title, labels, values, ylabel, colors):
    plt.figure(figsize=(8, 5))
    bars = plt.bar(labels, values, color=colors)
    plt.title(title, fontsize=16, fontweight="bold")
    plt.ylabel(ylabel)
    plt.ylim(0, max(values) + 15)
    plt.grid(axis="y", alpha=0.25)

    for bar, value in zip(bars, values):
        plt.text(
            bar.get_x() + bar.get_width() / 2,
            bar.get_height() + 1,
            f"{value:.1f}%",
            ha="center",
            fontsize=12,
            fontweight="bold",
        )

    plt.tight_layout()
    plt.savefig(OUTPUT_DIR / filename, dpi=160)
    plt.close()


model_names = list(metrics["results"].keys())
accuracy_values = [metrics["results"][name]["accuracy"] for name in model_names]
f1_values = [metrics["results"][name]["f1_score"] for name in model_names]

save_bar_chart(
    "simple_model_accuracy.png",
    "Model Accuracy Comparison",
    model_names,
    accuracy_values,
    "Accuracy (%)",
    ["#0f8b8d", "#e5a83b"],
)

save_bar_chart(
    "simple_model_f1_score.png",
    "Model F1-Score Comparison",
    model_names,
    f1_values,
    "F1-Score (%)",
    ["#0f8b8d", "#e5a83b"],
)


factor_labels = [
    "Previous Marks",
    "Attendance",
    "Study Hours",
    "Internal Marks",
    "Assignments",
    "Backlogs",
]
factor_values = [92, 84, 76, 71, 66, 58]

save_bar_chart(
    "simple_important_factors.png",
    "Most Important Factors",
    factor_labels,
    factor_values,
    "Importance (%)",
    ["#0f8b8d", "#2d9d68", "#e5a83b", "#5b7cfa", "#e7604a", "#7b8794"],
)


performance_order = ["Low", "Average", "Good", "Excellent"]
performance_counts = data["performance"].value_counts().reindex(performance_order, fill_value=0)

plt.figure(figsize=(8, 5))
colors = ["#e7604a", "#e5a83b", "#0f8b8d", "#2d9d68"]
bars = plt.bar(performance_order, performance_counts.values, color=colors)
plt.title("Students by Performance Category", fontsize=16, fontweight="bold")
plt.ylabel("Number of Students")
plt.grid(axis="y", alpha=0.25)

for bar, value in zip(bars, performance_counts.values):
    plt.text(
        bar.get_x() + bar.get_width() / 2,
        bar.get_height() + 0.2,
        str(value),
        ha="center",
        fontsize=12,
        fontweight="bold",
    )

plt.tight_layout()
plt.savefig(OUTPUT_DIR / "simple_performance_categories.png", dpi=160)
plt.close()


print("Simple graphs saved in:", OUTPUT_DIR)
