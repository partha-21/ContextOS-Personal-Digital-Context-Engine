import "dotenv/config";
import fs from "node:fs";
import { extractFrom } from "../src/extract.js";
const gold = JSON.parse(fs.readFileSync(new URL("./gold.json", import.meta.url), "utf8"));
let tp = 0,
  fp = 0,
  fn = 0,
  rej = 0,
  t0 = Date.now(); // eslint-disable-line prefer-const
for (const g of gold) {
  const { decisions, tasks, rejected } = await extractFrom(g.text, new Date(g.date));
  const got = decisions
    .filter((d: any) => d.modality === "committed")
    .map((d: any) => (d.subject + " " + d.value).toLowerCase());
  const tasksGot = tasks.map((t: any) => t.description.toLowerCase());
  for (const w of g.decisions) {
    if (got.some((x: string) => x.includes(w))) tp++;
    else fn++;
  }
  for (const w of g.tasks) {
    if (tasksGot.some((x: string) => x.includes(w))) tp++;
    else fn++;
  }
  for (const w of g.not_decisions ?? []) if (got.some((x: string) => x.includes(w))) fp++;
  rej += rejected.length;
  console.log(g.date, { decisions: got, tasks: tasksGot });
}
console.log(
  `precision ${(tp / (tp + fp || 1)).toFixed(2)}  recall ${(tp / (tp + fn || 1)).toFixed(2)}  ${((Date.now() - t0) / 1000).toFixed(0)}s  ungrounded items rejected: ${rej}`,
);
