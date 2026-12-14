// Slack alerts via an incoming webhook. The URL lives only in the environment (SLACK_WEBHOOK_URL) and is never logged.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const url = () => process.env.SLACK_WEBHOOK_URL || "";
export const slackConfigured = () =>
  url().startsWith("https://hooks.slack.com/services/") ||
  (process.env.NODE_ENV === "test" && url().startsWith("http://localhost"));
const recent: number[] = [];

export async function slack(text: string): Promise<{ ok: boolean; error?: string }> {
  if (!slackConfigured()) return { ok: false, error: "not configured" };
  const now = Date.now();
  while (recent.length && now - recent[0] > 60_000) recent.shift();
  if (recent.length >= 20) {
    console.warn("Slack: rate cap reached, message skipped");
    return { ok: false, error: "rate capped" };
  } // never flood the channel
  recent.push(now);
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.slice(0, 3000) }),
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) return { ok: true };
      if (r.status === 429) {
        await sleep(Math.min(Number(r.headers.get("retry-after")) || 1, 10) * 1000);
        continue;
      }
      if (r.status >= 500) {
        await sleep(500 * 2 ** i);
        continue;
      }
      return { ok: false, error: `Slack replied ${r.status}` }; // 4xx (e.g. revoked webhook): retrying will not help
    } catch {
      await sleep(500 * 2 ** i);
    }
  }
  console.warn("Slack: delivery failed after retries");
  return { ok: false, error: "Slack unreachable" };
}

let warned = false;
/**
 * One webhook is one shared channel, so Slack must never carry another person's data.
 * Alerts go only for the account named in SLACK_USER_EMAIL, or for the only user when exactly one exists.
 */
export async function slackAllowedFor(db: any, userId: number): Promise<boolean> {
  if (!slackConfigured()) return false;
  const email = (process.env.SLACK_USER_EMAIL || "").trim().toLowerCase();
  if (email) {
    const r = await db.query("SELECT 1 FROM users WHERE id=$1 AND lower(email)=$2", [
      userId,
      email,
    ]);
    return r.rowCount > 0;
  }
  const n = Number((await db.query("SELECT count(*) FROM users")).rows[0].count);
  if (n === 1) return true;
  if (!warned) {
    warned = true;
    console.warn("Slack alerts are off: several users exist and SLACK_USER_EMAIL is not set.");
  }
  return false;
}

// Stores an in-app notification once (the key prevents repeats) and mirrors new ones to Slack when allowed.
export async function addNotification(
  db: any,
  userId: number,
  message: string,
  key: string,
): Promise<boolean> {
  const r = await db.query(
    "INSERT INTO notifications(user_id,message,key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
    [userId, message, key],
  );
  if (r.rows[0]) {
    void slackAllowedFor(db, userId)
      .then((ok) => (ok ? slack(`ContextOS: ${message}`) : undefined))
      .catch((e) => console.error("slack mirror failed", e));
  }
  return !!r.rows[0];
}
