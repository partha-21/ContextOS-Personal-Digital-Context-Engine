import type { ParsedGithubEvent } from "./github-webhook.js";

export async function sendSlackMessage(text: string): Promise<boolean> {
  const url = (process.env.SLACK_WEBHOOK_URL || "").trim();
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error("[slack] webhook returned status", res.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[slack] webhook request failed", err);
    return false;
  }
}

export function formatGithubSlackMessage(parsed: ParsedGithubEvent): string {
  const repo = parsed.repository || "unknown repository";
  const sender = parsed.sender || "unknown";

  if (parsed.event === "push") {
    const branch = parsed.branch || "unknown";
    const count = parsed.commits.length;
    const lines = parsed.commits
      .slice(0, 5)
      .map((c) => `• \`${c.id.slice(0, 7)}\` ${c.message.split("\n")[0]} (${c.author || sender})`);
    if (count > 5) lines.push(`• ...and ${count - 5} more commit(s)`);
    return [
      `*GitHub Push* on \`${repo}\` (\`${branch}\`) by *${sender}* (${count} commit${count === 1 ? "" : "s"})`,
      ...lines,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (parsed.event === "pull_request") {
    const num = parsed.number != null ? `#${parsed.number}` : "";
    const action = parsed.action || parsed.state || "updated";
    const branch = parsed.branch ? ` [${parsed.branch}]` : "";
    const link = parsed.url ? `\n${parsed.url}` : "";
    return `*GitHub Pull Request ${action}* on \`${repo}\`${branch} by *${sender}*: ${num} ${parsed.title || ""}${link}`.trim();
  }

  if (parsed.event === "issues") {
    const num = parsed.number != null ? `#${parsed.number}` : "";
    const action = parsed.action || parsed.state || "updated";
    const link = parsed.url ? `\n${parsed.url}` : "";
    return `*GitHub Issue ${action}* on \`${repo}\` by *${sender}*: ${num} ${parsed.title || ""}${link}`.trim();
  }

  return `*GitHub ${parsed.event}* on \`${repo}\` by *${sender}*`;
}
