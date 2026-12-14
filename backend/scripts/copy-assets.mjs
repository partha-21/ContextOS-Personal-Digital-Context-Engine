// Copies the non-TypeScript files the server reads at runtime into dist/.
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("dist", { recursive: true });
copyFileSync("src/schema.sql", "dist/schema.sql");
console.log("copied schema.sql to dist/");
