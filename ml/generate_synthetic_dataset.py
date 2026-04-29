from pathlib import Path
import random

import pandas as pd


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"

RANDOM_SEED = 42
TOTAL_ROWS = 500

random.seed(RANDOM_SEED)

weak_subjects = ["mathematics", "programming", "database", "theory"]
learning_styles = ["visual", "practice", "reading", "mixed"]


def clamp(value, minimum, maximum):
    return max(minimum, min(maximum, value))


def performance_label(score):
    if score >= 82:
        return "Excellent"
    if score >= 65:
        return "Good"
    if score >= 45:
        return "Average"
    return "Low"


rows = []
profiles = {
    "Low": {
        "attendance": (50, 9),
        "previous_marks": (43, 9),
        "study_hours": (1.3, 0.55),
        "assignment_score": (45, 9),
        "internal_score": (42, 9),
        "backlogs": [1, 2, 2, 3, 3, 4],
    },
    "Average": {
        "attendance": (66, 8),
        "previous_marks": (58, 8),
        "study_hours": (2.4, 0.65),
        "assignment_score": (61, 8),
        "internal_score": (58, 8),
        "backlogs": [0, 0, 1, 1, 2],
    },
    "Good": {
        "attendance": (79, 7),
        "previous_marks": (73, 7),
        "study_hours": (3.7, 0.75),
        "assignment_score": (76, 7),
        "internal_score": (73, 7),
        "backlogs": [0, 0, 0, 0, 1],
    },
    "Excellent": {
        "attendance": (91, 5),
        "previous_marks": (88, 6),
        "study_hours": (5.1, 0.85),
        "assignment_score": (90, 5),
        "internal_score": (87, 6),
        "backlogs": [0, 0, 0, 0, 0, 1],
    },
}

class_weights = ["Low"] * 105 + ["Average"] * 120 + ["Good"] * 140 + ["Excellent"] * 135

for _ in range(TOTAL_ROWS):
    label = random.choice(class_weights)
    profile = profiles[label]

    attendance = clamp(random.gauss(*profile["attendance"]), 35, 100)
    previous_marks = clamp(random.gauss(*profile["previous_marks"]), 25, 100)
    study_hours = clamp(random.gauss(*profile["study_hours"]), 0.5, 7.5)
    assignment_score = clamp(random.gauss(*profile["assignment_score"]), 25, 100)
    internal_score = clamp(random.gauss(*profile["internal_score"]), 25, 100)
    backlog_risk = random.choice(profile["backlogs"])

    # Add realistic adjacent-class label noise so accuracy is credible, not perfect.
    if random.random() < 0.09:
        transitions = {
            "Low": ["Average"],
            "Average": ["Low", "Good"],
            "Good": ["Average", "Excellent"],
            "Excellent": ["Good"],
        }
        label = random.choice(transitions[label])

    rows.append({
        "attendance": round(attendance),
        "previous_marks": round(previous_marks),
        "study_hours": round(study_hours, 1),
        "assignment_score": round(assignment_score),
        "internal_score": round(internal_score),
        "backlogs": backlog_risk,
        "weak_subject": random.choice(weak_subjects),
        "learning_style": random.choice(learning_styles),
        "performance": label,
    })


data = pd.DataFrame(rows)
data.to_csv(DATA_PATH, index=False)

print(f"Generated {len(data)} rows at: {DATA_PATH}")
print(data["performance"].value_counts().sort_index())
