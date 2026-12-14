import "dotenv/config";
import fs from "node:fs";
import crypto from "node:crypto";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import multer from "multer";
import pg from "pg";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pdf from "pdf-parse/lib/pdf-parse.js";
import mammoth from "mammoth";
import { z } from "zod";
import http from "node:http";
import { Server } from "socket.io";
import { registerAutomation } from "./automation.js";
import { registerGmail } from "./gmail.js";
import { registerGithub } from "./github.js";
import { registerGithubWebhook } from "./github-webhook.js";
import { slackConfigured } from "./notify.js";
import {
  rerank,
  verifyAnswer,
  resolveSubjects,
  rankerConfigured,
  rankerHealthy,
} from "./ranker.js";
import { classifyTask, similar, ymd, type Verdict } from "./dedupe.js";
import { chunk, extractFrom } from "./extract.js";
import { embed, answer } from "./llm.js";

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
db.on("error", (e) => console.error("idle database client error:", e.message)); // without this a dropped connection crashes the whole process
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", e));
await db.query(fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
pg.types.setTypeParser(1082, (v: string) => v); // DATE as "YYYY-MM-DD": no timezone shifting (a day-off bug in UTC+ zones)
const ORIGIN = process.env.FRONTEND_URL || "http://localhost:5173";
const app = express();
// Behind a reverse proxy set TRUST_PROXY to the number of proxy hops (e.g. 1). "true" would trust any client's
// X-Forwarded-For header, which lets a caller dodge the rate limits, so it is refused.
const trustProxy = (process.env.TRUST_PROXY ?? "").trim();
if (trustProxy.toLowerCase() === "true") {
  console.error(
    "TRUST_PROXY=true trusts every client's X-Forwarded-For header. Use a hop count (e.g. 1) or an address list.",
  );
  process.exit(1);
}
if (trustProxy) app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
let shuttingDown = false;
app.use((_q, s, n) => {
  if (!shuttingDown) return n();
  s.setHeader("Connection", "close");
  s.status(503).json({ error: "The server is shutting down. Try again in a moment." });
});
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: ORIGIN } });
const emit = (u: number, id: number, status: string) => io.to(`u${u}`).emit("doc", { id, status });
app.use(
  cors({ origin: ORIGIN }),
  express.json({
    limit: "2mb",
    verify: (req: any, _res: any, buf: Buffer) => {
      req.rawBody = buf;
    },
  }),
);
const hits = new Map<string, { n: number; exp: number }>();
setInterval(
  () => {
    const now = Date.now();
    for (const [k, h] of hits) if (now > h.exp) hits.delete(k);
  },
  5 * 60 * 1000,
).unref();
const limit =
  (max: number, windowMs = 15 * 60 * 1000) =>
  (q: Request, s: Response, n: NextFunction) => {
    const k = `${q.ip}:${q.path}`,
      now = Date.now();
    let h = hits.get(k);
    if (!h || now > h.exp) {
      if (hits.size >= 10_000) {
        for (const [key, val] of hits) if (now > val.exp) hits.delete(key);
        if (hits.size >= 10_000) hits.clear();
      }
      h = { n: 0, exp: now + windowMs };
      hits.set(k, h);
    } // fixed window per client and route
    if (++h.n > max)
      return s.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." });
    n();
  };
const httpErr = (status: number, message: string) => Object.assign(new Error(message), { status });
const idOf = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw httpErr(400, "Bad id");
  return n;
};
const upload = multer({ limits: { fileSize: 10 * 1024 * 1024 } });
const SECRET = process.env.JWT_SECRET ?? "";
if (SECRET.length < 16) {
  console.error(
    "Set JWT_SECRET (16+ characters) in backend/.env. Generate one: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
  );
  process.exit(1);
}
type Req = Request & { uid: number };
const wrap =
  (f: (q: Req, s: Response) => Promise<any>) => (q: Request, s: Response, n: NextFunction) => {
    f(q as Req, s).catch(n); // a rejected handler goes to the error middleware instead of becoming an unhandled rejection
  };
const auth = (q: Request, s: Response, n: NextFunction) => {
  try {
    (q as Req).uid = (jwt.verify((q.headers.authorization || "").slice(7), SECRET) as any).uid;
    n();
  } catch {
    s.status(401).json({ error: "Sign in again" });
  }
};
const vec = (v: number[]) => `[${v.join(",")}]`;

// ---- health (public, no secrets): for monitors and quick checks
app.get(
  "/api/health",
  wrap(async (_q, s) => {
    const out = { db: false, ollama: false, slack: slackConfigured(), ranker: false };
    try {
      await db.query("SELECT 1");
      out.db = true;
    } catch {
      // database unreachable: report db:false below
    }
    try {
      out.ollama = (
        await fetch((process.env.OLLAMA_URL || "http://localhost:11434") + "/api/tags", {
          signal: AbortSignal.timeout(2000),
        })
      ).ok;
    } catch {
      // Ollama unreachable: report ollama:false
    }
    out.ranker = await rankerHealthy();
    s.status(out.db ? 200 : 503).json(out);
  }),
);

// ---- auth
const cred = z.object({
  email: z
    .string()
    .email()
    .transform((s) => s.trim().toLowerCase()),
  password: z.string().min(8).max(200),
});
const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(s + "T12:00:00Z");
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Invalid date")
  .optional();
app.post(
  "/api/auth/register",
  limit(20),
  wrap(async (q, s) => {
    const b = cred.parse(q.body);
    try {
      const r = await db.query(
        "INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id",
        [b.email, await bcrypt.hash(b.password, 10)],
      );
      s.json({ token: jwt.sign({ uid: r.rows[0].id }, SECRET, { expiresIn: "7d" }) });
    } catch {
      s.status(409).json({ error: "Email already registered" });
    }
  }),
);
app.post(
  "/api/auth/login",
  limit(20),
  wrap(async (q, s) => {
    const b = cred.parse(q.body);
    const r = await db.query("SELECT * FROM users WHERE email=$1", [b.email]);
    if (!r.rows[0] || !(await bcrypt.compare(b.password, r.rows[0].password_hash)))
      return s.status(401).json({ error: "Wrong email or password" });
    s.json({ token: jwt.sign({ uid: r.rows[0].id }, SECRET, { expiresIn: "7d" }) });
  }),
);

// ---- ingestion (in-process queue; n8n wraps this in Phase 3)
async function parse(f: Express.Multer.File): Promise<string> {
  const n = f.originalname.toLowerCase();
  if (n.endsWith(".pdf")) return (await pdf(f.buffer)).text;
  if (n.endsWith(".docx")) return (await mammoth.extractRawText({ buffer: f.buffer })).value;
  if (/\.(txt|md)$/.test(n)) return f.buffer.toString("utf8");
  throw httpErr(400, "Only PDF, DOCX, TXT and MD files are supported");
}
async function ingest(
  userId: number,
  title: string,
  content: string,
  docDate?: string,
  sourceRef?: string,
  sourceVersion?: string,
) {
  content = content.replaceAll("\u0000", "").trim();
  title = title.replaceAll("\u0000", "").slice(0, 300); // Postgres rejects NUL characters
  if (content.length < 10)
    throw httpErr(400, "No readable text found. A scanned PDF needs OCR first.");
  const hash = crypto.createHash("sha256").update(content).digest("hex");
  const day = docDate || ymd(new Date());
  if (sourceRef && sourceVersion) {
    // A record that changes at its source (a GitHub issue) stays ONE document: update it in place and re-process it.
    const existing = (
      await db.query(
        "SELECT id, source_version FROM documents WHERE user_id=$1 AND source_ref=$2",
        [userId, sourceRef],
      )
    ).rows[0];
    if (existing) {
      if (existing.source_version === sourceVersion) return { duplicate: true };
      try {
        const u = await db.query(
          "UPDATE documents SET title=$2, content=$3, content_hash=$4, doc_date=$5::date, source_version=$6, status='queued', error=NULL WHERE id=$1 RETURNING doc_date",
          [existing.id, title, content, hash, day, sourceVersion],
        );
        emit(userId, existing.id, "queued");
        dispatch(userId, existing.id, content, u.rows[0].doc_date).catch((e) =>
          console.error("dispatch failed", e),
        );
        return { id: existing.id, updated: true };
      } catch (e: any) {
        if (e.code === "23505") return { duplicate: true }; // identical text already stored elsewhere
        throw e;
      }
    }
  }
  const r = await db.query(
    "INSERT INTO documents(user_id,title,content,content_hash,doc_date,source_ref,source_version) VALUES($1,$2,$3,$4,$5::date,$6,$7) ON CONFLICT DO NOTHING RETURNING id,doc_date",
    [userId, title, content, hash, day, sourceRef || null, sourceVersion || null],
  );
  if (!r.rows[0]) return { duplicate: true };
  dispatch(userId, r.rows[0].id, content, r.rows[0].doc_date).catch((e) =>
    console.error("dispatch failed", e),
  );
  return { id: r.rows[0].id };
}
// n8n owns orchestration (retries, status). If it is down, fall back to the in-process queue.
async function dispatch(u: number, d: number, c: string, dd: string) {
  const url = process.env.N8N_WEBHOOK_URL;
  if (url) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": process.env.WEBHOOK_SECRET || "",
        },
        body: JSON.stringify({ documentId: d }),
        signal: AbortSignal.timeout(5000), // a hung n8n must not leave this request dangling
      });
      if (r.ok) return;
    } catch {
      // n8n unreachable: fall back to the in-process queue below
    }
  }
  enqueue(u, d, c, dd);
}
let busy: Promise<any> = Promise.resolve(); // serialize LLM work: one CPU, one job
const runById = async (docId: number) => {
  const d = (await db.query("SELECT user_id,content,doc_date FROM documents WHERE id=$1", [docId]))
    .rows[0];
  if (!d) return;
  await run(d.user_id, docId, d.content, d.doc_date);
};
const enqueue = (u: number, d: number, c: string, dd: string) => {
  if (shuttingDown) return; // stays queued; the next start resumes it
  busy = busy.then(() => run(u, d, c, dd)).catch((e) => console.error("queue job failed", e));
};
const enqueueId = (d: number) => {
  if (shuttingDown) return;
  busy = busy.then(() => runById(d)).catch((e) => console.error("queue job failed", e));
};
type Q = { query: (sql: string, p?: any[]) => Promise<any> };
// Rebuilds one subject's chain from dates: each decision ends where the next begins; only the latest is current.
async function rebuildTimeline(x: Q, userId: number, subject: string) {
  await x.query(
    `WITH ordered AS (
       SELECT id,
              LEAD(valid_from) OVER (ORDER BY valid_from, id) AS next_from,
              LAG(id) OVER (ORDER BY valid_from, id) AS prev_id
       FROM decisions
       WHERE user_id=$1 AND lower(subject)=lower($2)
     )
     UPDATE decisions d
     SET valid_to = o.next_from,
         status = CASE WHEN o.next_from IS NULL THEN 'current' ELSE 'superseded' END,
         supersedes_id = o.prev_id
     FROM ordered o
     WHERE d.id = o.id`,
    [userId, subject],
  );
}
async function dropDocDecisions(x: Q, userId: number, docId: number) {
  const subjects: string[] = (
    await x.query("DELETE FROM decisions WHERE document_id=$1 RETURNING subject", [docId])
  ).rows.map((r: any) => String(r.subject).toLowerCase());
  for (const s of new Set(subjects)) await rebuildTimeline(x, userId, s);
}
async function run(userId: number, docId: number, content: string, docDate: string) {
  const day = String(docDate).slice(0, 10),
    ref = new Date(day + "T12:00:00"); // local noon: reference for "by Friday"
  try {
    const row = (await db.query("SELECT status FROM documents WHERE id=$1", [docId])).rows[0];
    if (!row || row.status === "done") return; // deleted while queued, or already processed (e.g. n8n and the fallback both fired)
    await db.query("UPDATE documents SET status='processing', error=NULL WHERE id=$1", [docId]);
    emit(userId, docId, "processing");
    // Phase 1 (slow, no database writes): embed and extract every chunk.
    const results: { text: string; vector: string; decisions: any[]; tasks: any[] }[] = [];
    for (const text of chunk(content)) {
      const vector = vec(await embed(text));
      const { decisions, tasks } = await extractFrom(text, ref);
      results.push({ text, vector, decisions, tasks });
    }
    // Merge equivalent subjects ("DB choice" = "Database selection") using the ranker when it is running.
    const subjects = [
      ...new Set(results.flatMap((r) => r.decisions.map((d: any) => d.subject as string))),
    ];
    if (subjects.length) {
      const known: string[] = (
        await db.query("SELECT DISTINCT subject FROM decisions WHERE user_id=$1", [userId])
      ).rows.map((r: any) => r.subject);
      const map = await resolveSubjects(subjects, known);
      if (map)
        for (const r of results)
          for (const d of r.decisions) d.subject = map[d.subject] ?? d.subject;
    }
    // Phase 2 (fast, one transaction): all or nothing, so a failure never leaves partial chunks, decisions or tasks.
    const c = await db.connect();
    try {
      await c.query("BEGIN");
      const lock = (
        await c.query("SELECT content_hash FROM documents WHERE id=$1 FOR SHARE", [docId])
      ).rows[0];
      if (
        !lock ||
        lock.content_hash !== crypto.createHash("sha256").update(content).digest("hex")
      ) {
        await c.query("ROLLBACK"); // deleted, or its text changed while we worked: the newer run handles it
        return;
      }
      // Tasks the user already finished or dismissed keep that status if the same task is found again.
      const prior = (
        await c.query(
          "SELECT description,status FROM tasks WHERE document_id=$1 AND status IN ('done','dismissed')",
          [docId],
        )
      ).rows;
      await dropDocDecisions(c, userId, docId);
      await c.query("DELETE FROM tasks WHERE document_id=$1", [docId]);
      await c.query("DELETE FROM chunks WHERE document_id=$1", [docId]);
      const knownTasks: { id: number; description: string; deadline: any; status: string }[] = (
        await c.query("SELECT id,description,deadline,status FROM tasks WHERE user_id=$1", [userId])
      ).rows;
      const decisionSubjects = [
        ...new Set(
          results.flatMap((r) =>
            r.decisions
              .filter((d: any) => d.modality === "committed")
              .map((d: any) => String(d.subject).toLowerCase()),
          ),
        ),
      ];
      const knownDecisions = new Map<string, { value: string; valid_from: any }[]>();
      if (decisionSubjects.length) {
        const decRows = (
          await c.query(
            "SELECT lower(subject) AS subj, value, valid_from FROM decisions WHERE user_id=$1 AND lower(subject)=ANY($2::text[]) ORDER BY valid_from, id",
            [userId, decisionSubjects],
          )
        ).rows;
        for (const row of decRows) {
          const list = knownDecisions.get(row.subj) ?? [];
          list.push({ value: row.value, valid_from: row.valid_from });
          knownDecisions.set(row.subj, list);
        }
      }
      const touched = new Set<string>();
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        await c.query("INSERT INTO chunks(document_id,idx,content,embedding) VALUES($1,$2,$3,$4)", [
          docId,
          i,
          r.text,
          r.vector,
        ]);
        for (const d of r.decisions) {
          if (d.modality !== "committed") continue; // proposals/hypotheticals never auto-write
          const subjKey = String(d.subject).toLowerCase();
          const same = knownDecisions.get(subjKey) ?? [];
          const before = same.filter((x) => String(x.valid_from).slice(0, 10) <= day).pop(),
            after = same.find((x) => String(x.valid_from).slice(0, 10) > day);
          if (
            (before && before.value.toLowerCase() === d.value.toLowerCase()) ||
            (after && after.value.toLowerCase() === d.value.toLowerCase())
          )
            continue; // nothing new
          await c.query(
            "INSERT INTO decisions(user_id,subject,value,reason,document_id,evidence_quote,valid_from) VALUES($1,$2,$3,$4,$5,$6,$7)",
            [userId, d.subject, d.value, d.reason || null, docId, d.evidence_quote, day],
          );
          same.push({ value: d.value, valid_from: day });
          same.sort((a, b) => String(a.valid_from).localeCompare(String(b.valid_from)));
          knownDecisions.set(subjKey, same);
          touched.add(subjKey);
        }
        for (const t of r.tasks) {
          const carried = prior.find((p: any) => similar(p.description, t.description));
          const v: Verdict = carried
            ? { action: "insert" }
            : classifyTask(knownTasks, {
                description: t.description,
                deadline: t.deadline || null,
              });
          if (v.action === "skip") continue; // already tracked (or dismissed)
          const review = v.action === "review"; // same task, different deadline: ask, don't duplicate or overwrite
          const status = carried
            ? carried.status
            : review || t.modality !== "committed"
              ? "suggested"
              : "pending";
          const desc = review ? `${t.description} (new deadline, please confirm)` : t.description;
          const inserted = (
            await c.query(
              "INSERT INTO tasks(user_id,description,deadline_phrase,deadline,status,document_id,evidence_quote) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
              [
                userId,
                desc,
                t.deadline_phrase || null,
                t.deadline || null,
                status,
                docId,
                t.evidence_quote,
              ],
            )
          ).rows[0];
          knownTasks.push({
            id: inserted.id,
            description: desc,
            deadline: t.deadline || null,
            status,
          });
        }
      }
      for (const s of touched) await rebuildTimeline(c, userId, s); // one place decides current/superseded and links, whatever order documents arrive in
      await c.query("UPDATE documents SET status='done' WHERE id=$1", [docId]);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
    emit(userId, docId, "done");
  } catch (e: any) {
    try {
      await db.query("UPDATE documents SET status='failed', error=$2 WHERE id=$1", [
        docId,
        String(e.message).slice(0, 300),
      ]);
      emit(userId, docId, "failed");
    } catch (e2) {
      console.error(e2);
    }
  }
}
const runNow = async (id: number) => {
  const d = (await db.query("SELECT user_id,content,doc_date FROM documents WHERE id=$1", [id]))
    .rows[0];
  if (!d) return "gone";
  const p = busy.then(() => run(d.user_id, id, d.content, d.doc_date));
  busy = p.catch(() => {});
  await p; // run() itself skips finished or deleted documents
  return (
    ((await db.query("SELECT status FROM documents WHERE id=$1", [id])).rows[0]
      ?.status as string) ?? "gone"
  );
};
const guard = registerAutomation(app, db, auth, wrap, runNow);
registerGmail(app, db, auth, wrap, guard, ingest);
registerGithub(app, db, auth, wrap, guard, ingest);
registerGithubWebhook(app, db, ingest);
app.post(
  "/api/documents/upload",
  auth,
  upload.single("file"),
  wrap(async (q, s) => {
    const f = (q as any).file as Express.Multer.File | undefined;
    if (!f) return s.status(400).json({ error: "Choose a file" });
    s.json(
      await ingest(
        q.uid,
        f.originalname,
        await parse(f),
        dateStr.parse(q.body.docDate || undefined),
      ),
    );
  }),
);
app.post(
  "/api/documents/note",
  auth,
  wrap(async (q, s) => {
    const b = z
      .object({ title: z.string().min(1).max(300), content: z.string().min(10), docDate: dateStr })
      .parse(q.body);
    s.json(await ingest(q.uid, b.title, b.content, b.docDate));
  }),
);
app.get(
  "/api/documents",
  auth,
  wrap(async (q, s) =>
    s.json(
      (
        await db.query(
          "SELECT id,title,status,error,doc_date,created_at FROM documents WHERE user_id=$1 ORDER BY id DESC",
          [q.uid],
        )
      ).rows,
    ),
  ),
);
app.delete(
  "/api/documents/:id",
  auth,
  wrap(async (q, s) => {
    const id = idOf(q.params.id);
    const c = await db.connect();
    try {
      await c.query("BEGIN");
      const exists = (
        await c.query("SELECT 1 FROM documents WHERE id=$1 AND user_id=$2 FOR UPDATE", [id, q.uid])
      ).rowCount;
      if (exists) {
        await dropDocDecisions(c, q.uid, id);
        await c.query("DELETE FROM documents WHERE id=$1 AND user_id=$2", [id, q.uid]);
      }
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
    s.json({ ok: true });
  }),
);

app.post(
  "/api/documents/:id/retry",
  auth,
  wrap(async (q, s) => {
    const id = idOf(q.params.id);
    // One conditional UPDATE claims the retry, so concurrent requests cannot both dispatch it.
    const claimed = (
      await db.query(
        "UPDATE documents SET status='queued', error=NULL WHERE id=$1 AND user_id=$2 AND status='failed' RETURNING content, doc_date",
        [id, q.uid],
      )
    ).rows[0];
    if (!claimed) {
      const exists = (
        await db.query("SELECT 1 FROM documents WHERE id=$1 AND user_id=$2", [id, q.uid])
      ).rowCount;
      throw httpErr(
        exists ? 409 : 404,
        exists ? "Only failed documents can be retried" : "Document not found",
      );
    }
    emit(q.uid, id, "queued");
    await dispatch(q.uid, id, claimed.content, claimed.doc_date);
    s.json({ ok: true });
  }),
);

// ---- decisions, tasks, review
app.get(
  "/api/decisions",
  auth,
  wrap(async (q, s) =>
    s.json(
      (
        await db.query(
          "SELECT d.*, doc.title AS source FROM decisions d JOIN documents doc ON doc.id=d.document_id WHERE d.user_id=$1 ORDER BY lower(d.subject), d.valid_from, d.id",
          [q.uid],
        )
      ).rows,
    ),
  ),
);
app.get(
  "/api/tasks",
  auth,
  wrap(async (q, s) =>
    s.json(
      (
        await db.query(
          "SELECT t.*, doc.title AS source FROM tasks t JOIN documents doc ON doc.id=t.document_id WHERE t.user_id=$1 ORDER BY t.deadline NULLS LAST",
          [q.uid],
        )
      ).rows,
    ),
  ),
);
app.patch(
  "/api/tasks/:id",
  auth,
  wrap(async (q, s) => {
    const st = z.enum(["pending", "done", "suggested", "dismissed"]).parse(q.body.status);
    const r = await db.query(
      "UPDATE tasks SET status=$3, confirmed=true WHERE id=$1 AND user_id=$2",
      [idOf(q.params.id), q.uid, st],
    );
    if (!r.rowCount) throw httpErr(404, "Task not found");
    s.json({ ok: true });
  }),
);
app.post(
  "/api/decisions/:id/confirm",
  auth,
  wrap(async (q, s) => {
    const r = await db.query("UPDATE decisions SET confirmed=true WHERE id=$1 AND user_id=$2", [
      idOf(q.params.id),
      q.uid,
    ]);
    if (!r.rowCount) throw httpErr(404, "Decision not found");
    s.json({ ok: true });
  }),
);
app.get(
  "/api/stats",
  auth,
  wrap(async (q, s) =>
    s.json(
      (
        await db.query(
          `SELECT (SELECT count(*) FROM documents WHERE user_id=$1) docs, (SELECT count(*) FROM decisions WHERE user_id=$1 AND valid_to IS NULL) decisions,
   (SELECT count(*) FROM tasks WHERE user_id=$1 AND status='pending') pending,
   (SELECT count(*) FROM decisions WHERE user_id=$1 AND NOT confirmed)+(SELECT count(*) FROM tasks WHERE user_id=$1 AND status='suggested') review`,
          [q.uid],
        )
      ).rows[0],
    ),
  ),
);

// ---- hybrid search: vectors + structured memory, cited answers
app.post(
  "/api/search",
  auth,
  limit(60),
  wrap(async (q, s) => {
    const question = z.string().min(3).parse(q.body.question);
    const pool: any[] = (
      await db.query(
        `SELECT c.id, c.content, doc.id doc_id, doc.title, doc.doc_date FROM chunks c JOIN documents doc ON doc.id=c.document_id
    WHERE doc.user_id=$1 AND doc.status='done' ORDER BY c.embedding <=> $2 LIMIT $3`,
        [q.uid, vec(await embed(question)), rankerConfigured() ? 20 : 5],
      )
    ).rows;
    let chunks = pool.slice(0, 5); // vector order by default; the ranker re-ranks a wider pool of 20 when it is running
    const order = await rerank(
      question,
      pool.map((c) => ({ id: c.id, text: c.content, date: c.doc_date })),
      5,
    );
    if (order?.length) {
      const byId = new Map(pool.map((c) => [c.id, c]));
      const picked = order.map((id) => byId.get(id)).filter(Boolean);
      if (picked.length) chunks = picked;
    }
    const STOPW = new Set(
      "a an and are as at be but by can did do does for from had has have how if in is it its me my no not of on or our so than that the their then this to up us was we were what when where which who why will with you your".split(
        " ",
      ),
    );
    const words = [
      ...new Set(
        (question.toLowerCase().match(/[a-z0-9]{2,}/g) || []).filter((w) => !STOPW.has(w)),
      ),
    ].map((w) => `%${w}%`); // keeps short terms like db, api, sql
    const facts = words.length
      ? (
          await db.query(
            `SELECT d.subject,d.value,d.reason,d.status,d.valid_from,d.valid_to,doc.title FROM decisions d
    JOIN documents doc ON doc.id=d.document_id WHERE d.user_id=$1 AND (d.subject ILIKE ANY($2) OR d.value ILIKE ANY($2) OR d.reason ILIKE ANY($2)) ORDER BY d.valid_from LIMIT 10`,
            [q.uid, words],
          )
        ).rows
      : [];
    if (!chunks.length) return s.json({ answer: "No documents are indexed yet.", sources: [] });
    const ctx = chunks
      .map((c, i) => `[${i + 1}] (${c.title}) ${c.content.slice(0, 1500)}`)
      .join("\n---\n");
    const hist = facts
      .map(
        (f) =>
          `- ${f.subject}: ${f.value} (${f.status}, from ${String(f.valid_from).slice(0, 10)}${f.valid_to ? " to " + String(f.valid_to).slice(0, 10) : ""}; reason: ${f.reason || "n/a"}; source: ${f.title})`,
      )
      .join("\n");
    const text = await answer(
      `Answer ONLY from the context. Cite sources like [1]. If the answer is not present, say you don't know.\n\nDECISION HISTORY:\n${hist || "none"}\n\nPASSAGES:\n${ctx}\n\nQUESTION: ${question}`,
    );
    const grounding = await verifyAnswer(
      text,
      chunks.map((c) => c.content.slice(0, 1500)),
    ); // same passages the model saw
    s.json({
      answer: text,
      grounding,
      decisions: facts,
      sources: chunks.map((c, i) => ({
        n: i + 1,
        doc_id: c.doc_id,
        title: c.title,
        snippet: c.content.slice(0, 200),
      })),
    });
  }),
);

app.use((e: any, _q: Request, s: Response, _n: NextFunction) => {
  const status =
    e.name === "ZodError"
      ? 400
      : e.name === "MulterError"
        ? 400
        : e.type === "entity.too.large"
          ? 413
          : e.type === "entity.parse.failed"
            ? 400
            : (e.status ?? 500);
  const message =
    e.name === "ZodError"
      ? "Check the form fields"
      : e.name === "MulterError"
        ? e.code === "LIMIT_FILE_SIZE"
          ? "File is larger than 10 MB"
          : "Upload failed"
        : e.status || status < 500
          ? e.message
          : "Something went wrong";
  if (status >= 500) console.error(e.status ? `request failed (${status}): ${e.message}` : e); // expected provider errors: one line, no stack
  s.status(status).json({ error: message });
});

for (const d of (
  await db.query(
    "SELECT id FROM documents WHERE status IN ('queued','processing') ORDER BY doc_date, id",
  )
).rows)
  enqueueId(d.id); // resume after restart without loading all content into memory upfront
io.use((s, n) => {
  try {
    void s.join(`u${(jwt.verify(String(s.handshake.auth.token), SECRET) as any).uid}`); // in-memory adapter: synchronous
    n();
  } catch {
    n(new Error("auth"));
  }
});
const PORT = Number(process.env.PORT) || 4000;
server.listen(PORT, () => console.log(`API on :${PORT}`));

// Stop taking new work, let in-flight requests and the processing job finish (bounded), then close the database.
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  const grace = Number(process.env.SHUTDOWN_GRACE_MS) || 30_000;
  console.log(`${signal} received: finishing in-flight work (up to ${grace / 1000}s)`);
  const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), grace).unref());
  const connectionsClosed = new Promise<void>((r) => {
    void io.close(() => r());
  }); // also closes websockets and the HTTP server
  const drained = Promise.all([connectionsClosed, busy]).then(() => "drained" as const);
  const outcome = await Promise.race([drained, timeout]);
  if (outcome === "timeout") {
    // out of time: hand unfinished documents back to the queue so they resume on the next start
    await db
      .query("UPDATE documents SET status='queued' WHERE status='processing'")
      .catch((e) => console.error(e));
  }
  await db.end().catch(() => {});
  process.exit(outcome === "drained" ? 0 : 1);
}
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => void shutdown(sig));
