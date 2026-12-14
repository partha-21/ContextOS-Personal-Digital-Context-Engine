// Graceful shutdown. Run from backend/ after `npm run build`, with the fake model (fake-ollama.mjs) and Postgres up.
import { spawn } from "node:child_process";
import pg from "pg";

const PORT = 4004;
const BASE = `http://localhost:${PORT}/api`;
let fails = 0;
const check = (name, ok, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  -> " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function scenario(label, extraEnv, expectedExit, expectedStatus) {
  let output = "";
  const server = spawn("node", ["dist/index.js"], {
    env: { ...process.env, PORT: String(PORT), ...extraEnv },
  });
  server.stdout.on("data", (d) => (output += d));
  server.stderr.on("data", (d) => (output += d));
  const exited = new Promise((r) => server.on("exit", (code) => r(code)));
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  const email = `shutdown-${label}-${Date.now()}@test.io`;
  const reg = await (
    await fetch(`${BASE}/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "password123" }),
    })
  ).json();
  const auth = { "content-type": "application/json", authorization: `Bearer ${reg.token}` };
  await fetch(`${BASE}/documents/note`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      title: "Slow",
      content: `SLOWME ${label}: We decided to use MongoDB for the database because speed.`,
      docDate: "2026-12-01",
    }),
  });
  for (let i = 0; i < 40; i++) {
    const docs = await (await fetch(`${BASE}/documents`, { headers: auth })).json();
    if (docs[0]?.status === "processing") break;
    await sleep(100);
  }
  const started = Date.now();
  server.kill("SIGTERM");
  await sleep(200);
  let during;
  try {
    during = (await fetch(`${BASE}/health`)).status;
  } catch {
    during = "refused";
  }
  check(
    `${label}: new requests are refused while shutting down`,
    during === 503 || during === "refused",
    String(during),
  );
  const code = await exited;
  const row = (
    await db.query(
      "SELECT status FROM documents WHERE user_id=(SELECT id FROM users WHERE email=$1)",
      [email],
    )
  ).rows[0];
  check(
    `${label}: exit code ${expectedExit}`,
    code === expectedExit,
    `exit ${code} after ${Date.now() - started} ms`,
  );
  check(
    `${label}: the document ends as '${expectedStatus}'`,
    row?.status === expectedStatus,
    row?.status,
  );
  check(
    `${label}: no 'pool' errors from closing the database too early`,
    !/pool|Cannot use/i.test(output),
  );
}

await scenario("graceful", {}, 0, "done"); // the 2.5 s job finishes inside the 30 s grace period
await scenario("timeout", { SHUTDOWN_GRACE_MS: "300" }, 1, "queued"); // out of time: handed back to the queue
await db.end();
console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll shutdown checks passed");
process.exit(fails ? 1 : 0);
