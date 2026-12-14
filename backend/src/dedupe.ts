// Task de-duplication: the same commitment often appears in an email, its replies, a GitHub thread and meeting notes.
const STOP = new Set([
  "the",
  "a",
  "an",
  "to",
  "of",
  "and",
  "for",
  "in",
  "on",
  "by",
  "with",
  "we",
  "i",
  "will",
  "should",
  "please",
  "is",
  "be",
  "it",
  "this",
  "that",
  "our",
  "my",
]);
export const tokens = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w && !STOP.has(w))
      .map((w) => w.replace(/(?<!s)s$/, ""))
      .filter((w) => w.length > 1),
  );

export function similar(a: string, b: string): boolean {
  const A = tokens(a),
    B = tokens(b);
  if (!A.size || !B.size) return false;
  const inter = [...A].filter((x) => B.has(x)).length,
    small = Math.min(A.size, B.size);
  return inter / (A.size + B.size - inter) >= 0.6 || (small >= 2 && inter / small >= 0.9);
}

// Postgres DATE arrives as "YYYY-MM-DD"; chrono gives a local Date. Compare both as local calendar days.
export const ymd = (x: Date | string | null): string | null =>
  x == null
    ? null
    : typeof x === "string"
      ? x.slice(0, 10)
      : `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;

export type TaskRow = {
  id: number;
  description: string;
  deadline: Date | string | null;
  status: string;
};
export type Verdict =
  { action: "insert" } | { action: "skip"; of: number } | { action: "review"; of: number };

// skip   = already known (including done or dismissed ones, so dismissed tasks never come back)
// review = same task but a different deadline: ask the user instead of silently changing or duplicating it
export function classifyTask(
  existing: TaskRow[],
  cand: { description: string; deadline: Date | string | null },
): Verdict {
  const m = existing.find((t) => similar(t.description, cand.description));
  if (!m) return { action: "insert" };
  const a = ymd(m.deadline),
    b = ymd(cand.deadline);
  return a && b && a !== b ? { action: "review", of: m.id } : { action: "skip", of: m.id };
}
