const U = process.env.OLLAMA_URL || "http://localhost:11434";
const err = (status: number, message: string) => Object.assign(new Error(message), { status });
async function post(path: string, body: object, ms: number): Promise<any> {
  let r: Response;
  try { r = await fetch(U + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) }); }
  catch { throw err(503, "The local language model is not reachable or timed out. Is Ollama running?"); }
  if (!r.ok) throw err(502, `Ollama error ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
  return r.json();
}
export async function generate(prompt: string, schema: object): Promise<any> {
  const j = await post("/api/generate", { model: process.env.LLM_MODEL, prompt, stream: false, format: schema, options: { temperature: 0, num_ctx: 4096 }, keep_alive: "10m" }, 600_000);
  try { return JSON.parse(j.response); } catch { throw err(502, "The model returned invalid JSON for this passage."); }
}
export async function embed(text: string): Promise<number[]> {
  const j = await post("/api/embeddings", { model: process.env.EMBED_MODEL, prompt: text }, 120_000);
  if (!Array.isArray(j.embedding)) throw err(502, "Embedding model returned no vector. Is it pulled?");
  return j.embedding;
}
export async function answer(prompt: string): Promise<string> {
  const j = await post("/api/generate", { model: process.env.LLM_MODEL, prompt, stream: false, options: { temperature: 0.1, num_ctx: 4096 } }, 600_000);
  return String(j.response ?? "");
}
