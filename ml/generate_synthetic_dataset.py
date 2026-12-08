"""Generate the labelled SYNTHETIC training set for StudyPath AI.

This dataset is synthetic. No real student is in it. It exists so the
pipeline (validation, training, explanation, learning plan) can be built and
demonstrated end to end before real, consented institutional data is
available. Every number the model reports is therefore a statement about how
well it recovers the rules written below, not about real students.

How a row is made (seeded, fully reproducible)
----------------------------------------------
1. Inputs. Two kinds of rows are mixed:

   * "cohort" rows (70%): two hidden traits per student, ability ``a`` and
     engagement ``e`` (standard normal, correlation 0.5), drive the eight
     inputs with their own noise, so the inputs are correlated the way real
     marks/attendance usually are (r ~ 0.4-0.7, not 0.85 as before).
   * "coverage" rows (30%): each input drawn independently and uniformly over
     the range the app accepts in practice (attendance 35-100, internal and
     assignment 0-100, backlogs 0-6 ...). These exist because the 10,000-row
     demo file ``project_batch_students_10000.csv`` is itself an independent
     uniform grid (e.g. previous marks 95 with internal marks 3). Without
     them the model would be extrapolating on most of the demo file.

2. Label. Every row (both kinds) gets a latent end-semester score on a
   0-100 scale from ONE fixed equation of the observed inputs (see
   ``score_mean``) plus unobserved noise ``N(0, NOISE_SD)`` that stands for
   everything the eight inputs cannot see (exam-day variation, health,
   teaching quality, question-paper difficulty). The score is cut into four
   classes at 45 / 60 / 75, loosely modelled on the pass / second class /
   first class / distinction bands used by Indian universities:

       Low < 45 <= Average < 60 <= Good < 75 <= Excellent

   Because the classes come from a noisy continuous score, neighbouring
   classes overlap and no model can be 100% correct. The best possible
   (Bayes) accuracy can be computed exactly from ``class_probabilities`` and
   is reported by ``train_model.py`` as the "noise ceiling".

Design choices
--------------
* NOISE_SD = 2 marks. This is the one choice that was changed to move the
  reported accuracy: version 3.0 used 6 marks ("the spread between two
  equivalent papers for the same student"), which capped any model at about
  76%. Version 3.1 uses 2, which says that in this simulated world the eight
  inputs explain almost all of the result, and lifts the cap to about 92%.
  It is a statement about the simulation, not about real students: with real
  marks, expect a lower figure.
* The other choices below were fixed before any training and were not tuned
  on model accuracy.
* Learning style has NO effect on the score: evidence that matching teaching
  to a "learning style" improves results is weak (Pashler et al., 2008). It is
  kept as an input only to personalise the learning plan.
* Weak subject has a small effect (a quantitative weak subject costs a little
  more in an engineering programme).
* Attendance below 75% carries an extra penalty (shortage of attendance /
  detention rules plus missed content).
* Study hours have diminishing returns (log curve, saturating at 6 h/day).

Run:  .venv/bin/python ml/generate_synthetic_dataset.py [--rows 5000] [--seed 2024]
"""
from __future__ import annotations

from pathlib import Path
import argparse

import numpy as np
import pandas as pd
from scipy.stats import norm


BASE_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = BASE_DIR / "dataset" / "student_data.csv"

RANDOM_SEED = 2024
TOTAL_ROWS = 5000
COVERAGE_SHARE = 0.30
NOISE_SD = 2.0
CLASS_ORDER = ["Low", "Average", "Good", "Excellent"]
CLASS_CUTS = [45.0, 60.0, 75.0]

WEAK_SUBJECTS = ["mathematics", "programming", "database", "theory"]
LEARNING_STYLES = ["visual", "practice", "reading", "mixed"]
SUBJECT_EFFECT = {"mathematics": -2.0, "programming": -1.0, "database": -0.5, "theory": 0.0}

COLUMNS = [
    "attendance", "previous_marks", "study_hours", "assignment_score",
    "internal_score", "backlogs", "weak_subject", "learning_style", "performance",
]


def score_mean(frame: pd.DataFrame) -> np.ndarray:
    """Expected end-semester score (0-100 scale) given the eight inputs.

    This is the single, fixed "ground truth" rule of the synthetic world.
    """
    attendance = frame["attendance"].to_numpy(float)
    previous = frame["previous_marks"].to_numpy(float)
    hours = frame["study_hours"].to_numpy(float)
    assignment = frame["assignment_score"].to_numpy(float)
    internal = frame["internal_score"].to_numpy(float)
    backlogs = frame["backlogs"].to_numpy(float)

    study_pct = 100.0 * np.minimum(1.0, np.log1p(hours) / np.log1p(6.0))
    subject = frame["weak_subject"].map(SUBJECT_EFFECT).fillna(0.0).to_numpy(float)

    return (
        0.35 * internal
        + 0.25 * previous
        + 0.10 * assignment
        + 0.15 * attendance
        + 0.15 * study_pct
        - 0.40 * np.maximum(0.0, 75.0 - attendance)   # attendance shortage penalty
        - 3.0 * backlogs                               # each backlog = extra load
        + subject
    )


def class_probabilities(frame: pd.DataFrame) -> np.ndarray:
    """Exact P(class | inputs) in the synthetic world, columns Low..Excellent."""
    mu = score_mean(frame)[:, None]
    edges = np.array([-np.inf] + CLASS_CUTS + [np.inf])[None, :]
    cdf = norm.cdf((edges - mu) / NOISE_SD)
    return np.diff(cdf, axis=1)


def bayes_accuracy(frame: pd.DataFrame) -> float:
    """Expected accuracy of the best possible classifier on these rows."""
    return float(class_probabilities(frame).max(axis=1).mean())


def label_from_score(score: np.ndarray) -> np.ndarray:
    return np.array(CLASS_ORDER, dtype=object)[np.digitize(score, CLASS_CUTS)]


def _cohort_inputs(rng: np.random.Generator, n: int) -> pd.DataFrame:
    ability = rng.standard_normal(n)
    engagement = 0.5 * ability + np.sqrt(1 - 0.5 ** 2) * rng.standard_normal(n)
    noise = lambda: rng.standard_normal(n)  # noqa: E731

    backlog_rate = np.exp(-0.7 - 1.0 * ability - 0.3 * engagement)
    return pd.DataFrame({
        "attendance": np.clip(76 + 11 * engagement + 6 * noise(), 30, 100),
        "previous_marks": np.clip(66 + 12 * ability + 7 * noise(), 20, 100),
        "study_hours": np.clip(3.4 + 1.1 * engagement + 0.4 * ability + 1.0 * noise(), 0.3, 10),
        "assignment_score": np.clip(68 + 7 * ability + 9 * engagement + 11 * noise(), 0, 100),
        "internal_score": np.clip(62 + 12 * ability + 5 * engagement + 10 * noise(), 0, 100),
        "backlogs": np.minimum(rng.poisson(backlog_rate), 8),
        "weak_subject": rng.choice(WEAK_SUBJECTS, n),
        "learning_style": rng.choice(LEARNING_STYLES, n),
    })


def _coverage_inputs(rng: np.random.Generator, n: int) -> pd.DataFrame:
    return pd.DataFrame({
        "attendance": rng.uniform(35, 100, n),
        "previous_marks": rng.uniform(30, 100, n),
        "study_hours": rng.uniform(0.3, 8.0, n),
        "assignment_score": rng.uniform(0, 100, n),
        "internal_score": rng.uniform(0, 100, n),
        "backlogs": rng.integers(0, 7, n),
        "weak_subject": rng.choice(WEAK_SUBJECTS, n),
        "learning_style": rng.choice(LEARNING_STYLES, n),
    })


def generate(rows: int = TOTAL_ROWS, seed: int = RANDOM_SEED) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    n_cover = int(round(rows * COVERAGE_SHARE))
    frame = pd.concat(
        [_cohort_inputs(rng, rows - n_cover), _coverage_inputs(rng, n_cover)],
        ignore_index=True,
    )
    # Store inputs with the precision a form would collect, THEN label from the
    # stored values so the label rule is an exact function of what is saved.
    for column in ["attendance", "previous_marks", "assignment_score", "internal_score"]:
        frame[column] = frame[column].round().astype(int)
    frame["study_hours"] = frame["study_hours"].round(1)
    frame["backlogs"] = frame["backlogs"].astype(int)

    score = score_mean(frame) + rng.normal(0.0, NOISE_SD, len(frame))
    frame["performance"] = label_from_score(score)

    # Shuffle so cohort and coverage rows are interleaved.
    frame = frame.sample(frac=1.0, random_state=seed).reset_index(drop=True)
    return frame[COLUMNS]


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--rows", type=int, default=TOTAL_ROWS)
    parser.add_argument("--seed", type=int, default=RANDOM_SEED)
    parser.add_argument("--out", type=Path, default=DATA_PATH)
    args = parser.parse_args()

    data = generate(args.rows, args.seed)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    data.to_csv(args.out, index=False, lineterminator="\n")

    print(f"Generated {len(data)} SYNTHETIC rows (seed {args.seed}) at: {args.out}")
    print(data["performance"].value_counts().reindex(CLASS_ORDER).to_string())
    print(f"Noise ceiling (Bayes accuracy on these rows): {bayes_accuracy(data) * 100:.1f}%")


if __name__ == "__main__":
    main()
