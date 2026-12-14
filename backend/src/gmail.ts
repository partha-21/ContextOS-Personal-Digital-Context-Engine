import { addNotification } from "./notify.js";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { stripQuoted, withContext } from "./email-clean.js";
import { ymd } from "./dedupe.js";

const api = () =>
  (process.env.GMAIL_API_URL || "https://gmail.googleapis.com/gmail/v1/users/me").replace(
    /\/+$/,
    "",
  );
const tokenUrl = () => process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SECRET = () => (process.env.JWT_SECRET ?? "") + ":gmail-state"; // distinct from login tokens, so a state token is never a valid login
const DEFAULT_QUERY = "newer_than:14d -category:promotions -category:social -category:updates";

// ---- refresh tokens are encrypted at rest (AES-256-GCM)
const key = () => {
  const k = Buffer.from(process.env.TOKEN_KEY || "", "hex");
  if (k.length !== 32) throw new Error("Server is missing TOKEN_KEY (64 hex characters).");
  return k;
};
export const enc = (t: string) => {
  const iv = crypto.randomBytes(12),
    c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const e = Buffer.concat([c.update(t, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), e]).toString("base64");
};
export const dec = (s: string) => {
  const b = Buffer.from(s, "base64"),
    d = crypto.createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
};

// ---- message parsing
const b64 = (s: string) =>
  Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const find = (p: any, type: string): string => {
  if (p.mimeType === type && p.body?.data) return b64(p.body.data);
  for (const c of p.parts || []) {
    const r = find(c, type);
    if (r) return r;
  }
  return "";
};
const htmlToText = (h: string) => {
  let x = h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ");
  for (let p = ""; p !== x;) {
    p = x;
    x = x.replace(/<blockquote(?:(?!<blockquote)[\s\S])*?<\/blockquote>/gi, " ");
  } // quoted replies
  return x
    .replace(/<(br|\/p|\/div|\/li|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
};
const bodyText = (p: any) => find(p, "text/plain").trim() || htmlToText(find(p, "text/html"));

/**
 * One Gmail read. 404 means the message is gone, 401 means reconnect, 429 and 5xx retry with backoff
 * (honouring Retry-After), anything else is an error for that call only.
 */
async function gmailJson(
  url: string,
  headers: Record<string, string>,
  what: string,
): Promise<{ status: "ok"; data: any } | { status: "missing" }> {
  const attempts = 4;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let r: Response | undefined;
    try {
      r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    } catch {
      r = undefined; // network error: retry
    }
    if (r) {
      if (r.status === 404) return { status: "missing" };
      if (r.status === 401)
        throw Object.assign(new Error("Google rejected the access token. Reconnect Gmail."), {
          reconnect: true,
        });
      if (r.ok) {
        try {
          return { status: "ok", data: await r.json() };
        } catch {
          throw new Error("Gmail returned unreadable data.");
        }
      }
      if (r.status !== 429 && r.status < 500)
        throw new Error(`Gmail error ${r.status} while ${what}.`);
    }
    if (attempt < attempts - 1) {
      const retryAfter = Number(r?.headers.get("retry-after"));
      await sleep(Math.min(retryAfter > 0 ? retryAfter * 1000 : 200 * 2 ** attempt, 8000));
    }
  }
  throw new Error(`Gmail kept failing while ${what}.`);
}

export function registerGmail(
  app: any,
  db: any,
  auth: any,
  wrap: any,
  guard: any,
  ingest: (u: number, title: string, content: string, date?: string, ref?: string) => Promise<any>,
) {
  const cfg = () => {
    const {
      GOOGLE_CLIENT_ID: id,
      GOOGLE_CLIENT_SECRET: secret,
      GOOGLE_REDIRECT_URI: redirect,
    } = process.env;
    if (!id || !secret || !redirect)
      throw Object.assign(
        new Error("Gmail is not configured on the server (see README, Gmail setup)."),
        { status: 503 },
      );
    return { id, secret, redirect };
  };
  const tokenCall = async (params: Record<string, string>) => {
    const c = cfg();
    const r = await fetch(tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...params }),
      signal: AbortSignal.timeout(15_000),
    });
    const j: any = await r.json().catch(() => ({}));
    return { ok: r.ok, j };
  };

  app.get(
    "/api/integrations",
    auth,
    wrap(async (q: any, s: any) =>
      s.json(
        (
          await db.query(
            "SELECT provider,account,query,status,last_sync,last_error FROM connected_sources WHERE user_id=$1",
            [q.uid],
          )
        ).rows,
      ),
    ),
  );

  app.get(
    "/api/integrations/gmail/auth-url",
    auth,
    wrap(async (q: any, s: any) => {
      const c = cfg();
      key();
      const state = jwt.sign({ uid: q.uid, p: "gmail" }, SECRET(), { expiresIn: "10m" });
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      Object.entries({
        client_id: c.id,
        redirect_uri: c.redirect,
        response_type: "code",
        access_type: "offline",
        prompt: "consent",
        scope: "https://www.googleapis.com/auth/gmail.readonly",
        state,
      }).forEach(([k, v]) => u.searchParams.set(k, v));
      s.json({ url: u.toString() });
    }),
  );

  // Browser redirect from Google: no Authorization header, so identity comes from the signed state.
  app.get(
    "/api/integrations/gmail/callback",
    wrap(async (q: any, s: any) => {
      const back = (m: string) =>
        s.redirect(
          `${process.env.FRONTEND_URL || "http://localhost:5173"}/#integrations${m ? "?msg=" + encodeURIComponent(m) : ""}`,
        );
      if (q.query.error) return back("Google access was not granted.");
      let uid: number;
      try {
        const st: any = jwt.verify(String(q.query.state), SECRET());
        if (st.p !== "gmail") throw new Error("state was not issued for Gmail");
        uid = st.uid;
      } catch {
        return back("The sign-in link expired. Try again.");
      }
      const { ok, j } = await tokenCall({
        code: String(q.query.code),
        redirect_uri: cfg().redirect,
        grant_type: "authorization_code",
      });
      if (!ok || !j.refresh_token)
        return back(
          "Google did not return offline access. Remove ContextOS in your Google account permissions and try again.",
        );
      const profRes = await fetch(`${api()}/profile`, {
        headers: { Authorization: `Bearer ${j.access_token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!profRes.ok) return back("Could not read your Gmail profile. Try again.");
      const prof: any = await profRes.json();
      await db.query(
        `INSERT INTO connected_sources(user_id,provider,account,refresh_token_enc,query) VALUES($1,'gmail',$2,$3,$4)
      ON CONFLICT(user_id,provider) DO UPDATE SET account=$2, refresh_token_enc=$3, status='connected', last_error=NULL`,
        [uid, prof.emailAddress || null, enc(j.refresh_token), DEFAULT_QUERY],
      );
      back("");
    }),
  );

  app.patch(
    "/api/integrations/gmail",
    auth,
    wrap(async (q: any, s: any) => {
      const { query } = z.object({ query: z.string().min(1).max(300) }).parse(q.body);
      await db.query(
        "UPDATE connected_sources SET query=$2 WHERE user_id=$1 AND provider='gmail'",
        [q.uid, query],
      );
      s.json({ ok: true });
    }),
  );

  app.delete(
    "/api/integrations/gmail",
    auth,
    wrap(async (q: any, s: any) => {
      const src = (
        await db.query(
          "SELECT refresh_token_enc FROM connected_sources WHERE user_id=$1 AND provider='gmail'",
          [q.uid],
        )
      ).rows[0];
      if (src) {
        try {
          await fetch("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: dec(src.refresh_token_enc) }),
            signal: AbortSignal.timeout(10_000),
          });
        } catch {
          // revoking is best effort; the local record is removed either way
        }
      }
      await db.query("DELETE FROM connected_sources WHERE user_id=$1 AND provider='gmail'", [
        q.uid,
      ]);
      s.json({ ok: true });
    }),
  );

  async function syncUser(uid: number) {
    const src = (
      await db.query("SELECT * FROM connected_sources WHERE user_id=$1 AND provider='gmail'", [uid])
    ).rows[0];
    if (!src) throw Object.assign(new Error("Gmail is not connected."), { status: 400 });
    try {
      const t = await tokenCall({
        refresh_token: (() => {
          try {
            return dec(src.refresh_token_enc);
          } catch {
            throw Object.assign(
              new Error(
                "Stored Gmail token cannot be decrypted. Did TOKEN_KEY change? Reconnect Gmail.",
              ),
              { reconnect: true },
            );
          }
        })(),
        grant_type: "refresh_token",
      });
      if (!t.ok)
        throw Object.assign(
          new Error(
            t.j.error === "invalid_grant"
              ? "Google access expired. Reconnect Gmail."
              : t.j.error_description || "Token refresh failed",
          ),
          { reconnect: t.j.error === "invalid_grant" },
        );
      const H = { Authorization: `Bearer ${t.j.access_token}` };
      const list = await gmailJson(
        `${api()}/messages?maxResults=25&q=${encodeURIComponent(src.query)}`,
        H,
        "listing messages",
      );
      if (list.status !== "ok" || !list.data || typeof list.data !== "object" || list.data.error)
        throw new Error("Gmail gave an unexpected answer when listing messages.");
      const ids: string[] = (Array.isArray(list.data.messages) ? list.data.messages : [])
        .map((m: any) => String(m?.id ?? ""))
        .filter(Boolean)
        .reverse(); // oldest first
      let added = 0,
        skipped = 0;
      const failures: string[] = [];
      for (const id of ids) {
        try {
          const ref = `gmail:${id}`;
          if (
            (
              await db.query("SELECT 1 FROM documents WHERE user_id=$1 AND source_ref=$2", [
                uid,
                ref,
              ])
            ).rowCount
          ) {
            skipped++;
            continue;
          }
          const res = await gmailJson(
            `${api()}/messages/${encodeURIComponent(id)}?format=full`,
            H,
            "reading a message",
          );
          if (res.status === "missing") {
            skipped++; // deleted after it was listed
            continue;
          }
          const full = res.data;
          const ms = Number(full?.internalDate);
          if (!full || typeof full !== "object" || !full.payload || !Number.isFinite(ms) || ms <= 0)
            throw new Error("the message has no usable date or body");
          const hs = full.payload.headers || [],
            h = (n: string) => hs.find((x: any) => x.name?.toLowerCase() === n)?.value || "";
          const { fresh, quoted } = stripQuoted(bodyText(full.payload));
          if (fresh.length < 2 || (!quoted && fresh.length < 20)) {
            skipped++;
            continue;
          }
          const text = withContext(fresh, quoted).slice(0, 20000); // new text, plus nearest quote only for very short replies
          const r = await ingest(
            uid,
            h("subject") || "(no subject)",
            `From: ${h("from")}\nTo: ${h("to")}\nDate: ${h("date")}\n\n${text}`,
            ymd(new Date(ms)) ?? undefined,
            ref,
          );
          if (r.duplicate) skipped++;
          else added++;
        } catch (e: any) {
          if (e.reconnect) throw e;
          failures.push(`${id}: ${e.message}`); // one bad message must not discard the batch
        }
      }
      await db.query(
        "UPDATE connected_sources SET last_sync=now(), last_error=$2, status='connected' WHERE id=$1",
        [
          src.id,
          failures.length
            ? `${failures.length} message(s) failed: ${failures.slice(0, 3).join("; ")}`.slice(
                0,
                500,
              )
            : null,
        ],
      );
      return { added, skipped, failed: failures.length, errors: failures.slice(0, 5) };
    } catch (e: any) {
      await db.query("UPDATE connected_sources SET last_error=$2, status=$3 WHERE id=$1", [
        src.id,
        e.message,
        e.reconnect ? "needs_reconnect" : src.status,
      ]);
      if (e.reconnect)
        await addNotification(
          db,
          uid,
          "Gmail access expired. Reconnect it in Integrations.",
          `gmail:reconnect:${src.id}:${new Date().toISOString().slice(0, 10)}`,
        );
      throw Object.assign(e, { status: e.status || 502 });
    }
  }

  app.post(
    "/api/integrations/gmail/sync",
    auth,
    wrap(async (q: any, s: any) => s.json(await syncUser(q.uid))),
  );

  // n8n schedule -> all connected users. One user's failure does not stop the others.
  app.get(
    "/api/internal/gmail-sync",
    guard,
    wrap(async (_q: any, s: any) => {
      const users = (
        await db.query(
          "SELECT user_id FROM connected_sources WHERE provider='gmail' AND status='connected'",
        )
      ).rows;
      let added = 0,
        failed = 0;
      for (const u of users) {
        try {
          added += (await syncUser(u.user_id)).added;
        } catch {
          failed++;
        }
      }
      s.json({ users: users.length, added, failed });
    }),
  );
}
