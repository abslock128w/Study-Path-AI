from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd
import seaborn as sns


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"
OUTPUT_DIR = BASE_DIR / "reports" / "figures"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


data = pd.read_csv(DATA_PATH)
sns.set_theme(style="whitegrid")


plt.figure(figsize=(8, 5))
sns.countplot(data=data, x="performance", order=["Low", "Average", "Good", "Excellent"])
plt.title("Performance Category Distribution")
plt.xlabel("Performance")
plt.ylabel("Number of Students")
plt.tight_layout()
plt.savefig(OUTPUT_DIR / "performance_distribution.png", dpi=160)
plt.close()


numeric_columns = [
    "attendance",
    "previous_marks",
    "study_hours",
    "assignment_score",
    "internal_score",
    "backlogs",
]

plt.figure(figsize=(9, 6))
sns.heatmap(data[numeric_columns].corr(), annot=True, cmap="YlGnBu", linewidths=0.5)
plt.title("Feature Correlation Heatmap")
plt.tight_layout()
plt.savefig(OUTPUT_DIR / "correlation_heatmap.png", dpi=160)
plt.close()


plt.figure(figsize=(8, 5))
sns.boxplot(data=data, x="performance", y="attendance", order=["Low", "Average", "Good", "Excellent"])
plt.title("Attendance vs Performance")
plt.xlabel("Performance")
plt.ylabel("Attendance (%)")
plt.tight_layout()
plt.savefig(OUTPUT_DIR / "attendance_vs_performance.png", dpi=160)
plt.close()


plt.figure(figsize=(8, 5))
sns.boxplot(data=data, x="performance", y="study_hours", order=["Low", "Average", "Good", "Excellent"])
plt.title("Study Hours vs Performance")
plt.xlabel("Performance")
plt.ylabel("Study Hours Per Day")
plt.tight_layout()
plt.savefig(OUTPUT_DIR / "study_hours_vs_performance.png", dpi=160)
plt.close()


print("EDA figures saved in:", OUTPUT_DIR)
