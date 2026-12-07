"""Reproduce the whole ML side of StudyPath AI with one command.

    .venv/bin/python ml/run_all.py

Steps (each is also runnable on its own):
  1. ml/generate_synthetic_dataset.py  -> dataset/student_data.csv (seeded, synthetic)
  2. ml/train_model.py                 -> ml/model_package.pkl, model_metrics.json, model_manifest.json
  3. ml/make_figures.py                -> reports/figures/*.png
  4. ml/export_cohort.py               -> frontend/assets/data/cohort.bin + cohort.json
"""
from pathlib import Path
import subprocess
import sys

ML_DIR = Path(__file__).resolve().parent
STEPS = ["generate_synthetic_dataset.py", "train_model.py", "make_figures.py", "export_cohort.py"]

if __name__ == "__main__":
    for step in STEPS:
        print(f"\n=== {step} ===", flush=True)
        subprocess.run([sys.executable, str(ML_DIR / step)], check=True)
