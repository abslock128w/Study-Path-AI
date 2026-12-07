# Hosting: Vercel and Neon

The site runs on [Vercel](https://vercel.com) with a [Neon](https://neon.tech) PostgreSQL database.
Nothing in the code is specific to either: any host that can run a WSGI app (`wsgi:app`) with a
PostgreSQL URL in `DATABASE_URL` works the same way.

## How it fits together

| Part | Where it runs |
| --- | --- |
| Pages (`/`, `/login`, `/join`, `/me`, `/classroom`, `/console`) and the API (`/api/...`) | One Vercel Function: the Flask app, loaded from `wsgi.py`. Flask adds the security headers. |
| Styles, scripts, fonts, vendored libraries | Vercel's CDN, from `public/` (a copy of the static folders of `frontend/`, made by `scripts/vercel_build.py`). |
| Accounts, classrooms, marks, journeys, assignments and uploaded files | Neon PostgreSQL. The function keeps nothing on disk. |

Files involved: `wsgi.py` (entry point), `vercel.json` (region, function settings, headers for static
files), `.vercelignore` (what is never uploaded: `.env*`, `instance/`, `*.db`, tests...),
`.python-version` (3.14, the version the model was trained with), `requirements.txt` (runtime packages
only; training and test packages are in `requirements-dev.txt`).

## First deployment

1. Install the CLI and sign in.

   ```bash
   npm i -g vercel
   ```

   ```bash
   vercel login
   ```

2. Create the project and link this folder to it.

   ```bash
   vercel link
   ```

3. Add a Neon database. This creates it (free plan, Singapore, next to the function region `sin1` in
   `vercel.json`) and puts `DATABASE_URL` into the project's settings.

   ```bash
   vercel integration add neon --name studypath-db --meta region=sin1
   ```

4. Add a secret for signing session cookies (once per environment).

   ```bash
   python3 -c "import secrets,sys; sys.stdout.write(secrets.token_hex(32))" | vercel env add SECRET_KEY production --sensitive
   ```

5. Deploy.

   ```bash
   scripts/deploy_vercel.sh --prod
   ```

6. Create the first teacher account in the hosted database. `vercel env pull` writes the database URL to
   `.env.local` (ignored by git); the command asks for the password and never prints it.

   ```bash
   vercel env pull .env.local --environment=production
   ```

   ```bash
   set -a; . ./.env.local; set +a; .venv/bin/python backend/manage.py create-user your.name --role teacher --name "Your Name"
   ```

## Later deployments

```bash
scripts/deploy_vercel.sh --prod
```

Without `--prod` the same command makes a private preview that only you can open.

The script first rebuilds `public/` and then uploads. `public/` has to be uploaded ready-made: Vercel
does not pick up files that a build command creates there. If it is missing the site still works, because
Flask serves the same files itself, only slower.

## Settings

Set in Vercel under Project, Settings, Environment Variables (or with `vercel env add`).

| Name | Needed | What it does |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL URL. Added by the Neon integration. Use the pooled URL. |
| `SECRET_KEY` | yes | Signs the session cookie. At least 32 random characters. |
| `STUDYPATH_TRUSTED_HOSTS` | recommended | Your domain(s), comma-separated. Requests for any other host name get a 400. |
| `STUDYPATH_ADMIN_USER`, `STUDYPATH_ADMIN_PASSWORD` | optional | Create the first teacher when the database has no accounts. `manage.py create-user` (step 6) does the same without storing a password in the settings. |

On Vercel `wsgi.py` turns these on by itself (a value you set still wins): HTTPS mode, one trusted
proxy, and wider per-address limits for sign-in and joining (60 a minute), because a whole class signs in
from one college network address. Each account still locks after five wrong passwords.

## Limits to know about

- **Uploads**: Vercel refuses request bodies over 4.5 MB, so one assignment file is at most 4 MB.
- **Rate limits** are counted in memory, per running copy of the function. Under load Vercel may run
  several copies, so the limits are approximate there. Account lock-out after wrong passwords is stored
  in the database and is exact.
- **Cold start**: after a quiet period the first request waits about three seconds while Python loads
  the model libraries. Requests after that are fast.
- **First use of the catalogue** after a change to `data/vtu/subjects.csv` copies about 17,000 subjects
  into the database once. It takes a few seconds.
- **Free plans**: Neon pauses an idle database and wakes it on the next request (about a second).

## Demo class

To show the product with data, seed the demo class (60 students, 3 mentors, marks, a journey) into the
hosted database. The accounts and their passwords are written to `instance/demo_credentials.txt` on your
machine (ignored by git, never uploaded).

```bash
set -a; . ./.env.local; set +a; .venv/bin/python backend/manage.py seed-demo
```
