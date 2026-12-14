// Stand-in for Ollama: deterministic rules, NOT a language model. It exercises plumbing only.
import http from "node:http";
import crypto from "node:crypto";
const emb = (t) => {
  const v = new Array(768).fill(0);
  for (const w of t.toLowerCase().match(/[a-z0-9]+/g) || [])
    v[crypto.createHash("md5").update(w).digest().readUInt16BE(0) % 768] += 1;
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
const sentences = (t) =>
  t
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
http
  .createServer((q, s) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", async () => {
      const j = JSON.parse(b || "{}");
      const out = (o) => {
        s.setHeader("Content-Type", "application/json");
        s.end(JSON.stringify(o));
      };
      if (q.url === "/api/tags") return out({ models: [] });
      j.prompt = j.prompt ?? "";
      if (j.format && j.prompt.includes("FAILME")) {
        // fail after a delay, so tests can observe the document while it is still being processed
        return setTimeout(() => {
          s.statusCode = 400;
          s.end("simulated model failure");
        }, 600);
      }
      if (j.format && j.prompt.includes("SLOWME")) await new Promise((r) => setTimeout(r, 2500));
      if (q.url === "/api/embeddings") return out({ embedding: emb(j.prompt) });
      if (j.format) {
        const text = j.prompt.split("TEXT:\n")[1] || "";
        const decisions = [],
          tasks = [];
        for (const x of sentences(text)) {
          const d = x.match(/decided to .*?(MongoDB|PostgreSQL|MySQL)/i),
            mod = /maybe|could|might/i.test(x) ? "hypothetical" : "committed";
          if (d)
            decisions.push({
              subject: /\bDB\b/.test(x) ? "DB choice" : "Database selection",
              value: d[1],
              reason: (x.match(/because (.+?)\.?$/i) || [])[1] || "",
              modality: mod,
              evidence_quote: x,
            });
          const t = x.match(/\b(will|must)\b.* by ([A-Za-z]+( \d+)?)/i);
          if (t && !d)
            tasks.push({
              description: x
                .replace(/^Reminder: |^Follow-up: /, "")
                .replace(/ by [A-Za-z]+( \d+)?\.?$/, ""),
              deadline_phrase: t[2],
              modality: "committed",
              evidence_quote: x,
            });
          else if (t && d)
            tasks.push({
              description: "Complete database migration",
              deadline_phrase: t[2],
              modality: "committed",
              evidence_quote: x,
            });
        }
        return out({ response: JSON.stringify({ decisions, tasks }) });
      }
      out({
        response:
          "MOCK ANSWER. Context received:\n" +
          (j.prompt.split("PASSAGES:")[0].split("DECISION HISTORY:")[1] || ""),
      });
    });
  })
  .listen(11434);
