import crypto from "node:crypto";
import { stripQuoted } from "./email-clean.js";
import { sendSlackMessage, formatGithubSlackMessage } from "./slack.js";

export type GithubCommit = {
  id: string;
  message: string;
  author: string | null;
  timestamp: string | null;
  url: string | null;
};

export type ParsedGithubEvent = {
  event: string;
  action: string | null;
  deliveryId: string | null;
  repository: string | null;
  sender: string | null;
  branch: string | null;
  commits: GithubCommit[];
  title: string | null;
  url: string | null;
  number: number | null;
  state: string | null;
  body: string;
  updatedAt: string | null;
};

const cleanText = (s: string) =>
  s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .trim();

export function verifyGithubSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = Buffer.from(
    `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`,
    "utf8",
  );
  const actual = Buffer.from(signatureHeader, "utf8");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function parseGithubEvent(
  event: string,
  payload: Record<string, any>,
  deliveryId: string | null = null,
): ParsedGithubEvent {
  const repository = payload.repository?.full_name || payload.repository?.name || null;
  const sender = payload.sender?.login || null;
  const action = typeof payload.action === "string" ? payload.action : null;

  if (event === "push") {
    const branch =
      typeof payload.ref === "string" ? payload.ref.replace(/^refs\/heads\//, "") : null;
    const rawCommits = Array.isArray(payload.commits) ? payload.commits : [];
    const commits: GithubCommit[] = rawCommits.map((c: any) => ({
      id: String(c.id || ""),
      message: String(c.message || ""),
      author: c.author?.name || c.author?.username || null,
      timestamp: c.timestamp || null,
      url: c.url || null,
    }));
    if (!commits.length && payload.head_commit) {
      const hc = payload.head_commit;
      commits.push({
        id: String(hc.id || ""),
        message: String(hc.message || ""),
        author: hc.author?.name || hc.author?.username || null,
        timestamp: hc.timestamp || null,
        url: hc.url || null,
      });
    }
    const body = commits
      .map((c) => `${c.id.slice(0, 7)} (${c.author || sender || "unknown"}): ${c.message}`)
      .join("\n");
    return {
      event,
      action,
      deliveryId,
      repository,
      sender,
      branch,
      commits,
      title: branch ? `${repository || "repo"} push to ${branch}` : null,
      url: payload.compare || payload.head_commit?.url || null,
      number: null,
      state: null,
      body,
      updatedAt: payload.head_commit?.timestamp || null,
    };
  }

  if (event === "pull_request") {
    const pr = payload.pull_request || {};
    const branch = pr.head?.ref || pr.base?.ref || null;
    const commits: GithubCommit[] = pr.head?.sha
      ? [
          {
            id: String(pr.head.sha),
            message: String(pr.title || ""),
            author: pr.user?.login || sender,
            timestamp: pr.updated_at || null,
            url: pr.html_url || null,
          },
        ]
      : [];
    return {
      event,
      action,
      deliveryId,
      repository,
      sender,
      branch,
      commits,
      title: pr.title || null,
      url: pr.html_url || null,
      number:
        typeof pr.number === "number"
          ? pr.number
          : typeof payload.number === "number"
            ? payload.number
            : null,
      state: pr.merged ? "merged" : pr.state || null,
      body: stripQuoted(cleanText(String(pr.body || ""))).fresh,
      updatedAt: pr.updated_at || null,
    };
  }

  if (event === "issues") {
    const issue = payload.issue || {};
    return {
      event,
      action,
      deliveryId,
      repository,
      sender,
      branch: null,
      commits: [],
      title: issue.title || null,
      url: issue.html_url || null,
      number: typeof issue.number === "number" ? issue.number : null,
      state: issue.state || null,
      body: stripQuoted(cleanText(String(issue.body || ""))).fresh,
      updatedAt: issue.updated_at || null,
    };
  }

  return {
    event,
    action,
    deliveryId,
    repository,
    sender,
    branch: null,
    commits: [],
    title: null,
    url: null,
    number: null,
    state: null,
    body: "",
    updatedAt: null,
  };
}

const SUPPORTED_EVENTS = new Set(["push", "pull_request", "issues"]);

async function ingestForConnectedUsers(
  db: any,
  ingest: (
    u: number,
    title: string,
    content: string,
    date?: string,
    ref?: string,
    version?: string,
  ) => Promise<any>,
  parsed: ParsedGithubEvent,
) {
  if (!db || !ingest || !parsed.repository) return 0;
  const rows = (
    await db.query(
      "SELECT user_id, query FROM connected_sources WHERE provider='github' AND status='connected'",
    )
  ).rows;
  const repoLower = parsed.repository.toLowerCase();
  const matchingUsers = rows
    .filter((r: any) =>
      String(r.query || "")
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .includes(repoLower),
    )
    .map((r: any) => r.user_id as number);
  if (!matchingUsers.length) return 0;

  let docTitle: string;
  let docText: string;
  let sourceRef: string;
  let sourceVersion: string | undefined;

  if (parsed.event === "push") {
    if (!parsed.commits.length || parsed.body.length < 20) return 0;
    docTitle = `${parsed.repository} (${parsed.branch || "push"}): ${parsed.commits[0].message.split("\n")[0].slice(0, 120)}`;
    docText =
      `Repository: ${parsed.repository}\nType: Push to ${parsed.branch || "unknown"}\nSender: ${parsed.sender || "unknown"}\n\n${parsed.body}`.slice(
        0,
        20000,
      );
    sourceVersion =
      parsed.commits[parsed.commits.length - 1].id || parsed.deliveryId || String(Date.now());
    sourceRef = `github-wh:${parsed.repository}@${sourceVersion}`;
  } else if (parsed.event === "pull_request" || parsed.event === "issues") {
    const allowedActions = new Set(["opened", "edited", "closed", "reopened", "synchronize"]);
    if (parsed.action && !allowedActions.has(parsed.action)) return 0;
    const text = `${parsed.title || ""}\n\n${parsed.body}`.trim();
    if (text.length < 20 || parsed.number == null) return 0;
    const kind = parsed.event === "pull_request" ? "Pull request" : "Issue";
    docTitle = `${parsed.repository}#${parsed.number}: ${parsed.title || kind}`;
    docText =
      `Repository: ${parsed.repository}\nType: ${kind} #${parsed.number} (${parsed.state || parsed.action || "event"})\nSender: ${parsed.sender || "unknown"}${parsed.branch ? `\nBranch: ${parsed.branch}` : ""}\n\n${text}`.slice(
        0,
        20000,
      );
    sourceRef = `github-wh:${parsed.repository}#${parsed.number}`;
    sourceVersion = parsed.updatedAt || parsed.deliveryId || String(Date.now());
  } else {
    return 0;
  }

  const docDate = (parsed.updatedAt || new Date().toISOString()).slice(0, 10);
  let ingested = 0;
  for (const uid of matchingUsers) {
    try {
      const res = await ingest(uid, docTitle, docText, docDate, sourceRef, sourceVersion);
      if (!res?.duplicate) ingested++;
    } catch (err) {
      console.error("[github-webhook] ingest failed for user", uid, err);
    }
  }
  return ingested;
}

export function registerGithubWebhook(
  app: any,
  db?: any,
  ingest?: (
    u: number,
    title: string,
    content: string,
    date?: string,
    ref?: string,
    version?: string,
  ) => Promise<any>,
) {
  app.post("/api/webhooks/github", async (req: any, res: any) => {
    try {
      if (!req.is("application/json")) {
        return res.status(415).json({ error: "Unsupported Media Type: expected application/json" });
      }
      const rawBody: unknown = req.rawBody;
      if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
        return res.status(400).json({ error: "Empty request body" });
      }

      const secret = process.env.GITHUB_WEBHOOK_SECRET || "";
      if (!secret) {
        return res
          .status(503)
          .json({ error: "GITHUB_WEBHOOK_SECRET is not configured on the server" });
      }

      const signature =
        typeof req.headers["x-hub-signature-256"] === "string"
          ? req.headers["x-hub-signature-256"]
          : undefined;
      if (!verifyGithubSignature(rawBody, signature, secret)) {
        return res.status(401).json({ error: "Invalid webhook signature" });
      }

      const event = String(req.headers["x-github-event"] || "")
        .trim()
        .toLowerCase();
      if (!event) {
        return res.status(400).json({ error: "Missing X-GitHub-Event header" });
      }

      const payload = req.body;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return res.status(400).json({ error: "Invalid JSON payload" });
      }

      const deliveryId =
        typeof req.headers["x-github-delivery"] === "string"
          ? req.headers["x-github-delivery"]
          : null;

      if (event === "ping") {
        const repository = payload.repository?.full_name || payload.repository?.name || null;
        const sender = payload.sender?.login || null;
        console.log(
          "[github-webhook]",
          JSON.stringify({ event, deliveryId, repository, sender, zen: payload.zen || null }),
        );
        const slackNotified = await sendSlackMessage(
          `*ContextOS*: GitHub webhook connected for \`${repository || "repository"}\` (by *${sender || "github"}*)`,
        );
        return res.status(200).json({
          ok: true,
          event,
          deliveryId,
          repository,
          sender,
          zen: payload.zen || null,
          slackNotified,
        });
      }

      const parsed = parseGithubEvent(event, payload, deliveryId);
      console.log(
        "[github-webhook]",
        JSON.stringify({
          event: parsed.event,
          action: parsed.action,
          deliveryId: parsed.deliveryId,
          repository: parsed.repository,
          sender: parsed.sender,
          branch: parsed.branch,
          commitCount: parsed.commits.length,
        }),
      );

      if (!SUPPORTED_EVENTS.has(event)) {
        return res.status(202).json({
          ok: true,
          ignored: true,
          event: parsed.event,
          deliveryId: parsed.deliveryId,
          repository: parsed.repository,
          sender: parsed.sender,
        });
      }

      const ingested = await ingestForConnectedUsers(db, ingest!, parsed);
      const slackNotified = await sendSlackMessage(formatGithubSlackMessage(parsed));

      return res.status(200).json({
        ok: true,
        event: parsed.event,
        action: parsed.action,
        deliveryId: parsed.deliveryId,
        repository: parsed.repository,
        sender: parsed.sender,
        branch: parsed.branch,
        commits: parsed.commits,
        ingested,
        slackNotified,
      });
    } catch (err) {
      console.error("[github-webhook] unexpected error", err);
      return res.status(500).json({ error: "Failed to process GitHub webhook" });
    }
  });
}
