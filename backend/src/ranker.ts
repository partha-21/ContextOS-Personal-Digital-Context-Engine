// Client for the optional Java 25 ranker service. Every call degrades to "no result" so the app works without it.
const base = () => process.env.RANKER_URL || "";
let failures = 0,
  pausedUntil = 0;
export const rankerConfigured = () => !!base();

async function call(path: string, body: object, ms = 2000): Promise<any> {
  if (!base() || Date.now() < pausedUntil) return null; // circuit breaker: after 3 failures skip it for 30 s instead of slowing every request
  try {
    const r = await fetch(base() + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ranker-Secret": process.env.WEBHOOK_SECRET || "",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
    if (!r.ok) throw new Error(String(r.status));
    failures = 0;
    return await r.json();
  } catch {
    if (++failures >= 3) {
      failures = 0;
      pausedUntil = Date.now() + 30_000;
      console.warn("ranker unavailable, pausing for 30 s");
    }
    return null;
  }
}

export async function rankerHealthy(): Promise<boolean> {
  if (!base()) return false;
  try {
    return (await fetch(base() + "/health", { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

/** Chunk ids in the order the ranker prefers, or null (use the vector order). */
export async function rerank(
  question: string,
  cands: { id: number; text: string; date?: string }[],
  k = 5,
): Promise<number[] | null> {
  const j = await call("/rerank", { question, candidates: cands, k });
  return j && Array.isArray(j.ranked) ? j.ranked.map((r: any) => Number(r.id)) : null;
}
export type Grounding = {
  score: number;
  abstained: boolean;
  unsupported: string[];
  badCitations: number[];
};
export async function verifyAnswer(answer: string, passages: string[]): Promise<Grounding | null> {
  const j = await call("/verify", { answer, passages });
  return j && typeof j.score === "number" ? j : null;
}
/** Maps each new subject to an existing or earlier equivalent one, or null. */
export async function resolveSubjects(
  subjects: string[],
  known: string[],
): Promise<Record<string, string> | null> {
  const j = await call("/resolve", { subjects, known });
  return j && j.map && typeof j.map === "object" ? j.map : null;
}
