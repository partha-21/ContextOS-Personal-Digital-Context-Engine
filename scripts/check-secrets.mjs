#!/usr/bin/env node
// Scans the project for secrets. Use --release before sharing a copy: then any .env file is also an error.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const release = process.argv.includes("--release");
const SKIP_DIRS = new Set(["node_modules", "dist", "out", ".git", "backups"]);
const PATTERNS = [
  ["Slack webhook URL", /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /\b(github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,})\b/],
  ["Google client secret", /\bGOCSPX-[A-Za-z0-9_-]{10,}/],
];
const SECRET_KEYS = /^(JWT_SECRET|TOKEN_KEY|WEBHOOK_SECRET|POSTGRES_PASSWORD|GOOGLE_CLIENT_SECRET|SLACK_WEBHOOK_URL|NEO4J_PASSWORD)=(.*)$/;
const findings = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { walk(path); continue; }
    const rel = relative(root, path).split("\\").join("/");
    if (name === ".env" || (name.startsWith(".env.") && !name.endsWith(".example"))) {
      if (release) findings.push(`${rel}: environment file must not be in a shared copy`);
      continue; // local env files hold secrets by design; pattern scanning them would only print them
    }
    if (statSync(path).size > 2_000_000) continue;
    const text = readFileSync(path, "utf8");
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const [kind, re] of PATTERNS) if (re.test(line)) findings.push(`${rel}:${i + 1}: looks like a ${kind}`);
      if (name.endsWith(".example")) {
        const m = line.match(SECRET_KEYS);
        if (m && m[2].trim() !== "" && m[2].trim() !== "CHANGE_ME") findings.push(`${rel}:${i + 1}: ${m[1]} must be empty in a template`);
      }
    });
  }
}

walk(root);
if (findings.length) {
  console.error("Secret check FAILED:\n" + findings.map((f) => "  - " + f).join("\n"));
  console.error("(values are not printed on purpose)");
  process.exit(1);
}
console.log(`Secret check passed${release ? " (release mode)" : ""}.`);
