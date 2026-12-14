// Tests the GitHub and Gmail connectors against fake-providers.mjs. Run from backend/ with the backend started with:
//   GITHUB_API_URL=http://localhost:9100 GITHUB_PER_PAGE=10 GMAIL_API_URL=http://localhost:9100/gmail/v1/users/me
//   GOOGLE_TOKEN_URL=http://localhost:9100/token GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=x GOOGLE_REDIRECT_URI=http://localhost/cb
import jwt from "jsonwebtoken";

const B = process.env.BASE || "http://localhost:4000/api";
const F = "http://localhost:9100";
let token = "";
let fails = 0;
const call = async (method, path, body) => {
  const r = await fetch(B + path, {
    method,
    redirect: "manual",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let j = {};
  try {
    j = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { s: r.status, j, text };
};
const check = (name, ok, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  -> " + extra : ""}`);
};
const settle = async () => {
  for (let i = 0; i < 120; i++) {
    const d = (await call("GET", "/documents")).j;
    if (d.every((x) => x.status === "done" || x.status === "failed")) return d;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("documents did not finish processing");
};
const GOOD = "good-token-1234567890abcdef";

const reg = await call("POST", "/auth/register", {
  email: "conn@test.io",
  password: "password123",
});
token = reg.j.token;
const uid = jwt.decode(token).uid;

// ---------- GitHub: connection errors are mapped, safe and never a bare 500 (CTX-API-03)
const cases = [
  ["a rejected token", "bad401-token-xxxxxxxxxxxx", "o/big", 400, /rejected/i],
  ["a missing repository", GOOD, "o/missing", 404, /not found/i],
  ["a forbidden repository", GOOD, "o/forbidden", 403, /permission/i],
  ["a rate limit", GOOD, "o/limited", 429, /rate limit/i],
  ["a provider outage", GOOD, "o/boom", 502, /having problems/i],
];
for (const [name, tok, repo, status, pattern] of cases) {
  const r = await call("POST", "/integrations/github", { token: tok, repos: repo });
  check(
    `github connect: ${name} -> ${status} with an actionable message`,
    r.s === status && pattern.test(r.j.error ?? ""),
    `${r.s} ${r.j.error ?? ""}`,
  );
  check(
    `github connect: ${name} does not leak the provider's response`,
    !r.text.includes("SECRET-PROVIDER-BODY"),
  );
}
const connected = await call("POST", "/integrations/github", {
  token: GOOD,
  repos: "o/big,o/flaky",
});
check(
  "github connect: valid token and repositories",
  connected.s === 200 && connected.j.account === "octo",
);

// ---------- GitHub: pagination, exactly-once import, cursor only advances on full success (CTX-DATA-01)
const s1 = await call("POST", "/integrations/github/sync");
const d1 = (await call("GET", "/documents")).j;
const big1 = d1.filter((d) => d.title.startsWith("o/big#"));
const flaky1 = d1.filter((d) => d.title.startsWith("o/flaky#"));
check(
  "github sync: all 25 issues of a 3-page repository imported",
  s1.s === 200 && big1.length === 25 && new Set(big1.map((d) => d.title)).size === 25,
  `${big1.length} docs, added=${s1.j.added}`,
);
check(
  "github sync: a failing page is reported, earlier pages are kept",
  s1.j.errors?.length >= 1 && /o\/flaky/.test(s1.j.errors[0]) && flaky1.length === 10,
  JSON.stringify(s1.j.errors),
);
const s2 = await call("POST", "/integrations/github/sync");
const d2 = (await call("GET", "/documents")).j;
check(
  "github sync: the failed page is picked up next time, so the cursor did not move",
  s2.s === 200 &&
    s2.j.errors.length === 0 &&
    s2.j.added === 5 &&
    d2.filter((d) => d.title.startsWith("o/flaky#")).length === 15,
  `added=${s2.j.added} errors=${JSON.stringify(s2.j.errors)}`,
);
check(
  "github sync: nothing is imported twice",
  s2.j.skipped === 35 && new Set(d2.map((d) => d.title)).size === d2.length,
  `skipped=${s2.j.skipped}`,
);
const s2b = await call("POST", "/integrations/github/sync");
check(
  "github sync: a repeat sync changes nothing",
  s2b.j.added === 0 && s2b.j.updated === 0 && s2b.j.errors.length === 0,
);

// ---------- GitHub: a changed issue is ONE current document, user decisions on tasks survive (CTX-DATA-02)
await settle();
const tasks1 = (await call("GET", "/tasks")).j.filter((t) => /architecture/i.test(t.description));
check(
  "github update: the issue comment produced one task",
  tasks1.length === 1,
  JSON.stringify(tasks1.map((t) => t.status)),
);
await call("PATCH", `/tasks/${tasks1[0].id}`, { status: "done" });
await fetch(F + "/_admin/update", {
  method: "POST",
  body: JSON.stringify({
    repo: "o/big",
    number: 5,
    title: "Issue 5 (edited)",
    body: "Issue 5 was edited and now carries new details for the team.",
  }),
});
const s3 = await call("POST", "/integrations/github/sync");
await settle();
const d3 = (await call("GET", "/documents")).j.filter((d) => d.title.startsWith("o/big#5:"));
check(
  "github update: the edited issue is updated in place, not duplicated",
  s3.j.updated === 1 && s3.j.added === 0 && d3.length === 1 && /edited/.test(d3[0].title),
  `updated=${s3.j.updated} docs=${d3.map((d) => d.title)}`,
);
const tasks2 = (await call("GET", "/tasks")).j.filter((t) => /architecture/i.test(t.description));
check(
  "github update: the task the user finished stays finished (no pending duplicate)",
  tasks2.length === 1 && tasks2[0].status === "done",
  JSON.stringify(tasks2.map((t) => t.status)),
);

// ---------- Gmail: connect through the real OAuth callback with a signed state
const state = jwt.sign({ uid, p: "gmail" }, `${process.env.JWT_SECRET}:gmail-state`, {
  expiresIn: "10m",
});
const cb = await call("GET", `/integrations/gmail/callback?code=abc&state=${state}`);
check("gmail connect: the OAuth callback stores the connection", cb.s === 302);
const list = (await call("GET", "/integrations")).j;
check(
  "gmail connect: shows the connected account",
  list.some(
    (x) => x.provider === "gmail" && x.account === "me@example.com" && x.status === "connected",
  ),
);

// ---------- Gmail: one bad message never aborts the batch (CTX-INT-01)
const g1 = await call("POST", "/integrations/gmail/sync");
check(
  "gmail sync: good messages are imported (including one after a 429)",
  g1.s === 200 && g1.j.added === 2,
  JSON.stringify(g1.j),
);
check("gmail sync: a deleted message (404) is skipped, not an error", g1.j.skipped === 1);
check(
  "gmail sync: 500, missing date, bad date and malformed JSON are isolated and counted",
  g1.j.failed === 4 && g1.j.errors.length === 4,
  JSON.stringify(g1.j.errors),
);
const docs = (await call("GET", "/documents")).j;
check(
  "gmail sync: exactly the readable messages became documents",
  ["Subject m1", "Subject m3"].every((t) => docs.some((d) => d.title === t)) &&
    !docs.some((d) => d.title === "Subject m5"),
);
const after = (await call("GET", "/integrations")).j.find((x) => x.provider === "gmail");
check(
  "gmail sync: the partial failure is visible but the connection stays healthy",
  after.status === "connected" && /4 message\(s\) failed/.test(after.last_error ?? ""),
);
const g2 = await call("POST", "/integrations/gmail/sync");
check("gmail sync: a second run imports nothing twice", g2.j.added === 0);

// ---------- GitHub: a revoked token marks the connection and notifies (reconnect path)
await fetch(F + "/_admin/revoke", { method: "POST", body: "{}" });
const rv = await call("POST", "/integrations/github/sync");
const gh = (await call("GET", "/integrations")).j.find((x) => x.provider === "github");
check(
  "github reconnect: a revoked token is reported as 400, not 401 (the app must not log the user out)",
  rv.s === 400,
);
check(
  "github reconnect: the connection is marked needs_reconnect",
  gh.status === "needs_reconnect",
);
check(
  "github reconnect: the user is notified",
  (await call("GET", "/notifications")).j.some((n) => /GitHub token rejected/.test(n.message)),
);

console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll connector checks passed");
process.exit(fails ? 1 : 0);
