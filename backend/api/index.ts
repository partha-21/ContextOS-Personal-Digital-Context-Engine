import "dotenv/config";
import express from "express";
import cors from "cors";
import { registerGithubWebhook } from "../src/github-webhook.js";

const app = express();
const ORIGIN = process.env.FRONTEND_URL || "*";

app.use(
  cors({ origin: ORIGIN }),
  express.json({
    limit: "2mb",
    verify: (req: any, _res: any, buf: Buffer) => {
      req.rawBody = buf;
    }
  })
);

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "contextos-backend",
    webhookEndpoint: "/api/webhooks/github"
  });
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "contextos-backend" });
});

registerGithubWebhook(app);

app.use((err: any, _req: any, res: any, _next: any) => {
  const status = err?.type === "entity.too.large" ? 413 : err?.type === "entity.parse.failed" ? 400 : err?.status ?? 500;
  const message = status < 500 ? err.message : "Something went wrong";
  if (status >= 500) console.error(err);
  res.status(status).json({ error: message });
});

export default app;
