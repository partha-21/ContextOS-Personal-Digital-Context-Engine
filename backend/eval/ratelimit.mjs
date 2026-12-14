// Rate limiting behind a proxy. Run once against a server WITH TRUST_PROXY=1 (EXPECT_TRUSTED=1)
// and once against a server without it (EXPECT_TRUSTED=0). BASE defaults to http://localhost:4000/api.
const BASE = process.env.BASE || "http://localhost:4000/api";
const trusted = process.env.EXPECT_TRUSTED === "1";
let fails = 0;
const check = (name, ok, extra = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  -> " + extra : ""}`);
};
const attempt = async (forwardedFor) =>
  (
    await fetch(`${BASE}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": forwardedFor },
      body: JSON.stringify({ email: "nobody@example.com", password: "wrongwrong" }),
    })
  ).status;

let blocked = 0;
for (let i = 0; i < 25; i++) if ((await attempt("203.0.113.7")) === 429) blocked++;
check("a client that keeps failing is rate limited", blocked > 0, `${blocked} of 25 blocked`);
const other = await attempt("198.51.100.9");
if (trusted)
  check(
    "behind a trusted proxy a different client has its own bucket",
    other === 401,
    `status ${other}`,
  );
else
  check(
    "without TRUST_PROXY a forged X-Forwarded-For cannot escape the limit",
    other === 429,
    `status ${other}`,
  );
process.exit(fails ? 1 : 0);
