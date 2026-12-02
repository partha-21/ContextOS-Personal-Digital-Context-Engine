import "dotenv/config";
import fs from "node:fs"; import crypto from "node:crypto";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors"; import multer from "multer"; import pg from "pg";
import bcrypt from "bcryptjs"; import jwt from "jsonwebtoken";
import pdf from "pdf-parse/lib/pdf-parse.js"; import mammoth from "mammoth"; import { z } from "zod";
import http from "node:http"; import { Server } from "socket.io"; import { registerAutomation } from "./automation.js"; import { registerGmail } from "./gmail.js"; import { registerGithub } from "./github.js"; import { registerGithubWebhook } from "./github-webhook.js";
import { classifyTask } from "./dedupe.js"; import { chunk, extractFrom } from "./extract.js"; import { embed, answer } from "./llm.js";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await db.query(fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
let io: Server | undefined; const emit = (u: number, id: number, status: string) => io?.to(`u${u}`).emit("doc", { id, status });
pg.types.setTypeParser(1082, (v: string) => v);
const ORIGIN = process.env.FRONTEND_URL || "http://localhost:5173";
const app = express(); app.use(cors({ origin: ORIGIN }), express.json({ limit: "2mb", verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
const hits = new Map<string, { n: number; t: number }>(); setInterval(() => hits.clear(), 15 * 60 * 1000).unref();
const limit = (max: number) => (q: Request, s: Response, n: NextFunction) => { const k = `${q.ip}:${q.path}`, h = hits.get(k) ?? { n: 0, t: Date.now() };
  hits.set(k, h); if (++h.n > max) return s.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." }); n(); };
const httpErr = (status: number, message: string) => Object.assign(new Error(message), { status });
const upload = multer({ limits: { fileSize: 10 * 1024 * 1024 } });
const SECRET = process.env.JWT_SECRET ?? "";
if (SECRET.length < 16) { console.error('Set JWT_SECRET (16+ characters) in backend/.env. Generate one: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'); process.exit(1); }
type Req = Request & { uid: number };
const wrap = (f: (q: Req, s: Response) => Promise<any>) => (q: Request, s: Response, n: NextFunction) => f(q as Req, s).catch(n);
const auth = (q: Request, s: Response, n: NextFunction) => {
  try { (q as Req).uid = (jwt.verify((q.headers.authorization || "").slice(7), SECRET) as any).uid; n(); }
  catch { s.status(401).json({ error: "Sign in again" }); } };
const vec = (v: number[]) => `[${v.join(",")}]`;

const cred = z.object({ email: z.string().email().transform(s => s.trim().toLowerCase()), password: z.string().min(8).max(200) });
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => { const d = new Date(s + "T12:00:00Z"); return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; }, "Invalid date").optional();
app.post("/api/auth/register", limit(20), wrap(async (q, s) => {
  const b = cred.parse(q.body);
  try { const r = await db.query("INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id", [b.email, await bcrypt.hash(b.password, 10)]);
    s.json({ token: jwt.sign({ uid: r.rows[0].id }, SECRET, { expiresIn: "7d" }) }); }
  catch { s.status(409).json({ error: "Email already registered" }); } }));
app.post("/api/auth/login", limit(20), wrap(async (q, s) => {
  const b = cred.parse(q.body); const r = await db.query("SELECT * FROM users WHERE email=$1", [b.email]);
  if (!r.rows[0] || !(await bcrypt.compare(b.password, r.rows[0].password_hash))) return s.status(401).json({ error: "Wrong email or password" });
  s.json({ token: jwt.sign({ uid: r.rows[0].id }, SECRET, { expiresIn: "7d" }) }); }));

async function parse(f: Express.Multer.File): Promise<string> {
  const n = f.originalname.toLowerCase();
  if (n.endsWith(".pdf")) return (await pdf(f.buffer)).text;
  if (n.endsWith(".docx")) return (await mammoth.extractRawText({ buffer: f.buffer })).value;
  if (/\.(txt|md)$/.test(n)) return f.buffer.toString("utf8");
  throw httpErr(400, "Only PDF, DOCX, TXT and MD files are supported");
}
async function ingest(userId: number, title: string, content: string, docDate?: string, sourceRef?: string) {
  content = content.replace(/\u0000/g, "").trim(); title = title.replace(/\u0000/g, "").slice(0, 300);
  if (content.length < 10) throw httpErr(400, "No readable text found. A scanned PDF needs OCR first.");
  const hash = crypto.createHash("sha256").update(content.trim()).digest("hex");
  const r = await db.query("INSERT INTO documents(user_id,title,content,content_hash,doc_date,source_ref) VALUES($1,$2,$3,$4,COALESCE($5::date,current_date),$6) ON CONFLICT DO NOTHING RETURNING id,doc_date",
    [userId, title, content, hash, docDate || null, sourceRef || null]);
  if (!r.rows[0]) return { duplicate: true };
  dispatch(userId, r.rows[0].id, content, r.rows[0].doc_date);
  return { id: r.rows[0].id };
}
async function dispatch(u: number, d: number, c: string, dd: string) {
  const url = process.env.N8N_WEBHOOK_URL;
  if (url) { try { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Webhook-Secret": process.env.WEBHOOK_SECRET || "" }, body: JSON.stringify({ documentId: d }) }); if (r.ok) return; } catch {} }
  enqueue(u, d, c, dd);
}
let busy: Promise<any> = Promise.resolve();
const enqueue = (u: number, d: number, c: string, dd: string) => { busy = busy.then(() => run(u, d, c, dd)).catch(e => console.error("queue job failed", e)); };
async function rebuildTimeline(userId: number, subject: string) {
  const rows = (await db.query("SELECT id,valid_from FROM decisions WHERE user_id=$1 AND lower(subject)=lower($2) ORDER BY valid_from, id", [userId, subject])).rows;
  for (let i = 0; i < rows.length; i++) await db.query("UPDATE decisions SET valid_to=$2, status=$3, supersedes_id=$4 WHERE id=$1",
    [rows[i].id, rows[i + 1]?.valid_from ?? null, i === rows.length - 1 ? "current" : "superseded", rows[i - 1]?.id ?? null]);
}
async function dropDocDecisions(userId: number, docId: number) {
  const subjects = (await db.query("DELETE FROM decisions WHERE document_id=$1 RETURNING subject", [docId])).rows.map((r: any) => String(r.subject).toLowerCase());
  for (const s of new Set(subjects)) await rebuildTimeline(userId, s);
}
async function run(userId: number, docId: number, content: string, docDate: string) {
  const ref = new Date(docDate.slice(0, 10) + "T12:00:00");
  try {
    await dropDocDecisions(userId, docId);
    await db.query("DELETE FROM tasks WHERE document_id=$1", [docId]); await db.query("DELETE FROM chunks WHERE document_id=$1", [docId]);
    await db.query("UPDATE documents SET status='processing', error=NULL WHERE id=$1", [docId]); emit(userId, docId, "processing");
    const parts = chunk(content);
    for (let i = 0; i < parts.length; i++) {
      await db.query("INSERT INTO chunks(document_id,idx,content,embedding) VALUES($1,$2,$3,$4)", [docId, i, parts[i], vec(await embed(parts[i]))]);
      const { decisions, tasks } = await extractFrom(parts[i], ref);
      for (const d of decisions) {
        if (d.modality !== "committed" || !d.subject?.trim() || !d.value?.trim()) continue;
        const day = String(docDate).slice(0, 10);
        const same = (await db.query("SELECT * FROM decisions WHERE user_id=$1 AND lower(subject)=lower($2) ORDER BY valid_from DESC, id DESC", [userId, d.subject])).rows;
        const cur = same.find((x: any) => !x.valid_to);
        if (cur && cur.value.toLowerCase() === d.value.toLowerCase()) continue;
        if (cur && day < String(cur.valid_from).slice(0, 10)) {
          const next = same.filter((x: any) => String(x.valid_from).slice(0, 10) > day).pop();
          if (next && next.value.toLowerCase() === d.value.toLowerCase()) continue;
          await db.query("INSERT INTO decisions(user_id,subject,value,reason,status,valid_from,valid_to,document_id,evidence_quote) VALUES($1,$2,$3,$4,'superseded',$5,$6,$7,$8)",
            [userId, d.subject, d.value, d.reason || null, day, next ? next.valid_from : cur.valid_from, docId, d.evidence_quote]);
          continue;
        }
        await db.query("INSERT INTO decisions(user_id,subject,value,reason,supersedes_id,document_id,evidence_quote,valid_from) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
          [userId, d.subject, d.value, d.reason || null, cur?.id || null, docId, d.evidence_quote, day]);
        if (cur) await db.query("UPDATE decisions SET valid_to=$2, status='superseded' WHERE id=$1", [cur.id, day]);
      }
      for (const t of tasks) {
        const known = (await db.query("SELECT id,description,deadline,status FROM tasks WHERE user_id=$1", [userId])).rows;
        const v = classifyTask(known, { description: t.description, deadline: t.deadline || null });
        if (v.action === "skip") continue;
        const review = v.action === "review";
        await db.query("INSERT INTO tasks(user_id,description,deadline_phrase,deadline,status,document_id,evidence_quote) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [userId, review ? `${t.description} (new deadline, please confirm)` : t.description, t.deadline_phrase || null, t.deadline || null,
           review || t.modality !== "committed" ? "suggested" : "pending", docId, t.evidence_quote]);
      }
    }
    await db.query("UPDATE documents SET status='done' WHERE id=$1", [docId]); emit(userId, docId, "done");
  } catch (e: any) { try { await db.query("UPDATE documents SET status='failed', error=$2 WHERE id=$1", [docId, String(e.message).slice(0, 300)]); emit(userId, docId, "failed"); } catch (e2) { console.error(e2); } }
}
const runNow = async (id: number) => {
  const d = (await db.query("SELECT * FROM documents WHERE id=$1", [id])).rows[0]; if (!d) throw new Error("Document not found");
  if (d.status === "done") return "done";
  const p = busy.then(() => run(d.user_id, d.id, d.content, d.doc_date)); busy = p.catch(() => {}); await p;
  return (await db.query("SELECT status FROM documents WHERE id=$1", [id])).rows[0].status as string;
};
const guard = registerAutomation(app, db, auth, wrap, runNow);
registerGmail(app, db, auth, wrap, guard, ingest);
registerGithub(app, db, auth, wrap, guard, ingest);
registerGithubWebhook(app, db, ingest);
app.get("/", (_q, s) => s.json({ ok: true, service: "contextos-backend", webhookEndpoint: "/api/webhooks/github" }));
app.get("/api/health", (_q, s) => s.json({ ok: true, service: "contextos-backend" }));
app.post("/api/documents/upload", auth, upload.single("file"), wrap(async (q, s) => {
  const f = (q as any).file as Express.Multer.File | undefined; if (!f) return s.status(400).json({ error: "Choose a file" });
  s.json(await ingest(q.uid, f.originalname, await parse(f), dateStr.parse(q.body.docDate || undefined))); }));
app.post("/api/documents/note", auth, wrap(async (q, s) => {
  const b = z.object({ title: z.string().min(1).max(300), content: z.string().min(10), docDate: dateStr }).parse(q.body);
  s.json(await ingest(q.uid, b.title, b.content, b.docDate)); }));
app.get("/api/documents", auth, wrap(async (q, s) =>
  s.json((await db.query("SELECT id,title,status,error,doc_date,created_at FROM documents WHERE user_id=$1 ORDER BY id DESC", [q.uid])).rows)));
app.delete("/api/documents/:id", auth, wrap(async (q, s) => {
  const id = Number(q.params.id); if (!Number.isInteger(id)) throw httpErr(400, "Bad document id");
  if ((await db.query("SELECT 1 FROM documents WHERE id=$1 AND user_id=$2", [id, q.uid])).rowCount) { await dropDocDecisions(q.uid, id); await db.query("DELETE FROM documents WHERE id=$1", [id]); }
  s.json({ ok: true }); }));

app.get("/api/decisions", auth, wrap(async (q, s) => s.json((await db.query(
  "SELECT d.*, doc.title AS source FROM decisions d JOIN documents doc ON doc.id=d.document_id WHERE d.user_id=$1 ORDER BY lower(d.subject), d.valid_from, d.id", [q.uid])).rows)));
app.get("/api/tasks", auth, wrap(async (q, s) => s.json((await db.query(
  "SELECT t.*, doc.title AS source FROM tasks t JOIN documents doc ON doc.id=t.document_id WHERE t.user_id=$1 ORDER BY t.deadline NULLS LAST", [q.uid])).rows)));
app.patch("/api/tasks/:id", auth, wrap(async (q, s) => {
  const st = z.enum(["pending", "done", "suggested", "dismissed"]).parse(q.body.status);
  await db.query("UPDATE tasks SET status=$3, confirmed=true WHERE id=$1 AND user_id=$2", [q.params.id, q.uid, st]); s.json({ ok: true }); }));
app.post("/api/decisions/:id/confirm", auth, wrap(async (q, s) => { await db.query("UPDATE decisions SET confirmed=true WHERE id=$1 AND user_id=$2", [q.params.id, q.uid]); s.json({ ok: true }); }));
app.get("/api/stats", auth, wrap(async (q, s) => s.json((await db.query(
  `SELECT (SELECT count(*) FROM documents WHERE user_id=$1) docs, (SELECT count(*) FROM decisions WHERE user_id=$1 AND valid_to IS NULL) decisions,
   (SELECT count(*) FROM tasks WHERE user_id=$1 AND status='pending') pending,
   (SELECT count(*) FROM decisions WHERE user_id=$1 AND NOT confirmed)+(SELECT count(*) FROM tasks WHERE user_id=$1 AND status='suggested') review`, [q.uid])).rows[0])));

app.post("/api/search", auth, wrap(async (q, s) => {
  const question = z.string().min(3).parse(q.body.question);
  const chunks = (await db.query(`SELECT c.id, c.content, doc.id doc_id, doc.title FROM chunks c JOIN documents doc ON doc.id=c.document_id
    WHERE doc.user_id=$1 ORDER BY c.embedding <=> $2 LIMIT 5`, [q.uid, vec(await embed(question))])).rows;
  const words = [...new Set(question.toLowerCase().match(/[a-z0-9]{4,}/g) || [])].map(w => `%${w}%`);
  const facts = words.length ? (await db.query(`SELECT d.subject,d.value,d.reason,d.status,d.valid_from,d.valid_to,doc.title FROM decisions d
    JOIN documents doc ON doc.id=d.document_id WHERE d.user_id=$1 AND (d.subject ILIKE ANY($2) OR d.value ILIKE ANY($2)) ORDER BY d.valid_from LIMIT 10`, [q.uid, words])).rows : [];
  if (!chunks.length) return s.json({ answer: "No documents are indexed yet.", sources: [] });
  const ctx = chunks.map((c, i) => `[${i + 1}] (${c.title}) ${c.content}`).join("\n---\n");
  const hist = facts.map(f => `- ${f.subject}: ${f.value} (${f.status}, from ${String(f.valid_from).slice(0, 10)}${f.valid_to ? " to " + String(f.valid_to).slice(0, 10) : ""}; reason: ${f.reason || "n/a"}; source: ${f.title})`).join("\n");
  const text = await answer(`Answer ONLY from the context. Cite sources like [1]. If the answer is not present, say you don't know.\n\nDECISION HISTORY:\n${hist || "none"}\n\nPASSAGES:\n${ctx}\n\nQUESTION: ${question}`);
  s.json({ answer: text, decisions: facts, sources: chunks.map((c, i) => ({ n: i + 1, doc_id: c.doc_id, title: c.title, snippet: c.content.slice(0, 200) })) }); }));

app.use((e: any, _q: Request, s: Response, _n: NextFunction) => {
  const status = e.name === "ZodError" ? 400 : e.name === "MulterError" ? 400 : e.type === "entity.too.large" ? 413 : e.type === "entity.parse.failed" ? 400 : e.status ?? 500;
  const message = e.name === "ZodError" ? "Check the form fields" : e.name === "MulterError" ? (e.code === "LIMIT_FILE_SIZE" ? "File is larger than 10 MB" : "Upload failed")
    : e.status || status < 500 ? e.message : "Something went wrong";
  if (status >= 500) console.error(e);
  s.status(status).json({ error: message }); });

const server = http.createServer(app);
io = new Server(server, { cors: { origin: ORIGIN } });
for (const d of (await db.query("SELECT id,user_id,content,doc_date FROM documents WHERE status IN ('queued','processing') ORDER BY doc_date, id")).rows) enqueue(d.user_id, d.id, d.content, d.doc_date);
io.use((s, n) => { try { s.join(`u${(jwt.verify(String(s.handshake.auth.token), SECRET) as any).uid}`); n(); } catch { n(new Error("auth")); } });
const PORT = Number(process.env.PORT) || 4000;
server.listen(PORT, () => console.log(`API on :${PORT}`));
