// Stand-in for a Slack incoming webhook. The first POST fails with 500 on purpose, to prove the retry works.
import http from "node:http";
let attempts = 0;
const received = [];
http
  .createServer((q, s) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", () => {
      if (q.method === "GET" && q.url === "/_state") {
        s.setHeader("Content-Type", "application/json");
        return s.end(JSON.stringify({ attempts, received }));
      }
      attempts++;
      if (attempts === 1) {
        s.statusCode = 500;
        return s.end("boom");
      }
      received.push(JSON.parse(b).text);
      s.end("ok");
    });
  })
  .listen(9999);
