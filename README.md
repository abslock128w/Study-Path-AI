# StudyPath AI

**Student Performance Prediction and Personalized Learning Path**

StudyPath AI takes eight facts about a student (attendance, marks, study hours, backlogs and so on), predicts
which performance band they are heading for (Low, Average, Good or Excellent), explains which inputs pushed the
prediction up or down, and builds a week-by-week learning plan. Teachers get a private console for scoring a
whole class from a spreadsheet.

> The training data is **synthetic**. No real student is in it. See [reports/MODEL_CARD.md](reports/MODEL_CARD.md)
> for what the numbers do and do not mean.

## What is in the project

| Part | What it does |
|---|---|
| **Public site** (`/`) | A scroll-driven, animated experience. 10,000 simulated students are drawn as a live 3D particle cohort that rearranges itself as the story is told. The instrument section runs a real prediction and shows the outcome, class probabilities, the reasons, advisories and a learning plan. |
| **What-if simulator** | Changes one habit at a time (attendance, study hours, backlogs) and shows how the prediction moves. |
| **Model section** | Compares all 11 trained models, shows the confusion matrix, the accuracy ceiling and which inputs matter most. |
| **Teacher console** (`/console`) | Sign-in required. Upload a CSV or Excel file of up to 20,000 students, filter and search the results, download them, and browse the history of single predictions. |
| **API** (`/api/...`) | JSON endpoints behind the site. Listed below. |

## Run it

Requirements: Python 3.11 or newer.

```bash
python3 -m venv .venv
```

```bash
.venv/bin/python -m pip install -r requirements-dev.txt
```

```bash
.venv/bin/python backend/app.py
```

Then open <http://127.0.0.1:5050/>. (Port 5000 is used by AirPlay on macOS, so the app uses 5050. Change it with
`PORT` in `.env`.)

The trained model is already in the repository, so there is nothing to train before the first run.

### Teacher sign-in

The first time the server starts it creates one account named `teacher` with a random password and writes it to
`instance/initial_credentials.txt` (readable only by you). Open that file, sign in at
<http://127.0.0.1:5050/console>, then change the password and delete the file:

```bash
.venv/bin/python backend/manage.py set-password teacher
```

Other account commands:

```bash
.venv/bin/python backend/manage.py list-users
```

```bash
.venv/bin/python backend/manage.py create-user alice
```

To choose the first account yourself, set `STUDYPATH_ADMIN_USER` and `STUDYPATH_ADMIN_PASSWORD` before the first
start. All settings are documented in [.env.example](.env.example); copy it to `.env` to use it.

### Tests

```bash
.venv/bin/python -m pytest -q
```

The suite has 222 tests covering sign-in, CSRF, access control, validation, uploads, headers and the model.

## The model

| | |
|---|---|
| Deployed model | Logistic regression (scikit-learn), 4.9 KB |
| Data | 5,000 synthetic students, 4,000 for training and 1,000 held out |
| Test accuracy | 78.4% (macro F1 78.8%) |
| Best possible accuracy on this data | about 76% (see below) |
| Models compared | Logistic Regression, Random Forest, Extra Trees, Histogram Gradient Boosting, k-NN, SVM, MLP, CatBoost, XGBoost, soft-voting ensemble, stacking ensemble |

**Why not 95%?** The data generator adds random noise to every student's final score to stand in for everything
the eight inputs cannot see (health, exam-day luck, teaching quality). Because the generator is known, the best
accuracy *any* model could reach can be calculated exactly: about 76%. The deployed model sits at that ceiling
(78.4% on this particular test set is within sampling error of it). An accuracy far above the ceiling would mean
the model had memorised the test set, not that it was better.

**Why logistic regression?** All eleven models land within about two points of each other. With nested
cross-validation and the one-standard-error rule, the simplest model that is statistically tied with the best is
chosen. It is also the easiest to explain: each prediction comes with exact Shapley contributions for the eight
inputs.

**Advisories instead of overrides.** Hard rules (for example attendance below 75%) do not change the model's
prediction. They are shown next to it as advisories, so the teacher sees both the statistical prediction and the
rule that applies.

Reproduce everything (data, training, figures, the cohort file used by the site):

```bash
.venv/bin/python ml/run_all.py
```

Figures are written to `reports/figures/`. The full write-up, including calibration and limitations, is in
[reports/MODEL_CARD.md](reports/MODEL_CARD.md).

## API

| Method and path | Access | Purpose |
|---|---|---|
| `GET /api/health` | public | Server and model status |
| `GET /api/model` | public | Metrics for all models, confusion matrix, importances |
| `POST /api/predict` | public | Predict one student. Returns the class, probabilities, contributions, advisories and learning plan |
| `POST /api/simulate` | public | What-if scenarios for one student |
| `GET /api/auth/session` | public | Session state and CSRF token |
| `POST /api/auth/login`, `POST /api/auth/logout` | public / signed in | Sign in and out |
| `POST /api/batch` | teacher | Score an uploaded CSV or XLSX file |
| `GET /api/history`, `GET /api/stats` | teacher | Saved predictions and summary |

Example:

```bash
curl -s http://127.0.0.1:5050/api/predict -H 'Content-Type: application/json' -d '{"attendance":82,"previous_marks":71,"study_hours":3,"assignment_score":75,"internal_score":70,"backlogs":0,"weak_subject":"database","learning_style":"visual"}'
```

Batch files need the columns `attendance, previous_marks, study_hours, assignment_score, internal_score, backlogs,
weak_subject, learning_style`. Optional: `name, usn, department, semester`. A 10,000-row sample is in
`dataset/project_batch_students_10000.csv`.

## Security

- **Accounts:** passwords are hashed with scrypt. Sessions are stored on the server, rotated at sign-in and
  expire. Repeated failed sign-ins lock that username for the address they came from, so an outsider guessing
  passwords cannot lock the real teacher out.
- **CSRF:** every request that changes something must carry the session's CSRF token.
- **Access control:** batch upload, history and statistics are teacher-only. The public site can only run single
  predictions.
- **Input validation:** every field is type- and range-checked. Uploads are limited in size, rows, columns and
  file type, and spreadsheets are checked for hostile structure before they are parsed.
- **Bounded history:** only the latest 5,000 predictions are kept (`STUDYPATH_HISTORY_MAX_ROWS`). No name, address
  or browser details are stored with them.
- **Spreadsheet safety:** cells that start with `=`, `+`, `-` or `@` are neutralised so an uploaded name cannot
  run as a formula when the results are opened in Excel.
- **Browser hardening:** strict Content-Security-Policy (no inline scripts, no third-party hosts), `nosniff`,
  frame blocking, referrer and permissions policies. All server data is written to the page as text, never as HTML.
- **Rate limits** on every API route, tighter on sign-in and uploads.
- **Model integrity:** the model file's SHA-256 is checked against `ml/model_manifest.json` before it is loaded,
  and the app refuses to start if the check cannot be made.
- **No third-party requests:** fonts and scripts are served from this app. Nothing is loaded from a CDN.

The project had an independent security review; its findings are fixed and covered by tests.

For a deployment on a real server: serve over HTTPS and set `STUDYPATH_HTTPS=1`, set `SECRET_KEY` and
`STUDYPATH_TRUSTED_HOSTS`, set `STUDYPATH_PROXY_COUNT` if a reverse proxy sits in front, keep `FLASK_DEBUG=0`, and
run behind a production WSGI server such as gunicorn or waitress rather than the Flask development server.

## Project layout

```text
backend/          Flask app: factory, config, auth, security headers, validation, batch, routes
src/              Shared logic: database, features, explainability, learning plan, advisories
ml/               Data generator, training, figures, cohort export, trained model + metrics
frontend/         Static site served by Flask (no build step)
  css/            Design tokens, base components, site and console styles
  js/core/        Scroll, reveal, cursor, API client, 3D stage
  js/sections/    One module per section of the page
  js/gl/          WebGL2 particle cohort and signal orb (with canvas fallbacks)
  dev/            Stand-alone test pages for the two 3D scenes; served only when STUDYPATH_DEV_PAGES=1
  vendor/         GSAP and Lenis, self-hosted (licences in vendor/THIRD_PARTY.txt)
dataset/          Synthetic training data and a 10,000-row sample batch file
reports/          Model card and figures
tests/            pytest suite for the backend
studypath-ai/     An earlier React prototype, kept for reference; not used by the app
```

## Tech stack

Python, Flask, flask-limiter, SQLite, pandas, NumPy, scikit-learn (training also uses CatBoost, XGBoost and
matplotlib). Frontend: plain HTML, CSS and ES modules, WebGL2, GSAP and Lenis.

## Limits to be honest about

- The data is simulated. Before any real use the model must be retrained and validated on real, consented and
  anonymised student records.
- A prediction is a prompt for a conversation with the student, not a verdict.
- The Flask development server is for demos. Use a production server for anything public.
