import * as chrono from "chrono-node";
import { generate } from "./llm.js";

const schema = { type: "object", required: ["decisions", "tasks"], properties: {
  decisions: { type: "array", items: { type: "object", required: ["subject", "value", "modality", "evidence_quote"],
    properties: { subject: { type: "string" }, value: { type: "string" }, reason: { type: "string" },
      modality: { enum: ["committed", "proposed", "hypothetical"] }, evidence_quote: { type: "string" } } } },
  tasks: { type: "array", items: { type: "object", required: ["description", "modality", "evidence_quote"],
    properties: { description: { type: "string" }, deadline_phrase: { type: "string" },
      modality: { enum: ["committed", "proposed", "hypothetical"] }, evidence_quote: { type: "string" } } } } } };

const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, " ").trim();

export function chunk(text: string, size = 1800): string[] {
  const pieces: string[] = [];
  for (const p of text.split(/\n{2,}/)) {
    if (p.length <= size) { if (p.trim()) pieces.push(p); continue; }
    let cur = "";
    for (const sent of p.split(/(?<=[.!?])\s+/)) for (let i = 0; i < sent.length; i += size) {
      const part = sent.slice(i, i + size);
      if (cur && (cur + " " + part).length > size) { pieces.push(cur); cur = ""; }
      cur += (cur ? " " : "") + part; }
    if (cur) pieces.push(cur);
  }
  const out: string[] = []; let cur = "";
  for (const p of pieces) { if (cur && (cur + p).length > size) { out.push(cur); cur = ""; } cur += p + "\n\n"; }
  if (cur.trim()) out.push(cur); return out;
}

export async function extractFrom(chunkText: string, docDate: Date) {
  const prompt = `Extract project decisions and tasks from the text. Rules: "evidence_quote" must be copied VERBATIM from the text. ` +
    `modality: committed = firm decision/commitment; proposed = suggestion; hypothetical = "might/could/if". ` +
    `If a section starts with "[Earlier in this thread, for context]", it is background: extract an item from it only when the reply above it clearly agrees with or confirms it. ` +
    `deadline_phrase is the raw phrase (e.g. "by Friday"), never a computed date. Return empty arrays if none.\n\nTEXT:\n${chunkText}`;
  const raw = await generate(prompt, schema);
  const src = norm(chunkText), rejected: string[] = [];
  const ok = (q: string) => q && src.includes(norm(q)) ? true : (rejected.push(q), false);
  const decisions = (Array.isArray(raw.decisions) ? raw.decisions : []).filter((d: any) => ok(d.evidence_quote));
  const tasks = (Array.isArray(raw.tasks) ? raw.tasks : []).filter((t: any) => t.description?.trim() && ok(t.evidence_quote)).map((t: any) => ({
    ...t, deadline: t.deadline_phrase ? chrono.parseDate(t.deadline_phrase, docDate, { forwardDate: true }) : null }));
  return { decisions, tasks, rejected };
}
