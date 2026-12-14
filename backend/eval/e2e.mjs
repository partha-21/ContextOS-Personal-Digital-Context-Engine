const B = "http://localhost:4000/api",
  SEC = { "x-webhook-secret": "e2esecret" };
let token = "",
  fails = 0;
const call = async (m, p, body, h = {}) => {
  const r = await fetch(B + p, {
    method: m,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...h,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const check = (name, ok, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  -> " + extra : ""}`);
};
const wait = async () => {
  for (let i = 0; i < 40; i++) {
    const d = (await call("GET", "/documents")).j;
    if (d.every((x) => x.status === "done" || x.status === "failed")) return d;
    await new Promise((r) => setTimeout(r, 500));
  }
};
const note = (title, content, docDate) =>
  call("POST", "/documents/note", { title, content, docDate });

token = (await call("POST", "/auth/register", { email: "e2e@test.io", password: "password123" })).j
  .token;
check("register + token", !!token);
check("rejects missing auth", (await fetch(B + "/documents")).status === 401);

const A =
  "Team call.\n\nWe decided to use MongoDB for the database because the schema keeps changing.\n\nAsha will send the architecture document by Friday.";
await note("Call Nov 10", A, "2026-11-10");
await wait();
await note(
  "Review Nov 20",
  "Review.\n\nWe decided to migrate the database to PostgreSQL because we need relational queries. The migration must be done by January 15.\n\nMaybe we could try a graph database someday.",
  "2026-11-20",
);
await wait();
check(
  "exact re-upload is a duplicate",
  (await note("Call Nov 10 again", A, "2026-11-10")).j.duplicate === true,
);
await note(
  "Follow-up Nov 10",
  "Follow-up: Asha will send the architecture document by Friday.",
  "2026-11-10",
);
await wait(); // same task, same deadline
await note(
  "Reminder Nov 22",
  "Reminder: Asha will send the architecture document by Friday.",
  "2026-11-22",
);
const docs = await wait(); // same task, new deadline
check(
  "all documents processed",
  docs.length === 4 && docs.every((d) => d.status === "done"),
  docs.map((d) => d.status).join(","),
);

const dec = (await call("GET", "/decisions")).j;
check(
  "2 decisions recorded (hypothetical graph idea ignored)",
  dec.length === 2,
  dec.map((d) => d.value).join(","),
);
const mongo = dec.find((d) => d.value === "MongoDB"),
  pg = dec.find((d) => d.value === "PostgreSQL");
check(
  "MongoDB superseded, PostgreSQL current",
  mongo?.status === "superseded" && !pg?.valid_to && pg?.supersedes_id === mongo?.id,
);
check(
  "dates not shifted in UTC+5:30",
  mongo?.valid_from === "2026-11-10" &&
    mongo?.valid_to === "2026-11-20" &&
    pg?.valid_from === "2026-11-20",
  `${mongo?.valid_from}..${mongo?.valid_to}`,
);
check(
  "evidence quotes stored",
  dec.every((d) => d.evidence_quote?.length > 10),
);

const tasks = (await call("GET", "/tasks")).j;
const arch = tasks.filter((t) => /architecture/i.test(t.description));
check(
  "architecture task: 1 pending + 1 review suggestion (dedupe)",
  arch.length === 2 &&
    arch.some((t) => t.status === "pending") &&
    arch.some((t) => t.status === "suggested" && /confirm/.test(t.description)),
  arch.map((t) => `${t.status}:${t.deadline}`).join(" | "),
);
check(
  "task deadline resolved by code, not shifted",
  arch.find((t) => t.status === "pending")?.deadline === "2026-11-13",
  arch.find((t) => t.status === "pending")?.deadline,
);
check(
  "migration deadline 2027-01-15",
  tasks.find((t) => /migration/i.test(t.description))?.deadline === "2027-01-15",
);
check("total tasks = 3", tasks.length === 3, String(tasks.length));

const s = await call("POST", "/search", { question: "Why did we change the database?" });
check(
  "search returns cited sources",
  s.j.sources?.length >= 1 && s.j.sources.every((x) => x.title),
);
check(
  "decision history reaches the prompt",
  /MongoDB.*superseded/.test(s.j.answer) &&
    /PostgreSQL.*current/.test(s.j.answer) &&
    /2026-11-10 to 2026-11-20/.test(s.j.answer),
);
console.log("      relevant source:", s.j.sources?.[0]?.title);

const st = (await call("GET", "/stats")).j;
check(
  "stats are live counts",
  st.docs == 4 && st.decisions == 1 && st.pending == 2,
  JSON.stringify(st),
);
const g = (await call("GET", "/graph")).j;
check(
  "graph: 4 docs, 2 decisions, links incl. SUPERSEDES",
  g.documents.length === 4 &&
    g.decisions.length === 2 &&
    g.edges.some((e) => e.rel === "SUPERSEDES"),
  `${g.edges.length} edges`,
);

check(
  "webhook rejects bad secret",
  (await call("POST", "/internal/process", { documentId: 1 }, { "x-webhook-secret": "nope" })).s ===
    401,
);
const docId = docs[0].id;
check(
  "n8n process endpoint (already done -> ok)",
  (await call("POST", "/internal/process", { documentId: docId }, SEC)).j.ok === true,
);
const cb = {
  workflow: "ingest",
  executionId: "ex-1",
  documentId: docId,
  status: "failed",
  error: "boom",
};
check(
  "n8n callback recorded, then idempotent",
  (await call("POST", "/webhooks/n8n", cb, SEC)).j.duplicate === false &&
    (await call("POST", "/webhooks/n8n", cb, SEC)).j.duplicate === true,
);
const p1 = (await call("GET", "/internal/proactive", null, SEC)).j.created,
  p2 = (await call("GET", "/internal/proactive", null, SEC)).j.created;
check("proactive creates notifications once", p1 > 0 && p2 === 0, `first=${p1} second=${p2}`);
const ns = (await call("GET", "/notifications")).j;
console.log("      notifications:", ns.map((n) => n.message).join(" | "));
check("workflow run listed", (await call("GET", "/workflows")).j.length === 1);

// ---------- Slack, health, retry route
const slackState = async () => (await fetch("http://localhost:9999/_state")).json();
const until = async (fn, ms = 10000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};
const sl = await until(async () => {
  const x = await slackState();
  return x.received.some((m) => /Processing failed/.test(m)) &&
    x.received.some((m) => /need attention/.test(m))
    ? x
    : null;
});
check(
  "Slack: failure alert delivered despite a 500 (retry works)",
  !!sl && sl.attempts >= 3,
  sl ? `attempts=${sl.attempts}` : "nothing received",
);
check(
  "Slack: daily checks sent as ONE digest (second run silent)",
  !!sl && sl.received.filter((m) => /need attention/.test(m)).length === 1,
);
check(
  "Slack status endpoint says configured",
  (await call("GET", "/integrations/slack")).j.configured === true,
);
check(
  "Slack test endpoint delivers",
  (await call("POST", "/integrations/slack/test")).s === 200 &&
    (await until(async () => (await slackState()).received.some((m) => /test message/.test(m)))) !==
      null,
);
const hz = await fetch(B + "/health");
const hj = await hz.json();
check(
  "health endpoint reports database up",
  hz.status === 200 && hj.db === true && hj.slack === true,
  JSON.stringify(hj),
);
check(
  "retry refuses a document that is not failed (409)",
  (await call("POST", `/documents/${docId}/retry`)).s === 409,
);
check("retry on unknown document (404)", (await call("POST", "/documents/999999/retry")).s === 404);

// isolation: a second user sees nothing
const t2 = (
  await call("POST", "/auth/register", { email: "other@test.io", password: "password123" })
).j.token;
token = t2;
check(
  "per-user isolation",
  (await call("GET", "/documents")).j.length === 0 &&
    (await call("GET", "/decisions")).j.length === 0,
);

// ---------- audit regressions
token = (await call("POST", "/auth/register", { email: "Case@Test.io", password: "password123" })).j
  .token;
check(
  "email is case-insensitive (duplicate rejected)",
  (await call("POST", "/auth/register", { email: "case@test.io", password: "password123" })).s ===
    409,
);
check(
  "invalid email -> 400",
  (await call("POST", "/auth/register", { email: "nope", password: "password123" })).s === 400,
);
check(
  "invalid date -> 400, not 500",
  (await note("Bad date", "We decided to use MongoDB for the database.", "2026-13-45")).s === 400,
);
check(
  "no file -> 400 with clear message",
  (await call("POST", "/documents/upload", undefined)).s === 400,
);
const bad = await fetch(B + "/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{oops",
});
check("malformed JSON -> 400", bad.status === 400);
check(
  "NUL characters accepted",
  (
    await note(
      "NUL",
      "We decided to use MongoDB for the database\u0000 because speed.",
      "2026-11-01",
    )
  ).s === 200,
);
const longP =
  "Filler words about nothing in particular ".repeat(200) +
  " We decided to use MongoDB for the database because speed matters. ";
check(
  "one huge paragraph is chunked and processed",
  (await note("Huge", longP, "2026-11-02")).s === 200,
);
const hd = await wait();
check(
  "both documents finished",
  hd.every((d) => d.status === "done"),
  hd.map((d) => d.status).join(","),
);
// late-arriving old document must not override a newer decision
token = (await call("POST", "/auth/register", { email: "order@test.io", password: "password123" }))
  .j.token;
await note(
  "Newer",
  "Review.\n\nWe decided to migrate the database to PostgreSQL because relational queries.",
  "2026-11-20",
);
await wait();
await note(
  "Older",
  "Call.\n\nWe decided to use MongoDB for the database because the schema changes.",
  "2026-11-10",
);
await wait();
let d2 = (await call("GET", "/decisions")).j;
const cur = d2.filter((d) => !d.valid_to);
check(
  "older doc arriving late does not override newer decision",
  cur.length === 1 &&
    cur[0].value === "PostgreSQL" &&
    d2.find((d) => d.value === "MongoDB")?.valid_to === "2026-11-20",
  d2.map((d) => `${d.value}:${d.valid_from}..${d.valid_to}`).join(" "),
);
// deleting the newer document reopens the older decision
const newer = (await call("GET", "/documents")).j.find((d) => d.title === "Newer");
await call("DELETE", `/documents/${newer.id}`);
d2 = (await call("GET", "/decisions")).j;
check(
  "deleting a document reopens the decision it replaced",
  d2.length === 1 && d2[0].value === "MongoDB" && !d2[0].valid_to && d2[0].status === "current",
  d2.map((d) => `${d.value}:${d.status}`).join(" "),
);
// ---------- second audit
token = (await call("POST", "/auth/register", { email: "chain@test.io", password: "password123" }))
  .j.token;
await note(
  "PG",
  "Review.\n\nWe decided to migrate the database to PostgreSQL because relational queries.",
  "2026-11-20",
);
await wait();
await note(
  "Mongo",
  "Call.\n\nWe decided to use MongoDB for the database because the schema changes.",
  "2026-11-10",
);
await wait();
await note(
  "MySQL",
  "Sync.\n\nWe decided to move the database to MySQL because of hosting.",
  "2026-11-15",
);
await wait();
const ch = (await call("GET", "/decisions")).j.sort((a, b) =>
  a.valid_from.localeCompare(b.valid_from),
);
check(
  "three out-of-order documents form one clean chain",
  ch.length === 3 &&
    ch.map((d) => d.value).join() === "MongoDB,MySQL,PostgreSQL" &&
    ch[0].valid_to === "2026-11-15" &&
    ch[1].valid_to === "2026-11-20" &&
    ch[2].valid_to === null &&
    ch[1].supersedes_id === ch[0].id &&
    ch[2].supersedes_id === ch[1].id &&
    ch.filter((d) => d.status === "current").length === 1,
  ch.map((d) => `${d.value}:${d.valid_from}..${d.valid_to}`).join(" "),
);
const filler = "Plain filler sentence about nothing in particular. ".repeat(40);
await note(
  "Atomic",
  "We decided to use MongoDB for the database because speed.\n\n" + filler + "\n\nFAILME " + filler,
  "2026-12-01",
);
const ad = await wait();
check(
  "failed document is marked failed",
  ad.find((d) => d.title === "Atomic")?.status === "failed",
);
check(
  "failed document leaves no partial decisions (all or nothing)",
  (await call("GET", "/decisions")).j.filter((d) => d.source === "Atomic").length === 0,
);
for (const [mm, pp] of [
  ["PATCH", "/tasks/abc"],
  ["POST", "/decisions/abc/confirm"],
  ["POST", "/notifications/abc/read"],
  ["DELETE", "/documents/abc"],
  ["POST", "/documents/1.5/retry"],
]) {
  const r = await call(mm, pp, mm === "PATCH" ? { status: "done" } : undefined);
  check(`${mm} ${pp} -> 400`, r.s === 400, String(r.s));
}
check(
  "float documentId -> 400",
  (await call("POST", "/internal/process", { documentId: 1.5 }, SEC)).s === 400,
);
check(
  "process endpoint skips a deleted document (200)",
  (await call("POST", "/internal/process", { documentId: 987654 }, SEC)).j.skipped !== undefined,
);

// ---------- Java ranker (only when the e2e run has RANKER=1 and the Java service is up)
if (process.env.RANKER) {
  token = (
    await call("POST", "/auth/register", { email: "alias@test.io", password: "password123" })
  ).j.token;
  await note(
    "Mongo plain",
    "We decided to use MongoDB for the database because speed.",
    "2026-11-01",
  );
  await wait();
  await note(
    "DB move",
    "We decided to move the DB to PostgreSQL because relational queries.",
    "2026-11-05",
  );
  await wait();
  const al = (await call("GET", "/decisions")).j;
  check(
    "ranker: 'DB choice' merges into 'Database selection' (one chain)",
    al.length === 2 &&
      new Set(al.map((d) => d.subject.toLowerCase())).size === 1 &&
      al.find((d) => d.value === "PostgreSQL")?.status === "current" &&
      al.find((d) => d.value === "MongoDB")?.status === "superseded",
    al.map((d) => `${d.subject}:${d.value}:${d.status}`).join(" | "),
  );
  const sr = await call("POST", "/search", { question: "Why did we change the database?" });
  check(
    "ranker: search returns a grounding report",
    typeof sr.j.grounding?.score === "number" &&
      Array.isArray(sr.j.grounding.unsupported) &&
      sr.j.sources.length >= 1,
    JSON.stringify(sr.j.grounding),
  );
  const hh = await (await fetch(B + "/health")).json();
  check("ranker: health reports it up", hh.ranker === true, JSON.stringify(hh));
}

// ---------- Slack isolation (CTX-OPS-06) and concurrent retry (CTX-API-02)
{
  const login = await call("POST", "/auth/login", {
    email: "chain@test.io",
    password: "password123",
  });
  token = login.j.token;
  const baseline = (await slackState()).received.length;
  const pr = await call("GET", "/internal/proactive", null, SEC);
  await new Promise((r) => setTimeout(r, 1500));
  check(
    "slack isolation: another user's items are created in the app but never posted to the shared Slack channel",
    pr.j.created > 0 && (await slackState()).received.length === baseline,
    `created=${pr.j.created}`,
  );
  check(
    "slack isolation: that user still sees their own notifications in the app",
    (await call("GET", "/notifications")).j.some((n) => /MySQL|MongoDB|PostgreSQL/.test(n.message)),
  );
  const failedDoc = (await call("GET", "/documents")).j.find((d) => d.title === "Atomic");
  const results = await Promise.all(
    Array.from({ length: 5 }, () => call("POST", `/documents/${failedDoc.id}/retry`)),
  );
  const codes = results.map((r) => r.s).sort();
  check(
    "concurrent retry: exactly one request claims the retry, the others get 409",
    codes.filter((c) => c === 200).length === 1 && codes.filter((c) => c === 409).length === 4,
    codes.join(","),
  );
}

// rate limit last: it blocks this IP's login endpoint
let limited = 0;
for (let i = 0; i < 25; i++)
  if ((await call("POST", "/auth/login", { email: "x@y.io", password: "wrongwrong" })).s === 429)
    limited++;
check("login is rate limited", limited > 0, `${limited} of 25 blocked`);
console.log(fails ? `\n${fails} check(s) FAILED` : "\nAll checks passed");
process.exit(fails ? 1 : 0);
