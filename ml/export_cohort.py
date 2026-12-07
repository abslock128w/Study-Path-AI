"""Export a compact cohort file for the frontend particle visualisation.

Every student in the batch dataset becomes 7 bytes:
attendance, previous_marks, study_hours*10, assignment_score, internal_score,
backlogs, predicted class index (0 Low, 1 Average, 2 Good, 3 Excellent).

Run after training:  python ml/export_cohort.py
"""
from pathlib import Path
import json
import sys
import warnings

import joblib
import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.append(str(BASE_DIR / "src"))

from model_features import build_feature_frame, normalize_student_record  # noqa: E402

DATA_PATH = BASE_DIR / "dataset" / "project_batch_students_10000.csv"
MODEL_PATH = BASE_DIR / "ml" / "model_package.pkl"
OUT_DIR = BASE_DIR / "frontend" / "assets" / "data"
CLASS_ORDER = ["Low", "Average", "Good", "Excellent"]
FIELDS = [
    "attendance", "previous_marks", "study_hours_x10", "assignment_score",
    "internal_score", "backlogs", "class_index",
]


def main():
    warnings.filterwarnings("ignore")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bundle = joblib.load(MODEL_PATH)
    data = pd.read_csv(DATA_PATH)

    students = []
    for record in data.to_dict("records"):
        try:
            students.append(normalize_student_record(record))
        except ValueError:
            continue

    frame = build_feature_frame(students)
    # argmax of predict_proba == predict for every sklearn classifier, and also
    # works for libraries whose predict() returns a 2-D column.
    encoded = bundle["model"].predict_proba(frame).argmax(axis=1)
    labels = bundle["performance_encoder"].inverse_transform(encoded)

    packed = np.zeros((len(students), len(FIELDS)), dtype=np.uint8)
    for index, (student, label) in enumerate(zip(students, labels)):
        packed[index] = [
            int(round(min(max(student["attendance"], 0), 100))),
            int(round(min(max(student["previous_marks"], 0), 100))),
            int(round(min(max(student["study_hours"] * 10, 0), 255))),
            int(round(min(max(student["assignment_score"], 0), 100))),
            int(round(min(max(student["internal_score"], 0), 100))),
            int(min(max(student["backlogs"], 0), 255)),
            CLASS_ORDER.index(label),
        ]

    (OUT_DIR / "cohort.bin").write_bytes(packed.tobytes())
    counts = {name: int((packed[:, 6] == i).sum()) for i, name in enumerate(CLASS_ORDER)}
    meta = {
        "count": int(len(students)),
        "stride": len(FIELDS),
        "fields": FIELDS,
        "classes": CLASS_ORDER,
        "class_counts": counts,
        "model_name": bundle.get("model_name"),
        "model_version": bundle.get("version"),
        "model_trained_at": bundle.get("trained_at"),
        "skipped_rows": int(len(data) - len(students)),
        "source_file": DATA_PATH.name,
        "note": "Predictions of the deployed model (no backend guardrails applied). "
                "The source file is a synthetic demo grid with independent, uniformly drawn inputs.",
    }
    (OUT_DIR / "cohort.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print("Exported", meta["count"], "students ->", OUT_DIR / "cohort.bin")
    print(counts)


if __name__ == "__main__":
    main()
