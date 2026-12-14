import * as chrono from "chrono-node";
import { generate } from "./llm.js";

const schema = {
  type: "object",
  required: ["decisions", "tasks"],
  properties: {
    decisions: {
      type: "array",
      items: {
        type: "object",
        required: ["subject", "value", "modality", "evidence_quote"],
        properties: {
          subject: { type: "string" },
          value: { type: "string" },
          reason: { type: "string" },
          modality: { enum: ["committed", "proposed", "hypothetical"] },
          evidence_quote: { type: "string" },
        },
      },
    },
    tasks: {
      type: "array",
      items: {
        type: "object",
        required: ["description", "modality", "evidence_quote"],
        properties: {
          description: { type: "string" },
          deadline_phrase: { type: "string" },
          modality: { enum: ["committed", "proposed", "hypothetical"] },
          evidence_quote: { type: "string" },
        },
      },
    },
  },
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const PARAGRAPH_BREAK = "\n\n";

/** Splits one over-long sentence at whitespace; only a single token longer than `size` (e.g. a huge URL) is cut mid-word. */
function splitLong(text: string, size: number): string[] {
  if (text.length <= size) return [text];
  const out: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (word.length > size) {
      if (cur) out.push(cur);
      cur = "";
      for (let i = 0; i < word.length; i += size) out.push(word.slice(i, i + size));
      continue;
    }
    if (cur && cur.length + 1 + word.length > size) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Splits text into chunks that never exceed `size` characters (separators included).
 * Paragraphs stay whole when they fit; long ones split at sentence ends, then at whitespace.
 */
export function chunk(text: string, size = 1800): string[] {
  const pieces: { text: string; sep: string }[] = [];
  for (const para of text.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    const parts =
      p.length <= size ? [p] : p.split(/(?<=[.!?])\s+/).flatMap((s) => splitLong(s, size));
    parts.forEach((part, i) => pieces.push({ text: part, sep: i === 0 ? PARAGRAPH_BREAK : " " }));
  }
  const out: string[] = [];
  let cur = "";
  for (const piece of pieces) {
    if (cur && cur.length + piece.sep.length + piece.text.length > size) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? cur + piece.sep + piece.text : piece.text;
  }
  if (cur) out.push(cur);
  return out;
}

// Evidence rule: a quote must be at least MIN_QUOTE_CHARS long and contain at least MIN_QUOTE_WORDS
// meaningful words (2+ letters, not a stop word or filler), so "a", "ok" or "to be" can never count as evidence.
const MIN_QUOTE_CHARS = 10;
const MIN_QUOTE_WORDS = 2;
const QUOTE_STOP = new Set(
  "a an and are as at be but by can did do does for from had has have how if in is it its me my no not of on or our so than that the their then this to up us was we were what when where which who why will with you your i he she they them there these those been being into also about ok okay yes sure thing things".split(
    " ",
  ),
);
const trimPunctuation = (s: string) =>
  s.replace(/^[\s"'`.,;:!?()[\]-]+|[\s"'`.,;:!?()[\]-]+$/g, "");

export function isMeaningfulQuote(quote: string): boolean {
  const q = trimPunctuation(norm(quote));
  if (q.length < MIN_QUOTE_CHARS) return false;
  const words = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((w) => w.length >= 2 && !QUOTE_STOP.has(w)).length >= MIN_QUOTE_WORDS;
}

export async function extractFrom(chunkText: string, docDate: Date) {
  const prompt =
    `Extract project decisions and tasks from the text. Rules: "evidence_quote" must be copied VERBATIM from the text. ` +
    `modality: committed = firm decision/commitment; proposed = suggestion; hypothetical = "might/could/if". ` +
    `If a section starts with "[Earlier in this thread, for context]", it is background: extract an item from it only when the reply above it clearly agrees with or confirms it. ` +
    `deadline_phrase is the raw phrase (e.g. "by Friday"), never a computed date. Return empty arrays if none.\n\nTEXT:\n${chunkText}`;
  const raw = await generate(prompt, schema);
  const src = norm(chunkText),
    rejected: string[] = [];
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : ""); // models sometimes return numbers, null or objects
  const MOD = new Set(["committed", "proposed", "hypothetical"]);
  const ok = (q: string) => {
    // Exact-copy check, tolerant only of surrounding punctuation, case and spacing.
    if (isMeaningfulQuote(q) && src.includes(trimPunctuation(norm(q)))) return true;
    rejected.push(q);
    return false;
  };
  const list = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter((x: any) => x && typeof x === "object");
  const decisions = list(raw.decisions)
    .map((d: any) => ({
      subject: str(d.subject),
      value: str(d.value),
      reason: str(d.reason),
      modality: MOD.has(d.modality) ? (d.modality as string) : "proposed",
      evidence_quote: str(d.evidence_quote),
    }))
    .filter((d) => d.subject && d.value && ok(d.evidence_quote));
  const tasks = list(raw.tasks)
    .map((t: any) => ({
      description: str(t.description),
      deadline_phrase: str(t.deadline_phrase),
      modality: MOD.has(t.modality) ? (t.modality as string) : "proposed",
      evidence_quote: str(t.evidence_quote),
    }))
    .filter((t) => t.description && ok(t.evidence_quote))
    .map((t) => ({
      ...t,
      deadline: t.deadline_phrase
        ? chrono.parseDate(t.deadline_phrase, docDate, { forwardDate: true })
        : null,
    }));
  return { decisions, tasks, rejected };
}
