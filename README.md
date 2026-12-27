# ALTRON

Android command center with a cloud AI backend and an offline fallback.
37 agents: **ALTRON-OMEGA** (supervisor) and 36 squad agents. An agent is a role
chosen by keyword routing and given to one Gemini model, not a separate program.

## Layout
| Path | What it is |
|---|---|
| `web/` | TypeScript and CSS source; `npm run build` writes `altron.html` |
| `android/` | Kotlin and Java app: WebView, speech, background check |
| `main.py`, `db.py`, `agents.json` | FastAPI backend, scheduler, database, routing table |
| `core-worker/` | Optional Rust token check and encryption service |
| `schema.sql` | PostgreSQL / Supabase tables |
| `scripts/` | `test.sh`, `deploy.sh`, `healthcheck.sh` |

Edit files in `web/`, not `altron.html`.

## APK
Push to `main`, open **Actions**, open the latest run, download **altron-apk**.
Each run signs with a new key, so updating means uninstalling first (export or
sync the Vault before that). To keep one key, add your keystore (alias
`androiddebugkey`, passwords `android`) as the secret `DEBUG_KEYSTORE_BASE64`.

## Backend (Render or Railway)
- Build: `pip install -r requirements.txt`
- Start: `uvicorn main:app --host 0.0.0.0 --port $PORT`

| Variable | Required | Meaning |
|---|---|---|
| `ALTRON_OWNER_TOKEN` | yes | A long random password you choose |
| `GEMINI_API_KEY` | for AI | From Google AI Studio |
| `GEMINI_MODEL` | no | Default `gemini-3.8-flash` |
| `DATABASE_URL` | no | Supabase connection string (session pooler) |
| `GITHUB_REPO` | no | `user/altron`, for the hourly repo check |
| `CORE_WORKER_URL` | no | e.g. `http://127.0.0.1:8787` |

Then in the app: SETTINGS, enter the https URL and token, **Test API**.

## Database
Run `schema.sql` in the Supabase SQL editor **before** setting `DATABASE_URL`
(otherwise the server starts locked). VAULT then has **Sync with cloud
database**. Sync is manual; the newest edit of a note wins. Notes saved without
a passphrase are stored in the database as readable text.

## Rust worker
`cd core-worker && ALTRON_OWNER_TOKEN=... cargo run --release`
It must run on the same machine as the backend. The backend works without it.

## Limits
- No AI offline: notes, time, status and lockdown work; other requests are queued.
- Without `DATABASE_URL`, server logs and lockdown reset on restart.
- Free hosts sleep when idle, pausing scheduled jobs.
- Android runs the background check roughly every 15 minutes and may delay it.
- The PIN stops casual use; it does not protect a fully compromised phone.
- Reset in SETTINGS erases the phone's data, not the cloud database.
