# ContextOS
Personal context engine: documents -> grounded extraction -> temporal decisions/tasks -> graph -> cited answers.

## Run
1. `ollama pull qwen2.5:3b-instruct && ollama pull nomic-embed-text`
2. `docker compose up -d postgres n8n`   (add `--profile graph` for Neo4j)
3. `cd backend && cp .env.example .env && npm i && npm run dev`
4. `cd frontend && npm i && npm run dev` -> http://localhost:5173
5. n8n at http://localhost:5678: Workflows -> Import from file -> `n8n/ingest.workflow.json` and `n8n/proactive.workflow.json`, then **Publish/Activate** both.
   Keep `CONTEXTOS_SECRET` (compose) equal to `WEBHOOK_SECRET` (backend/.env).
6. Quality check: `cd backend && npm run eval` (edit `eval/gold.json` with your own documents).

## How the pieces connect
Upload -> backend saves document -> POSTs n8n webhook -> n8n calls `/api/internal/process` (3 tries, 10 s apart)
-> n8n reports success/failure to `/api/webhooks/n8n` -> backend records the run, notifies on failure, pushes live status over Socket.IO.
If n8n is unreachable, the backend processes the document itself, so uploads never get stuck.
Cron workflow calls `/api/internal/proactive` daily: overdue-task and unconfirmed-change notifications (it never edits records).
Neo4j is a projection rebuilt from Postgres via "Sync to Neo4j"; Postgres stays the source of truth.

## Not done
Entity resolution (aliases), Gmail/GitHub connectors, R2 storage, automated tests beyond `npm run eval`.

## Gmail setup (one time)
1. console.cloud.google.com -> new project -> APIs & Services -> enable **Gmail API**.
2. OAuth consent screen: External, add your own address under **Test users**.
3. Credentials -> Create OAuth client ID -> **Web application** -> Authorized redirect URI:
   `http://localhost:4000/api/integrations/gmail/callback`
4. Put the client id/secret in `backend/.env`, and generate `TOKEN_KEY` (command in `.env.example`). Restart the backend.
5. In the app: Integrations -> Connect Gmail -> Sync now. Import `n8n/gmail.workflow.json` for automatic sync every 2 hours.
Notes: scope is `gmail.readonly`. While the Google app is in "Testing", Google expires refresh tokens after 7 days; the app then shows
"needs reconnect" and adds a notification. Default filter skips promotions, social and updates; edit it to any Gmail search (e.g. `label:project-x`).

## GitHub setup (polling)
1. github.com -> Settings -> Developer settings -> Personal access tokens -> **Fine-grained tokens** -> Generate.
2. Repository access: *Only select repositories* -> select `partha-21/ContextOS-Personal-Digital-Context-Engine` (up to 5). Permissions: **Issues: Read** and **Pull requests: Read** (Metadata is added automatically). Set an expiry you can live with.
3. App: Integrations -> GitHub -> enter `partha-21/ContextOS-Personal-Digital-Context-Engine` and the token -> Connect. The token is encrypted at rest and never shown again.
4. Import `n8n/github.workflow.json` for automatic sync every 2 hours (first sync looks back 30 days).
Notes: an issue or PR that gets new activity is imported again as a new version; older versions stay until deleted. Code diffs and review comments are not imported.

## GitHub Webhooks (real-time)
Repository: https://github.com/partha-21/ContextOS-Personal-Digital-Context-Engine

ContextOS exposes `POST /api/webhooks/github` with HMAC SHA-256 verification (`X-Hub-Signature-256`) using `GITHUB_WEBHOOK_SECRET` in `backend/.env`. Supported events: `push`, `pull_request`, `issues` (plus `ping`). If `partha-21/ContextOS-Personal-Digital-Context-Engine` is also connected in **Integrations -> GitHub**, incoming events are ingested automatically.

### 1. Generate a webhook secret
Run in a terminal and copy the output into `GITHUB_WEBHOOK_SECRET` in `backend/.env`:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 2. Expose your local backend with ngrok (local development only)
Because your local server (`http://localhost:4000`) is not reachable from GitHub, start the backend first and then open an ngrok tunnel:
```bash
ngrok http 4000
```
ngrok will print a temporary `https://` forwarding URL only after it starts. Use that live base URL to form the Payload URL:
`<YOUR_NGROK_HTTPS_URL>/api/webhooks/github`

### 3. Configure the webhook in GitHub
1. Open the New Webhook page for your repository:
   https://github.com/partha-21/ContextOS-Personal-Digital-Context-Engine/settings/hooks/new
2. **Payload URL**:
   - Local development: `<YOUR_NGROK_HTTPS_URL>/api/webhooks/github`
   - After deployment: `https://<YOUR_DEPLOYED_BACKEND_DOMAIN>/api/webhooks/github`
3. **Content type**: `application/json` (required; `application/x-www-form-urlencoded` is rejected).
4. **Secret**: paste the exact `GITHUB_WEBHOOK_SECRET` value from `backend/.env`.
5. **SSL verification**: keep **Enable SSL verification** selected.
6. **Which events would you like to trigger this webhook?**: choose **Let me select individual events** and check:
   - **Pushes** (`push`)
   - **Pull requests** (`pull_request`)
   - **Issues** (`issues`)
7. Click **Add webhook**. GitHub sends a `ping` event and should report a `200` response under **Recent Deliveries**.

### 4. Deploy to Vercel or a Node host (to generate a permanent Payload URL)
#### Option A: Vercel (serverless webhook endpoint)
1. Import `https://github.com/partha-21/ContextOS-Personal-Digital-Context-Engine` in Vercel.
2. Set **Root Directory** to `backend`.
3. Add Environment Variables:
   - `GITHUB_WEBHOOK_SECRET` (same secret you will put in GitHub)
   - `SLACK_WEBHOOK_URL` *(optional)* — your Slack Incoming Webhook URL to receive real-time GitHub event alerts
4. Deploy. Vercel provides your live base URL (`https://<your-vercel-app>.vercel.app`), which uses `backend/api/index.ts` and `backend/vercel.json`.
5. Use `<YOUR_VERCEL_URL>/api/webhooks/github` as your GitHub Payload URL.

#### Option B: Render / Railway / Fly.io (full backend with Postgres + Socket.IO)
1. Set **Root Directory** to `backend`, **Build Command** to `npm install && npm run build`, and **Start Command** to `npm start`.
2. Set `DATABASE_URL`, `JWT_SECRET`, `GITHUB_WEBHOOK_SECRET` (and optional `TOKEN_KEY` / Ollama / n8n env vars).
3. Use `<YOUR_DEPLOYED_URL>/api/webhooks/github` as your GitHub Payload URL.

Once deployed, open https://github.com/partha-21/ContextOS-Personal-Digital-Context-Engine/settings/hooks, edit the webhook, and replace the temporary ngrok Payload URL with your permanent `<YOUR_DEPLOYED_URL>/api/webhooks/github` URL.

## Duplicates and short replies
Tasks are matched against everything already tracked (wording similarity plus deadline). A repeat is skipped, including tasks you dismissed.
Same task with a different deadline is added as a *suggested* task "(new deadline, please confirm)". Very short email replies keep the nearest
quoted message as background, so "Yes, let's do that" can still confirm the decision it answers. Run `npm test` in `backend` for the unit tests.

## Checking quality and plumbing
- **Real model quality:** `ollama pull qwen2.5:3b-instruct`, then `cd backend && npm run eval`. Compare models with `LLM_MODEL=qwen2.5:7b-instruct npm run eval`.
  Put 20+ of your own documents in `eval/gold.json`. "ungrounded items rejected" counts quotes the model invented and the grounding check blocked.
- **Plumbing without a model:** `node eval/fake-ollama.mjs &` (rule-based stand-in on :11434), start the backend with `WEBHOOK_SECRET=e2esecret`, then `node eval/e2e.mjs`.
  It checks auth, dedupe, superseding decisions, task dedupe, dates, search context, webhooks, notifications and per-user isolation (23 checks).

## Hardening notes
- `JWT_SECRET` is required (16+ characters); the backend refuses to start without it. Docker ports bind to 127.0.0.1 only.
- Login and registration are rate limited, emails are case-insensitive, CORS is limited to `FRONTEND_URL`, and internal errors are not leaked to the browser.
- Interrupted documents resume automatically after a restart. Old documents arriving late never override newer decisions, and deleting a document rebuilds the decision timeline.
- Verified: `npm test` (unit), `node eval/e2e.mjs` with `node eval/fake-ollama.mjs` (33 plumbing checks), `npm audit` (0 known vulnerabilities).
- Not verified here: extraction quality with a real Ollama model (`npm run eval`), real Gmail/GitHub accounts, and a live n8n instance.
