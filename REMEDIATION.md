# Code review remediation (report of 07 December 2026)

Every finding was reproduced in a test where possible, fixed, and then re-tested. This file states plainly what is
**verified by a test**, what is **only written**, and what **you must still do**.

## You must do these (they cannot be done from code)

1. **Rotate every credential that was in an earlier zip.** Earlier archives contained populated `.env` files. Treat as
   compromised and replace: `JWT_SECRET`, `WEBHOOK_SECRET`, `TOKEN_KEY`, the database password, the Slack webhook URL
   (it was also pasted into a chat), and any Google or GitHub tokens. Create new ones with `node scripts/setup-env.mjs`
   (secrets) and in Slack/Google/GitHub (integrations). Changing `TOKEN_KEY` invalidates stored connections: reconnect Gmail and GitHub.
2. **Run what could not be run here:** the Docker images, the CI workflow on GitHub, real Gmail and GitHub accounts, a live n8n,
   the browser interface, and the real language model (`npm run eval`).

## Status of each finding

| ID | What changed | Proof | Status |
| --- | --- | --- | --- |
| CTX-SEC-01 | No `.env` files are shipped. `scripts/setup-env.mjs` generates secrets locally; `scripts/check-secrets.mjs` (run by `verify` and CI, `--release` before sharing) fails on any `.env` file, webhook URL, token or non-empty secret in a template. Root and backend `.env.example` hold placeholders only | scripts exercised: setup creates consistent files and never overwrites; release scan fails with `.env` present, passes without; the release zip was scanned | Fixed. **Rotation is yours (above)** |
| CTX-OPS-06 | Slack alerts go only for the account in `SLACK_USER_EMAIL` (or the only user). The daily digest is built per user; the status and test endpoints respect it; the UI says so | `e2e.mjs`: another user's items are created in the app, nothing reaches Slack, that user still sees them | Verified |
| CTX-DATA-01 | GitHub sync reads every page (100 per page), newest first, with a stable upper bound (items updated after the run started wait for the next run). The cursor moves only when every repository and page succeeded, with a 2-minute overlap | `connectors.e2e.mjs`: a 3-page repository imports all 25 once; a failing page is reported, the next sync completes it, nothing is duplicated | Verified |
| CTX-DATA-02 | **Policy: latest state only.** An issue or PR is one document keyed by repository and number; a change updates it in place and re-processes it. Tasks you finished or dismissed keep that status | `connectors.e2e.mjs`: an edited issue stays one document; the finished task is still finished, no pending duplicate | Verified. Old per-version documents from earlier builds must be deleted and re-synced |
| CTX-INT-01 | Gmail reads check status and payload: 404 skipped, 429 and 5xx retry with backoff (Retry-After honoured), 401 triggers reconnect, malformed JSON or a bad date fails that message only. The result reports how many failed | `connectors.e2e.mjs`: good, 404, 429-then-ok, 500, missing date, bad date, malformed JSON in one batch | Verified, except the 401-on-message path (implemented, not tested) |
| CTX-INT-02 | Gmail, Apple Mail and Thunderbird forward separators and Outlook forward headers (subject `FW:`/`Fwd:`) are kept as content; ordinary reply headers are still removed | `clean.test.ts` | Verified with synthetic fixtures. Add fixtures captured from your real mail |
| CTX-AI-01 | New chunker: never exceeds the size (separators included), splits at paragraphs, sentences, then whitespace; only a single token longer than the limit is cut | `chunk.test.ts`: several shapes and sizes, exact boundaries, nothing lost, no word split | Verified |
| CTX-AI-02 | Evidence must be at least 10 characters with at least 2 meaningful words (not stop words or fillers) and must still be an exact copy (tolerant only of surrounding punctuation) | `chunk.test.ts` | Verified. The thresholds are a documented judgement call |
| CTX-RANK-01 | A sentence whose citations are all invalid is unsupported; there is no fallback to other passages | `Tests.java` | Verified |
| CTX-RANK-02 | Numbers are compared as whole normalized tokens (15 is not 150, 2 is not 2026, 1.5 is not 15, 1,500 equals 1500). Units and currency symbols are ignored | `Tests.java` | Verified |
| CTX-RANK-03 | Only an answer made entirely of abstention wording counts as abstained; abstention wording is removed and what remains is still verified | `Tests.java` | Verified. A heuristic: an unusual abstention phrasing is treated as a claim |
| CTX-RANK-04 | Safer plural stemming | `Tests.java` | Verified |
| CTX-RANK-05 | JSON numbers follow the grammar and must be finite; ids must be whole numbers in the safe range | `Tests.java` (parser and HTTP) | Verified |
| CTX-API-01 | `TRUST_PROXY` (hop count or address list); `true` is refused. Without it a forged `X-Forwarded-For` is ignored | `ratelimit.mjs` against both modes | Verified |
| CTX-API-02 | One conditional `UPDATE ... WHERE status='failed'` claims the retry | `e2e.mjs`: 5 concurrent retries give one 200 and four 409 | Verified |
| CTX-API-03 | GitHub 401, 403, 404, 429 and 5xx map to 400, 403, 404, 429 and 502 with safe messages; provider response bodies are never returned or logged. (401 maps to 400 so the app does not log the user out) | `connectors.e2e.mjs`, including a check that a planted provider body never appears | Verified |
| CTX-API-04 | Shutdown refuses new work, waits (bounded by `SHUTDOWN_GRACE_MS`) for requests and the current document, then closes the pool; on timeout unfinished documents return to the queue | `shutdown.test.mjs`: finishes a running job and exits 0; times out, exits 1, document requeued; no pool errors | Verified for a running processing job. A request in flight at shutdown relies on the same drain but has no dedicated test |
| CTX-OPS-01 | Backup writes to a temporary file, checks pg_dump's own exit code, rejects an empty dump, runs `gzip -t`, then renames. `restore.sh` restores into a new database and refuses to overwrite | `test-backup.sh` (failed, partial and empty dumps; good dump) and a real dump restored into a second database: counts matched, extension restored, second restore refused | Verified |
| CTX-OPS-02 | `scripts/wait-for-http.sh` exits 1 on timeout; the workflow checks every service separately and prints that service's log before stopping | `test-wait-for.sh` | Helper verified. The workflow file parses but has **not been run on GitHub**, and the "break startup on purpose" check was not run there |
| CTX-OPS-03 | `npm run build` (`tsconfig.build.json`, output `dist/`) and `npm start`; the port comes from `PORT` | built, started from `dist/` on injected ports 4002 and 4004, health checks pass | Verified |
| CTX-OPS-04 | Backend and frontend Dockerfiles; compose profile `app` adds both; Ollama documented as a separate dependency; HTTPS documented as the operator's reverse proxy | compose file parses | **Written, images not built or run** |
| CTX-OPS-05 | Root `.env.example` and `scripts/setup-env.mjs` | setup tested from a clean folder | Verified |
| CTX-FE-01 | API base trimmed of trailing slashes | type check, lint, build | Fixed. No automated test |
| CTX-FE-02 | One action runner: error shown beside the control, busy state always reset, no stale success; used for Gmail save/disconnect and GitHub save/disconnect | type check, lint, build | Fixed. **Not tested in a browser** |
| CTX-FE-03 | Document rows use flexbox; graph labels are clipped, truncated by characters, with a tooltip | type check, lint, build | Fixed. **Not checked visually** |

## Other changes made while fixing these

- Documents are saved in one transaction after the slow model work; if a document's text changes while an older version is being processed, the older result is discarded.
- Decision timelines are rebuilt from dates, so deleting or re-processing a document cannot leave a broken chain.
- Expected provider errors log one line, not a stack trace.

## Test results for this version (fresh copy, clean install)

| Suite | Result |
| --- | --- |
| `verify.sh` (secret scan, backend types/lint/format/unit tests, frontend types/lint/format/build, shell tests, Java) | passed |
| Java ranker | 67 checks |
| `e2e.mjs` (with the ranker running) | 56 checks |
| `connectors.e2e.mjs` | 30 checks |
| `ratelimit.mjs` (both modes), `shutdown.test.mjs` | passed (2 + 8 checks) |
| backup, restore, readiness scripts | passed |

These tests use stand-ins for the language model, Slack, GitHub and Gmail. They prove the plumbing and error handling;
they say nothing about model quality or real-provider behaviour.
