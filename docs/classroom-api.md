# Classrooms, marks and journeys: design and API contract

This is the contract between the backend and the two frontends (student app and staff workspace).
If the implementation has to differ, change this file in the same commit.

## 1. What the feature is

- A **class teacher** creates a **classroom** (one VTU scheme, one branch, current semester 1-8, section) and
  uploads the **roster** (USN + name). The classroom has a **join code**.
- A **student** joins with the join code and their USN. Only USNs on that classroom's roster can join, each
  once. Joining creates the student's login. After the class teacher resets a student's access, that student's
  next join also needs a one-time **personal code** the class teacher was shown.
- The class teacher adds **mentors** and splits the roster between them (about 20 students each). A mentor
  sees and works with only their own mentees.
- The class teacher uploads **VTU marks** (CIE + SEE per subject) as CSV for any semester. Subject codes are
  checked against the **VTU catalogue** of the classroom's scheme and branch (several schemes, semesters 1 to 8).
- For each student the system works out, from past marks, which **subject areas** (mathematics, programming,
  AI and data, ...) are weak, and **forecasts** which subjects of the current semester they are likely to
  struggle with.
- A **journey** is an ordered list of steps (read, watch, practise, solve a paper, do an assignment), each with
  a resource link. Students walk it one step at a time. Staff can write journeys, edit any step, and assign a
  journey to one student, to everyone weak in an area, or to the whole class. A student who is weak in an area
  and has no journey for it gets the built-in one automatically (for their three weakest areas at most, so
  nobody opens their page to eight journeys).
- Staff can post **assignments** (text, optional link, optional file, due date) to the class, to a mentor's
  group or to chosen students.

**Scheme + branch rule.** A classroom has exactly one scheme and one branch. Everything a student or staff
member sees for that classroom (subject pickers, marks template, marks grid, profile semesters, forecast,
assignment subjects) contains only catalogue subjects with `scheme = classroom.scheme AND branch =
classroom.branch`: nothing more, nothing less. Marks of a code that later disappears from that catalogue are
kept in the database but not shown.

## 2. Roles and access

| Role (users.role) | Can |
|---|---|
| `admin`, `teacher` | Everything a class teacher can, for classrooms they created. Create classrooms. Use the existing batch console (`/console`). |
| `mentor` | Read their mentees in classrooms where they are a mentor; create, edit and assign journeys and assignments for those mentees. Cannot create classrooms, import rosters or marks, or use the batch console. |
| `student` | Read only their own profile, marks, journeys and assignments; mark their own steps and assignments done. |

A `teacher` may also be added as a mentor of someone else's classroom. Access is always decided per classroom:
class teacher = `classrooms.class_teacher_id`; mentor = a row in `classroom_mentors`.

Status codes for "not allowed":

- Every "does not exist" or "not yours" case answers **404 `not_found`**, so ids cannot be probed (a classroom
  you have no part in, a student who is not your mentee, a file you cannot see, ...).
- **403 `forbidden`** only when the caller can already see the thing or the role can never use the endpoint:
  a student on a staff endpoint, staff on `/api/me/...`, a mentor of the classroom asking for a class-teacher
  action (import, mentors, join code, roster changes, class-wide assignment), a mentor editing a journey or
  assignment someone else created, a mentor creating a classroom.
- No login: **401 `auth_required`** (checked before CSRF and access).
- An integer id in a URL above 2147483647 (the largest id) answers the ordinary **404 `not_found`** (before the
  login check, like an unknown URL). An id above that in a JSON body or form is a `400 validation_error` on that
  field ("Not a known id.").
- When two requests change the same thing at the same moment and the database refuses one of them (and the
  endpoint has no more specific answer listed below), the answer is **409 `conflict`** "Someone else changed this
  at the same moment. Please try again." Never a 500.

All unsafe methods need the `X-CSRF-Token` header from `GET /api/auth/session`, exactly as today (missing or
wrong: `403 csrf_failed`). All responses are JSON with `Cache-Control: no-store` (except the CSV template and
file downloads, which are also `no-store`). Errors keep today's shape:
`{"error": "human sentence", "code": "machine_code", "fields": {"name": "message"}}`.
Validation errors are `400 validation_error` with one message per field in `fields`; journey steps use keys
like `steps[2].resource_url`.

Rate limits per client address (429 `rate_limited`): login, join and password change 5/min; marks and roster
imports 10/min; file uploads and assignment creation 20/min; other classroom writes 60/min; classroom reads
300/min. On a serverless host each instance counts separately (memory storage).

Security notes (sign-in throttle):

- Wrong passwords (and wrong join attempts, including wrong personal codes) are counted per **name and client
  address**: after 5 the name is locked **for that address only** (`429 account_locked`, the lock doubles with
  each further failure). A successful sign-in clears only the counter of that name at that address; a lock that
  someone earned for the same name from another address stays until it runs out.
- Failures are also counted per client address across all names (20 per 15 minutes; 100 on Vercel), and a
  successful sign-in does **not** reset that count (it only takes back its own attempt), so guesses across many
  USNs cannot be hidden between sign-ins to one's own account. That count expires by its 15-minute window.
- Classmates behind one college address share that address: its per-address count, and the lock of a name at
  that address.

## 3. Pages

| Path | File | Who |
|---|---|---|
| `/login` | `frontend/login.html` | everyone; after sign-in go to `user.home` |
| `/join` | `frontend/join.html` | students joining a classroom |
| `/me` | `frontend/me.html` | students |
| `/classroom` | `frontend/classroom.html` | class teachers and mentors |
| `/console` | existing | teachers and admins (batch prediction) |

Each page answers 404 until its file exists; headers and caching are the same as `/console`.

## 4. Data model (tables)

`users` gains roles `mentor` and `student` and a `display_name` column. Usernames are unique without regard to
case (a unique index on `lower(username)`). Old SQLite files are migrated in place (the users table is rebuilt
with ids, password hashes and logins kept; newer columns are added on start), and older PostgreSQL databases
are upgraded on start the same way (schema version 5).

Usernames: a student's username is their USN. A **new staff account** (mentor creation, `manage.py create-user`,
the first account from `STUDYPATH_ADMIN_USER`) needs an ASCII username of 3 to 40 characters: lower-case
letters, digits, `.`, `_` and `-`, starting with a letter (typed upper case is lowered), and it must not look like
a VTU USN (digit, 2 letters, 2 digits, 2-3 letters, 3 digits, any case). Field errors on `username`:
"Use letters, digits, dots, underscores or hyphens." / "A staff username cannot look like a USN."

- `classrooms(id, name, branch, scheme, semester 1-8, section, join_code UNIQUE, joining_open, class_teacher_id, created_at)`
- `classroom_mentors(classroom_id, user_id)` primary key both
- `students(id, classroom_id, usn, name, mentor_id NULL -> users.id, user_id NULL -> users.id, joined_at NULL,
  rejoin_code_hash NULL)`, unique `(classroom_id, usn)`; USN stored upper-case. `rejoin_code_hash` is a scrypt
  hash of the pending personal code after a reset (the code itself is never stored)
- `subjects(scheme, branch, semester, code, title, credits, type, areas, elective, cie_max, see_max)` loaded from
  `data/vtu/subjects.csv`, **unique `(scheme, branch, code)`**, indexed `(scheme, branch, semester)`. The table is
  re-filled (one transaction, bulk inserts) only when the SHA-256 of the file, or the version of the row rules,
  changes. There is no per-classroom subject table: only catalogue subjects are accepted.
  Row rules: an empty `see_max` means the course has no semester-end exam (`see_max` 0, a CIE-only subject); an
  empty `cie_max` is taken as 50 only when `see_max` is empty or 50, otherwise the row is skipped; a value that
  is not a whole number from 0 to 200, a `cie_max` of 0, and summary lines ("Total", "Total Credits", ...) are
  skipped (counted in the sync log, never replaced by a default).
- `marks(id, student_id, subject_code, semester, cie, see, total, result, exam, updated_by, updated_at)`,
  unique `(student_id, subject_code)`; a re-upload updates the row; `semester` comes from the catalogue;
  `result` is `pass`, `fail` or `pending`
- `journeys(id, classroom_id, title, area, description, source ['staff'|'auto'], created_by, created_at)`;
  at most one `auto` journey per (classroom, area)
- `journey_steps(id, journey_id, position, title, description, kind, resource_url, resource_label, file_id NULL)`
- `journey_assignments(journey_id, student_id, assigned_by, assigned_at)` primary key both
- `step_progress(step_id, student_id, opened_at, completed_at)` primary key both
- `assignments(id, classroom_id, title, description, subject_code NULL, link NULL, file_id NULL, due_date NULL, audience ['class'|'mentees'|'students'], created_by, created_at)`
- `assignment_targets(assignment_id, student_id)` for audience `students` and `mentees` (fixed when posted)
- `assignment_status(assignment_id, student_id, done_at)`
- `files(id, classroom_id, name, content_type, size, data BLOB, uploaded_by, created_at)`; at most 4 MiB each and
  at most 200 MB per classroom in total (`STUDYPATH_FILE_QUOTA_MB`). A file is deleted when the last step or
  assignment using it goes (steps replaced, journey or assignment deleted); a file nothing uses is deleted at
  the next upload in its classroom once it is 24 hours old
- `meta(key, value)`: schema version and the catalogue file hash

Marks rules. Each subject has its own maxima `cie_max` / `see_max` from the catalogue (2022: 50 + 50; 2018:
40 + 60; a CIE-only subject has `see_max` 0). Imported marks are checked against them.
`total` is a **percentage**: `(cie + see) / (cie_max + see_max) x 100` (which is simply `cie + see` for 50 + 50).
Pass rules are one small table in `backend/catalogue.py` keyed by scheme
(minimum CIE %, minimum SEE %, minimum total %), taken from VTU's regulations (cited in `data/vtu/SOURCES.md`):
2022 and 2018: CIE >= 40 %, SEE >= 35 %, total >= 40 %; 2025 and 2021: CIE >= 40 %, SEE >= 36 % (18/50),
total >= 40 %. Unlisted schemes use the 2022 values. `result` is `"pass"`, `"fail"` or `"pending"`:

- CIE-only subject (`see_max` 0): `see` must be empty or 0 (stored as null); `total = cie / cie_max x 100`; only the
  CIE minimum decides `pass` / `fail`.
- Subject with an SEE (`see_max > 0`) and both marks: the three minimums decide `pass` / `fail`.
- Subject with an SEE but **no SEE mark yet**: the mark is **provisional**. `see` is null, `total` is the CIE
  percentage, `"provisional": true`, and `result` is `"pending"` when the CIE minimum is met, `"fail"` only when
  CIE is below the CIE minimum (the student may not sit the exam).
- `total`, `result` and `provisional` are worked out from `cie`, `see` and the current catalogue maxima whenever
  marks are read, so marks saved earlier (an empty SEE once counted as a pass) read by these rules.

Subject areas (fixed list; a subject has 1 or 2): `mathematics`, `programming`, `ai_data`, `systems`, `theory`,
`electronics`, `electrical`, `mechanical`, `civil`, `science`, `language`, `management`, `project`.

Step kinds: `read`, `watch`, `practice`, `paper`, `assignment`, `quiz`, `meet`.

Text limits: titles 160, descriptions 2,000, names 120. Links (`resource_url`, `link`): an `http://` or `https://`
URL of at most 500 characters containing only printable ASCII (characters 0x21-0x7E: no spaces, control
characters, invisible or right-to-left marks, or non-ASCII letters; percent-encode them). Anything else is a field
error: "Must be an http:// or https:// link of at most 500 characters, using only plain keyboard characters (no
spaces)."

## 5. Shapes used in several places

```jsonc
// User (in /api/auth/session, login and join answers). display_name falls back to the username.
{ "username": "1AB22CS001", "role": "student", "display_name": "Asha Rao", "home": "/me" }
// home: "/me" for students, "/classroom" for mentors, teachers and admins

// StudentSummary (roster rows; POST/PATCH student answers have the first seven keys)
{ "id": 12, "usn": "1AB22CS001", "name": "Asha Rao", "joined": true,
  "joined_at": "2026-12-08T09:30:00Z",                       // or null (never joined, or access reset)
  "needs_invite": false,                                     // true: reset, personal code not used yet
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
  "overall": { "average": 61.4, "backlogs": 1, "risk": "high", "subjects": 38,
               "pending": 2 },                              // marks awaiting the semester-end exam
  "semesters": [ { "semester": 1, "average": 58.2,
                   "subjects": [ { "code": "BMATS101", "title": "Mathematics-I for CSE Stream", "areas": ["mathematics"],
                                   "credits": 4, "cie": 21, "see": 18, "total": 39, "result": "fail",
                                   "provisional": false } ] } ],   // true: SEE not in yet, total = CIE %
  "areas": [ { "area": "mathematics", "label": "Mathematics", "average": 43.0, "subjects": 4, "fails": 1,
               "trend": -3.5,                               // percentage points per semester, 0 if under 2 semesters
               "level": "weak",                             // "weak" | "watch" | "steady" | "strong"
               "message": "43% across 4 subjects, one not cleared. Falling about 4 points a semester." } ],
  "backlogs": [ { "code": "BMATS101", "title": "Mathematics-I for CSE Stream", "semester": 1 } ],
  "forecast": [ { "code": "BCS602", "title": "Machine Learning", "semester": 6, "areas": ["ai_data", "mathematics"],
                  "elective": false,
                  "expected": 44, "low": 36, "high": 52, "risk": "high",
                  "because": "It leans on mathematics (your 43%) and AI and data (no marks yet)." } ] }

// Journey (student view; staff view has no "status"/"assigned_by"/"done"/"total" but adds
// "created_by", "mine" and "assignments": [{student_id, usn, name, done, total}])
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
  "done_count": 14, "target_count": 60, "mine": true }        // staff view (a mentor's counts cover only their mentees)
```

`subject`, `link`, `file` and `due_date` are `null` when not set.

Insight rules (transparent, no black box; code in `src/insights.py`):

- `total` is the percentage described in section 4. Area average = mean of `total` over that area's subjects (a
  subject with two areas counts in both), rounded to one decimal (half up); the level and the message use that
  rounded value. Areas are listed weakest average first.
- **Pending marks** (provisional, SEE still to come) are not backlogs and are not fails, but their `total` (the CIE
  percentage) **does count** in every average, area, risk and forecast: they are the early warning. `overall.pending`
  counts them. An area message names them: "60% across 3 subjects, one still waiting for the semester-end exam."
- `trend` = least-squares slope of the area's per-semester averages (points per semester), one decimal.
- `level`: `weak` if average < 50 or the area has an uncleared fail; `watch` if 50-59.9 or trend <= -5;
  `strong` if >= 75; otherwise `steady` (checked in that order). Areas with no marks are left out.
  A fail is "uncleared" while it is the stored result (a re-upload after a supplementary exam replaces it).
- Overall `risk`: `high` if any backlog or overall average < 50 or two or more weak areas; `medium` if one weak
  area or average < 60; otherwise `low`; `null` without marks.
- Forecast, for each catalogue subject of the classroom's current semester (same scheme and branch, electives
  included and flagged) the student has no mark for:
  `expected` = 0.6 x (mean over the subject's areas of the student's area average where the **two most recent
  semesters with marks count double**) + 0.4 x overall average; areas without marks are skipped; if the student
  has no marks in any of its areas, `expected` = overall average. Rounded half up to a whole number.
  `low`/`high` = expected -/+ 8, kept within 0-100. `risk`: `high` below 50, `medium` 50-59.9, `low` otherwise.
  Sorted worst first. Empty when the student has no marks. It is an estimate from past marks and is labelled as
  one everywhere.
- `headline`: no marks: "No marks yet. ..."; else the weak area with the lowest average:
  "{Label} is holding you back: {avg}% across {n} subjects, against {rest}% everywhere else." (plus
  "{Label2} needs work too." when there is a second weak area); else the lowest `watch` area
  ("{Label} needs watching: ..."); else "Strong work: ..." (>= 75) or "You are on track: ...". With pending marks
  these two never claim a finished result: "Strong work so far: {avg}% overall, with {n} subject(s) still waiting
  for the semester-end exam. ..." / "You are on track so far: {avg}% overall and no backlogs, with {n} subject(s)
  still waiting for the semester-end exam. ..."

## 6. Endpoints

### Auth (public unless stated)

| Method and path | Body | Answer |
|---|---|---|
| `GET /api/auth/session` | | `{authenticated, user: User or null, csrf_token}` |
| `POST /api/auth/login` | `{username, password}` (a student's username is their USN, any case) | same as session |
| `POST /api/auth/logout` | | same as today |
| `POST /api/auth/join` | `{join_code, usn, password, name?, invite?}` | creates the account, signs in, answers like login. `404 invalid_join` for a wrong code **or** a USN not on the roster (one message for both); `409 already_joined` (also when an account with that USN already exists, or a second join for the same USN wins a race); `403 joining_closed`; `403 invite_required` (see below); `400 validation_error` (password shorter than the staff minimum, 10; `invite` not text or longer than 32); throttled like login (`429 too_many_attempts` / `account_locked`) and rate limited like login |
| `POST /api/auth/password` (signed in) | `{current_password, new_password}` | `{ok: true}`; other sessions of the user end, this one continues with the same CSRF token. Wrong current password: `401 invalid_credentials` (throttled like login) |

Join details: the code is 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`; spaces, dashes and lower case
are accepted when typed. `name` (optional) becomes the account's `display_name`; the roster name set by the
teacher is unchanged.

Personal code after a reset: while a student has a pending personal code (StudentSummary `needs_invite: true`,
set by `POST /api/students/:sid/reset-access`), a join for that USN must also send `"invite"`: that code, with or
without the dash, any case (spaces ignored). Missing or wrong: **`403 invite_required`** with
`error` "This account was reset. Enter the personal code your class teacher gave you." (and the same text in
`fields.invite`); checked after the join code, the roster, `joining_closed` and `already_joined`. A wrong code
counts as a failed attempt of the join throttle (5 per USN and address, then `429 account_locked`). A successful
join clears the code. For a student without a pending code `invite` is ignored.

### Catalogue (signed in)

- `GET /api/catalogue/schemes` -> `{schemes: [{scheme, branches: n}]}` (newest scheme first), for the
  create-classroom form
- `GET /api/catalogue/branches?scheme=2022` (scheme optional; when given, only that scheme's branches) ->
  `{branches: [{code, name, scheme, stream, semesters: [1,2,...]}]}`
- `GET /api/catalogue/subjects?scheme=2022&branch=CSE&semester=3` -> **`scheme` and `branch` are required**
  (`400` without them), `semester` (1-8) optional ->
  `{subjects: [{code, title, semester, credits, type, areas, elective, cie_max, see_max}]}`
- `GET /api/journey-templates` (staff) -> `{templates: [{area, label, title, description, steps: [{title, description, kind, resource_url, resource_label}]}]}`
  (one per area: from `data/journey_templates.json` where valid, otherwise a built-in 9-step template)

A missing or half-written catalogue file gives an empty catalogue (and a logged warning), never an error.

### Classrooms (staff)

- `GET /api/classrooms` -> `{classrooms: [Classroom]}` where
  `Classroom = {id, name, branch, scheme, semester, section, my_role: "class_teacher"|"mentor", class_teacher: "name", student_count, joined_count, mentor_count, joining_open, join_code}` (`join_code` only for the class teacher)
- `POST /api/classrooms` `{name, branch, scheme, semester, section?}` (teacher/admin) -> `{classroom}` 201.
  When `branches.csv` is loaded, the scheme + branch must exist there and the semester must be one of its
  semesters (`400` with `fields.branch` / `fields.semester`).
- `GET /api/classrooms/:id` -> `{classroom, summary: {with_marks, average, risk: {high, medium, low}, weak_areas: [{area, label, students}], marks_semesters: [1,2,3]}}`; a mentor's summary covers only their mentees
- `PATCH /api/classrooms/:id` `{name?, semester?, section?, joining_open?}` (class teacher) -> `{classroom}`
- `POST /api/classrooms/:id/join-code` (class teacher) -> `{classroom}` with a new code
- `DELETE /api/classrooms/:id` (class teacher) -> `{ok: true}`; removes everything in it and its students'
  accounts (and their logins). Mentor accounts stay.

### Roster (class teacher unless stated)

- `GET /api/classrooms/:id/students?q=&mentor=<userId|none>&risk=<high|medium|low|none>` (staff; mentors get only their mentees) -> `{students: [StudentSummary]}` in USN order
- `POST /api/classrooms/:id/students` `{usn, name}` -> `{student}` 201 (`409 duplicate_usn`, also when a parallel
  request added the same USN a moment earlier; `409 classroom_full`)
- `POST /api/classrooms/:id/students/import` multipart `file` (CSV: `usn,name[,mentor]`, `mentor` = a mentor's username) -> `{added, updated, errors: [{row, error}], error_count}`.
  `row` 1 is the first line after the header. At most 2,000 students per classroom; same file checks as the
  batch upload (UTF-8, header, 50 columns). A USN added by a parallel request in the meantime counts as `updated`.
- `PATCH /api/students/:sid` `{name?, mentor_id?}` (`mentor_id: null` clears; must be a mentor of the classroom) -> `{student}`
- `DELETE /api/students/:sid` -> `{ok: true}`; also deletes the student's login (and any pending personal code)
- `POST /api/students/:sid/reset-access` -> **`{"ok": true, "rejoin_code": "XXXX-XXXX"}`**; deletes the student's
  login so they can join again (marks and progress are kept). `rejoin_code` is a random one-time personal code
  (8 characters of the join-code alphabet, shown with a dash after the fourth). It is shown **only in this
  answer** (stored as a hash); the student needs it, with the class join code, for their next join. A second
  reset replaces it.
- `GET /api/students/:sid` (staff with access) -> `Profile`
- `GET /api/students/:sid/journeys` (staff with access) -> `{journeys: [Journey with status]}` (does not create auto journeys)

### Mentors (class teacher)

- `GET /api/classrooms/:id/mentors` (staff) -> `{mentors: [{id, username, name, student_count}]}`
- `POST /api/classrooms/:id/mentors` `{username, name?, password?, link?: false}` -> `{mentor, created: true|false, temporary_password?}`
  (201 when an account was created, 200 otherwise).
  - Unknown username: creates a `mentor` account (staff username rules, section 4: `400` with
    `fields.username`); when no password is sent a random one is generated and returned this one time.
  - Username of a `teacher`/`mentor` account that is **already a mentor of this classroom**: nothing changes,
    `200` with `created: false` (a double click is harmless).
  - Username of any other `teacher`/`mentor` account, without `"link": true`: **`409 username_exists`**, `error`
    "An account with this username already exists. Add that person as a mentor, or choose another username.",
    `details: {"name": <display name>, "role": "mentor"|"teacher"}`. With `"link": true`: that account is added
    as a mentor (`200`, `created: false`); `password` and `name` in the body are ignored.
  - Username of a `student` or `admin` account: `409 role_conflict` (with or without `link`).
  - `link` must be true or false (`400` otherwise). Two parallel requests creating the same new username: one
    gets `201`, the other `200 created: false`.
- `DELETE /api/classrooms/:id/mentors/:uid` -> `{ok: true}`; their mentees become unassigned
- `POST /api/classrooms/:id/mentors/auto-assign` `{group_size?: 20, only_unassigned?: true}` -> `{assigned, unassigned, groups: [{mentor: name, students: n}]}`.
  Students in USN order; the numbers are filled evenly (always to the mentor with the fewest), each mentor ends
  with at most `group_size`, and each mentor receives one contiguous block of USNs. `400 no_mentors` without mentors.

### Marks

- `GET /api/classrooms/:id/marks/template?semester=3` (class teacher; `semester` required, 1-8) -> `text/csv`
  download with header `usn,name,subject_code,subject_title,cie,see` and one row per student x catalogue subject
  of that semester; existing marks are filled in, so the file can be edited and uploaded again.
- `POST /api/classrooms/:id/marks/import` multipart `file` (class teacher). CSV columns: `usn, subject_code, cie, see`
  (header names in any case; `see` may be empty); optional `semester, subject_title, exam`. Extra columns are
  ignored, and so are `semester` and `subject_title`: the catalogue decides. At most 20,000 rows. ->
  `{imported, updated, skipped, errors: [{row, usn, subject_code, code, error}], error_count, unknown_subjects: ["XYZ101"]}`.
  Rows with both `cie` and `see` empty (template rows left blank, e.g. electives not taken) are counted in
  `skipped`, not reported as errors. A row with `cie` and an empty `see`, for a subject that has an SEE, is saved
  as a provisional mark (`pending`, or `fail` below the CIE minimum; section 4).
  A mark is plain ASCII decimal text: after trimming it must match `^\d{1,3}(\.\d{1,2})?$` (so `1e1`, `-0`,
  `+5`, `5.`, `.5`, `5.123` and full-width digits are refused).
  Per-row `code`: `unknown_student` (USN not on the roster), `unknown_subject` (code not in the classroom's
  scheme + branch catalogue; also listed in `unknown_subjects`), `invalid_mark` (not such a number, or outside
  0..`cie_max` / 0..`see_max`), **`see_not_expected`** (a CIE-only subject, `see_max` 0, with an `see` that is not
  empty or 0). Bad rows are skipped, the rest saved. Echoed values are formula-neutralised. At most 1,000 errors
  are listed (`error_count` has the total).
- `GET /api/classrooms/:id/marks?semester=3` (staff; mentors get their mentees; default semester = classroom
  semester - 1) ->
  `{semester, subjects: [{code, title, areas, cie_max, see_max}], rows: [{student_id, usn, name, marks: {"BCS301": {cie, see, total, result, provisional}}}]}`
  (`see_max` 0 = CIE-only subject; `provisional: true` = SEE not in yet, `see` null, `total` = CIE %)

### Journeys

- `GET /api/classrooms/:id/journeys` (staff) -> `{journeys: [{id, title, area, description, source, created_by, steps: n, assigned: n, completed: n, mine: bool}]}`
  (a mentor's `assigned`/`completed` count only their mentees; `created_by` is "StudyPath" for auto journeys)
- `POST /api/classrooms/:id/journeys` `{title, area?, description?, steps?: [Step], template?: "mathematics"}` -> `{journey}` 201
  (`template` copies the template's steps, and its title, area and description when those are not sent)
- `GET /api/journeys/:jid` -> `{journey: {..., steps: [...], assignments: [{student_id, usn, name, done, total}]}}`
- `PATCH /api/journeys/:jid` `{title?, area?, description?}` -> `{journey}` (the area of an auto journey cannot change)
- `PUT /api/journeys/:jid/steps` `{steps: [{id?, title, description?, kind, resource_url?, resource_label?, file_id?}]}` -> `{journey}`;
  the array is the new order; a step sent with its `id` keeps students' progress; steps left out are deleted;
  1 to 30 steps; `resource_url` must be `http(s)://`; `file_id` must be a file of the same classroom
- `DELETE /api/journeys/:jid` -> `{ok: true}`
- `POST /api/journeys/:jid/assign` `{student_ids?: [..], weak_area?: "mathematics", everyone?: true}` -> `{assigned, already}`
  (at least one of the three; a student id that is not yours: 404). Two parallel assignments of one journey never
  fail: students the other request assigned first count as `already`.
- `DELETE /api/journeys/:jid/assign/:sid` -> `{ok: true}`

Class teachers may edit every journey of their classroom, including `auto` ones. Mentors see every journey of
the classroom, may create journeys, edit the ones they created (403 for the others), and assign or unassign
only their own mentees.

### Assignments and files

- `GET /api/classrooms/:id/assignments` (staff) -> `{assignments: [Assignment]}` newest first; a mentor sees
  the ones they created, class-wide ones, and ones targeting any of their mentees
- `POST /api/classrooms/:id/assignments` multipart: `title`, `description?`, `subject_code?` (must be in the
  classroom's catalogue), `link?`, `due_date?` (YYYY-MM-DD),
  `audience` (`class` class teacher only | `mentees` | `students`), `student_ids?` (comma separated, for
  `students`), `mentor_id?` (class teacher with `mentees`: that mentor's group; default: the caller's own
  mentees), `file?` -> `{assignment}` 201. `400 no_mentees` when the group is empty.
- `PATCH /api/assignments/:aid` JSON `{title?, description?, link?, due_date?}` (`link: ""` clears);
  `DELETE /api/assignments/:aid` (also deletes its file if nothing else uses it). Mentors only their own.
- `POST /api/classrooms/:id/files` multipart `file` (staff) -> `{file: {id, name, size, url}}` 201 (for journey steps).
  A classroom's files together may use at most 200 MB (`FILE_QUOTA_BYTES`, env `STUDYPATH_FILE_QUOTA_MB`); an
  upload (here or with an assignment) beyond that: **`413 storage_full`** "This class has used its file space.
  Delete old assignments or files first." Unused files are cleaned up as described in section 4, so attach an
  uploaded file to a step within 24 hours.
- `GET /api/files/:fid` -> the file as a download, for staff of that classroom and for students who can see the
  journey step (assigned journey) or assignment it belongs to. Allowed types: pdf, docx, pptx, xlsx, txt, csv,
  png, jpg; 4 MiB (`413 file_too_large`). The type is decided by the extension **and** the content (PDF/PNG/JPG
  magic bytes, Office zip structure, UTF-8 text): `415 unsupported_file_type` / `415 file_content_mismatch`.
  Served with `Content-Disposition: attachment; filename="ascii"; filename*=UTF-8''...` (sanitised name),
  `X-Content-Type-Options: nosniff`, and `application/pdf`, `image/png` or `image/jpeg`, otherwise
  `application/octet-stream`. A whole request is at most 4.5 MB (Vercel's limit).

### Student

- `GET /api/me` -> `Profile`
- `GET /api/me/journeys` -> `{journeys: [Journey]}` in assignment order. Before answering, any area with
  `level: "weak"` that has no journey of that area assigned gets the classroom's built-in journey for that area
  (`source: "auto"`, one per classroom and area, shared by every student who needs it). Staff unassigning it
  from a still-weak student is undone on the next visit unless another journey of that area is assigned.
  Step status: completed steps are `done`; the first step not completed is `current`; later ones are `locked`.
- `POST /api/me/steps/:stepId/open` -> `{ok: true}` (records the first time the resource was opened; only for a `current` or `done` step, else `409 step_locked`)
- `POST /api/me/steps/:stepId/complete` -> `{journey}`; `409 step_locked` unless the step is `current`
- `GET /api/me/assignments` -> `{assignments: [Assignment]}` newest first
- `POST /api/me/assignments/:aid/done` `{done: true|false}` -> `{assignment}`

## 7. Demo data

`.venv/bin/python backend/manage.py seed-demo [--reset]` creates one classroom ("CSE 6A", VTU 2022 scheme,
branch CSE, semester 6, class teacher `demo.teacher`), 60 invented students (USNs 1SP23CS001-060), mentors
`demo.mentor1`-`demo.mentor3` with 20 mentees each, marks for semesters 1 to 5 generated from per-student
abilities (some weak in mathematics, some in programming, a few with backlogs, some strong), five joined
students, one staff journey assigned to the mathematics-weak students and two assignments. It uses the real
2022 CSE catalogue subjects; if there are none it adds a small placeholder subject list (codes `PH...`,
titles ending "(placeholder)"), which disappears when the real catalogue is loaded (run `--reset` again then).
The fixed seed makes it deterministic; passwords are random. It writes the logins and the join code to
`<instance>/demo_credentials.txt` (mode 0600) and prints nothing secret. Without `--reset` it refuses to run
twice; `--reset` removes only the demo classroom(s), their student accounts and the demo staff accounts.
