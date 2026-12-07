# Notebooks Folder

There are no notebooks yet; everything is reproducible from scripts.

```bash
.venv/bin/python ml/run_all.py          # data -> training -> figures -> cohort export
.venv/bin/python ml/make_figures.py     # figures only (after training)
```

If you add exploratory notebooks here, load the model and metrics from
`ml/model_package.pkl` / `ml/model_metrics.json` rather than re-training, and
never evaluate ideas on the held-out test split (see `reports/MODEL_CARD.md`).
