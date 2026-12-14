import { z } from "zod";
import { addNotification } from "./notify.js";
import { enc, dec } from "./gmail.js";
import { stripQuoted } from "./email-clean.js";
import { ymd } from "./dedupe.js";

const REPO = /^[\w.-]+\/[\w.-]+$/;
const PER_PAGE = Math.min(100, Math.max(1, Number(process.env.GITHUB_PER_PAGE) || 100)); // GitHub's maximum; lower only in tests
const MAX_PAGES = 50; // 5,000 changed items per repository per run; the next run continues
const MAX_COMMENTS = 100;
const OVERLAP_MS = 2 * 60 * 1000; // the next window starts a little early; re-seen items are skipped by version
const apiBase = () =>
  (
    process.env.CONTEXTOS_GITHUB_API_URL ||
    process.env.GITHUB_API_URL ||
    "https://api.github.com"
  ).replace(/\/+$/, "");
const headers = (t: string) => ({
  Authorization: `Bearer ${t}`,
  Accept: "application/vnd.github+json",
  "User-Agent": "contextos",
  "X-GitHub-Api-Version": "2022-11-28",
});
const clean = (s: string) =>
  s
    .replace(/<!--[\s\S]*?-->/g, "") // template comments
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type AppError = Error & { status: number; reconnect?: boolean };
const appError = (status: number, message: string, reconnect = false): AppError =>
  Object.assign(new Error(message), { status, reconnect });

/**
 * One GitHub request. Provider failures become application errors with a safe, actionable message:
 * the provider's own response body is never logged or returned. Network errors and 5xx retry twice.
 */
async function call(token: string, path: string, what: string): Promise<any> {
  let last: AppError = appError(502, "Could not reach GitHub. Try again in a moment.");
  for (let attempt = 0; attempt < 3; attempt++) {
    let r: Response;
    try {
      r = await fetch(`${apiBase()}${path}`, {
        headers: headers(token),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      await sleep(300 * (attempt + 1));
      continue;
    }
    if (r.ok) {
      try {
        return await r.json();
      } catch {
        throw appError(502, "GitHub returned an unreadable response.");
      }
    }
    console.warn(`github ${r.status} for ${what}`);
    if (r.status === 401)
      throw appError(400, "GitHub rejected the token. Check it or create a new one.", true);
    if (r.status === 429 || (r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0"))
      throw appError(429, "GitHub rate limit reached. Try again later.");
    if (r.status === 403)
      throw appError(
        403,
        `The token has no permission for ${what}. It needs read access to Issues and Pull requests.`,
      );
    if (r.status === 404) throw appError(404, `${what} was not found, or the token cannot see it.`);
    last = appError(502, `GitHub is having problems (status ${r.status}). Try again later.`);
    if (r.status < 500) throw last;
    await sleep(300 * (attempt + 1));
  }
  throw last;
}

export function registerGithub(
  app: any,
  db: any,
  auth: any,
  wrap: any,
  guard: any,
  ingest: (
    u: number,
    title: string,
    content: string,
    date?: string,
    ref?: string,
    version?: string,
  ) => Promise<any>,
) {
  const repoList = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  const repos = z
    .string()
    .min(3)
    .max(500)
    .transform(repoList)
    .refine(
      (l) =>
        l.length > 0 &&
        l.length <= 5 &&
        l.every((r) => REPO.test(r) && !r.split("/").some((p) => p === "." || p === "..")),
      "Use up to 5 repositories as owner/name, separated by commas.",
    );

  app.post(
    "/api/integrations/github",
    auth,
    wrap(async (q: any, s: any) => {
      const b = z.object({ token: z.string().min(20).max(300), repos }).parse(q.body);
      const me = await call(b.token, "/user", "the GitHub account");
      for (const r of b.repos) await call(b.token, `/repos/${r}`, `repository ${r}`); // fail now, not at first sync
      await db.query(
        `INSERT INTO connected_sources(user_id,provider,account,refresh_token_enc,query,last_sync) VALUES($1,'github',$2,$3,$4,NULL)
      ON CONFLICT(user_id,provider) DO UPDATE SET account=$2, refresh_token_enc=$3, query=$4, status='connected', last_error=NULL, last_sync=NULL`,
        [q.uid, me.login, enc(b.token), b.repos.join(",")],
      );
      s.json({ account: me.login });
    }),
  );

  app.patch(
    "/api/integrations/github",
    auth,
    wrap(async (q: any, s: any) => {
      const b = z.object({ repos }).parse(q.body);
      // a new repository list rescans the 30-day window
      await db.query(
        "UPDATE connected_sources SET query=$2, last_sync=NULL WHERE user_id=$1 AND provider='github'",
        [q.uid, b.repos.join(",")],
      );
      s.json({ ok: true });
    }),
  );

  app.delete(
    "/api/integrations/github",
    auth,
    wrap(async (q: any, s: any) => {
      await db.query("DELETE FROM connected_sources WHERE user_id=$1 AND provider='github'", [
        q.uid,
      ]);
      s.json({ ok: true });
    }),
  );

  /**
   * Imports every issue and pull request changed in the window (cursor, started], page by page.
   * - Items updated after `started` are left for the next run, so the window is stable while we read it.
   * - Newest first: an item updated mid-run moves to the front and can only be seen twice, never skipped.
   * - The cursor moves forward only when every repository and page succeeded.
   * - Each issue is ONE document (source_ref = repo#number); a changed issue is updated in place.
   */
  async function syncUser(uid: number) {
    const src = (
      await db.query("SELECT * FROM connected_sources WHERE user_id=$1 AND provider='github'", [
        uid,
      ])
    ).rows[0];
    if (!src) throw Object.assign(new Error("GitHub is not connected."), { status: 400 });
    const started = new Date();
    const since = (
      src.last_sync ? new Date(src.last_sync) : new Date(Date.now() - 30 * 864e5)
    ).toISOString();
    let added = 0,
      updated = 0,
      skipped = 0;
    const errors: string[] = [];
    try {
      let token: string;
      try {
        token = dec(src.refresh_token_enc);
      } catch {
        throw Object.assign(
          new Error(
            "Stored GitHub token cannot be decrypted. Did TOKEN_KEY change? Replace the token.",
          ),
          { reconnect: true },
        );
      }

      const importItem = async (repo: string, it: any, versions: Map<string, string | null>) => {
        const ref = `github:${repo}#${it.number}`;
        const version = String(it.updated_at);
        if (new Date(version) > started) return void skipped++; // after the watermark: next run
        if (versions.get(ref) === version) return void skipped++; // unchanged since last import
        const comments = it.comments
          ? await call(
              token,
              `/repos/${repo}/issues/${it.number}/comments?per_page=${MAX_COMMENTS}`,
              `comments of ${repo}#${it.number}`,
            )
          : [];
        const parts = [
          clean(it.body || ""),
          ...comments
            .filter((c: any) => c.user?.type !== "Bot" && !c.user?.login?.endsWith("[bot]"))
            .map((c: any) => {
              const f = stripQuoted(clean(c.body || ""), { signatures: false }).fresh;
              return f ? `${c.user?.login} (${ymd(new Date(c.created_at))}): ${f}` : "";
            }),
        ].filter(Boolean);
        const text = parts.join("\n\n").slice(0, 20000);
        if (text.length < 20) return void skipped++;
        const kind = it.pull_request ? "Pull request" : "Issue";
        const state = it.pull_request?.merged_at ? "merged" : it.state;
        const head = `Repository: ${repo}\nType: ${kind} #${it.number} (${state})\nAuthor: ${it.user?.login}\nLabels: ${(it.labels || []).map((l: any) => l.name).join(", ") || "none"}`;
        const r = await ingest(
          uid,
          `${repo}#${it.number}: ${it.title}`,
          `${head}\n\n${text}`,
          ymd(new Date(version)) ?? undefined,
          ref,
          version,
        );
        if (r.updated) updated++;
        else if (r.duplicate) skipped++;
        else added++;
      };

      for (const repo of repoList(src.query).slice(0, 5)) {
        try {
          for (let page = 1; ; page++) {
            if (page > MAX_PAGES)
              throw appError(
                502,
                `More than ${MAX_PAGES * PER_PAGE} changed items; the next sync continues.`,
              );
            const items = await call(
              token,
              `/repos/${repo}/issues?state=all&since=${encodeURIComponent(since)}&sort=updated&direction=desc&per_page=${PER_PAGE}&page=${page}`,
              `repository ${repo}`,
            );
            if (!Array.isArray(items))
              throw appError(502, "GitHub returned an unexpected response.");
            const refs = items.map((it: any) => `github:${repo}#${it?.number}`);
            const versions = new Map<string, string | null>();
            if (refs.length) {
              const rows = (
                await db.query(
                  "SELECT source_ref, source_version FROM documents WHERE user_id=$1 AND source_ref = ANY($2::text[])",
                  [uid, refs],
                )
              ).rows;
              for (const row of rows) versions.set(row.source_ref, row.source_version);
            }
            for (const it of items) {
              try {
                await importItem(repo, it, versions);
              } catch (e: any) {
                if (e.reconnect) throw e;
                errors.push(`${repo}#${it?.number}: ${e.message}`); // one bad item must not stop the rest
              }
            }
            if (items.length < PER_PAGE) break;
          }
        } catch (e: any) {
          if (e.reconnect) throw e;
          errors.push(`${repo}: ${e.message}`);
        }
      }
      await db.query(
        `UPDATE connected_sources SET last_error=$2, status='connected', last_sync=CASE WHEN $2::text IS NULL THEN $3 ELSE last_sync END WHERE id=$1`,
        [src.id, errors.slice(0, 5).join("; ") || null, new Date(started.getTime() - OVERLAP_MS)],
      );
      return { added, updated, skipped, errors: errors.slice(0, 10) };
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
          "GitHub token rejected. Replace it in Integrations.",
          `github:reconnect:${src.id}:${new Date().toISOString().slice(0, 10)}`,
        );
      throw Object.assign(e, { status: e.status || 502 });
    }
  }

  app.post(
    "/api/integrations/github/sync",
    auth,
    wrap(async (q: any, s: any) => s.json(await syncUser(q.uid))),
  );
  app.get(
    "/api/internal/github-sync",
    guard,
    wrap(async (_q: any, s: any) => {
      const users = (
        await db.query(
          "SELECT user_id FROM connected_sources WHERE provider='github' AND status='connected'",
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
