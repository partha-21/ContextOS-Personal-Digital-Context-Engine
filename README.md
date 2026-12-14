# ContextOS

ContextOS is a personal knowledge assistant. You give it documents, notes, emails and GitHub activity. It reads
them with a local language model, keeps track of **decisions** and **commitments**, and answers questions in plain
language, always pointing back to the source text.

What sets it apart from a plain "chat with your files" tool:

- **Every fact has a quote.** Each decision or task carries the exact sentence it came from. A quote that is not
  found in the source, or is too short to mean anything, is rejected.
- **Decisions keep their history.** A new decision replaces an old one without erasing it, so you can ask both
  "what is current?" and "what was the original choice?". Documents can arrive in any order.
- **Ideas are not commitments.** Only firm statements become tasks; suggestions wait in a review inbox.
- **Answers are checked.** With the optional Java service, each answer is compared with its sources and flagged if a
  number, citation or claim is not supported.
- **Everything stays on your machine** unless you turn on Slack, Gmail or GitHub.

## Quick start (Windows)

You need Node.js 22, Docker Desktop, [Ollama](https://ollama.com/download), and optionally JDK 25
(`winget install EclipseAdoptium.Temurin.25.JDK`).

1. **Secrets.** From this folder run `node scripts/setup-env.mjs`. It creates `.env` and `backend\.env` with fresh
   random secrets and never overwrites an existing file. These files are yours alone: never commit or share them.
2. **Models.** `ollama pull qwen2.5:3b-instruct` and `ollama pull nomic-embed-text` (about 2.3 GB). If `ollama` is
   not recognized, use `"%LOCALAPPDATA%\Programs\Ollama\ollama.exe"`.
3. **Database.** `docker compose up -d postgres`. If another PostgreSQL already uses port 5432, change the left side
   of the port mapping in `docker-compose.yml` to `5433` and use `localhost:5433` in `DATABASE_URL`.
   If the database volume was created with an older password, `docker compose down -v` resets it (this deletes its data).
4. **Backend.** `cd backend`, then `npm install` and `npm run dev`.
5. **Frontend.** In a second terminal: `cd frontend`, then `npm install` and `npm run dev`.
   Open http://localhost:5173, create an account, and add a note in **Documents**.

The first document takes one to three minutes on a laptop CPU. Watch it go from *queued* to *processing* to *done*,
then look at **Decisions** and **Tasks**. Linux and macOS work the same way.

## Settings (`backend/.env`)

`backend/.env.example` lists every setting with comments; the main ones:

| Variable | Needed | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection |
| `JWT_SECRET` | yes | Signs logins (16+ random characters). The backend refuses to start without it |
| `WEBHOOK_SECRET` | with n8n or the ranker | Shared secret; must equal `WEBHOOK_SECRET` in the root `.env` |
| `TOKEN_KEY` | with Gmail or GitHub | 64 hex characters; encrypts stored access tokens |
| `PORT` | no | Listening port, default 4000 |
| `FRONTEND_URL` | yes | Allowed browser origin, default `http://localhost:5173` |
| `TRUST_PROXY` | behind a proxy | Number of proxy hops (e.g. `1`). `true` is refused: it would let anyone forge their address |
| `SLACK_WEBHOOK_URL`, `SLACK_USER_EMAIL` | optional | Slack alerts for **one** account (see below) |
| `RANKER_URL` | optional | Java ranker, e.g. `http://localhost:8090` |
| `N8N_WEBHOOK_URL` | optional | Hand processing to n8n; empty means the backend processes documents itself |
| `GOOGLE_*`, `NEO4J_*` | optional | Gmail OAuth app; Neo4j graph copy |

Generate a secret by hand with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## Optional parts

**Slack.** One webhook is one shared channel, so Slack must never carry another person's data. Alerts are sent only
for the account whose email is `SLACK_USER_EMAIL`, or for the only user if exactly one account exists. With several
accounts and no `SLACK_USER_EMAIL`, Slack alerts are off. Every other user still gets their notifications in the app.

**Java 25 ranker** (`ranker/`). Re-ranks search results, checks answers against their sources, and merges equivalent
subject names. `cd ranker`, then `build.cmd`, `test.cmd`, `run.cmd`, and set `RANKER_URL`. If it is down the app falls
back to plain search. The answer check compares words, so it catches clear errors, not every paraphrase mistake.

**n8n** (`n8n/`). Four workflows: ingest (3 retries), a daily check, Gmail sync and GitHub sync. `docker compose up -d n8n`,
import the files at http://localhost:5678, publish them, then set `N8N_WEBHOOK_URL=http://localhost:5678/webhook/contextos-ingest`.

**Gmail.** Create a Google Cloud project, enable the Gmail API, add yourself as a test user, create a web OAuth client
with redirect `http://localhost:4000/api/integrations/gmail/callback`, fill in the `GOOGLE_*` variables, then connect in
**Integrations**. Access is read-only. Each sync reads up to 25 recent matching emails; one unreadable message is
counted and reported, it does not stop the others. Forwarded messages are kept; quoted replies and signatures are removed.
In Google's "Testing" mode access expires after 7 days and the app asks you to reconnect.

**GitHub.** Create a fine-grained token limited to up to five repositories with read access to Issues and Pull requests,
then connect in **Integrations**. Every changed issue and pull request is imported (all pages). An issue is **one**
document that is updated in place when it changes; tasks you already finished or dismissed stay that way.
If you imported GitHub items with an older version, delete those documents and sync again.

**Neo4j.** `docker compose --profile graph up -d`, set the `NEO4J_*` variables, then **Graph → Sync to Neo4j**.
It is a rebuildable copy; Postgres stays the source of truth.

## Running it as a deployment

`docker compose --profile app up -d --build` starts everything except Ollama: Postgres, the backend (compiled, `npm run
build` / `npm start`), the web container (nginx, which forwards `/api` and `/socket.io` and sets the client address
the backend trusts), the ranker, and n8n. The web app is at http://localhost:8080 (`FRONTEND_PORT`).

- **Ollama is a separate dependency.** Run it on the host (the compose file reaches it at `host.docker.internal:11434`)
  or on another machine (`OLLAMA_URL`), keep its model folder on persistent storage, and pull both models there.
- **HTTPS.** The containers speak plain HTTP on localhost only. Put a TLS-terminating reverse proxy (Caddy, nginx,
  a cloud load balancer) in front of the web container for anything beyond your own machine, and set `FRONTEND_URL`
  to its public address. Count its hop in `TRUST_PROXY`.
- **Backups.** `sh scripts/backup.sh` writes a verified, compressed dump (a failed dump never leaves a file that looks
  like a backup). Restore into a *new* database with `sh scripts/restore.sh backups/FILE.sql.gz`. Try a restore
  before you rely on it. Run the backup daily with cron or Task Scheduler.
- **Secrets.** Keep real values in the environment or a secret manager. Before sharing the project, run
  `node scripts/check-secrets.mjs --release`: it fails if any `.env` file or secret-looking value is present.
- **Shutdown.** On stop (`SIGTERM`) the backend refuses new work, lets running requests and the current document
  finish (up to `SHUTDOWN_GRACE_MS`, default 30 s), then closes the database. Anything unfinished returns to the queue.

## Checking the project

`verify.cmd` (Windows) or `sh verify.sh` runs the secret scan, type checks, linter, formatting check, unit tests,
frontend build, shell-script tests and the Java compile and tests. Run `npm install` in `backend` and `frontend` first.

The end-to-end tests start the real backend and Postgres but use stand-ins for the language model, Slack, GitHub and
Gmail, so they prove the plumbing and the error handling, not model quality. In `backend/eval/`:

| File | What it covers |
| --- | --- |
| `e2e.mjs` | accounts, dedupe, decision timelines, all-or-nothing processing, search, Slack and isolation, concurrent retry |
| `connectors.e2e.mjs` | GitHub pagination, updates, error mapping; Gmail 404/429/500/bad payloads (needs `fake-providers.mjs`) |
| `ratelimit.mjs` | rate limits with and without a trusted proxy |
| `shutdown.test.mjs` | graceful shutdown and the out-of-time path (needs `npm run build`) |

`.github/workflows/ci.yml` runs all of this on every push, and stops with the service's log if any service fails to
start. To measure real extraction quality run `npm run eval` in `backend` with Ollama running, using 20 or more of
your own notes in `eval/gold.json`.

## How it is built

```
frontend/   React + TypeScript (Vite) + nginx image      screens, live status over Socket.IO
backend/    Node + Express + TypeScript                  auth, extraction, decisions, search, connectors
ranker/     Java 25, no dependencies                     re-ranking, answer checking, subject merging
n8n/        workflow files                               ingest, daily check, Gmail sync, GitHub sync
scripts/    setup, secret scan, backup/restore, readiness
```

Postgres holds everything and is the source of truth. A document's text, decisions and tasks are saved in one
transaction after the slow model work finishes, so a failure never leaves partial results.

## Known limits

- Extraction quality with your own model and notes has not been measured by the authors. Run `npm run eval`.
- Repeated tasks are matched by wording; a heavily rephrased task is not recognized. Subject merging is cautious.
- Gmail ignores attachments. GitHub imports the first 100 comments of an issue and up to 5,000 changed items per
  repository per sync (the next sync continues). Scanned PDFs need OCR first.
- Slack alerts serve one account. Per-user Slack destinations are not built.
- Not run by the authors: the Docker images and compose `app` profile, the CI workflow on GitHub, a live n8n, real
  Gmail and GitHub accounts, browser testing of the interface, and the real language model.
- See `REMEDIATION.md` for the status of each code-review finding.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| `ollama` is not recognized | Use the full path, or add `%LOCALAPPDATA%\Programs\Ollama` to PATH and open a new terminal |
| Documents stay *queued* or fail with "not reachable" | Ollama is not running or the models are not pulled: open http://localhost:11434/api/tags |
| Health shows `ollama:true` but answers look rule-based | A stand-in server is on port 11434. Stop the Node process using it |
| Backend exits at start | Read the message: usually `JWT_SECRET` missing, `TRUST_PROXY=true`, or the database unreachable |
| 401 from n8n steps | `WEBHOOK_SECRET` differs between `backend/.env` and the root `.env` |
| Slack test says not enabled for this account | Set `SLACK_USER_EMAIL` to your login email, or use one account |
| `verify` says `node_modules` is missing | Run `npm install` in `backend` and in `frontend` |
