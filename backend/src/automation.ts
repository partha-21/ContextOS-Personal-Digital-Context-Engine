import { addNotification, slack, slackAllowedFor, slackConfigured } from "./notify.js";
import { ymd } from "./dedupe.js";
const idOf = (v: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647)
    throw Object.assign(new Error("Bad id"), { status: 400 });
  return n;
};
import crypto from "node:crypto";
import neo4j from "neo4j-driver";
import { z } from "zod";

const same = (a: string, b: string) =>
  a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function registerAutomation(
  app: any,
  db: any,
  auth: any,
  wrap: any,
  runNow: (id: number) => Promise<string>,
) {
  const guard = (q: any, s: any, n: any) => {
    const sec = process.env.WEBHOOK_SECRET || "";
    if (!sec || !same(String(q.headers["x-webhook-secret"] || ""), sec))
      return s.status(401).json({ error: "Bad webhook secret" });
    n();
  };

  // n8n -> backend: run extraction for one document. Returns 500 when it fails so n8n retries.
  app.post(
    "/api/internal/process",
    guard,
    wrap(async (q: any, s: any) => {
      const { documentId } = z.object({ documentId: z.number().int().positive() }).parse(q.body);
      const status = await runNow(documentId);
      if (status === "gone") return s.json({ ok: true, skipped: "document was deleted" });
      if (status !== "done") return s.status(500).json({ error: "Extraction failed", status });
      s.json({ ok: true, status });
    }),
  );

  // n8n -> backend: final result of a workflow run. Idempotent on (workflow, execution_id).
  app.post(
    "/api/webhooks/n8n",
    guard,
    wrap(async (q: any, s: any) => {
      const b = z
        .object({
          workflow: z.string(),
          executionId: z.string(),
          documentId: z.number().int().positive(),
          status: z.enum(["success", "failed"]),
          error: z.string().optional(),
        })
        .parse(q.body);
      const d = (await db.query("SELECT user_id,title FROM documents WHERE id=$1", [b.documentId]))
        .rows[0];
      if (!d) return s.status(404).json({ error: "Document not found" });
      const r = await db.query(
        "INSERT INTO workflow_runs(user_id,workflow,execution_id,document_id,status,error) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
        [d.user_id, b.workflow, b.executionId, b.documentId, b.status, b.error || null],
      );
      if (r.rows[0] && b.status === "failed")
        await addNotification(
          db,
          d.user_id,
          `Processing failed for “${d.title}” after retries.`,
          `fail:doc:${b.documentId}:${b.executionId}`,
        );
      s.json({ ok: true, duplicate: !r.rows[0] });
    }),
  );

  // n8n cron -> backend: proactive checks. Creates notifications; never edits records.
  app.get(
    "/api/internal/proactive",
    guard,
    wrap(async (_q: any, s: any) => {
      await db.query(
        "UPDATE notifications n SET is_read=true FROM tasks t WHERE n.key='overdue:task:'||t.id AND t.status<>'pending' AND NOT n.is_read",
      ); // resolved items stop nagging
      await db.query(
        "UPDATE notifications n SET is_read=true FROM decisions d WHERE n.key='review:decision:'||d.id AND d.confirmed AND NOT n.is_read",
      );
      const a = await db.query(
        `INSERT INTO notifications(user_id,message,key) SELECT user_id, 'Overdue: '||description, 'overdue:task:'||id FROM tasks
      WHERE status='pending' AND deadline < $1::date ON CONFLICT DO NOTHING RETURNING user_id, message`,
        [ymd(new Date())],
      );
      const b =
        await db.query(`INSERT INTO notifications(user_id,message,key) SELECT user_id, 'Please confirm: '||subject||' is now “'||value||'”', 'review:decision:'||id FROM decisions
      WHERE NOT confirmed AND supersedes_id IS NOT NULL ON CONFLICT DO NOTHING RETURNING user_id, message`);
      // Slack is one shared channel: post a user's items only when that user is allowed to use it.
      const byUser = new Map<number, string[]>();
      for (const r of [...a.rows, ...b.rows])
        byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.message]);
      for (const [userId, msgs] of byUser) {
        if (!(await slackAllowedFor(db, userId))) continue;
        await slack(
          `ContextOS: ${msgs.length} item(s) need attention\n` +
            msgs
              .slice(0, 10)
              .map((x) => `\u2022 ${x}`)
              .join("\n") +
            (msgs.length > 10 ? `\n...and ${msgs.length - 10} more` : ""),
        );
      }
      s.json({ created: a.rowCount + b.rowCount });
    }),
  );

  app.get(
    "/api/workflows",
    auth,
    wrap(async (q: any, s: any) =>
      s.json(
        (
          await db.query(
            "SELECT w.*, d.title FROM workflow_runs w LEFT JOIN documents d ON d.id=w.document_id WHERE w.user_id=$1 ORDER BY w.id DESC LIMIT 50",
            [q.uid],
          )
        ).rows,
      ),
    ),
  );
  app.get(
    "/api/notifications",
    auth,
    wrap(async (q: any, s: any) =>
      s.json(
        (
          await db.query("SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50", [
            q.uid,
          ])
        ).rows,
      ),
    ),
  );
  app.post(
    "/api/notifications/:id/read",
    auth,
    wrap(async (q: any, s: any) => {
      await db.query("UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2", [
        idOf(q.params.id),
        q.uid,
      ]);
      s.json({ ok: true });
    }),
  );

  app.get(
    "/api/integrations/slack",
    auth,
    wrap(async (q: any, s: any) =>
      s.json({ configured: slackConfigured(), active: await slackAllowedFor(db, q.uid) }),
    ),
  );
  app.post(
    "/api/integrations/slack/test",
    auth,
    wrap(async (q: any, s: any) => {
      if (!(await slackAllowedFor(db, q.uid)))
        throw Object.assign(
          new Error("Slack alerts are not enabled for this account (see SLACK_USER_EMAIL)."),
          { status: 403 },
        );
      const r = await slack("ContextOS test message: Slack alerts are working.");
      if (!r.ok)
        throw Object.assign(
          new Error(
            r.error === "not configured"
              ? "Slack is not configured on the server (SLACK_WEBHOOK_URL)."
              : `Slack test failed: ${r.error}`,
          ),
          { status: r.error === "not configured" ? 503 : 502 },
        );
      s.json({ ok: true });
    }),
  );

  // ---- graph: always derived from Postgres (source of truth); Neo4j is a rebuildable projection
  async function graph(uid: number) {
    const docs = (
      await db.query("SELECT id,title FROM documents WHERE user_id=$1 ORDER BY id", [uid])
    ).rows;
    const decs = (
      await db.query(
        "SELECT id,subject,value,status,document_id,supersedes_id FROM decisions WHERE user_id=$1 ORDER BY id",
        [uid],
      )
    ).rows;
    const tasks = (
      await db.query(
        "SELECT id,description,status,document_id FROM tasks WHERE user_id=$1 AND status<>'dismissed' ORDER BY id",
        [uid],
      )
    ).rows;
    const edges = [
      ...decs.map((d: any) => ({
        from: `doc:${d.document_id}`,
        to: `dec:${d.id}`,
        rel: "SUPPORTS",
      })),
      ...decs
        .filter((d: any) => d.supersedes_id)
        .map((d: any) => ({
          from: `dec:${d.id}`,
          to: `dec:${d.supersedes_id}`,
          rel: "SUPERSEDES",
        })),
      ...tasks.map((t: any) => ({
        from: `doc:${t.document_id}`,
        to: `task:${t.id}`,
        rel: "MENTIONS",
      })),
    ];
    return {
      docs,
      decs,
      tasks,
      edges,
      documents: docs.map((d: any) => ({ key: `doc:${d.id}`, label: d.title })),
      decisions: decs.map((d: any) => ({ key: `dec:${d.id}`, label: `${d.subject}: ${d.value}` })),
      tasksN: tasks.map((t: any) => ({ key: `task:${t.id}`, label: t.description })),
    };
  }
  app.get(
    "/api/graph",
    auth,
    wrap(async (q: any, s: any) => {
      const g = await graph(q.uid);
      s.json({ documents: g.documents, decisions: g.decisions, tasks: g.tasksN, edges: g.edges });
    }),
  );

  let neo4jDriver: ReturnType<typeof neo4j.driver> | null = null;
  const getNeo4j = () => {
    if (!neo4jDriver) {
      neo4jDriver = neo4j.driver(
        process.env.NEO4J_URL!,
        neo4j.auth.basic(
          process.env.NEO4J_USER || "neo4j",
          process.env.NEO4J_PASSWORD || "contextos1",
        ),
      );
    }
    return neo4jDriver;
  };

  app.post(
    "/api/graph/sync",
    auth,
    wrap(async (q: any, s: any) => {
      if (!process.env.NEO4J_URL)
        return s.status(503).json({
          error: "Neo4j is not configured. Start it with: docker compose --profile graph up -d",
        });
      const g = await graph(q.uid),
        u = q.uid;
      const ses = getNeo4j().session();
      try {
        await ses.executeWrite(async (tx) => {
          // one transaction: a failure keeps the previous graph instead of leaving it half-built
          await tx.run("MATCH (n {uid:$u}) DETACH DELETE n", { u });
          await tx.run("UNWIND $r AS x CREATE (:Document {id:x.id,uid:$u,title:x.title})", {
            u,
            r: g.docs,
          });
          await tx.run(
            "UNWIND $r AS x CREATE (:Decision {id:x.id,uid:$u,subject:x.subject,value:x.value,status:x.status})",
            { u, r: g.decs },
          );
          await tx.run(
            "UNWIND $r AS x CREATE (:Task {id:x.id,uid:$u,description:x.description,status:x.status})",
            { u, r: g.tasks },
          );
          const ids = (rel: string, f: string, t: string) =>
            g.edges
              .filter((e: any) => e.rel === rel && e.from.startsWith(f) && e.to.startsWith(t))
              .map((e: any) => ({ a: +e.from.split(":")[1], b: +e.to.split(":")[1] }));
          await tx.run(
            "UNWIND $r AS x MATCH (a:Document {id:x.a,uid:$u}),(b:Decision {id:x.b,uid:$u}) CREATE (a)-[:SUPPORTS]->(b)",
            { u, r: ids("SUPPORTS", "doc", "dec") },
          );
          await tx.run(
            "UNWIND $r AS x MATCH (a:Decision {id:x.a,uid:$u}),(b:Decision {id:x.b,uid:$u}) CREATE (a)-[:SUPERSEDES]->(b)",
            { u, r: ids("SUPERSEDES", "dec", "dec") },
          );
          await tx.run(
            "UNWIND $r AS x MATCH (a:Document {id:x.a,uid:$u}),(b:Task {id:x.b,uid:$u}) CREATE (a)-[:MENTIONS]->(b)",
            { u, r: ids("MENTIONS", "doc", "task") },
          );
        });
      } catch (e: any) {
        if (
          e?.code === "ServiceUnavailable" ||
          /ECONNREFUSED|Could not perform discovery/i.test(String(e?.message))
        ) {
          throw Object.assign(
            new Error(
              "Neo4j is not reachable. Start it with: docker compose --profile graph up -d",
            ),
            { status: 503 },
          );
        }
        throw e;
      } finally {
        await ses.close();
      }
      s.json({
        ok: true,
        nodes: g.docs.length + g.decs.length + g.tasks.length,
        edges: g.edges.length,
      });
    }),
  );
  return guard;
}
