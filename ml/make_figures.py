"""Make every report figure from real artefacts (nothing is hard-coded).

Inputs:  dataset/student_data.csv, dataset/project_batch_students_10000.csv,
         ml/model_package.pkl, ml/model_metrics.json
Output:  reports/figures/*.png  (light, print-friendly, 200 dpi)

Run after training:  .venv/bin/python ml/make_figures.py
"""
from __future__ import annotations

from pathlib import Path
import json
import sys
import warnings

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.colors import LinearSegmentedColormap  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from sklearn.model_selection import train_test_split  # noqa: E402

BASE_DIR = Path(__file__).resolve().parent.parent
ML_DIR = BASE_DIR / "ml"
OUTPUT_DIR = BASE_DIR / "reports" / "figures"
sys.path.insert(0, str(BASE_DIR / "src"))
sys.path.insert(0, str(ML_DIR))

from model_features import RAW_INPUT_COLUMNS, build_feature_frame, normalize_student_record  # noqa: E402

warnings.filterwarnings("ignore")

CLASS_ORDER = ["Low", "Average", "Good", "Excellent"]
LABELS = {
    "attendance": "Attendance", "previous_marks": "Previous marks", "study_hours": "Study hours",
    "assignment_score": "Assignment score", "internal_score": "Internal assessment",
    "backlogs": "Backlogs", "weak_subject": "Weak subject", "learning_style": "Learning style",
}
# Palette: validated reference instance (light mode).
INK, INK_2, GRID, AXIS = "#191919", "#666666", "#e7e7e7", "#c2c2c2"
SERIES = ["#257de0", "#f47230", "#00b894"]
CLASS_COLORS = dict(zip(CLASS_ORDER, ["#84b9f3", "#338ced", "#1b64be", "#0e3d7e"]))  # ordinal blue ramp
MUTED = "#b8b8b8"
SEQ = LinearSegmentedColormap.from_list("seq", ["#ffffff", "#cce3fd", "#338ced", "#0e3d7e"])
DIV = LinearSegmentedColormap.from_list("div", ["#1757ac", "#84b9f3", "#efefef", "#f39a9b", "#c62f30"])

plt.rcParams.update({
    "figure.facecolor": "white", "axes.facecolor": "white", "savefig.facecolor": "white",
    "font.family": ["Helvetica Neue", "Arial", "DejaVu Sans"], "font.size": 10,
    "axes.edgecolor": AXIS, "axes.labelcolor": INK_2, "axes.titlecolor": INK,
    "axes.titlesize": 12, "axes.titleweight": "bold", "axes.titlelocation": "left",
    "xtick.color": INK_2, "ytick.color": INK_2, "axes.grid": True, "grid.color": GRID,
    "grid.linewidth": 0.8, "axes.axisbelow": True, "axes.spines.top": False,
    "axes.spines.right": False, "legend.frameon": False, "legend.labelcolor": INK_2,
})


def _save(fig, name):
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    fig.tight_layout()
    fig.savefig(OUTPUT_DIR / name, dpi=200)
    plt.close(fig)
    print("  wrote", name)


def _subtitle(ax, text):
    ax.text(0, 1.02, text, transform=ax.transAxes, color=INK_2, fontsize=9, va="bottom")


def _load_metrics():
    return json.loads((ML_DIR / "model_metrics.json").read_text(encoding="utf-8"))


def _load_data():
    return pd.read_csv(BASE_DIR / "dataset" / "student_data.csv")


# --------------------------------------------------------------------------- #
# Data figures
# --------------------------------------------------------------------------- #
def class_count_figure(data, name):
    counts = data["performance"].value_counts().reindex(CLASS_ORDER, fill_value=0)
    fig, ax = plt.subplots(figsize=(7, 4.2))
    bars = ax.bar(CLASS_ORDER, counts.values, color=[CLASS_COLORS[c] for c in CLASS_ORDER], width=0.6)
    for bar, value in zip(bars, counts.values):
        ax.text(bar.get_x() + bar.get_width() / 2, value, f"{value:,}\n({value / counts.sum():.0%})",
                ha="center", va="bottom", color=INK, fontsize=9)
    ax.set_ylim(0, counts.max() * 1.2)
    ax.set_ylabel("Students")
    ax.grid(axis="x", visible=False)
    ax.set_title("Performance classes in the training data", pad=22)
    _subtitle(ax, f"Synthetic dataset, {counts.sum():,} rows")
    _save(fig, name)


def class_distribution_figure(data, metrics):
    batch = metrics.get("batch_file_check") or {}
    shares = {"Training labels": data["performance"].value_counts(normalize=True).reindex(CLASS_ORDER).values}
    if batch.get("predicted_class_share"):
        shares["Demo file: model prediction"] = [batch["predicted_class_share"][c] for c in CLASS_ORDER]
    if batch.get("true_class_share_under_generator"):
        shares["Demo file: true share (generator)"] = [batch["true_class_share_under_generator"][c] for c in CLASS_ORDER]
    fig, ax = plt.subplots(figsize=(8, 4.4))
    width = 0.8 / len(shares)
    x = np.arange(len(CLASS_ORDER))
    for i, (label, values) in enumerate(shares.items()):
        ax.bar(x + (i - (len(shares) - 1) / 2) * width, np.asarray(values) * 100, width * 0.92,
               color=SERIES[i], label=label)
    ax.set_xticks(x, CLASS_ORDER)
    ax.set_ylabel("Share of students (%)")
    ax.grid(axis="x", visible=False)
    ax.legend(loc="upper right")
    ax.set_title("Class mix: training data vs 10,000-row demo file", pad=22)
    _subtitle(ax, "The demo file's mix differs because its inputs are independent uniform draws")
    _save(fig, "class_distribution.png")


def correlation_figure(data):
    columns = RAW_INPUT_COLUMNS[:6]
    corr = data[columns].corr().values
    fig, ax = plt.subplots(figsize=(6.8, 5.6))
    image = ax.imshow(corr, cmap=DIV, vmin=-1, vmax=1)
    ax.grid(False)
    labels = [LABELS[c] for c in columns]
    ax.set_xticks(range(len(columns)), labels, rotation=35, ha="right")
    ax.set_yticks(range(len(columns)), labels)
    for i in range(len(columns)):
        for j in range(len(columns)):
            ax.text(j, i, f"{corr[i, j]:.2f}", ha="center", va="center", fontsize=9,
                    color="white" if abs(corr[i, j]) > 0.6 else INK)
    fig.colorbar(image, ax=ax, fraction=0.046, pad=0.04, label="Pearson correlation")
    ax.set_title("Correlation between numeric inputs (training data)")
    _save(fig, "correlation_heatmap.png")


def boxplot_figure(data, column, ylabel, name, title):
    fig, ax = plt.subplots(figsize=(7, 4.2))
    groups = [data.loc[data["performance"] == c, column].values for c in CLASS_ORDER]
    parts = ax.boxplot(groups, tick_labels=CLASS_ORDER, patch_artist=True, widths=0.5,
                       medianprops={"color": "white", "linewidth": 2},
                       whiskerprops={"color": AXIS}, capprops={"color": AXIS},
                       flierprops={"marker": "o", "markersize": 3, "markerfacecolor": MUTED,
                                   "markeredgecolor": "none", "alpha": 0.6})
    for patch, label in zip(parts["boxes"], CLASS_ORDER):
        patch.set_facecolor(CLASS_COLORS[label])
        patch.set_edgecolor(CLASS_COLORS[label])
    ax.set_ylabel(ylabel)
    ax.grid(axis="x", visible=False)
    ax.set_title(title)
    _save(fig, name)


def batch_vs_training_figure(data):
    batch = pd.read_csv(BASE_DIR / "dataset" / "project_batch_students_10000.csv")
    columns = RAW_INPUT_COLUMNS[:6]
    fig, axes = plt.subplots(2, 3, figsize=(11, 6))
    for ax, column in zip(axes.ravel(), columns):
        low = min(data[column].min(), batch[column].min())
        high = max(data[column].max(), batch[column].max())
        bins = np.arange(low, high + 2) - 0.5 if column == "backlogs" else np.linspace(low, high, 25)
        ax.hist(data[column], bins=bins, density=True, color=SERIES[0], alpha=0.75, label="Training data")
        ax.hist(batch[column], bins=bins, density=True, histtype="step", linewidth=2,
                color=SERIES[1], label="Demo file")
        ax.set_title(LABELS[column], fontsize=10)
        ax.set_yticks([])
        ax.grid(False)
    axes[0, 0].legend(loc="upper left", fontsize=8)
    fig.suptitle("Input distributions: training data vs 10,000-row demo file", x=0.01, ha="left",
                 fontweight="bold", color=INK)
    _save(fig, "batch_vs_training_inputs.png")


# --------------------------------------------------------------------------- #
# Model figures
# --------------------------------------------------------------------------- #
def _family_results(metrics):
    return {k: v for k, v in metrics["results"].items() if "calibrated" not in k}


def _is_chosen(metrics, name):
    best = metrics["best_model"]
    return best == name or best.startswith(name + " (")


def model_bar_figure(metrics, key, xlabel, name, title):
    results = _family_results(metrics)
    names = sorted(results, key=lambda n: results[n][key])
    values = [results[n][key] for n in names]
    fig, ax = plt.subplots(figsize=(8.5, 0.42 * len(names) + 1.6))
    colors = [SERIES[0] if _is_chosen(metrics, n) else MUTED for n in names]
    ax.barh(range(len(names)), values, color=colors, height=0.62)
    for i, value in enumerate(values):
        ax.text(value + 0.2, i, f"{value:.1f}", va="center", fontsize=9, color=INK)
    ceiling = (metrics.get("noise_ceiling") or {}).get("population_bayes_accuracy")
    if ceiling and key == "accuracy":
        ax.axvline(ceiling, color=INK_2, linestyle="--", linewidth=1)
        ax.text(ceiling, len(names) - 0.4, f" noise ceiling {ceiling:.1f}%", va="bottom", fontsize=8, color=INK_2)
    low = min(values + ([ceiling] if ceiling else []))
    ax.set_xlim(max(0, low - 10), max(values + ([ceiling] if ceiling else [])) + 4)
    ax.set_yticks(range(len(names)), [n + ("  (chosen)" if _is_chosen(metrics, n) else "") for n in names])
    ax.set_xlabel(xlabel)
    ax.grid(axis="y", visible=False)
    ax.set_title(title, pad=22)
    _subtitle(ax, f"Held-out test set, n = {metrics['dataset']['test_rows']:,}; evaluated once, after the choice. "
                  "Axis does not start at 0.")
    _save(fig, name)


def model_comparison_figure(metrics):
    results = _family_results(metrics)
    names = sorted(results, key=lambda n: results[n]["cv_f1_score"])
    y = np.arange(len(names))
    cv = [results[n]["cv_f1_score"] for n in names]
    cv_std = [results[n]["cv_f1_score_std"] for n in names]
    test = [results[n]["f1_score"] for n in names]
    fig, ax = plt.subplots(figsize=(9, 0.5 * len(names) + 1.8))
    ax.barh(y + 0.19, cv, 0.36, xerr=cv_std, color=SERIES[0], label="Nested CV F1 (mean ± std, 5 folds) - used for selection",
            error_kw={"ecolor": INK_2, "capsize": 2, "linewidth": 1})
    ax.barh(y - 0.19, test, 0.36, color=SERIES[1], label="Held-out test F1 (single evaluation, not used for selection)")
    ceiling = (metrics.get("noise_ceiling") or {}).get("population_bayes_accuracy")
    if ceiling:
        ax.axvline(ceiling, color=INK_2, linestyle="--", linewidth=1)
        ax.text(ceiling, len(names) - 0.4, f" noise ceiling (accuracy) {ceiling:.1f}%", va="bottom", fontsize=8, color=INK_2)
    ax.set_yticks(y, [n + ("  (chosen)" if _is_chosen(metrics, n) else "") for n in names])
    values = cv + test + ([ceiling] if ceiling else [])
    ax.set_xlim(min(values) - 8, max(values) + 4)
    ax.set_xlabel("Weighted F1 (%)")
    ax.grid(axis="y", visible=False)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.09), ncol=1, fontsize=8)
    ax.set_title("Model comparison", pad=22)
    _subtitle(ax, "Chosen = simplest model within one standard error of the best CV score. Axis does not start at 0.")
    _save(fig, "model_comparison.png")


def confusion_figure(metrics):
    best = metrics["results"][metrics["best_model"]]
    cm = np.asarray(best["confusion_matrix_ordered"])
    row_pct = cm / cm.sum(axis=1, keepdims=True)
    fig, ax = plt.subplots(figsize=(6, 5.2))
    ax.imshow(row_pct, cmap=SEQ, vmin=0, vmax=1)
    ax.grid(False)
    ax.set_xticks(range(4), CLASS_ORDER)
    ax.set_yticks(range(4), CLASS_ORDER)
    ax.set_xlabel("Predicted class")
    ax.set_ylabel("True class")
    for i in range(4):
        for j in range(4):
            ax.text(j, i, f"{cm[i, j]}\n{row_pct[i, j]:.0%}", ha="center", va="center", fontsize=9,
                    color="white" if row_pct[i, j] > 0.5 else INK)
    ax.set_title(f"Confusion matrix: {metrics['best_model']}", pad=22)
    _subtitle(ax, f"Held-out test set (n = {cm.sum():,}); % of each true class")
    _save(fig, "confusion_matrix.png")


def importance_figure(metrics, name):
    rows = metrics["permutation_importance"][::-1]
    fig, ax = plt.subplots(figsize=(7.5, 4.4))
    values = [r["importance"] * 100 for r in rows]
    errors = [r["std"] * 100 for r in rows]
    ax.barh([LABELS[r["feature"]] for r in rows], values, xerr=errors, color=SERIES[0], height=0.6,
            error_kw={"ecolor": INK_2, "capsize": 3, "linewidth": 1})
    for i, value in enumerate(values):
        ax.text(max(value, 0) + max(errors) + 0.3, i, f"{value:.1f}", va="center", fontsize=9, color=INK)
    ax.set_xlabel("Drop in test accuracy when the input is shuffled (percentage points)")
    ax.grid(axis="y", visible=False)
    ax.set_title("Which inputs the model relies on (permutation importance)", pad=22)
    _subtitle(ax, "Held-out test set, 30 shuffles per input; bars = mean, whiskers = std")
    _save(fig, name)


def calibration_figure(metrics):
    calibration = metrics["calibration"]
    fig, (left, right) = plt.subplots(1, 2, figsize=(11, 4.6))
    for ax in (left, right):
        ax.plot([0, 1], [0, 1], color=AXIS, linestyle="--", linewidth=1)
        ax.set_xlim(0, 1)
        ax.set_ylim(0, 1)
        ax.set_aspect("equal")
    bins = [b for b in calibration["top_label_reliability_bins"] if b["count"] >= 10]
    left.plot([b["mean_confidence"] for b in bins], [b["accuracy"] for b in bins], color=SERIES[0],
              marker="o", markersize=5, linewidth=2)
    left.set_xlabel("Model confidence (top class probability)")
    left.set_ylabel("Observed accuracy")
    left.set_title("Reliability of the top prediction (bins ≥ 10 students)", fontsize=11)
    left.text(0.03, 0.95, f"ECE {calibration['test_ece']:.3f}\nBrier {calibration['test_brier_score']:.3f}\n"
                          f"Log loss {calibration['test_log_loss']:.3f}",
              transform=left.transAxes, va="top", fontsize=9, color=INK_2)
    for label in CLASS_ORDER:
        rows = [r for r in calibration["per_class_reliability_bins"][label] if r["count"] >= 10]
        right.plot([r["mean_predicted"] for r in rows], [r["observed_frequency"] for r in rows],
                   color=CLASS_COLORS[label], marker="o", markersize=4, linewidth=2, label=label)
    right.set_xlabel("Predicted probability of the class")
    right.set_ylabel("Observed frequency")
    right.set_title("Per-class reliability (bins with ≥ 10 students)", fontsize=11)
    right.legend(loc="lower right", fontsize=8)
    fig.suptitle(f"Calibration on the held-out test set: {metrics['best_model']} (dashed = perfect)",
                 x=0.01, ha="left", fontweight="bold", color=INK)
    _save(fig, "calibration_curve.png")


def shap_summary_figure(metrics, rows=400):
    """Beeswarm of exact Shapley contributions (expected-grade scale) for test students."""
    import joblib
    import explainability
    import train_model

    bundle = joblib.load(ML_DIR / "model_package.pkl")
    X, y_labels, _, _ = train_model.load_training_data()
    _, X_test = train_test_split(X, test_size=train_model.TEST_SIZE, random_state=train_model.RANDOM_STATE,
                                 stratify=y_labels)
    sample = X_test[RAW_INPUT_COLUMNS].sample(n=min(rows, len(X_test)), random_state=0)
    grade = np.arange(4, dtype=float)
    phi = np.array([explainability._shapley(normalize_student_record(r), bundle)["phi"] @ grade
                    for r in sample.to_dict("records")])  # (rows, 8)

    order = np.argsort(np.abs(phi).mean(axis=0))
    fig, ax = plt.subplots(figsize=(8.5, 5.2))
    rng = np.random.default_rng(0)
    for pos, j in enumerate(order):
        column = RAW_INPUT_COLUMNS[j]
        values = sample[column]
        if column in ("weak_subject", "learning_style"):
            colors = MUTED
        else:
            v = values.to_numpy(float)
            colors = DIV((v - v.min()) / (v.max() - v.min() + 1e-9))
        ax.scatter(phi[:, j], pos + rng.uniform(-0.28, 0.28, len(phi)), s=9, c=colors, linewidths=0)
    ax.axvline(0, color=AXIS, linewidth=1)
    ax.set_yticks(range(len(order)), [LABELS[RAW_INPUT_COLUMNS[j]] for j in order])
    ax.grid(axis="y", visible=False)
    ax.set_xlabel("Contribution to expected grade (bands; Low=0 ... Excellent=3)")
    sm = plt.cm.ScalarMappable(cmap=DIV)
    bar = fig.colorbar(sm, ax=ax, fraction=0.03, pad=0.02, ticks=[0, 1])
    bar.ax.set_yticklabels(["low value", "high value"])
    ax.set_title("Per-student explanations (exact Shapley values)", pad=22)
    _subtitle(ax, f"{len(phi)} test students; grey = categorical input. Right of 0 = pushes towards a better band.")
    _save(fig, "shap_summary.png")


# --------------------------------------------------------------------------- #
def eda_figures():
    data = _load_data()
    class_count_figure(data, "performance_distribution.png")
    correlation_figure(data)
    boxplot_figure(data, "attendance", "Attendance (%)", "attendance_vs_performance.png",
                   "Attendance by performance class")
    boxplot_figure(data, "study_hours", "Self-study hours per day", "study_hours_vs_performance.png",
                   "Study hours by performance class")


def simple_figures():
    data, metrics = _load_data(), _load_metrics()
    model_bar_figure(metrics, "accuracy", "Accuracy (%)", "simple_model_accuracy.png", "Model accuracy comparison")
    model_bar_figure(metrics, "f1_score", "Weighted F1 (%)", "simple_model_f1_score.png", "Model F1-score comparison")
    importance_figure(metrics, "simple_important_factors.png")
    class_count_figure(data, "simple_performance_categories.png")


def model_figures():
    data, metrics = _load_data(), _load_metrics()
    model_comparison_figure(metrics)
    confusion_figure(metrics)
    importance_figure(metrics, "permutation_importance.png")
    calibration_figure(metrics)
    class_distribution_figure(data, metrics)
    batch_vs_training_figure(data)


def main():
    print("Writing figures to", OUTPUT_DIR)
    eda_figures()
    simple_figures()
    model_figures()
    shap_summary_figure(_load_metrics())


if __name__ == "__main__":
    main()
