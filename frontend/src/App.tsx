import { useEffect, useState, useCallback } from "react";
import { io } from "socket.io-client";
type J = any;
const tok = () => localStorage.getItem("t") || "";
async function api(path: string, opts: RequestInit = {}) {
  const h: Record<string, string> = { Authorization: `Bearer ${tok()}` };
  if (opts.body && !(opts.body instanceof FormData)) h["Content-Type"] = "application/json";
  let r: Response;
  try { r = await fetch("/api" + path, { ...opts, headers: h }); } catch { return fail(path, "Cannot reach the server. Is the backend running?"); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && tok() && !path.startsWith("/auth")) { localStorage.removeItem("t"); location.reload(); }
  if (!r.ok) return fail(path, j.error || `Request failed (${r.status})`);
  return j as J;
}
const fail = (path: string, m: string): never => { if (!path.startsWith("/auth")) window.dispatchEvent(new CustomEvent("apierror", { detail: m })); throw new Error(m); };
const d10 = (v: string | null) => (v ? v.slice(0, 10) : "");

function Login({ onIn }: { onIn: () => void }) {
  const [email, setE] = useState(""), [pw, setP] = useState(""), [err, setErr] = useState("");
  const go = async (mode: "login" | "register") => {
    try { const r = await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email, password: pw }) });
      localStorage.setItem("t", r.token); onIn(); } catch (e: any) { setErr(e.message); } };
  return <div className="login"><h1>ContextOS</h1><p>Your decisions and commitments, traced to their source.</p>
    <input placeholder="Email" value={email} onChange={e => setE(e.target.value)} />
    <input placeholder="Password (8+ characters)" type="password" value={pw} onChange={e => setP(e.target.value)} onKeyDown={e => e.key === "Enter" && go("login")} />
    {err && <div className="err">{err}</div>}
    <button className="btn" onClick={() => go("login")}>Sign in</button>
    <button className="btn ghost" onClick={() => go("register")}>Create account</button></div>;
}

function Overview() {
  const [s, setS] = useState<J>(null); useEffect(() => { api("/stats").then(setS); }, []);
  if (!s) return null;
  return <><h2>Overview</h2><div className="stats">
    {[["docs", "Documents"], ["decisions", "Current decisions"], ["pending", "Pending tasks"], ["review", "Awaiting review"]].map(([k, l]) =>
      <div key={k}><b>{s[k]}</b><span>{l}</span></div>)}</div></>;
}

function Documents() {
  const [docs, setDocs] = useState<J[]>([]), [title, setT] = useState(""), [body, setB] = useState(""), [date, setD] = useState(""), [msg, setM] = useState("");
  const load = useCallback(() => api("/documents").then(setDocs), []);
  useEffect(() => { load(); const s = io({ auth: { token: tok() } }); s.on("doc", load); return () => { s.close(); }; }, [load]);
  const report = (r: J) => { setM(r.duplicate ? "This content is already in your library." : "Added. Processing runs in the background."); load(); };
  const file = async (f?: File) => { if (!f) return; const fd = new FormData(); fd.append("file", f); if (date) fd.append("docDate", date);
    try { report(await api("/documents/upload", { method: "POST", body: fd })); } catch (e: any) { setM(e.message); } };
  const note = async () => { try { report(await api("/documents/note", { method: "POST", body: JSON.stringify({ title, content: body, docDate: date || undefined }) })); setT(""); setB(""); } catch (e: any) { setM(e.message); } };
  return <><h2>Documents</h2>
    <div className="row"><label>Document date <input type="date" value={date} onChange={e => setD(e.target.value)} /></label>
      <label>Upload PDF, DOCX, TXT or MD <input type="file" accept=".pdf,.docx,.txt,.md" onChange={e => { file(e.target.files?.[0]); e.target.value = ""; }} /></label></div>
    <input placeholder="Note title" value={title} onChange={e => setT(e.target.value)} style={{ marginBottom: 8 }} />
    <textarea rows={4} placeholder="Paste meeting notes or write a note" value={body} onChange={e => setB(e.target.value)} />
    <div className="row" style={{ marginTop: 8 }}><button className="btn" onClick={note}>Save note</button><span>{msg}</span></div>
    {docs.length === 0 && <p>No documents yet. Add meeting notes to start building your memory.</p>}
    {docs.map(d => <div className="item" key={d.id}><b>{d.title}</b><span className={`tag ${d.status}`}>{d.status}</span>
      <button className="btn ghost" style={{ float: "right" }} onClick={() => api(`/documents/${d.id}`, { method: "DELETE" }).then(load)}>Delete</button><br />
      <small>{d10(d.doc_date)}{d.error && <span className="err"> · {d.error}</span>}</small></div>)}</>;
}

function Decisions() {
  const [ds, setDs] = useState<J[]>([]); const load = () => api("/decisions").then(setDs); useEffect(() => { load(); }, []);
  const groups: Record<string, J[]> = {}; ds.forEach(d => (groups[d.subject.toLowerCase()] ||= []).push(d));
  return <><h2>Decisions</h2>{ds.length === 0 && <p>No decisions found yet. Only firm decisions are recorded automatically.</p>}
    {Object.values(groups).map(g => <div key={g[0].id}><b>{g[0].subject}</b><div className="tl">
      {g.map(d => <div key={d.id} className={`item ${d.valid_to ? "old" : "cur"}`}>
        {d10(d.valid_from)} · {d.value}<span className={`tag ${d.status}`}>{d.status}</span>
        {!d.confirmed && <button className="btn ghost" style={{ marginLeft: 8 }} onClick={() => api(`/decisions/${d.id}/confirm`, { method: "POST" }).then(load)}>Confirm</button>}
        {d.reason && <div><small>Why: {d.reason}</small></div>}<blockquote>“{d.evidence_quote}” <small>{d.source}</small></blockquote></div>)}</div></div>)}</>;
}

function Tasks() {
  const [ts, setTs] = useState<J[]>([]); const load = () => api("/tasks").then(setTs); useEffect(() => { load(); }, []);
  const set = (id: number, status: string) => api(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }).then(load);
  const sect = (title: string, f: (t: J) => boolean) => { const l = ts.filter(f); return l.length ? <><h3>{title}</h3>{l.map(t =>
    <div className="item" key={t.id}>{t.description}<span className={`tag ${t.status}`}>{t.status}</span><br />
      <small>{t.deadline ? `Due ${d10(t.deadline)} (“${t.deadline_phrase}”)` : "No deadline"} · {t.source}</small><blockquote>“{t.evidence_quote}”</blockquote>
      <div className="row">{t.status === "suggested" && <button className="btn" onClick={() => set(t.id, "pending")}>Make it a task</button>}
        {t.status === "pending" && <button className="btn" onClick={() => set(t.id, "done")}>Mark done</button>}
        {t.status !== "dismissed" && <button className="btn ghost" onClick={() => set(t.id, "dismissed")}>Dismiss</button>}</div></div>)}</> : null; };
  return <><h2>Tasks</h2>{ts.length === 0 && <p>No tasks found yet.</p>}
    {sect("Review inbox: suggestions, not commitments", t => t.status === "suggested")}{sect("Pending", t => t.status === "pending")}{sect("Done", t => t.status === "done")}</>;
}

function Ask() {
  const [q, setQ] = useState(""), [r, setR] = useState<J>(null), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const go = async () => { setBusy(true); setErr(""); try { setR(await api("/search", { method: "POST", body: JSON.stringify({ question: q }) })); } catch (e: any) { setErr(e.message); } setBusy(false); };
  return <><h2>Ask</h2><div className="row"><input placeholder="Why did we change the database?" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === "Enter" && go()} />
    <button className="btn" disabled={busy} onClick={go}>{busy ? "Thinking…" : "Ask"}</button></div>{err && <div className="err">{err}</div>}
    {r && <><div className="ans">{r.answer}</div><h3>Sources</h3>{r.sources.map((s: J) => <div className="item" key={s.n}><b>[{s.n}] {s.title}</b><blockquote>{s.snippet}…</blockquote></div>)}</>}</>;
}

function Graph() {
  const [g, setG] = useState<J>(null), [msg, setM] = useState("");
  useEffect(() => { api("/graph").then(setG); }, []);
  if (!g) return null;
  const col = (a: J[], x: number) => a.map((n, i) => [n.key, { x, y: 44 + i * 44, n }] as const);
  const pos: Record<string, J> = Object.fromEntries([...col(g.documents, 10), ...col(g.decisions, 360), ...col(g.tasks, 710)]);
  const h = Math.max(g.documents.length, g.decisions.length, g.tasks.length) * 44 + 60;
  const sync = () => api("/graph/sync", { method: "POST" }).then(r => setM(`Synced ${r.nodes} nodes and ${r.edges} links to Neo4j.`)).catch(e => setM(e.message));
  return <><h2>Knowledge graph</h2>{g.documents.length === 0 && <p>Nothing to connect yet. Add a document first.</p>}
    <svg viewBox={`0 0 1000 ${h}`} width="100%" role="img" aria-label="Documents linked to decisions and tasks">
      {[["Documents", 10], ["Decisions", 360], ["Tasks", 710]].map(([l, x]) => <text key={l} x={x as number} y={16} fontSize="13" fontWeight="600" fill="var(--mute)">{l}</text>)}
      {g.edges.map((e: J, i: number) => { const a = pos[e.from], b = pos[e.to]; if (!a || !b) return null; const same = a.x === b.x;
        return <line key={i} x1={same ? a.x + 100 : a.x + 280} y1={a.y} x2={same ? b.x + 100 : b.x} y2={b.y} stroke={e.rel === "SUPERSEDES" ? "var(--warn)" : "var(--line)"} strokeWidth={e.rel === "SUPERSEDES" ? 2 : 1} />; })}
      {Object.values(pos).map((p: J) => <g key={p.n.key}><rect x={p.x} y={p.y - 16} width={280} height={32} rx={6} fill="var(--card)" stroke="var(--line)" />
        <text x={p.x + 8} y={p.y + 4} fontSize="12" fill="var(--ink)">{p.n.label.slice(0, 40)}</text></g>)}
    </svg>
    <p><small>Amber lines link a decision to the one it replaced.</small></p>
    <div className="row"><button className="btn ghost" onClick={sync}>Sync to Neo4j</button><span>{msg}</span></div></>;
}

function Automation() {
  const [runs, setRuns] = useState<J[]>([]), [ns, setNs] = useState<J[]>([]);
  const load = () => { api("/workflows").then(setRuns); api("/notifications").then(setNs); }; useEffect(() => { load(); }, []);
  return <><h2>Automation</h2><h3>Notifications</h3>{ns.length === 0 && <p>Nothing needs your attention.</p>}
    {ns.map(n => <div className="item" key={n.id} style={{ opacity: n.is_read ? 0.5 : 1 }}>{n.message}
      {!n.is_read && <button className="btn ghost" style={{ marginLeft: 8 }} onClick={() => api(`/notifications/${n.id}/read`, { method: "POST" }).then(load)}>Dismiss</button>}</div>)}
    <h3>Workflow runs</h3>{runs.length === 0 && <p>No n8n runs yet. Import the workflows from the n8n folder and upload a document.</p>}
    {runs.map(r => <div className="item" key={r.id}>{r.title || `Document ${r.document_id}`}<span className={`tag ${r.status === "success" ? "done" : "failed"}`}>{r.status}</span><br />
      <small>{r.workflow} · run {r.execution_id} · {r.created_at.slice(0, 16).replace("T", " ")}{r.error && ` · ${r.error}`}</small></div>)}</>;
}

function GitHubBox({ rows, reload, setMsg }: { rows: J[]; reload: () => void; setMsg: (m: string) => void }) {
  const gh = rows.find(i => i.provider === "github");
  const [pat, setPat] = useState(""), [repos, setRepos] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { if (gh) setRepos(gh.query); }, [gh?.query]);
  const connect = () => api("/integrations/github", { method: "POST", body: JSON.stringify({ token: pat, repos }) }).then(r => { setPat(""); setMsg(`GitHub connected as ${r.account}.`); reload(); }).catch(e => setMsg(e.message));
  const save = () => api("/integrations/github", { method: "PATCH", body: JSON.stringify({ repos }) }).then(() => setMsg("Repositories saved.")).catch(e => setMsg(e.message));
  const sync = async () => { setBusy(true); setMsg(""); try { const r = await api("/integrations/github/sync", { method: "POST" });
    setMsg(`Imported ${r.added} new issues and pull requests, skipped ${r.skipped}.${r.errors.length ? " Problems: " + r.errors.join("; ") : ""}`); } catch (e: any) { setMsg(e.message); } setBusy(false); reload(); };
  const off = () => confirm("Disconnect GitHub? Items already imported stay in Documents until you delete them.") && api("/integrations/github", { method: "DELETE" }).then(() => { setMsg("GitHub disconnected."); reload(); });
  const needsToken = !gh || gh.status === "needs_reconnect";
  return <><h3 style={{ marginTop: 28 }}>GitHub</h3>
    {gh && <p>{gh.account} <span className={`tag ${gh.status === "connected" ? "done" : "failed"}`}>{gh.status.replace("_", " ")}</span><br />
      <small>{gh.last_sync ? `Last sync ${gh.last_sync.slice(0, 16).replace("T", " ")}` : "Not synced yet"}{gh.last_error && <span className="err"> · {gh.last_error}</span>}</small></p>}
    {!gh && <p>Imports issues, pull requests and their discussion from up to 5 repositories, read-only. Create a fine-grained token limited to those repositories with read access to Issues and Pull requests.</p>}
    <label>Repositories (owner/name, comma separated)<input value={repos} placeholder="partha-21/ContextOS-Personal-Digital-Context-Engine" onChange={e => setRepos(e.target.value)} /></label>
    {needsToken && <label>Access token<input type="password" value={pat} placeholder="github_pat_…" onChange={e => setPat(e.target.value)} /></label>}
    <div className="row" style={{ marginTop: 8 }}>
      {needsToken ? <button className="btn" onClick={connect}>{gh ? "Replace token" : "Connect GitHub"}</button>
        : <><button className="btn ghost" onClick={save}>Save repositories</button><button className="btn" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Sync now"}</button></>}
      {gh && <button className="btn ghost" onClick={off}>Disconnect</button>}</div></>;
}

function Integrations() {
  const [rows, setRows] = useState<J[]>([]), [q, setQ] = useState(""), [msg, setM] = useState(decodeURIComponent(location.hash.split("msg=")[1] || "")), [busy, setBusy] = useState(false);
  const load = () => api("/integrations").then(r => { setRows(r); const x = r.find((i: J) => i.provider === "gmail"); if (x) setQ(x.query); });
  useEffect(() => { load(); }, []);
  const g = rows.find(i => i.provider === "gmail");
  const connect = () => api("/integrations/gmail/auth-url").then(r => { location.href = r.url; }).catch(e => setM(e.message));
  const sync = async () => { setBusy(true); setM(""); try { const r = await api("/integrations/gmail/sync", { method: "POST" }); setM(`Imported ${r.added} new emails, skipped ${r.skipped}. They are being analyzed now.`); } catch (e: any) { setM(e.message); } setBusy(false); load(); };
  const save = () => api("/integrations/gmail", { method: "PATCH", body: JSON.stringify({ query: q }) }).then(() => setM("Search filter saved."));
  const off = () => confirm("Disconnect Gmail? Emails already imported stay in Documents until you delete them.") && api("/integrations/gmail", { method: "DELETE" }).then(() => { setM("Gmail disconnected."); load(); });
  return <><h2>Integrations</h2><h3>Gmail</h3>
    {!g ? <><p>Read-only access. ContextOS imports up to 25 recent emails per sync and analyzes them with your local model, so email text is not sent to a cloud AI.</p>
      <button className="btn" onClick={connect}>Connect Gmail</button></>
    : <><p>{g.account} <span className={`tag ${g.status === "connected" ? "done" : "failed"}`}>{g.status.replace("_", " ")}</span><br />
      <small>{g.last_sync ? `Last sync ${g.last_sync.slice(0, 16).replace("T", " ")}` : "Not synced yet"}{g.last_error && <span className="err"> · {g.last_error}</span>}</small></p>
      <label>Gmail search filter<input value={q} onChange={e => setQ(e.target.value)} /></label>
      <div className="row" style={{ marginTop: 8 }}><button className="btn ghost" onClick={save}>Save filter</button>
        {g.status === "needs_reconnect" ? <button className="btn" onClick={connect}>Reconnect</button> : <button className="btn" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Sync now"}</button>}
        <button className="btn ghost" onClick={off}>Disconnect</button></div></>}
    <GitHubBox rows={rows} reload={load} setMsg={setM} />{msg && <p>{msg}</p>}</>;
}

export default function App() {
  const [banner, setBanner] = useState(""); useEffect(() => { const f = (e: any) => setBanner(e.detail); window.addEventListener("apierror", f); return () => window.removeEventListener("apierror", f); }, []);
  const [authed, setAuthed] = useState(!!tok()), [tab, setTab] = useState(location.hash.startsWith("#integrations") ? "Integrations" : "Overview");
  if (!authed) return <Login onIn={() => setAuthed(true)} />;
  const V: Record<string, JSX.Element> = { Overview: <Overview />, Ask: <Ask />, Documents: <Documents />, Decisions: <Decisions />, Tasks: <Tasks />, Graph: <Graph />, Automation: <Automation />, Integrations: <Integrations /> };
  return <div className="app"><nav><h1>ContextOS</h1>{Object.keys(V).map(t => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}</button>)}
    <div className="sp" /><button onClick={() => { localStorage.removeItem("t"); setAuthed(false); }}>Sign out</button></nav><main key={tab}>{banner && <div className="err" role="alert" style={{ marginBottom: 12 }}>{banner} <button className="btn ghost" onClick={() => setBanner("")}>Dismiss</button></div>}{V[tab]}</main></div>;
}
