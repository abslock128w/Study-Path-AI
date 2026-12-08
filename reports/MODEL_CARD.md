# Model Card: StudyPath AI performance model (v3.1)

> **The training data is synthetic.** No real student is in it. Every metric below describes how well the
> model recovers the rules of a simulated world, not how well it would predict real students. Before any real
> use, the model must be retrained and re-validated on real, consented and anonymised college data.

> **What changed in v3.1.** The accuracy went from about 75% to about 91% because the simulated world was made
> more predictable, not because the modelling got cleverer: the random noise added to every student's final
> score was lowered from 6 marks to 2 (section 2). With less noise the small non-additive parts of the scoring
> rule became visible, and the selection rule now picks an RBF support vector machine instead of logistic
> regression (section 4).

## 1. What the model does

It takes 8 inputs about a student and predicts one of four performance bands: **Low, Average, Good, Excellent**.
It also returns class probabilities, a per-student explanation (which inputs pushed the prediction up or down),
and a 4 to 7 step learning plan.

| Input | Range accepted | Notes |
|---|---|---|
| attendance | 0-100 % | |
| previous_marks | 0-100 % | previous semester |
| study_hours | 0-12 h/day | self-study |
| assignment_score | 0-100 % | |
| internal_score | 0-100 % | internal assessment (CIE) |
| backlogs | 0-10 | pending failed subjects |
| weak_subject | mathematics / programming / database / theory | |
| learning_style | visual / practice / reading / mixed | used for the plan; has no effect on the true label |

Four extra features are computed per row inside `src/model_features.py` (`assessment_average`,
`engagement_score`, `study_attendance_balance`, `backlog_pressure`). They use only that student's own values,
so they cannot leak information between rows. A cross-validated ablation on the training portion showed they
help slightly (logistic regression 88.8% -> 89.4%, gradient boosting 87.1% -> 88.2% CV accuracy, both within
about one fold-to-fold standard deviation), so they were kept.

The same function `build_feature_frame` is used in training, in the API and in the batch export, so there is no
train/serve skew.

## 2. Data

* **File:** `dataset/student_data.csv`, 5,000 rows, schema unchanged.
* **Generator:** `ml/generate_synthetic_dataset.py`, seeded (`2024`), byte-for-byte reproducible.
* **Inputs:** 70% "cohort" rows from two hidden traits (ability, engagement) so inputs are realistically
  correlated (about 0.2-0.4 overall), plus 30% "coverage" rows with each input drawn independently and
  uniformly. The coverage rows exist because the 10,000-row demo file is itself an independent uniform grid; with
  them, 0% of demo-file values fall outside the training range (before: 25% of its assignment and internal
  scores were below anything the old model had seen).
* **Label:** a latent end-semester score from one fixed equation of the inputs (internal 0.35, previous 0.25,
  assignment 0.10, attendance 0.15, study hours with diminishing returns 0.15, minus 0.4 per point of attendance
  below 75%, minus 3 per backlog, a small weak-subject effect) plus Gaussian noise with SD 2 marks for everything
  the inputs cannot see. Cut at 45 / 60 / 75 into Low / Average / Good / Excellent.
* **Class balance:** Low 1,290 · Average 1,342 · Good 1,451 · Excellent 917 (mildly imbalanced; stratified splits).
* **Split:** stratified 80/20, seed 42 -> 4,000 training rows, 1,000 test rows. The test rows were not used for
  any decision.

Why regenerate instead of keeping the old 500 rows: the old data was four separate Gaussian "blobs" (one per
class, inputs correlated at 0.83) with 9% of labels randomly flipped. Class membership was decided first and the
marks were drawn from it, which is the reverse of reality, and 500 rows gave a test set of 125 (±5.5 points
sampling error). The new data derives the label from the inputs plus noise, so classes overlap at their borders
the way real bands do, and 1,000 test rows cut the sampling error to about ±1.7 points at this accuracy.

### The noise level is a choice, and it sets the accuracy

The noise SD is the one number in the generator that decides how accurate any model can be. It stands for
everything the eight inputs cannot see (health, exam-day luck, teaching quality), and since there are no real
students behind this data, no value of it is "correct".

| Noise SD | Best possible accuracy | Used in |
|---|---|---|
| 6 marks | about 76% | v3.0 |
| 2 marks | about 92% | v3.1 (current) |

v3.1 assumes the eight inputs explain almost all of a student's final score. That is an optimistic assumption:
on real records, much more would be left unexplained, and accuracy would be lower. The 91% below is therefore a
statement about this simulation. It is not evidence that real students can be predicted this well.

### Noise ceiling

Because the generator is known, the best possible accuracy (the Bayes-optimal classifier) can be computed exactly:

| | Value |
|---|---|
| Population noise ceiling (200,000 simulated students) | **91.8%** |
| Expected ceiling on our 1,000 test rows | 92.2% |
| What the true rule actually scored on our test labels | 93.1% |

No model should be expected to exceed about 92% on average. A test score above that is luck in the test sample,
not a better model (see section 4). For comparison, the old generator's ceiling is about 89.6% (Monte Carlo
estimate from its class-conditional densities and 9% flip rate), so the old model's 93.6% CV accuracy was above
what was achievable, a sign of optimistic evaluation.

## 3. Models compared

Every family was tuned with a small grid (2-6 settings) by inner 5-fold CV scored by log loss, and evaluated by
**nested** 5x5 cross-validation on the 4,000 training rows. All preprocessing (scaling, one-hot) is inside the
sklearn `Pipeline`, so it is re-fitted inside every fold. Ensembles combine the three families with the best
inner-CV log loss, chosen inside each outer fold (on the full training portion: SVM, MLP and CatBoost).
LightGBM was tried but does not load on this machine (missing system `libomp`), so it was skipped.

| Model | Nested CV accuracy | Nested CV F1 (weighted) | Test accuracy | Test F1 | Expected test accuracy* | Size | 
|---|---|---|---|---|---|---|
| Logistic Regression | 89.6 ± 0.7 | 89.6 ± 0.7 | 91.1 | 91.1 | 89.8 | 3 KB |
| Random Forest | 87.4 ± 1.2 | 87.4 ± 1.2 | 89.5 | 89.5 | 88.5 | 2.0 MB |
| Extra Trees | 88.2 ± 1.0 | 88.2 ± 1.0 | 89.6 | 89.6 | 88.9 | 3.7 MB |
| Histogram Gradient Boosting | 88.4 ± 0.8 | 88.4 ± 0.8 | 90.9 | 90.9 | 89.4 | 0.42 MB |
| k-Nearest Neighbours | 84.7 ± 1.3 | 84.8 ± 1.3 | 87.4 | 87.5 | 86.4 | 0.18 MB |
| **SVM (RBF) (chosen)** | 91.0 ± 0.6 | 91.0 ± 0.6 | 91.8 | 91.8 | 90.9 | 67 KB |
| Neural Network (MLP) | 90.1 ± 0.6 | 90.1 ± 0.7 | 92.2 | 92.2 | 91.1 | 86 KB |
| CatBoost | 89.6 ± 1.0 | 89.6 ± 1.0 | 91.6 | 91.6 | 90.2 | 0.20 MB |
| XGBoost | 88.7 ± 1.0 | 88.7 ± 1.0 | 91.1 | 91.1 | 89.3 | 0.49 MB |
| Soft Voting Ensemble | 90.6 ± 0.8 | 90.6 ± 0.8 | 92.3 | 92.3 | 91.3 | 0.71 MB |
| Stacking Ensemble | 90.5 ± 0.6 | 90.5 ± 0.6 | 92.2 | 92.2 | 91.4 | 0.71 MB |

\* *Expected test accuracy* replaces each noisy test label by the true class probabilities from the generator,
which removes label-noise luck; it is the most precise comparison of these particular fitted models.
CV values are mean ± standard deviation over the 5 outer folds.

## 4. Chosen model and why

**RBF support vector machine** (C = 3, gamma = 0.02), whose six one-vs-one margins feed a small multinomial
logistic regression that turns them into the four class probabilities. Both sit inside the standard
preprocessing pipeline.

* **Selection rule (fixed before the test set was opened, unchanged from v3.0):** the simplest family whose
  nested-CV weighted F1 is within one standard error (0.3 points) of the best. The best was the SVM at 91.0, and
  it was the only family inside that margin, so it is chosen.
* **The rule was followed even where the test set disagrees.** The MLP and both ensembles scored 0.4-0.5 points
  higher than the SVM on the test set (0.2-0.5 in expected accuracy). Those differences are a fraction of the
  ±1.7 point sampling error, and the test set is not allowed to pick the model, so the cross-validation choice
  stands.
* **Why not logistic regression any more:** with 6 marks of noise all eleven families were tied and the simplest
  won. With 2 marks of noise logistic regression is 1.4 points behind the SVM in cross-validation. The likely
  reason is that the non-additive parts of the scoring rule (the extra penalty below 75% attendance, diminishing
  returns on study hours) are no longer drowned out by noise, and a linear model cannot follow them as closely.
* **It is close to the ceiling:** expected accuracy 90.9% against a 91.8% ceiling.
* **Deployment:** 69 KB file, scikit-learn only, about 1 ms per single-row `predict_proba` (median, measured
  during training), loads in milliseconds.

### Probabilities from an SVM

An SVM has no probabilities of its own. scikit-learn's usual answer (Platt scaling on one-vs-rest scores built
from pairwise votes) was tried first and rejected: in a trial run at 3 marks of noise it gave nearly every
student about 88% confidence (CV log loss 0.37). Feeding the six pairwise margins to a multinomial logistic
regression, fitted on out-of-fold margins (`StackingClassifier`, 5 folds), brought the log loss in that trial
down to 0.28 and gives confidences that spread from just over 50% to 100%. At the final noise level its CV log
loss is 0.21, the best of the eleven families.

### Final held-out results (deployed model, evaluated once)

| Metric | Value |
|---|---|
| Accuracy | **91.8%** (95% CI 90.1-93.5, n = 1,000) |
| Weighted F1 | 91.8% |
| Macro F1 | 92.0% |
| Log loss | 0.183 |
| Errors more than one band away | 0 of 1,000 (every error is between neighbouring bands) |

**How to read 91.8%:** it equals the 91.8% ceiling, and the true rule itself scored 93.1% on these same test
labels, so this test sample was slightly easier than average. The honest estimate of accuracy in the synthetic
world is **about 91%** (nested CV 91.0 ± 0.6, expected test accuracy 90.9). Report it as "about 91% on
simulated student data, four bands, within about 1 point of the best achievable".

The confusion matrix is in `reports/figures/confusion_matrix.png`; recall is 94.2% for Low, 86.9% for Average,
93.1% for Good and 93.5% for Excellent. Average is the hardest band.

## 5. Calibration

Calibration was checked by CV on the training portion. The model was already well calibrated (CV log loss
0.208, ECE 0.008). Temperature scaling gave no gain in log loss (0.208); Platt (sigmoid) and isotonic
one-vs-rest calibration made it **worse** (0.54 and 0.38), because they break the multinomial structure. So no
calibration layer is added.

On the test set: ECE **0.018**, multiclass Brier **0.116**, log loss **0.183**
(`reports/figures/calibration_curve.png`). A "70% confident" prediction is right about 70% of the time.

## 6. What the model relies on

Permutation importance on the test set (accuracy drop when one input is shuffled, 30 repeats):
internal assessment 35.4 pts, attendance 23.8, backlogs 20.8, previous marks 15.6, study hours 11.3,
assignment score 7.4, weak subject 1.0, learning style 0.2 (`reports/figures/permutation_importance.png`).
Learning style has **no** effect in the generator, so its 0.2 points shows the size of test-set noise.

## 7. Explanations

`src/explainability.py` computes **exact interventional Shapley values over the 8 raw inputs**:

1. A fixed background group of 64 training students (stratified sample saved in the model package) defines the
   baseline: the model's average probability for a typical student.
2. For each of the 2^8 = 256 subsets of inputs, hybrid students take this student's values for the subset and
   background values for the rest; the model's average output is v(subset).
3. Each input's contribution is its Shapley value: its average marginal effect over all orders of revealing the
   inputs. With 8 inputs this is computed exactly in one batched `predict_proba` call (16,384 rows).

* **Scale:** probability of the predicted class. +0.12 means "raised the probability by 12 points".
* **Additivity:** contributions sum exactly to `p(predicted class) - baseline` (checked to 4 decimals).
* **Verified** against `shap.explainers.Exact` with the same background: identical to 14 decimals.
* **Model-agnostic:** works for any model in the pipeline (SHAP's TreeExplainer would not work on an SVM and
  would explain one-hot columns instead of the inputs a teacher types).
* **Deterministic and fast enough:** about 45 ms per student on one laptop core, cached per student.
  scikit-learn's SVM scores the 16,384 rows one at a time (about 450 ms); `src/fast_proba.py` does the same
  arithmetic as two matrix products and computes repeated rows once. It is checked against scikit-learn when the
  model loads and is used only if the two agree to 1e-9; otherwise scikit-learn's own function is used. The
  hosted site runs on a slower shared CPU; `/api/predict` reports the time in a `Server-Timing` header.
* **Limitation:** inputs are swapped independently, so some hybrid students are unusual; the coverage rows in
  the training data mean the model has seen such combinations. Shapley values explain the model, not real-world
  causes.

`explain_prediction(student)` turns the same Shapley values, re-expressed on an expected-grade scale
(Low=0 ... Excellent=3), into at most three reasons: inputs that lowered the expected grade by at least
0.30 bands are "high", by 0.08 "medium", and inputs that raised it are "positive". The text quotes the student's
own value, so it cannot contradict the numbers. If the model cannot be loaded it falls back to simple rules.
`reports/figures/shap_summary.png` shows these values for 400 test students.

`learning_path.build_learning_plan` builds 4-7 dated steps from the student's numbers (75% attendance rule,
backlog/supplementary exam planning, internal assessment targets, study hours, weak subject, preferred format).

## 8. Audit of the original pipeline (v2.0, commit 59c2c18)

Ranked by impact:

1. **Rule-based guardrails override the model.** In the backend, 3+ backlogs force "Low", etc. On the current test
   set they change 94 of 1,000 predictions and are right on only 10% of those (the model was right on 87%);
   overall accuracy falls from 91.8% to 84.5%.
2. **Explanations never looked at the model.** `explainability.py` was fixed thresholds; the "important factors"
   figure used hard-coded numbers `[92, 84, 76, 71, 66, 58]`; `feature_importance` in the metrics was empty
   because a voting ensemble has none.
3. **Unrealistic data:** 500 rows from four class-conditional blobs plus 9% label flips; the old noise ceiling
   is about 89.6%, yet CV reported 93.6 ± 3.3%, more than is achievable, so the evaluation was optimistic.
   (The committed generator does reproduce the old CSV exactly, apart from CRLF line endings.)
4. **Demo-file mismatch:** the 10,000-row demo file has independent uniform inputs; 25% of its assignment and
   internal scores were below the old training minimum (25), and 33% of rows had 4 backlogs vs 3% in training,
   so the old model was extrapolating. Its "47% Average, 6% Excellent" mix is mostly a property of the file:
   under the current generator the true mix of that file is 39% Low, 35% Average, 21% Good, 4% Excellent, and the
   current model predicts 39 / 35 / 21 / 4%.
5. **Size and latency:** a soft-voting ensemble of 1,150 forest trees (500 RF + 650 ET) plus 260 gradient-boosting rounds,
   24.5 MB, stored twice (`model_package.pkl` and `student_model.pkl`); 0.65-0.93 s per single prediction under
   load (Random Forest `n_jobs=-1` spawns threads per call), 3.5 s to load. Now 69 KB and ~1 ms.
6. **Test set used in selection:** the best model was picked by CV F1 with the *test* F1 as tie-breaker, and the
   hyper-parameters (e.g. learning rate 0.055, 260 rounds, weights 1.15/1.1) look hand-tuned.
7. **Overfitting:** the deployed model scored 100% on its own training data (Extra Trees with leaf size 1
   memorises the flipped labels).
8. **Minor:** confusion matrices stored in alphabetical class order without saying so; `generate_shap_summary.py`
   could not run against the current pipeline (8 label-encoded columns into a 12-column pipeline); four legacy
   pickles no longer used. Preprocessing *was* correctly inside the CV pipeline, so there was no scaler leakage.

## 9. Ethical considerations

* **A prediction is advice, not a verdict.** It must never decide eligibility, marks, scholarships or
  disciplinary action. Use it to start a conversation between a student and a mentor.
* **Human review:** a teacher or mentor should see the reasons and probabilities, and be able to override
  the prediction and record why.
* **Bias:** the model has no gender, caste/category, income or language inputs, but real attendance, marks and
  backlogs carry those inequalities (commuting distance, part-time work, health, disability). With real data,
  check error rates per group before use.
* **Self-fulfilling labels:** telling a student they are "Low" can lower motivation; the UI should lead with the
  plan and the changeable factors.
* **Privacy:** real student records are personal data; store only what is needed, with consent, and never commit
  them to the repository.
* **Synthetic limitation (cannot be fixed here):** the relationships, effect sizes and noise level are
  assumptions written by us, and the noise level in particular was chosen to be low. The 91% accuracy says
  nothing about real students.

## 10. Reproduce

```bash
.venv/bin/python ml/run_all.py
```

which runs, in order (each can also be run alone):

```bash
.venv/bin/python ml/generate_synthetic_dataset.py   # dataset/student_data.csv (seeded)
.venv/bin/python ml/train_model.py                  # model_package.pkl, model_metrics.json, model_manifest.json (~8 min)
.venv/bin/python ml/make_figures.py                 # reports/figures/*.png
.venv/bin/python ml/export_cohort.py                # frontend/assets/data/cohort.bin + cohort.json
```

Libraries used: Python 3.14, scikit-learn 1.9.1, numpy 2.5, pandas 3.1, xgboost 3.4.1, catboost 1.2.10,
shap 0.54.1 (only for the cross-check), matplotlib 3.11. `ml/model_manifest.json` stores the SHA-256 of the
model file; the backend checks it before loading. Latency figures depend on machine load; the values in
`model_metrics.json` were measured during training on a shared, busy laptop.
