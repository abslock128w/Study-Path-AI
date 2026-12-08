# StudyPath AI

**Student Performance Prediction and Personalized Learning Path**

StudyPath AI takes eight facts about a student (attendance, marks, study hours, backlogs and so on), predicts
which performance band they are heading for (Low, Average, Good or Excellent), explains which inputs pushed the
prediction up or down, and builds a week-by-week learning plan. Teachers get a private console for scoring a
whole class from a spreadsheet.

Around that sits a **classroom**: a class teacher creates a class for a VTU scheme and branch, students join it
with a code, mentors each look after about twenty students, marks come in by CSV with real VTU subject codes, and
every student sees what they are weak at, which coming subjects are likely to be hard, and a step-by-step
**journey** their teacher gave them to fix it.

> The training data is **synthetic**. No real student is in it. See [reports/MODEL_CARD.md](reports/MODEL_CARD.md)
> for what the numbers do and do not mean.

## What is in the project

| Part | What it does |
|---|---|
| **Public site** (`/`) | A scroll-driven, animated experience. 10,000 simulated students are drawn as a live 3D particle cohort that rearranges itself as the story is told. The instrument section runs a real prediction and shows the outcome, class probabilities, the reasons, advisories and a learning plan. |
| **What-if simulator** | Changes one habit at a time (attendance, study hours, backlogs) and shows how the prediction moves. |
| **Model section** | Compares all 11 trained models, shows the confusion matrix, the accuracy ceiling and which inputs matter most. |
| **Sign in and join** (`/login`, `/join`) | One sign-in for students, mentors and teachers. A student joins with the class code from their teacher and their USN, and chooses a password. Only USNs on that class's roster can join. |
| **Student page** (`/me`) | Marks for every semester by subject, weak and strong subject areas, a forecast for the subjects coming up, the journeys assigned to them (complete a step to unlock the next) and assignments with files. |
| **Classroom workspace** (`/classroom`) | For class teachers and mentors: create a class, import the roster, add mentors and spread students across them, upload marks, see who needs attention, build and assign journeys, set assignments. A mentor sees only their own students. |
| **VTU catalogue** | 17,120 subjects across the 2018, 2021, 2022 and 2025 schemes and every branch, with credits and maximum marks. A class sees only the subjects of its own scheme and branch. Sources are listed in [data/vtu/SOURCES.md](data/vtu/SOURCES.md). |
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

### Try the classroom with demo data

This creates a class "CSE 6A" (2022 scheme, Computer Science) with 60 students, 3 mentors, marks for five
semesters, a journey and two assignments. The demo accounts and their passwords are written to
`instance/demo_credentials.txt`.

```bash
.venv/bin/python backend/manage.py seed-demo
```

Sign in at <http://127.0.0.1:5050/login> as the demo teacher, a mentor or one of the students. To start from
your own class instead, sign in as a teacher and open <http://127.0.0.1:5050/classroom>.

### How a class is set up

1. The class teacher creates the class: name, scheme, branch and current semester.
2. They import the roster as CSV (`usn,name` and optionally `mentor`) and add mentors. "Auto-assign" spreads the
   students evenly, for example 20 each for 60 students and 3 mentors.
3. They give students the class code. Each student opens `/join`, enters the code and their USN, and chooses a
   password.
4. For each semester the teacher downloads a marks template (the roster and that semester's subject codes),
   fills in CIE and SEE marks and uploads it.
5. The app works out each student's subject areas (mathematics, programming, electronics and so on), marks them
   weak, watch, steady or strong, and forecasts the subjects still to come from the marks in the same area.
6. The teacher or mentor builds a journey (from a template or from scratch), edits its steps and gives it to one
   student, to everyone weak in an area, or to the whole class.

### Tests

```bash
.venv/bin/python -m pytest -q
```

The suite has 539 tests covering sign-in, CSRF, access control for every role, validation, uploads, headers, the
classroom features, both databases and the model. To run it against PostgreSQL as well:

```bash
STUDYPATH_TEST_DATABASE_URL=postgresql://localhost/studypath_test .venv/bin/python -m pytest -q
```

## Hosting

The site is set up for [Vercel](https://vercel.com) with a [Neon](https://neon.tech) PostgreSQL database. The
whole procedure, the settings and the limits are in [docs/deploy.md](docs/deploy.md). In short:

```bash
scripts/deploy_vercel.sh --prod
```

Locally the app keeps using a SQLite file. It switches to PostgreSQL when `DATABASE_URL` is set.

## The model

| | |
|---|---|
| Deployed model | RBF support vector machine with a logistic-regression probability layer (scikit-learn), 69 KB |
| Data | 5,000 synthetic students, 4,000 for training and 1,000 held out |
| Test accuracy | 91.8% (macro F1 92.0%), four bands |
| Honest estimate | about 91% (nested cross-validation 91.0 ± 0.6) |
| Best possible accuracy on this data | about 92% (see below) |
| Models compared | Logistic Regression, Random Forest, Extra Trees, Histogram Gradient Boosting, k-NN, SVM, MLP, CatBoost, XGBoost, soft-voting ensemble, stacking ensemble |

**What the 91% means.** The students are simulated. The generator adds random noise to every student's final
score to stand in for everything the eight inputs cannot see (health, exam-day luck, teaching quality), and that
noise level decides how accurate any model can be. Because the generator is known, the best accuracy *any* model
could reach can be calculated exactly: about 92% with the current 2 marks of noise. The deployed model sits
within about one point of that ceiling. An earlier version of this project used 6 marks of noise, where the
ceiling was about 76% and the model scored about 75%. So the number describes the simulation, and says nothing
about how well real students could be predicted. `reports/MODEL_CARD.md` has the details.

**Why an SVM?** With nested cross-validation and the one-standard-error rule, the simplest model that is
statistically tied with the best is chosen. At this noise level the SVM was the best in cross-validation and no
simpler model was tied with it. Each prediction still comes with exact Shapley contributions for the eight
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
| `POST /api/auth/join`, `POST /api/auth/password` | public / signed in | Join a class with its code and a USN; change your password |
| `GET /api/catalogue/...` | signed in | Schemes, branches and the subjects of one scheme, branch and semester |
| `/api/classrooms/...`, `/api/students/...` | class teacher, mentor | Classes, roster, mentors, marks, student profiles |
| `/api/journeys/...`, `/api/classrooms/:id/assignments` | class teacher, mentor | Journeys, their steps and who has them; assignments and files |
| `GET /api/me`, `/api/me/journeys`, `/api/me/assignments` | student | The signed-in student's own marks, insights, journeys and assignments |

The classroom endpoints, their access rules and the rules behind the insights are specified in
[docs/classroom-api.md](docs/classroom-api.md).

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
  predictions. In a classroom a student can read only their own data, a mentor only their own students, and a
  class teacher only their own classes. Every rule lives in one file (`backend/access.py`) and a test walks
  every endpoint as every role.
- **Joining:** a student needs both the class code and a USN that the teacher put on the roster, and a USN can
  be claimed once. A teacher can reset a student's access if they forget their password.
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
backend/          Flask app: factory, config, auth, access rules, security headers, validation, batch,
                  classrooms, journeys, catalogue, routes
src/              Shared logic: database, insights and forecast, features, explainability, learning plan
data/vtu/         VTU subject catalogue (subjects.csv, branches.csv) and its sources
data/             Journey templates (journey_templates.json)
docs/             Classroom API contract, interface kit notes, hosting guide
scripts/          Deployment helpers
wsgi.py           Entry point for hosting
ml/               Data generator, training, figures, cohort export, trained model + metrics
frontend/         Static site served by Flask (no build step)
  css/            Design tokens, base components, site, console and app styles
  js/core/        Scroll, reveal, cursor, API client, 3D stage
  js/sections/    One module per section of the public page
  js/app/         Shared parts of the signed-in pages: shell, forms, tables, dialogs, backdrop
  js/me/          Student page
  js/classroom/   Classroom workspace
  js/gl/          WebGL2 particle cohort and signal orb (with canvas fallbacks)
  dev/            Stand-alone test pages for the two 3D scenes; served only when STUDYPATH_DEV_PAGES=1
  vendor/         GSAP and Lenis, self-hosted (licences in vendor/THIRD_PARTY.txt)
dataset/          Synthetic training data and a 10,000-row sample batch file
reports/          Model card and figures
tests/            pytest suite for the backend
studypath-ai/     An earlier React prototype, kept for reference; not used by the app
```

## Tech stack

Python, Flask, flask-limiter, SQLAlchemy Core on SQLite (local) or PostgreSQL (hosted, Neon), pandas, NumPy,
scikit-learn (training also uses CatBoost, XGBoost and matplotlib). Frontend: plain HTML, CSS and ES modules,
WebGL2, GSAP and Lenis. Hosting: Vercel.

## Limits to be honest about

- The data is simulated. Before any real use the model must be retrained and validated on real, consented and
  anonymised student records.
- A prediction is a prompt for a conversation with the student, not a verdict.
- The Flask development server is for demos. Use a production server for anything public.
- The forecast for coming subjects is a simple, explainable rule (the student's average in the same subject
  area, pulled towards their overall average), not a trained model. It says where to look, not what will happen.
- The VTU catalogue was compiled from published scheme documents. The 2017 and 2015 schemes are not included,
  most 2025-scheme branches are published only up to semester 4, and open electives appear as placeholder rows.
  Check a semester's subject list against your college's before uploading marks.
