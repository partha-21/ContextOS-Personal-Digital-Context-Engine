import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import {
  verifyGithubSignature,
  parseGithubEvent,
  registerGithubWebhook,
} from "../src/github-webhook.js";
import { sendSlackMessage, formatGithubSlackMessage } from "../src/slack.js";

const SECRET = "test_github_webhook_secret_123456";
const sign = (raw: string | Buffer, secret = SECRET) =>
  `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;

const sampleRaw = Buffer.from(JSON.stringify({ hello: "world" }));
assert.equal(verifyGithubSignature(sampleRaw, sign(sampleRaw), SECRET), true);
assert.equal(verifyGithubSignature(sampleRaw, sign(sampleRaw, "wrong_secret"), SECRET), false);
assert.equal(verifyGithubSignature(sampleRaw, "sha1=deadbeef", SECRET), false);
assert.equal(verifyGithubSignature(sampleRaw, undefined, SECRET), false);
assert.equal(verifyGithubSignature(sampleRaw, sign(sampleRaw), ""), false);
assert.equal(
  verifyGithubSignature(Buffer.from('{"hello":"tampered"}'), sign(sampleRaw), SECRET),
  false,
);

const REPO = "partha-21/ContextOS-Personal-Digital-Context-Engine";

const pushParsed = parseGithubEvent(
  "push",
  {
    ref: "refs/heads/main",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
    commits: [
      {
        id: "abc1234567",
        message: "feat: add webhook",
        author: { name: "Partha" },
        timestamp: "2026-12-02T10:00:00Z",
        url: `https://github.com/${REPO}/commit/abc1234567`,
      },
    ],
  },
  "deliv-1",
);
assert.equal(pushParsed.event, "push");
assert.equal(pushParsed.repository, REPO);
assert.equal(pushParsed.sender, "partha-21");
assert.equal(pushParsed.branch, "main");
assert.equal(pushParsed.commits.length, 1);
assert.equal(pushParsed.commits[0].id, "abc1234567");

const prParsed = parseGithubEvent(
  "pull_request",
  {
    action: "opened",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
    pull_request: {
      number: 42,
      title: "Switch database to PostgreSQL",
      state: "open",
      body: "We decided to use PostgreSQL.\n\n> quoted line",
      html_url: `https://github.com/${REPO}/pull/42`,
      updated_at: "2026-12-02T11:00:00Z",
      head: { ref: "feat/pg", sha: "def9876543" },
      base: { ref: "main" },
      user: { login: "partha-21" },
    },
  },
  "deliv-2",
);
assert.equal(prParsed.event, "pull_request");
assert.equal(prParsed.action, "opened");
assert.equal(prParsed.branch, "feat/pg");
assert.equal(prParsed.commits[0].id, "def9876543");
assert.equal(prParsed.body, "We decided to use PostgreSQL.");

const issueParsed = parseGithubEvent(
  "issues",
  {
    action: "opened",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
    issue: {
      number: 7,
      title: "Add webhook docs",
      state: "open",
      body: "Please document ngrok setup.",
      html_url: `https://github.com/${REPO}/issues/7`,
      updated_at: "2026-12-02T11:30:00Z",
    },
  },
  "deliv-3",
);
assert.equal(issueParsed.event, "issues");
assert.equal(issueParsed.branch, null);
assert.equal(issueParsed.commits.length, 0);
assert.equal(issueParsed.number, 7);

let handler: any;
const appShim = {
  post(path: string, fn: any) {
    assert.equal(path, "/api/webhooks/github");
    handler = fn;
  },
};

const ingestedCalls: any[] = [];
const mockDb = {
  async query() {
    return { rows: [{ user_id: 99, query: REPO }] };
  },
};
const mockIngest = async (
  uid: number,
  title: string,
  content: string,
  date?: string,
  ref?: string,
) => {
  ingestedCalls.push({ uid, title, content, date, ref });
  return { id: 101 };
};

registerGithubWebhook(appShim, mockDb, mockIngest);

const server = http.createServer((req, res) => {
  if (req.url !== "/api/webhooks/github" || req.method !== "POST") {
    res.statusCode = 404;
    return res.end("not found");
  }
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const rawBody = Buffer.concat(chunks);
    const ct = String(req.headers["content-type"] || "");
    const expressReq: any = {
      headers: req.headers,
      rawBody,
      body: undefined,
      is(type: string) {
        return ct.toLowerCase().includes(type.toLowerCase()) ? type : false;
      },
    };
    if (expressReq.is("application/json") && rawBody.length > 0) {
      try {
        expressReq.body = JSON.parse(rawBody.toString("utf8"));
      } catch {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify({ error: "Invalid JSON" }));
      }
    }
    const expressRes: any = {
      status(code: number) {
        res.statusCode = code;
        return this;
      },
      json(data: any) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(data));
      },
    };
    handler(expressReq, expressRes);
  });
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as any;
const baseUrl = `http://127.0.0.1:${port}/api/webhooks/github`;

try {
  process.env.GITHUB_WEBHOOK_SECRET = SECRET;

  const pushBody = JSON.stringify({
    ref: "refs/heads/main",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
    commits: [
      {
        id: "11111112222222",
        message: "Update webhook integration and documentation",
        author: { name: "Partha" },
        timestamp: "2026-12-02T12:00:00Z",
      },
    ],
  });
  const rPush = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "push",
      "X-GitHub-Delivery": "d-push",
      "X-Hub-Signature-256": sign(pushBody),
    },
    body: pushBody,
  });
  assert.equal(rPush.status, 200);
  const jPush: any = await rPush.json();
  assert.equal(jPush.ok, true);
  assert.equal(jPush.event, "push");
  assert.equal(jPush.branch, "main");
  assert.equal(jPush.repository, REPO);
  assert.equal(jPush.sender, "partha-21");
  assert.equal(jPush.commits.length, 1);
  assert.equal(jPush.ingested, 1);
  assert.equal(ingestedCalls.length, 1);

  const prBody = JSON.stringify({
    action: "opened",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
    pull_request: {
      number: 42,
      title: "Use PostgreSQL for persistence",
      state: "open",
      body: "We decided to migrate to PostgreSQL for relational queries.",
      html_url: `https://github.com/${REPO}/pull/42`,
      updated_at: "2026-12-02T12:05:00Z",
      head: { ref: "feat/pg", sha: "def9876543" },
      base: { ref: "main" },
      user: { login: "partha-21" },
    },
  });
  const rPr = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "pull_request",
      "X-GitHub-Delivery": "d-pr",
      "X-Hub-Signature-256": sign(prBody),
    },
    body: prBody,
  });
  assert.equal(rPr.status, 200);
  const jPr: any = await rPr.json();
  assert.equal(jPr.event, "pull_request");
  assert.equal(jPr.action, "opened");
  assert.equal(jPr.branch, "feat/pg");
  assert.equal(jPr.ingested, 1);

  const issueBody = JSON.stringify({
    action: "opened",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
    issue: {
      number: 7,
      title: "Add webhook docs",
      state: "open",
      body: "Please document ngrok setup and deployment URL.",
      html_url: `https://github.com/${REPO}/issues/7`,
      updated_at: "2026-12-02T12:06:00Z",
    },
  });
  const rIssue = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "issues",
      "X-GitHub-Delivery": "d-issue",
      "X-Hub-Signature-256": sign(issueBody),
    },
    body: issueBody,
  });
  assert.equal(rIssue.status, 200);
  const jIssue: any = await rIssue.json();
  assert.equal(jIssue.event, "issues");
  assert.equal(jIssue.action, "opened");
  assert.equal(jIssue.ingested, 1);

  const rBadSig = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "push",
      "X-Hub-Signature-256": "sha256=" + "0".repeat(64),
    },
    body: pushBody,
  });
  assert.equal(rBadSig.status, 401);

  const rNoEvent = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Hub-Signature-256": sign(pushBody),
    },
    body: pushBody,
  });
  assert.equal(rNoEvent.status, 400);

  const rWrongType = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-GitHub-Event": "push",
    },
    body: "payload={}",
  });
  assert.equal(rWrongType.status, 415);

  const pingBody = JSON.stringify({
    zen: "Keep it logically awesome.",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
  });
  const rPing = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "ping",
      "X-Hub-Signature-256": sign(pingBody),
    },
    body: pingBody,
  });
  assert.equal(rPing.status, 200);
  assert.equal(((await rPing.json()) as { zen?: string }).zen, "Keep it logically awesome.");

  const starBody = JSON.stringify({
    action: "created",
    repository: { full_name: REPO },
    sender: { login: "partha-21" },
  });
  const rUnsupported = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "star",
      "X-Hub-Signature-256": sign(starBody),
    },
    body: starBody,
  });
  assert.equal(rUnsupported.status, 202);
  assert.equal(((await rUnsupported.json()) as { ignored?: boolean }).ignored, true);

  delete process.env.GITHUB_WEBHOOK_SECRET;
  const rNoSecret = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": "push",
      "X-Hub-Signature-256": sign(pushBody),
    },
    body: pushBody,
  });
  assert.equal(rNoSecret.status, 503);

  const slackPayloads: string[] = [];
  const slackServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      slackPayloads.push(JSON.parse(body).text);
      res.statusCode = 200;
      res.end("ok");
    });
  });
  await new Promise<void>((resolve) => slackServer.listen(0, "127.0.0.1", resolve));
  const slackPort = (slackServer.address() as any).port;

  try {
    process.env.GITHUB_WEBHOOK_SECRET = SECRET;
    process.env.SLACK_WEBHOOK_URL = `http://127.0.0.1:${slackPort}/slack`;

    const rPushSlack = await fetch(baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": "d-push-slack",
        "X-Hub-Signature-256": sign(pushBody),
      },
      body: pushBody,
    });
    assert.equal(rPushSlack.status, 200);
    const jPushSlack: any = await rPushSlack.json();
    assert.equal(jPushSlack.slackNotified, true);
    assert.equal(slackPayloads.length, 1);
    assert.match(slackPayloads[0], /GitHub Push/);
    assert.match(slackPayloads[0], /partha-21\/ContextOS-Personal-Digital-Context-Engine/);

    assert.match(formatGithubSlackMessage(prParsed), /GitHub Pull Request opened/);
    assert.match(formatGithubSlackMessage(issueParsed), /GitHub Issue opened/);

    delete process.env.SLACK_WEBHOOK_URL;
    assert.equal(await sendSlackMessage("no-op"), false);
  } finally {
    slackServer.close();
  }

  console.log("github-webhook: all unit and HTTP tests pass");
} finally {
  server.close();
}
