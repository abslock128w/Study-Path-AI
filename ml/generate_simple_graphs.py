"""Kept for backwards compatibility: figures now live in make_figures.py.

Every number comes from ml/model_metrics.json (written by train_model.py);
nothing is hard-coded.
"""
from make_figures import simple_figures

if __name__ == "__main__":
    simple_figures()
