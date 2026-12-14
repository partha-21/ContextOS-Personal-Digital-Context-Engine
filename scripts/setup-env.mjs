#!/usr/bin/env node
// Creates .env and backend/.env with fresh random secrets. Never overwrites an existing file.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const hex = (bytes) => randomBytes(bytes).toString("hex");

function readEnv(file) {
  const path = join(root, file);
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
}

// Values that must match between the two files are taken from whichever file already exists.
const existing = { ...readEnv("backend/.env"), ...readEnv(".env") };
const secrets = {
  POSTGRES_PASSWORD: existing.POSTGRES_PASSWORD || hex(16),
  WEBHOOK_SECRET: existing.WEBHOOK_SECRET || hex(16),
  JWT_SECRET: existing.JWT_SECRET || hex(32),
  TOKEN_KEY: existing.TOKEN_KEY || hex(32),
};
if (!existing.POSTGRES_PASSWORD && existsSync(join(root, "backend/.env"))) {
  const m = (readEnv("backend/.env").DATABASE_URL || "").match(/^postgres:\/\/ctx:([^@]+)@/);
  if (m) secrets.POSTGRES_PASSWORD = m[1];
}

function create(target, example) {
  const path = join(root, target);
  if (existsSync(path)) {
    console.log(`kept existing ${target}`);
    return;
  }
  let text = readFileSync(join(root, example), "utf8");
  for (const [key, value] of Object.entries(secrets)) text = text.replace(new RegExp(`^${key}=\\s*$`, "m"), `${key}=${value}`);
  text = text.replace("postgres://ctx:CHANGE_ME@", `postgres://ctx:${secrets.POSTGRES_PASSWORD}@`);
  writeFileSync(path, text, { mode: 0o600 });
  console.log(`created ${target}`);
}

create(".env", ".env.example");
create("backend/.env", "backend/.env.example");
console.log("\nNext: open backend/.env and add optional settings (SLACK_WEBHOOK_URL, Google keys, ...).");
console.log("These files hold secrets: never commit them, never put them in a zip you share.");
