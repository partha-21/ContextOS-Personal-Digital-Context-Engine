// Stand-ins for GitHub, Google OAuth and Gmail that fail on demand. They imitate only what ContextOS uses.
// Run: node eval/fake-providers.mjs   (port 9100)
import http from "node:http";

const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const b64 = (text) => Buffer.from(text).toString("base64url");

// o/big has 25 issues and o/flaky 15; a higher number means more recently updated.
const issues = { "o/big": [], "o/flaky": [] };
for (const [repo, count] of [
  ["o/big", 25],
  ["o/flaky", 15],
])
  for (let i = 1; i <= count; i++)
    issues[repo].push({
      number: i,
      title: `Issue ${i}`,
      body: `Issue ${i} of ${repo}: notes with enough text to be imported.`,
      state: "open",
      user: { login: "octo" },
      labels: [],
      comments: repo === "o/big" && i === 5 ? 1 : 0,
      updated_at: iso((count - i + 1) * 60_000),
    });
const comments = {
  "o/big#5": [
    {
      user: { login: "asha", type: "User" },
      created_at: iso(3_600_000),
      body: "Asha will send the architecture document by Friday.",
    },
  ],
};
let flakyFailures = 3; // page 2 of o/flaky returns 500 this many times
let githubRevoked = false;
let m3Requests = 0;

const send = (s, status, body, headers = {}) => {
  s.writeHead(status, { "content-type": "application/json", ...headers });
  s.end(typeof body === "string" ? body : JSON.stringify(body));
};
const PROVIDER_BODY = "SECRET-PROVIDER-BODY"; // must never reach a client response
const message = (id, text, internalDate = String(Date.now())) => ({
  id,
  internalDate,
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "Subject", value: `Subject ${id}` },
      { name: "From", value: "asha@example.com" },
      { name: "To", value: "me@example.com" },
      { name: "Date", value: new Date().toUTCString() },
    ],
    body: { data: b64(text) },
  },
});

function handle(q, s, url, raw) {
  const path = url.pathname;
  // ---- test controls
  if (path === "/_admin/update") {
    const u = JSON.parse(raw);
    const it = issues[u.repo].find((x) => x.number === u.number);
    Object.assign(it, {
      title: u.title ?? it.title,
      body: u.body ?? it.body,
      updated_at: new Date().toISOString(),
    });
    if (u.comment) {
      comments[`${u.repo}#${u.number}`] = [...(comments[`${u.repo}#${u.number}`] ?? []), u.comment];
      it.comments = comments[`${u.repo}#${u.number}`].length;
    }
    return send(s, 200, { ok: true });
  }
  if (path === "/_admin/revoke") return ((githubRevoked = true), send(s, 200, { ok: true }));

  // ---- Google OAuth
  if (path === "/token") {
    const grant = new URLSearchParams(raw).get("grant_type");
    return send(
      s,
      200,
      grant === "refresh_token"
        ? { access_token: "at-refreshed", expires_in: 3600 }
        : { access_token: "at-first", refresh_token: "rt-1", expires_in: 3600 },
    );
  }

  // ---- Gmail
  if (path.startsWith("/gmail/v1/users/me")) {
    const sub = path.slice("/gmail/v1/users/me".length);
    if (sub === "/profile") return send(s, 200, { emailAddress: "me@example.com" });
    if (sub === "/messages")
      return send(s, 200, {
        messages: ["m7", "m6", "m5", "m4", "m3", "m2", "m1"].map((id) => ({ id })),
      });
    const id = sub.replace("/messages/", "");
    if (id === "m1")
      return send(
        s,
        200,
        message(
          "m1",
          "We decided to use MongoDB for the database because speed matters.\n\nAsha will send the architecture document by Friday.",
        ),
      );
    if (id === "m2") return send(s, 404, { error: { message: "not found" } });
    if (id === "m3") {
      if (m3Requests++ === 0) return send(s, 429, { error: { message: "slow down" } });
      return send(
        s,
        200,
        message(
          "m3",
          "Sync notes: we agreed the migration must be done by January 15 and that PostgreSQL stays.",
        ),
      );
    }
    if (id === "m4") return send(s, 500, PROVIDER_BODY);
    if (id === "m5") {
      const m = message("m5", "A message that is missing its date entirely.");
      delete m.internalDate;
      return send(s, 200, m);
    }
    if (id === "m6")
      return send(
        s,
        200,
        message("m6", "A message whose date is not a number at all.", "not-a-number"),
      );
    if (id === "m7") return send(s, 200, "{oops");
    return send(s, 404, {});
  }

  // ---- GitHub
  const auth = String(q.headers.authorization || "");
  if (path === "/user")
    return auth.includes("bad401") || githubRevoked
      ? send(s, 401, PROVIDER_BODY)
      : send(s, 200, { login: "octo" });
  const m = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/issues)?(?:\/(\d+)\/comments)?$/);
  if (m) {
    const repo = `${m[1]}/${m[2]}`;
    if (githubRevoked || auth.includes("bad401")) return send(s, 401, PROVIDER_BODY);
    if (!m[3]) {
      if (repo === "o/missing") return send(s, 404, PROVIDER_BODY);
      if (repo === "o/forbidden") return send(s, 403, PROVIDER_BODY);
      if (repo === "o/limited")
        return send(s, 403, PROVIDER_BODY, { "x-ratelimit-remaining": "0" });
      if (repo === "o/boom") return send(s, 500, PROVIDER_BODY);
      return send(s, 200, { full_name: repo });
    }
    if (m[4]) return send(s, 200, comments[`${repo}#${m[4]}`] ?? []);
    const since = url.searchParams.get("since") ?? "1970-01-01T00:00:00Z";
    const page = Number(url.searchParams.get("page") ?? 1),
      perPage = Number(url.searchParams.get("per_page") ?? 30);
    if (repo === "o/flaky" && page === 2 && flakyFailures > 0) {
      flakyFailures--;
      return send(s, 500, PROVIDER_BODY);
    }
    const items = (issues[repo] ?? [])
      .filter((x) => x.updated_at >= since)
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    return send(s, 200, items.slice((page - 1) * perPage, page * perPage));
  }
  return send(s, 404, {});
}

http
  .createServer((q, s) => {
    let raw = "";
    q.on("data", (d) => (raw += d));
    q.on("end", () => handle(q, s, new URL(q.url, "http://x"), raw));
  })
  .listen(9100);
