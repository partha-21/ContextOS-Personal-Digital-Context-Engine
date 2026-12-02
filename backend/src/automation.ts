import crypto from "node:crypto";
import neo4j from "neo4j-driver";
import { z } from "zod";
import { sendSlackMessage } from "./slack.js";

const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function registerAutomation(app: any, db: any, auth: any, wrap: any, runNow: (id: number) => Promise<string>) {
  const guard = (q: any, s: any, n: any) => {
    const sec = process.env.WEBHOOK_SECRET || "";
    if (!sec || !same(String(q.headers["x-webhook-secret"] || ""), sec)) return s.status(401).json({ error: "Bad webhook secret" });
    n(); };

  app.post("/api/internal/process", guard, wrap(async (q: any, s: any) => {
    const { documentId } = z.object({ documentId: z.number() }).parse(q.body);
    const status = await runNow(documentId);
    if (status !== "done") return s.status(500).json({ error: "Extraction failed", status });
    s.json({ ok: true, status }); }));

  app.post("/api/webhooks/n8n", guard, wrap(async (q: any, s: any) => {
    const b = z.object({ workflow: z.string(), executionId: z.string(), documentId: z.number(), status: z.enum(["success", "failed"]), error: z.string().optional() }).parse(q.body);
    const d = (await db.query("SELECT user_id,title FROM documents WHERE id=$1", [b.documentId])).rows[0];
    if (!d) return s.status(404).json({ error: "Document not found" });
    const r = await db.query("INSERT INTO workflow_runs(user_id,workflow,execution_id,document_id,status,error) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
      [d.user_id, b.workflow, b.executionId, b.documentId, b.status, b.error || null]);
    if (r.rows[0] && b.status === "failed") {
      const msg = `Processing failed for “${d.title}” after retries.`;
      await db.query("INSERT INTO notifications(user_id,message,key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [d.user_id, msg, `fail:doc:${b.documentId}:${b.executionId}`]);
      await sendSlackMessage(`*ContextOS Alert*: ${msg}`);
    }
    s.json({ ok: true, duplicate: !r.rows[0] }); }));

  app.get("/api/internal/proactive", guard, wrap(async (_q: any, s: any) => {
    await db.query("UPDATE notifications n SET is_read=true FROM tasks t WHERE n.key='overdue:task:'||t.id AND t.status<>'pending' AND NOT n.is_read");
    await db.query("UPDATE notifications n SET is_read=true FROM decisions d WHERE n.key='review:decision:'||d.id AND d.confirmed AND NOT n.is_read");
    const a = await db.query(`INSERT INTO notifications(user_id,message,key) SELECT user_id, 'Overdue: '||description, 'overdue:task:'||id FROM tasks
      WHERE status='pending' AND deadline < current_date ON CONFLICT DO NOTHING RETURNING id`);
    const b = await db.query(`INSERT INTO notifications(user_id,message,key) SELECT user_id, 'Please confirm: '||subject||' is now “'||value||'”', 'review:decision:'||id FROM decisions
      WHERE NOT confirmed AND supersedes_id IS NOT NULL ON CONFLICT DO NOTHING RETURNING id`);
    const created = a.rowCount + b.rowCount;
    if (created > 0) {
      await sendSlackMessage(`*ContextOS Proactive Check*: ${a.rowCount} overdue task(s) and ${b.rowCount} decision(s) awaiting confirmation.`);
    }
    s.json({ created }); }));

  app.get("/api/workflows", auth, wrap(async (q: any, s: any) => s.json((await db.query(
    "SELECT w.*, d.title FROM workflow_runs w LEFT JOIN documents d ON d.id=w.document_id WHERE w.user_id=$1 ORDER BY w.id DESC LIMIT 50", [q.uid])).rows)));
  app.get("/api/notifications", auth, wrap(async (q: any, s: any) => s.json((await db.query(
    "SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50", [q.uid])).rows)));
  app.post("/api/notifications/:id/read", auth, wrap(async (q: any, s: any) => {
    await db.query("UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2", [q.params.id, q.uid]); s.json({ ok: true }); }));

  async function graph(uid: number) {
    const docs = (await db.query("SELECT id,title FROM documents WHERE user_id=$1 ORDER BY id", [uid])).rows;
    const decs = (await db.query("SELECT id,subject,value,status,document_id,supersedes_id FROM decisions WHERE user_id=$1 ORDER BY id", [uid])).rows;
    const tasks = (await db.query("SELECT id,description,status,document_id FROM tasks WHERE user_id=$1 AND status<>'dismissed' ORDER BY id", [uid])).rows;
    const edges = [
      ...decs.map((d: any) => ({ from: `doc:${d.document_id}`, to: `dec:${d.id}`, rel: "SUPPORTS" })),
      ...decs.filter((d: any) => d.supersedes_id).map((d: any) => ({ from: `dec:${d.id}`, to: `dec:${d.supersedes_id}`, rel: "SUPERSEDES" })),
      ...tasks.map((t: any) => ({ from: `doc:${t.document_id}`, to: `task:${t.id}`, rel: "MENTIONS" }))];
    return { docs, decs, tasks, edges,
      documents: docs.map((d: any) => ({ key: `doc:${d.id}`, label: d.title })),
      decisions: decs.map((d: any) => ({ key: `dec:${d.id}`, label: `${d.subject}: ${d.value}` })),
      tasksN: tasks.map((t: any) => ({ key: `task:${t.id}`, label: t.description })) };
  }
  app.get("/api/graph", auth, wrap(async (q: any, s: any) => {
    const g = await graph(q.uid); s.json({ documents: g.documents, decisions: g.decisions, tasks: g.tasksN, edges: g.edges }); }));

  app.post("/api/graph/sync", auth, wrap(async (q: any, s: any) => {
    if (!process.env.NEO4J_URL) return s.status(503).json({ error: "Neo4j is not configured. Start it with: docker compose --profile graph up -d" });
    const g = await graph(q.uid), u = q.uid;
    const drv = neo4j.driver(process.env.NEO4J_URL, neo4j.auth.basic(process.env.NEO4J_USER || "neo4j", process.env.NEO4J_PASSWORD || "contextos1"));
    const ses = drv.session();
    try {
      await ses.run("MATCH (n {uid:$u}) DETACH DELETE n", { u });
      await ses.run("UNWIND $r AS x CREATE (:Document {id:x.id,uid:$u,title:x.title})", { u, r: g.docs });
      await ses.run("UNWIND $r AS x CREATE (:Decision {id:x.id,uid:$u,subject:x.subject,value:x.value,status:x.status})", { u, r: g.decs });
      await ses.run("UNWIND $r AS x CREATE (:Task {id:x.id,uid:$u,description:x.description,status:x.status})", { u, r: g.tasks });
      const ids = (rel: string, f: string, t: string) => g.edges.filter((e: any) => e.rel === rel && e.from.startsWith(f) && e.to.startsWith(t))
        .map((e: any) => ({ a: +e.from.split(":")[1], b: +e.to.split(":")[1] }));
      await ses.run("UNWIND $r AS x MATCH (a:Document {id:x.a,uid:$u}),(b:Decision {id:x.b,uid:$u}) CREATE (a)-[:SUPPORTS]->(b)", { u, r: ids("SUPPORTS", "doc", "dec") });
      await ses.run("UNWIND $r AS x MATCH (a:Decision {id:x.a,uid:$u}),(b:Decision {id:x.b,uid:$u}) CREATE (a)-[:SUPERSEDES]->(b)", { u, r: ids("SUPERSEDES", "dec", "dec") });
      await ses.run("UNWIND $r AS x MATCH (a:Document {id:x.a,uid:$u}),(b:Task {id:x.b,uid:$u}) CREATE (a)-[:MENTIONS]->(b)", { u, r: ids("MENTIONS", "doc", "task") });
    } finally { await ses.close(); await drv.close(); }
    s.json({ ok: true, nodes: g.docs.length + g.decs.length + g.tasks.length, edges: g.edges.length }); }));
  return guard;
}
