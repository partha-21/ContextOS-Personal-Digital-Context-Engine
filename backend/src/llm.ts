const U = process.env.OLLAMA_URL || "http://localhost:11434";
const err = (status: number, message: string) => Object.assign(new Error(message), { status });
const need = (v: string | undefined, name: string) => {
  if (!v) throw err(500, `${name} is not set in backend/.env`);
  return v;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function post(path: string, body: object, ms: number): Promise<any> {
  let last = err(503, "The local language model is not reachable or timed out. Is Ollama running?");
  for (let attempt = 0; attempt < 3; attempt++) {
    // retry connection failures and 502/503/504; never retry a timeout (it already ran for minutes)
    let r: Response;
    try {
      r = await fetch(U + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(ms),
      });
    } catch (e: any) {
      last = err(503, "The local language model is not reachable or timed out. Is Ollama running?");
      if (e?.name === "TimeoutError") throw last;
      await sleep(2000 * (attempt + 1));
      continue;
    }
    if (r.ok) return r.json();
    last = err(502, `Ollama error ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
    if (![502, 503, 504].includes(r.status)) throw last;
    await sleep(2000 * (attempt + 1));
  }
  throw last;
}
export async function generate(prompt: string, schema: object): Promise<any> {
  const j = await post(
    "/api/generate",
    {
      model: need(process.env.LLM_MODEL, "LLM_MODEL"),
      prompt,
      stream: false,
      think: false,
      format: schema,
      options: { temperature: 0, num_ctx: 4096 },
      keep_alive: "10m",
    },
    600_000,
  );
  try {
    return JSON.parse(j.response);
  } catch {
    throw err(502, "The model returned invalid JSON for this passage.");
  }
}
export async function embed(text: string): Promise<number[]> {
  const j = await post(
    "/api/embeddings",
    { model: need(process.env.EMBED_MODEL, "EMBED_MODEL"), prompt: text },
    120_000,
  );
  if (!Array.isArray(j.embedding))
    throw err(502, "Embedding model returned no vector. Is it pulled?");
  return j.embedding;
}
export async function answer(prompt: string): Promise<string> {
  const j = await post(
    "/api/generate",
    {
      model: need(process.env.LLM_MODEL, "LLM_MODEL"),
      prompt,
      stream: false,
      think: false,
      options: { temperature: 0.1, num_ctx: 8192 },
    },
    600_000,
  );
  return String(j.response ?? "");
}
