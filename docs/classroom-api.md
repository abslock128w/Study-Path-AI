# Classrooms, marks and journeys: design and API contract

This is the contract between the backend and the two frontends (student app and staff workspace).
If the implementation has to differ, change this file in the same commit.

## 1. What the feature is

- A **class teacher** creates a **classroom** (branch, scheme, current semester, section) and uploads the
  **roster** (USN + name). The classroom has a **join code**.
- A **student** joins with the join code and their USN. Only USNs on that classroom's roster can join, each
  once. Joining creates the student's login.
- The class teacher adds **mentors** and splits the roster between them (about 20 students each). A mentor
  sees and works with only their own mentees.
- The class teacher uploads **VTU marks** (CIE + SEE per subject) as CSV for any semester. Subject codes are
  checked against the **VTU catalogue** (semesters 1 to 7, every branch that could be verified).
- For each student the system works out, from past marks, which **subject areas** (mathematics, programming,
  AI and data, ...) are weak, and **forecasts** which subjects of the current semester they are likely to
  struggle with.
- A **journey** is an ordered list of steps (read, watch, practise, solve a paper, do an assignment), each with
  a resource link. Students walk it one step at a time. Staff can write journeys, edit any step, and assign a
  journey to one student, to everyone weak in an area, or to the whole class. A student who is weak in an area
  and has no journey for it gets the built-in one automatically.
- Staff can post **assignments** (text, optional link, optional file, due date) to the class, to a mentor's
  group or to chosen students.

## 2. Roles and access

| Role (users.role) | Can |
|---|---|
| `admin`, `teacher` | Everything a class teacher can, for classrooms they created. Create classrooms. Use the existing batch console (`/console`). |
| `mentor` | Read their mentees in classrooms where they are a mentor; create, edit and assign journeys and assignments for those mentees. Cannot create classrooms, import rosters or marks, or use the batch console. |
| `student` | Read only their own profile, marks, journeys and assignments; mark their own steps and assignments done. |

A `teacher` may also be added as a mentor of someone else's classroom. Access is always decided per classroom:
class teacher = `classrooms.class_teacher_id`; mentor = a row in `classroom_mentors`.
Every "not yours" case answers **404 `not_found`** (never 403), so ids cannot be probed.

All unsafe methods need the `X-CSRF-Token` header from `GET /api/auth/session`, exactly as today. All
responses are JSON with `Cache-Control: no-store`. Errors keep today's shape:
`{"error": "human sentence", "code": "machine_code", "fields": {"name": "message"}}`.

## 3. Pages

| Path | File | Who |
|---|---|---|
| `/login` | `frontend/login.html` | everyone; after sign-in go to `user.home` |
| `/join` | `frontend/join.html` | students joining a classroom |
| `/me` | `frontend/me.html` | students |
| `/classroom` | `frontend/classroom.html` | class teachers and mentors |
| `/console` | existing | teachers and admins (batch prediction) |

## 4. Data model (tables)

`users` gains roles `mentor` and `student` and a `display_name` column.

- `classrooms(id, name, branch, scheme, semester, section, join_code UNIQUE, joining_open, class_teacher_id, created_at)`
- `classroom_mentors(classroom_id, user_id)` primary key both
- `students(id, classroom_id, usn, name, mentor_id NULL -> users.id, user_id NULL -> users.id, joined_at NULL)`,
  unique `(classroom_id, usn)`; USN stored upper-case
- `subjects(scheme, branch, semester, code, title, credits, type, areas, elective)` loaded from
  `data/vtu/subjects.csv`; `classroom_subjects` holds any extra subject a class teacher adds for one classroom
- `marks(id, student_id, subject_code, semester, cie, see, total, result, exam, updated_by, updated_at)`,
  unique `(student_id, subject_code)`; a re-upload updates the row
- `journeys(id, classroom_id, title, area, description, source ['staff'|'auto'], created_by, created_at)`
- `journey_steps(id, journey_id, position, title, description, kind, resource_url, resource_label, file_id NULL)`
- `journey_assignments(journey_id, student_id, assigned_by, assigned_at)` primary key both
- `step_progress(step_id, student_id, opened_at, completed_at)` primary key both
- `assignments(id, classroom_id, title, description, subject_code NULL, link NULL, file_id NULL, due_date NULL, audience ['class'|'mentees'|'students'], created_by, created_at)`
- `assignment_targets(assignment_id, student_id)` for audience `students` and `mentees`
- `assignment_status(assignment_id, student_id, done_at)`
- `files(id, classroom_id, name, content_type, size, data BLOB, uploaded_by, created_at)`; at most 4 MB each

Marks rules (VTU 2022 scheme, theory and lab alike unless the catalogue says otherwise): `cie` 0-50, `see` 0-50,
`total = cie + see`; `result = "pass"` when `cie >= 20`, `see >= 18` and `total >= 40`, otherwise `"fail"`.
`see` may be empty (subject without a semester-end exam): then `total = cie * 2` and the pass rule is `cie >= 20`.

Subject areas (fixed list; a subject has 1 or 2): `mathematics`, `programming`, `ai_data`, `systems`, `theory`,
`electronics`, `electrical`, `mechanical`, `civil`, `science`, `language`, `management`, `project`.

Step kinds: `read`, `watch`, `practice`, `paper`, `assignment`, `quiz`, `meet`.

## 5. Shapes used in several places

```jsonc
// User (in /api/auth/session, login and join answers)
{ "username": "1AB22CS001", "role": "student", "display_name": "Asha Rao", "home": "/me" }

// StudentSummary (roster rows)
{ "id": 12, "usn": "1AB22CS001", "name": "Asha Rao", "joined": true,
  "mentor": { "id": 4, "name": "Prof. Meera N" },          // or null
  "average": 61.4,                                           // all marks, or null if none
  "backlogs": 1,
  "weak_areas": ["mathematics"],
  "risk": "high",                                            // "high" | "medium" | "low" | null (no marks)
  "journeys": { "assigned": 1, "steps_done": 3, "steps_total": 9 } }

// Profile (GET /api/me and GET /api/students/:id)
{ "student": { "id": 12, "usn": "1AB22CS001", "name": "Asha Rao",
               "classroom": { "id": 1, "name": "CSE 6A", "branch": "CSE", "scheme": "2022", "semester": 6, "section": "A" },
               "mentor": { "id": 4, "name": "Prof. Meera N" } },
  "headline": "Mathematics is holding you back: 43% across 4 subjects, against 64% everywhere else.",
  "overall": { "average": 61.4, "backlogs": 1, "risk": "high", "subjects": 38 },
  "semesters": [ { "semester": 1, "average": 58.2,
                   "subjects": [ { "code": "BMATS101", "title": "Mathematics-I for CSE Stream", "areas": ["mathematics"],
                                   "credits": 4, "cie": 21, "see": 18, "total": 39, "result": "fail" } ] } ],
  "areas": [ { "area": "mathematics", "label": "Mathematics", "average": 43.0, "subjects": 4, "fails": 1,
               "trend": -3.5,                               // percentage points per semester, 0 if under 2 semesters
               "level": "weak",                             // "weak" | "watch" | "steady" | "strong"
               "message": "43% across 4 subjects, one not cleared. Falling about 4 points a semester." } ],
  "backlogs": [ { "code": "BMATS101", "title": "Mathematics-I for CSE Stream", "semester": 1 } ],
  "forecast": [ { "code": "BCS602", "title": "Machine Learning", "semester": 6, "areas": ["ai_data", "mathematics"],
                  "expected": 44, "low": 36, "high": 52, "risk": "high",
                  "because": "It leans on mathematics (your 43%) and AI and data (no marks yet)." } ] }

// Journey (student view; staff view has no "status" but adds "assignments")
{ "id": 7, "title": "Rebuild your mathematics", "area": "mathematics", "description": "...",
  "source": "auto", "assigned_by": "StudyPath",              // or the staff member's display name
  "done": 3, "total": 9,
  "steps": [ { "id": 70, "position": 1, "title": "Find the gaps", "description": "...", "kind": "paper",
               "resource_url": "https://...", "resource_label": "VTU model question papers",
               "file": null,                                  // or { "id": 3, "name": "sheet.pdf", "size": 120133, "url": "/api/files/3" }
               "status": "done",                              // "done" | "current" | "locked"
               "opened_at": "2026-12-08T09:30:00Z", "completed_at": "2026-12-08T10:02:00Z" } ] }

// Assignment
{ "id": 5, "title": "Unit 2 problem sheet", "description": "...", "subject": { "code": "BCS602", "title": "Machine Learning" },
  "link": "https://...", "file": { "id": 9, "name": "unit2.pdf", "size": 88211, "url": "/api/files/9" },
  "due_date": "2026-12-20", "audience": "class", "created_by": "Prof. Meera N", "created_at": "2026-12-08T08:00:00Z",
  "done": false,                                              // student view
  "done_count": 14, "target_count": 60 }                      // staff view
```

Insight rules (transparent, no black box):

- Area average = mean of `total` over that area's subjects (a subject with two areas counts in both).
- `level`: `weak` if average < 50 or the area has an uncleared fail; `watch` if 50-59.9 or trend <= -5;
  `strong` if >= 75; otherwise `steady`. Areas with no marks are left out.
- Overall `risk`: `high` if any backlog or overall average < 50 or two or more weak areas; `medium` if one weak
  area or average < 60; otherwise `low`.
- Forecast, for each catalogue subject of the classroom's current semester the student has no mark for:
  `expected` = 0.6 x (mean of the student's averages in that subject's areas, recent semesters weighted double)
  + 0.4 x overall average; if the student has no marks in any of its areas, `expected` = overall average.
  `low`/`high` = expected -/+ 8. `risk`: `high` below 50, `medium` 50-59.9, `low` otherwise. Sorted worst first.
  It is an estimate from past marks and is labelled as one everywhere.

## 6. Endpoints

### Auth (public unless stated)

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/auth/session` | | `{authenticated, user: User or null, csrf_token}` |
| `POST /api/auth/login` | `{username, password}` (a student's username is their USN) | same as session |
| `POST /api/auth/logout` | | same as today |
| `POST /api/auth/join` | `{join_code, usn, password, name?}` | creates the account, signs in, answers like login. `404 invalid_join` for a wrong code **or** a USN not on the roster (one message for both); `409 already_joined`; `403 joining_closed`; rate limited like login |
| `POST /api/auth/password` (signed in) | `{current_password, new_password}` | `{ok: true}`; other sessions of the user end |

### Catalogue (signed in)

- `GET /api/catalogue/branches` -> `{branches: [{code, name, scheme, semesters: [1,2,...]}]}`
- `GET /api/catalogue/subjects?branch=CSE&scheme=2022&semester=3` (semester optional) ->
  `{subjects: [{code, title, semester, credits, type, areas, elective}]}`
- `GET /api/journey-templates` (staff) -> `{templates: [{area, label, title, description, steps: [{title, description, kind, resource_url, resource_label}]}]}`

### Classrooms (staff)

- `GET /api/classrooms` -> `{classrooms: [Classroom]}` where
  `Classroom = {id, name, branch, scheme, semester, section, my_role: "class_teacher"|"mentor", class_teacher: "name", student_count, joined_count, mentor_count, joining_open, join_code}` (`join_code` only for the class teacher)
- `POST /api/classrooms` `{name, branch, scheme, semester, section?}` (teacher/admin) -> `{classroom}` 201
- `GET /api/classrooms/:id` -> `{classroom, summary: {with_marks, average, risk: {high, medium, low}, weak_areas: [{area, label, students}], marks_semesters: [1,2,3]}}`; a mentor's summary covers only their mentees
- `PATCH /api/classrooms/:id` `{name?, semester?, section?, joining_open?}` (class teacher) -> `{classroom}`
- `POST /api/classrooms/:id/join-code` (class teacher) -> `{classroom}` with a new code
- `DELETE /api/classrooms/:id` (class teacher) -> `{ok: true}`; removes its students' accounts too

### Roster (class teacher unless stated)

- `GET /api/classrooms/:id/students?q=&mentor=<userId|none>&risk=` (staff; mentors get only their mentees) -> `{students: [StudentSummary]}`
- `POST /api/classrooms/:id/students` `{usn, name}` -> `{student}` 201
- `POST /api/classrooms/:id/students/import` multipart `file` (CSV: `usn,name[,mentor]`, `mentor` = a mentor's username) -> `{added, updated, errors: [{row, error}]}`
- `PATCH /api/students/:sid` `{name?, mentor_id?}` (`mentor_id: null` clears) -> `{student}`
- `DELETE /api/students/:sid` -> `{ok: true}`
- `POST /api/students/:sid/reset-access` -> `{ok: true}`; deletes the student's login so they can join again
- `GET /api/students/:sid` (staff with access) -> `Profile`
- `GET /api/students/:sid/journeys` (staff with access) -> `{journeys: [Journey with status]}`

### Mentors (class teacher)

- `GET /api/classrooms/:id/mentors` (staff) -> `{mentors: [{id, username, name, student_count}]}`
- `POST /api/classrooms/:id/mentors` `{username, name?, password?}` -> `{mentor, created: true|false, temporary_password?}`.
  Unknown username: creates a `mentor` account; when no password is sent a random one is generated and returned
  this one time. Known `teacher`/`mentor` username: just adds them. Known student/admin username: `409`.
- `DELETE /api/classrooms/:id/mentors/:uid` -> `{ok: true}`; their mentees become unassigned
- `POST /api/classrooms/:id/mentors/auto-assign` `{group_size?: 20, only_unassigned?: true}` -> `{assigned, groups: [{mentor: name, students: n}]}`; USN order, filled evenly

### Marks

- `GET /api/classrooms/:id/marks/template?semester=3` (class teacher) -> `text/csv` download with header
  `usn,name,subject_code,subject_title,cie,see` and one row per student x catalogue subject
- `POST /api/classrooms/:id/marks/import` multipart `file` (class teacher). CSV columns: `usn, subject_code, cie, see`;
  optional `semester, subject_title, exam`. Extra columns are ignored. ->
  `{imported, updated, errors: [{row, usn, subject_code, error}], unknown_subjects: ["XYZ101"]}`.
  A subject code missing from the catalogue is accepted only when the row has `semester` and `subject_title`
  (it is then stored for this classroom with area `[]`); otherwise it is a row error.
- `GET /api/classrooms/:id/marks?semester=3` (staff; mentors get their mentees) ->
  `{semester, subjects: [{code, title, areas}], rows: [{student_id, usn, name, marks: {"BCS301": {cie, see, total, result}}}]}`

### Journeys

- `GET /api/classrooms/:id/journeys` (staff) -> `{journeys: [{id, title, area, description, source, created_by, steps: n, assigned: n, completed: n, mine: bool}]}`
- `POST /api/classrooms/:id/journeys` `{title, area?, description?, steps?: [Step], template?: "mathematics"}` -> `{journey}` 201 (`template` copies the built-in steps)
- `GET /api/journeys/:jid` -> `{journey: {..., steps: [...], assignments: [{student_id, usn, name, done, total}]}}`
- `PATCH /api/journeys/:jid` `{title?, area?, description?}` -> `{journey}`
- `PUT /api/journeys/:jid/steps` `{steps: [{id?, title, description?, kind, resource_url?, resource_label?, file_id?}]}` -> `{journey}`;
  the array is the new order; a step sent with its `id` keeps students' progress; steps left out are deleted;
  1 to 30 steps; `resource_url` must be `http(s)://`
- `DELETE /api/journeys/:jid` -> `{ok: true}`
- `POST /api/journeys/:jid/assign` `{student_ids?: [..], weak_area?: "mathematics", everyone?: true}` -> `{assigned, already}`
- `DELETE /api/journeys/:jid/assign/:sid` -> `{ok: true}`

Class teachers may edit every journey of their classroom, including `auto` ones. Mentors may create journeys,
edit the ones they created, and assign or unassign only their own mentees.

### Assignments and files

- `GET /api/classrooms/:id/assignments` (staff) -> `{assignments: [Assignment]}`
- `POST /api/classrooms/:id/assignments` multipart: `title`, `description?`, `subject_code?`, `link?`, `due_date?` (YYYY-MM-DD),
  `audience` (`class` class teacher only | `mentees` | `students`), `student_ids?` (comma separated), `file?` -> `{assignment}` 201
- `PATCH /api/assignments/:aid` JSON `{title?, description?, link?, due_date?}`; `DELETE /api/assignments/:aid`
- `POST /api/classrooms/:id/files` multipart `file` (staff) -> `{file: {id, name, size, url}}` (for journey steps)
- `GET /api/files/:fid` -> the file as a download (`Content-Disposition: attachment`), for staff of that classroom
  and for students who can see the journey step or assignment it belongs to. Allowed types: pdf, docx, pptx, xlsx,
  txt, csv, png, jpg; 4 MB.

### Student

- `GET /api/me` -> `Profile`
- `GET /api/me/journeys` -> `{journeys: [Journey]}`. Before answering, any area with `level: "weak"` that has no
  journey assigned gets the built-in journey for that area (`source: "auto"`).
  Step status: the first step not completed is `current`; later ones are `locked`.
- `POST /api/me/steps/:stepId/open` -> `{ok: true}` (records the first time the resource was opened; only for a `current` or `done` step)
- `POST /api/me/steps/:stepId/complete` -> `{journey}`; `409 step_locked` unless the step is `current`
- `GET /api/me/assignments` -> `{assignments: [Assignment]}` newest first
- `POST /api/me/assignments/:aid/done` `{done: true|false}` -> `{assignment}`

## 7. Demo data

`.venv/bin/python backend/manage.py seed-demo` creates one classroom ("CSE 6A", VTU 2022 scheme, semester 6),
60 students, 3 mentors with 20 mentees each, marks for semesters 1 to 5, and a few joined students. All names
are invented. It writes the demo logins to `instance/demo_credentials.txt` and prints nothing secret.
