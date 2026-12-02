import { z } from "zod";
import { enc, dec } from "./gmail.js";
import { stripQuoted } from "./email-clean.js";

const REPO = /^[\w.-]+\/[\w.-]+$/;
const headers = (t: string) => ({ Authorization: `Bearer ${t}`, Accept: "application/vnd.github+json", "User-Agent": "contextos", "X-GitHub-Api-Version": "2022-11-28" });
const clean = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();

export function registerGithub(app: any, db: any, auth: any, wrap: any, guard: any,
  ingest: (u: number, title: string, content: string, date?: string, ref?: string) => Promise<any>) {

  async function call(token: string, path: string) {
    const r = await fetch(`https://api.github.com${path}`, { headers: headers(token) });
    if (r.status === 401) throw Object.assign(new Error("GitHub rejected the token. It may have expired. Replace it."), { reconnect: true });
    if (r.status === 404) throw new Error(`Not found, or the token has no access: ${path.split("?")[0]}`);
    if (r.status === 403 || r.status === 429) throw new Error("GitHub rate limit or permission problem. Try again later.");
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    return r.json() as Promise<any>; }

  const repoList = (s: string) => s.split(",").map(x => x.trim()).filter(Boolean);
  const repos = z.string().min(3).max(500).transform(repoList).refine(l => l.length > 0 && l.length <= 5 && l.every(r => REPO.test(r) && !r.split("/").some(p => p === "." || p === "..")), "Use up to 5 repositories as owner/name, separated by commas.");

  app.post("/api/integrations/github", auth, wrap(async (q: any, s: any) => {
    const b = z.object({ token: z.string().min(20).max(300), repos }).parse(q.body);
    const me = await call(b.token, "/user");
    for (const r of b.repos) await call(b.token, `/repos/${r}`);
    await db.query(`INSERT INTO connected_sources(user_id,provider,account,refresh_token_enc,query,last_sync) VALUES($1,'github',$2,$3,$4,NULL)
      ON CONFLICT(user_id,provider) DO UPDATE SET account=$2, refresh_token_enc=$3, query=$4, status='connected', last_error=NULL, last_sync=NULL`,
      [q.uid, me.login, enc(b.token), b.repos.join(",")]);
    s.json({ account: me.login }); }));

  app.patch("/api/integrations/github", auth, wrap(async (q: any, s: any) => {
    const b = z.object({ repos }).parse(q.body);
    await db.query("UPDATE connected_sources SET query=$2, last_sync=NULL WHERE user_id=$1 AND provider='github'", [q.uid, b.repos.join(",")]); s.json({ ok: true }); }));

  app.delete("/api/integrations/github", auth, wrap(async (q: any, s: any) => {
    await db.query("DELETE FROM connected_sources WHERE user_id=$1 AND provider='github'", [q.uid]); s.json({ ok: true }); }));

  async function syncUser(uid: number) {
    const src = (await db.query("SELECT * FROM connected_sources WHERE user_id=$1 AND provider='github'", [uid])).rows[0];
    if (!src) throw Object.assign(new Error("GitHub is not connected."), { status: 400 });
    const started = new Date(), token = dec(src.refresh_token_enc);
    const since = (src.last_sync ? new Date(src.last_sync) : new Date(Date.now() - 30 * 864e5)).toISOString();
    let added = 0, skipped = 0; const errors: string[] = [];
    try {
      for (const repo of repoList(src.query).slice(0, 5)) {
        try {
          const items = await call(token, `/repos/${repo}/issues?state=all&since=${since}&sort=updated&direction=asc&per_page=30`);
          for (const it of items) {
            const ref = `github:${repo}#${it.number}@${it.updated_at}`;
            if ((await db.query("SELECT 1 FROM documents WHERE user_id=$1 AND source_ref=$2", [uid, ref])).rowCount) { skipped++; continue; }
            const comments = it.comments ? await call(token, `/repos/${repo}/issues/${it.number}/comments?per_page=20`) : [];
            const parts = [clean(it.body || ""), ...comments.filter((c: any) => c.user?.type !== "Bot" && !c.user?.login?.endsWith("[bot]"))
              .map((c: any) => `${c.user?.login} (${c.created_at.slice(0, 10)}): ${stripQuoted(clean(c.body || "")).fresh}`)].filter(Boolean);
            const text = parts.join("\n\n").slice(0, 20000);
            if (text.length < 20) { skipped++; continue; }
            const kind = it.pull_request ? "Pull request" : "Issue", state = it.pull_request?.merged_at ? "merged" : it.state;
            const head = `Repository: ${repo}\nType: ${kind} #${it.number} (${state})\nAuthor: ${it.user?.login}\nLabels: ${(it.labels || []).map((l: any) => l.name).join(", ") || "none"}`;
            const r = await ingest(uid, `${repo}#${it.number}: ${it.title}`, `${head}\n\n${text}`, it.updated_at.slice(0, 10), ref);
            r.duplicate ? skipped++ : added++;
          }
        } catch (e: any) { if (e.reconnect) throw e; errors.push(`${repo}: ${e.message}`); }
      }
      await db.query(`UPDATE connected_sources SET last_error=$2, status='connected', last_sync=CASE WHEN $2::text IS NULL THEN $3 ELSE last_sync END WHERE id=$1`,
        [src.id, errors.join("; ") || null, started]);
      return { added, skipped, errors };
    } catch (e: any) {
      await db.query("UPDATE connected_sources SET last_error=$2, status=$3 WHERE id=$1", [src.id, e.message, e.reconnect ? "needs_reconnect" : src.status]);
      if (e.reconnect) await db.query("INSERT INTO notifications(user_id,message,key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [uid, "GitHub token rejected. Replace it in Integrations.", `github:reconnect:${src.id}:${new Date().toISOString().slice(0, 10)}`]);
      throw Object.assign(e, { status: e.status || 502 }); }
  }

  app.post("/api/integrations/github/sync", auth, wrap(async (q: any, s: any) => s.json(await syncUser(q.uid))));
  app.get("/api/internal/github-sync", guard, wrap(async (_q: any, s: any) => {
    const users = (await db.query("SELECT user_id FROM connected_sources WHERE provider='github' AND status='connected'")).rows;
    let added = 0, failed = 0;
    for (const u of users) { try { added += (await syncUser(u.user_id)).added; } catch { failed++; } }
    s.json({ users: users.length, added, failed }); }));
}
