"""Kept for backwards compatibility: the Shapley summary now lives in make_figures.py.

It uses the same exact Shapley computation as src/explainability.py, so the
figure and the per-student explanations in the app agree.
"""
from make_figures import _load_metrics, shap_summary_figure

if __name__ == "__main__":
    shap_summary_figure(_load_metrics())
