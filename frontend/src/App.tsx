import { useEffect, useState, useCallback, type ReactNode } from "react";
import { io } from "socket.io-client";
type J = any;
const API: string = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, ""); // another origin; trailing slashes trimmed so URLs stay /api/...
const tok = () => localStorage.getItem("t") || "";
async function api(path: string, opts: RequestInit = {}) {
  const h: Record<string, string> = { Authorization: `Bearer ${tok()}` };
  if (opts.body && !(opts.body instanceof FormData)) h["Content-Type"] = "application/json";
  let r: Response;
  try {
    r = await fetch(API + "/api" + path, { ...opts, headers: h });
  } catch {
    return fail(path, "Cannot reach the server. Is the backend running?");
  }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && tok() && !path.startsWith("/auth")) {
    localStorage.removeItem("t");
    location.reload();
  }
  if (!r.ok) {
    const msg =
      j.error ||
      (r.status >= 500
        ? "Backend service unavailable. Check that the API and database are running."
        : `Request failed (${r.status})`);
    return fail(path, msg);
  }
  return j;
}
class ApiError extends Error {}
const fail = (_path: string, m: string): never => {
  throw new ApiError(m);
};
// Errors a component catches are shown inline; any left uncaught show once in the banner (no duplicates, no console noise).
window.addEventListener("unhandledrejection", (e) => {
  if (e.reason instanceof ApiError) {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent("apierror", { detail: e.reason.message }));
  }
});
/** Shortens by characters (not UTF-16 halves), so wide and accented text never breaks mid-character. */
const truncate = (s: string, n: number) =>
  [...s].length > n ? [...s].slice(0, n - 1).join("") + "…" : s;
const d10 = (v: string | null) => (v ? v.slice(0, 10) : "");

function notifyToast(text: string, kind: "ok" | "err" = "ok") {
  window.dispatchEvent(new CustomEvent("toast", { detail: { text, kind } }));
}

/** Runs a button action: clears the old message, shows errors beside the control, and always resets the busy state. */
async function runAction(
  setMsg: (m: string) => void,
  action: () => Promise<string | void>,
  opts: { setBusy?: (b: boolean) => void; after?: () => void } = {},
) {
  setMsg("");
  opts.setBusy?.(true);
  try {
    const done = await action();
    if (done) {
      setMsg(done);
      notifyToast(done, "ok");
    }
  } catch (e: any) {
    const m = e?.message ?? "Something went wrong";
    setMsg(m);
    notifyToast(m, "err");
  } finally {
    opts.setBusy?.(false);
    opts.after?.();
  }
}

type IconName =
  | "overview"
  | "ask"
  | "docs"
  | "decisions"
  | "tasks"
  | "graph"
  | "automation"
  | "integrations"
  | "logout"
  | "search"
  | "check"
  | "upload"
  | "sun"
  | "moon"
  | "copy"
  | "send"
  | "plus"
  | "bot"
  | "calendar";

function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const p = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "overview":
      return (
        <svg {...p}>
          <rect x="3" y="3" width="7" height="9" rx="1.5" />
          <rect x="14" y="3" width="7" height="5" rx="1.5" />
          <rect x="14" y="12" width="7" height="9" rx="1.5" />
          <rect x="3" y="16" width="7" height="5" rx="1.5" />
        </svg>
      );
    case "ask":
      return (
        <svg {...p}>
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.35-4.35" />
        </svg>
      );
    case "docs":
      return (
        <svg {...p}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
        </svg>
      );
    case "decisions":
      return (
        <svg {...p}>
          <circle cx="6" cy="6" r="3" />
          <circle cx="6" cy="18" r="3" />
          <path d="M6 9v6" />
          <path d="M9 6h7a2 2 0 0 1 2 2v2" />
          <circle cx="18" cy="13" r="3" />
        </svg>
      );
    case "tasks":
      return (
        <svg {...p}>
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      );
    case "graph":
      return (
        <svg {...p}>
          <circle cx="5" cy="12" r="2.5" />
          <circle cx="19" cy="6" r="2.5" />
          <circle cx="19" cy="18" r="2.5" />
          <path d="M7.3 11l9.4-4" />
          <path d="M7.3 13l9.4 4" />
        </svg>
      );
    case "automation":
      return (
        <svg {...p}>
          <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
        </svg>
      );
    case "integrations":
      return (
        <svg {...p}>
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      );
    case "logout":
      return (
        <svg {...p}>
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
      );
    case "search":
      return (
        <svg {...p}>
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </svg>
      );
    case "check":
      return (
        <svg {...p}>
          <polyline points="20 6 9 17 4 12" />
        </svg>
      );
    case "upload":
      return (
        <svg {...p}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
      );
    case "sun":
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      );
    case "moon":
      return (
        <svg {...p}>
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      );
    case "copy":
      return (
        <svg {...p}>
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      );
    case "send":
      return (
        <svg {...p}>
          <line x1="22" y1="2" x2="11" y2="13" />
          <polygon points="22 2 15 22 11 13 2 9 22 2" />
        </svg>
      );
    case "plus":
      return (
        <svg {...p}>
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      );
    case "bot":
      return (
        <svg {...p}>
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "calendar":
      return (
        <svg {...p}>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      );
  }
}

function EmptyState({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon name={icon} size={18} />
      </div>
      <b>{title}</b>
      <p>{body}</p>
    </div>
  );
}

function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div className="card" key={i} style={{ padding: 18 }}>
          <div className="skel" style={{ height: 14, width: "36%", marginBottom: 10 }} />
          <div className="skel" style={{ height: 12, width: "78%" }} />
        </div>
      ))}
    </div>
  );
}

function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path
            d="M17.5 7.5a7 7 0 1 0 0 9"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="17.5" cy="12" r="2.2" fill="#2563eb" />
        </svg>
      </div>
      <div className="brand-text">
        <h1>ContextOS</h1>
        {subtitle && <span>{subtitle}</span>}
      </div>
    </div>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [email, setE] = useState(""),
    [pw, setP] = useState(""),
    [showPw, setShowPw] = useState(false),
    [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const go = async (mode: "login" | "register") => {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api(`/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password: pw }),
      });
      localStorage.setItem("t", r.token);
      onIn();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="landing">
      <div className="spotlight" aria-hidden="true" />
      <header className="landing-nav">
        <Brand subtitle="Context Engine" />
        <nav className="landing-pill" aria-label="Landing">
          <a href="#capabilities">Capabilities</a>
          <a href="#architecture">Architecture</a>
          <a href="#auth">Sign In</a>
        </nav>
        <button
          type="button"
          className="btn-mono"
          onClick={() => document.getElementById("auth-email")?.focus()}
        >
          Try Now
        </button>
      </header>
      <div className="landing-main">
        <section className="landing-hero">
          <div>
            <span className="landing-badge">
              <Icon name="check" size={12} /> Local-First Decision & Commitment Engine
            </span>
            <h2 className="landing-title">
              Every Decision &amp; Commitment, Traced to Its Source.
            </h2>
            <p className="landing-desc">
              Ingest meeting notes, Gmail threads, and GitHub issues into a verifiable memory graph
              with hybrid vector + BM25 retrieval and sentence-level grounding checks.
            </p>
            <div className="landing-ctas">
              <button
                type="button"
                className="btn-mono"
                onClick={() => document.getElementById("auth-email")?.focus()}
              >
                Get Started
              </button>
              <a href="#architecture" className="btn-mono-ghost" style={{ textDecoration: "none" }}>
                Explore Architecture
              </a>
            </div>
          </div>
          <form
            id="auth"
            className="auth-glass"
            onSubmit={(e) => {
              e.preventDefault();
              void go("login");
            }}
          >
            <h3 style={{ marginTop: 0, fontSize: 18 }}>Sign in to workspace</h3>
            <p className="login-sub" style={{ color: "#a1a1aa" }}>
              Use your workspace credentials or create a new account.
            </p>
            <label className="field">
              Email
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setE(e.target.value)}
                required
              />
            </label>
            <label className="field">
              Password
              <div className="pw-wrap">
                <input
                  placeholder="8+ characters"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  value={pw}
                  onChange={(e) => setP(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="pw-toggle"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? "Hide password" : "Show password"}
                >
                  {showPw ? "Hide" : "Show"}
                </button>
              </div>
            </label>
            {err && <div className="alert">{err}</div>}
            <div className="login-actions">
              <button type="submit" className="btn-mono" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </button>
              <button
                type="button"
                className="btn-mono-ghost"
                disabled={busy}
                onClick={() => void go("register")}
              >
                Create account
              </button>
            </div>
          </form>
        </section>

        <section id="capabilities" className="cap-strip">
          {[
            { icon: "ask" as IconName, label: "Hybrid Vector + BM25" },
            { icon: "decisions" as IconName, label: "Decision Timelines" },
            { icon: "tasks" as IconName, label: "Commitment Tracking" },
            { icon: "graph" as IconName, label: "Knowledge Graph" },
            { icon: "integrations" as IconName, label: "Gmail, GitHub & Slack" },
          ].map((c) => (
            <div className="cap-card" key={c.label}>
              <Icon name={c.icon} size={18} />
              <span>{c.label}</span>
            </div>
          ))}
        </section>

        <section id="architecture" className="bento-grid">
          <div className="bento-card">
            <b>Hybrid Retrieval &amp; MMR</b>
            <p>
              Combines PostgreSQL pgvector cosine similarity with Java 25 BM25 lexical scoring,
              recency weighting, and Maximal Marginal Relevance diversity.
            </p>
          </div>
          <div className="bento-card">
            <b>Verbatim Grounding Checks</b>
            <p>
              Every extracted decision and synthesized answer sentence is verified against source
              passages to eliminate hallucinations and bad citations.
            </p>
          </div>
          <div className="bento-card">
            <b>Local-First Privacy</b>
            <p>
              Embeddings and structured extraction run on your local Ollama instance—your notes and
              emails never leave your infrastructure.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

type Health = { db: boolean; ollama: boolean; slack: boolean; ranker: boolean } | null;

function Overview({ onNav, health }: { onNav: (tab: string) => void; health: Health }) {
  const [s, setS] = useState<J>(null),
    [docs, setDocs] = useState<J[]>([]),
    [tasks, setTasks] = useState<J[]>([]),
    [err, setErr] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([api("/stats"), api("/documents"), api("/tasks")])
      .then(([st, d, t]) => {
        if (!active) return;
        setS(st);
        setDocs(d);
        setTasks(t);
      })
      .catch((e: any) => {
        if (active) setErr(e?.message ?? "Failed to load overview.");
      });
    return () => {
      active = false;
    };
  }, []);
  if (err) return <div className="alert">{err}</div>;
  if (!s) return <LoadingSkeleton rows={3} />;
  const doneDocs = docs.filter((d) => d.status === "done").length;
  const failedDocs = docs.filter((d) => d.status === "failed").length;
  const successRate = docs.length ? Math.round((doneDocs / docs.length) * 100) : 100;
  const recentTrace = docs.slice(0, 5);
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Overview</h2>
          <p className="sub">Live pipeline telemetry, indexing throughput, and memory snapshot.</p>
        </div>
        <button className="btn accent" onClick={() => onNav("Ask")}>
          <Icon name="ask" size={14} /> Ask workspace
        </button>
      </div>
      <div className="ov-layout">
        <div>
          <div className="ov-hero">
            <span className={`ov-badge ${health?.db ? "" : "bad"}`}>
              {health?.db ? "LIVE · INDEXING ENGINE" : "OFFLINE · CHECK DB"}
            </span>
            <div className="ov-hero-metrics">
              <div>
                <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 2 }}>
                  ContextOS Extraction Pipeline
                </div>
                <span style={{ fontSize: 12.5, color: "var(--mute)" }}>
                  pgvector embeddings · structured decision &amp; task extraction
                </span>
              </div>
              <div style={{ display: "flex", gap: 28 }}>
                <div>
                  <div className="ov-big">{successRate}%</div>
                  <small style={{ color: "var(--mute)" }}>Index success</small>
                </div>
                <div>
                  <div className="ov-big" style={{ color: "var(--ink)" }}>
                    {s.docs}
                  </div>
                  <small style={{ color: "var(--mute)" }}>Documents</small>
                </div>
              </div>
            </div>
          </div>

          <div className="ov-sub-cards">
            <button className="stat-card" onClick={() => onNav("Decisions")}>
              <div className="stat-top">
                <span>CURRENT DECISIONS</span>
                <span className="tag current">active</span>
              </div>
              <b>{s.decisions}</b>
              <small style={{ color: "var(--mute)" }}>Tracked across timelines</small>
            </button>
            <button className="stat-card" onClick={() => onNav("Tasks")}>
              <div className="stat-top">
                <span>OPEN COMMITMENTS</span>
                <span className="tag suggested">{s.review} review</span>
              </div>
              <b>{s.pending}</b>
              <small style={{ color: "var(--mute)" }}>Pending &amp; suggested tasks</small>
            </button>
          </div>

          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "14px 18px", borderBottom: "1px solid var(--line)" }}>
              <b style={{ fontSize: 14 }}>Services Health Status</b>
            </div>
            <table className="ov-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Status</th>
                  <th>Role</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <b>PostgreSQL + pgvector</b>
                  </td>
                  <td>
                    <span
                      className={`tag ${health?.db ? "done" : "failed"}`}
                      style={{ marginLeft: 0 }}
                    >
                      {health?.db ? "connected" : "unreachable"}
                    </span>
                  </td>
                  <td style={{ color: "var(--mute)" }}>Vector &amp; relational store</td>
                  <td>
                    <button className="btn ghost sm" onClick={() => onNav("Documents")}>
                      Library
                    </button>
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>Local LLM (Ollama)</b>
                  </td>
                  <td>
                    <span
                      className={`tag ${health?.ollama ? "done" : "processing"}`}
                      style={{ marginLeft: 0 }}
                    >
                      {health?.ollama ? "ready" : "offline"}
                    </span>
                  </td>
                  <td style={{ color: "var(--mute)" }}>Embeddings &amp; extraction</td>
                  <td>
                    <button className="btn ghost sm" onClick={() => onNav("Ask")}>
                      Ask
                    </button>
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>Java 25 Ranker</b>
                  </td>
                  <td>
                    <span
                      className={`tag ${health?.ranker ? "done" : "processing"}`}
                      style={{ marginLeft: 0 }}
                    >
                      {health?.ranker ? "active" : "fallback"}
                    </span>
                  </td>
                  <td style={{ color: "var(--mute)" }}>BM25 + MMR + grounding</td>
                  <td>
                    <button className="btn ghost sm" onClick={() => onNav("Graph")}>
                      Graph
                    </button>
                  </td>
                </tr>
                <tr>
                  <td>
                    <b>Slack Alerts</b>
                  </td>
                  <td>
                    <span
                      className={`tag ${health?.slack ? "done" : "processing"}`}
                      style={{ marginLeft: 0 }}
                    >
                      {health?.slack ? "configured" : "not set"}
                    </span>
                  </td>
                  <td style={{ color: "var(--mute)" }}>Overdue &amp; failure alerts</td>
                  <td>
                    <button className="btn ghost sm" onClick={() => onNav("Integrations")}>
                      Connectors
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <aside style={{ display: "grid", gap: 14 }}>
          <div className="card" style={{ marginBottom: 0 }}>
            <div className="toolbar" style={{ marginBottom: 8 }}>
              <b style={{ fontSize: 13.5 }}>Usage</b>
              <span className="mono" style={{ color: "var(--mute)" }}>
                LIVE
              </span>
            </div>
            <svg viewBox="0 0 240 68" width="100%" aria-hidden="true">
              <polyline
                fill="none"
                stroke="#14b8a6"
                strokeWidth="2"
                points="0,54 30,54 30,36 65,36 65,46 100,46 100,20 138,20 138,34 176,34 176,14 210,14 210,28 240,28"
              />
            </svg>
            <div
              className="stats"
              style={{ gridTemplateColumns: "repeat(3, 1fr)", gap: 8, margin: "8px 0 0" }}
            >
              <div>
                <small style={{ color: "var(--mute)", fontSize: 10.5 }}>DOCS</small>
                <b style={{ fontSize: 16, display: "block" }}>{s.docs}</b>
              </div>
              <div>
                <small style={{ color: "var(--mute)", fontSize: 10.5 }}>TASKS</small>
                <b style={{ fontSize: 16, display: "block" }}>{tasks.length}</b>
              </div>
              <div>
                <small style={{ color: "var(--mute)", fontSize: 10.5 }}>ERRORS</small>
                <b
                  style={{
                    fontSize: 16,
                    display: "block",
                    color: failedDocs ? "var(--bad)" : "inherit",
                  }}
                >
                  {failedDocs}
                </b>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 0 }}>
            <b style={{ fontSize: 13.5, display: "block", marginBottom: 12 }}>Ingestion Trace</b>
            {recentTrace.length === 0 ? (
              <p className="empty">No recent documents.</p>
            ) : (
              <div className="trace-list">
                {recentTrace.map((d) => (
                  <div className="trace-item" key={d.id}>
                    <span className="trace-time">{d10(d.doc_date).slice(5)}</span>
                    <div className="trace-pill">
                      <span style={{ fontWeight: 500 }}>{truncate(d.title, 26)}</span>
                      <span className={`tag ${d.status}`} style={{ marginLeft: 6 }}>
                        {d.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ marginBottom: 0 }}>
            <b style={{ fontSize: 13.5, display: "block", marginBottom: 6 }}>Memory Snapshot</b>
            <p className="sub" style={{ marginBottom: 10 }}>
              {s.decisions} active decisions and {s.pending} pending tasks indexed from {s.docs}{" "}
              documents.
            </p>
            <button className="btn ghost sm" onClick={() => onNav("Calendar")}>
              Open Calendar
            </button>
          </div>
        </aside>
      </div>
    </>
  );
}

function Documents() {
  const [docs, setDocs] = useState<J[]>([]),
    [title, setT] = useState(""),
    [body, setB] = useState(""),
    [date, setD] = useState(""),
    [filter, setFilter] = useState("all"),
    [search, setSearch] = useState(""),
    [dragOver, setDragOver] = useState(false),
    [uploadState, setUploadState] = useState<
      | { phase: "idle" }
      | { phase: "uploading"; pct: number; name: string }
      | { phase: "success"; name: string }
      | { phase: "error"; message: string }
    >({ phase: "idle" }),
    [msg, setM] = useState(""),
    [sending, setSending] = useState(false);
  const load = useCallback(
    () =>
      api("/documents")
        .then(setDocs)
        .catch((e: any) => setM(e?.message ?? "Could not load documents.")),
    [],
  );
  const hasActive = docs.some((d) => d.status === "queued" || d.status === "processing");
  useEffect(() => {
    load();
    const s = io(API || undefined, { auth: { token: tok() } });
    s.on("doc", load);
    s.on("connect_error", () => {});
    return () => {
      s.close();
    };
  }, [load]);
  useEffect(() => {
    if (!hasActive) return;
    const poll = setInterval(load, 15000);
    return () => clearInterval(poll);
  }, [hasActive, load]);
  const report = (r: J) => {
    const text = r.duplicate
      ? "This content is already in your library."
      : "Added. Processing runs in the background.";
    setM(text);
    notifyToast(text, "ok");
    load();
  };
  const file = async (f?: File) => {
    if (!f || sending) return;
    if (f.size > 10 * 1024 * 1024) {
      setUploadState({ phase: "error", message: "Your file surpasses the size limit of 10 MB." });
      return;
    }
    setSending(true);
    setM("");
    setUploadState({ phase: "uploading", pct: 35, name: f.name });
    const fd = new FormData();
    fd.append("file", f);
    if (date) fd.append("docDate", date);
    try {
      setUploadState({ phase: "uploading", pct: 70, name: f.name });
      const res = await api("/documents/upload", { method: "POST", body: fd });
      setUploadState({ phase: "success", name: f.name });
      report(res);
    } catch (e: any) {
      setUploadState({ phase: "error", message: e.message });
      setM(e.message);
      notifyToast(e.message, "err");
    } finally {
      setSending(false);
    }
  };
  const note = async () => {
    if (sending) return;
    if (!title.trim() || body.trim().length < 10) {
      setM("Provide a title and at least 10 characters of content.");
      return;
    }
    setSending(true);
    setM("");
    try {
      report(
        await api("/documents/note", {
          method: "POST",
          body: JSON.stringify({ title: title.trim(), content: body, docDate: date || undefined }),
        }),
      );
      setT("");
      setB("");
    } catch (e: any) {
      setM(e.message);
      notifyToast(e.message, "err");
    } finally {
      setSending(false);
    }
  };
  const q = search.trim().toLowerCase();
  const visible = docs.filter((d) => {
    if (filter === "active" && d.status !== "queued" && d.status !== "processing") return false;
    if (filter !== "all" && filter !== "active" && d.status !== filter) return false;
    return (
      !q ||
      String(d.title || "")
        .toLowerCase()
        .includes(q)
    );
  });
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Documents</h2>
          <p className="sub">Upload files or add meeting notes to index decisions and tasks.</p>
        </div>
      </div>
      <div className="grid-2" style={{ alignItems: "start" }}>
        <div className="up-card" style={{ marginBottom: 16 }}>
          <div className="up-head">
            <b>Upload Document</b>
            <span>Select and upload documents to extract decisions, tasks, and embeddings.</span>
          </div>
          <div
            className={`up-stage ${dragOver ? "over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void file(e.dataTransfer.files?.[0]);
            }}
          >
            {uploadState.phase === "idle" && (
              <>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,.md"
                  disabled={sending}
                  onChange={(e) => {
                    void file(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <div className="up-circle">
                  <Icon name="upload" size={18} />
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Choose a File</div>
                <div style={{ fontSize: 12, color: "var(--mute)", margin: "3px 0 14px" }}>
                  PDF, DOCX, TXT, MD up to 10 MB
                </div>
                <span className="btn sm" style={{ pointerEvents: "none" }}>
                  Choose a Document
                </span>
              </>
            )}
            {uploadState.phase === "uploading" && (
              <>
                <div className="up-spinner" />
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Uploading</div>
                <div style={{ fontSize: 12, color: "var(--mute)" }}>
                  Extracting text from {truncate(uploadState.name, 28)}…
                </div>
                <div className="up-bar">
                  <div className="up-bar-fill" style={{ width: `${uploadState.pct}%` }} />
                </div>
                <small className="mono" style={{ color: "var(--mute)" }}>
                  {uploadState.pct}%
                </small>
              </>
            )}
            {uploadState.phase === "success" && (
              <>
                <div
                  className="up-circle"
                  style={{ color: "var(--ok)", borderColor: "var(--ok-line)" }}
                >
                  <Icon name="check" size={18} />
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Success!</div>
                <div style={{ fontSize: 12, color: "var(--mute)" }}>
                  {truncate(uploadState.name, 32)} queued for indexing.
                </div>
                <div className="up-bar">
                  <div className="up-bar-fill" style={{ width: "100%" }} />
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  style={{ marginTop: 8 }}
                  onClick={() => setUploadState({ phase: "idle" })}
                >
                  Upload Another
                </button>
              </>
            )}
            {uploadState.phase === "error" && (
              <>
                <div
                  className="up-circle"
                  style={{ color: "var(--bad)", borderColor: "var(--bad-line)" }}
                >
                  ×
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>Uh oh.</div>
                <div style={{ fontSize: 12, color: "var(--mute)", margin: "4px 0 12px" }}>
                  {uploadState.message}
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setUploadState({ phase: "idle" })}
                >
                  Choose Another Document
                </button>
              </>
            )}
          </div>
          <div style={{ padding: "0 16px 16px" }}>
            <label className="field" style={{ marginBottom: 0 }}>
              Document date
              <input type="date" value={date} onChange={(e) => setD(e.target.value)} />
            </label>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Write a Note</h3>
          <label className="field">
            Note title
            <input
              placeholder="e.g. Architecture sync — Postgres migration"
              value={title}
              onChange={(e) => setT(e.target.value)}
            />
          </label>
          <label className="field">
            <div className="field-head">
              <span>Note content</span>
              <span className="char-count">{body.trim().length} / 10+ chars</span>
            </div>
            <textarea
              rows={6}
              placeholder="Paste meeting notes or write a note…"
              value={body}
              onChange={(e) => setB(e.target.value)}
            />
          </label>
          <div className="row" style={{ marginBottom: 0 }}>
            <button className="btn accent" disabled={sending} onClick={() => void note()}>
              {sending ? "Saving…" : "Save note"}
            </button>
            {msg && <span className="notice">{msg}</span>}
          </div>
        </div>
      </div>
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {[
            ["all", `All (${docs.length})`],
            ["done", "Done"],
            ["active", "Processing"],
            ["failed", "Failed"],
          ].map(([k, label]) => (
            <button
              key={k}
              className={`tab-btn ${filter === k ? "on" : ""}`}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="search-box">
          <Icon name="search" size={14} />
          <input
            placeholder="Filter by title…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      {visible.length === 0 ? (
        <EmptyState
          icon="docs"
          title={docs.length === 0 ? "No documents yet" : "No matching documents"}
          body={
            docs.length === 0
              ? "Upload a PDF/DOCX/Markdown file or save meeting notes above to start building your memory."
              : "Try clearing the search filter or switching tabs."
          }
        />
      ) : (
        <div className="list-card">
          {visible.map((d) => (
            <div className="item doc-row" key={d.id}>
              <div className="doc-main">
                <b>{d.title}</b>
                <span className={`tag ${d.status}`}>{d.status}</span>
                <br />
                <small>
                  {d10(d.doc_date)}
                  {d.error && <span className="err"> · {d.error}</span>}
                </small>
              </div>
              <div className="doc-actions">
                {d.status === "failed" && (
                  <button
                    className="btn sm"
                    onClick={() =>
                      api(`/documents/${d.id}/retry`, { method: "POST" })
                        .then(() => {
                          notifyToast("Document re-queued.");
                          load();
                        })
                        .catch((e: any) => setM(e.message))
                    }
                  >
                    Retry
                  </button>
                )}
                <button
                  className="btn ghost sm"
                  onClick={() =>
                    api(`/documents/${d.id}`, { method: "DELETE" })
                      .then(() => {
                        notifyToast("Document deleted.");
                        load();
                      })
                      .catch((e: any) => setM(e.message))
                  }
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Decisions() {
  const [ds, setDs] = useState<J[] | null>(null),
    [filter, setFilter] = useState("all"),
    [search, setSearch] = useState(""),
    [err, setErr] = useState("");
  const load = useCallback(() => {
    api("/decisions")
      .then(setDs)
      .catch((e: any) => setErr(e?.message ?? "Failed to load decisions."));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  if (err) return <div className="alert">{err}</div>;
  if (!ds) return <LoadingSkeleton rows={3} />;
  const q = search.trim().toLowerCase();
  const filtered = ds.filter((d) => {
    if (filter === "current" && d.status !== "current") return false;
    if (filter === "superseded" && d.status !== "superseded") return false;
    if (filter === "unconfirmed" && d.confirmed) return false;
    return !q || `${d.subject} ${d.value} ${d.reason || ""}`.toLowerCase().includes(q);
  });
  const groups: Record<string, J[]> = {};
  filtered.forEach((d) => (groups[d.subject.toLowerCase()] ||= []).push(d));
  const unconfirmedCount = ds.filter((d) => !d.confirmed).length;
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Decisions</h2>
          <p className="sub">Chronological timeline of committed project decisions.</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="tabs">
          {[
            ["all", `All (${ds.length})`],
            ["current", "Current"],
            ["superseded", "Superseded"],
            ["unconfirmed", `Needs review (${unconfirmedCount})`],
          ].map(([k, label]) => (
            <button
              key={k}
              className={`tab-btn ${filter === k ? "on" : ""}`}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="search-box">
          <Icon name="search" size={14} />
          <input
            placeholder="Search subject or value…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      {Object.values(groups).length === 0 ? (
        <EmptyState
          icon="decisions"
          title={ds.length === 0 ? "No decisions recorded yet" : "No matching decisions"}
          body={
            ds.length === 0
              ? "Firm commitments extracted from documents and threads will appear here as timelines."
              : "Try adjusting your search or filter."
          }
        />
      ) : (
        Object.values(groups).map((g) => (
          <div className="card" key={g[0].id}>
            <b>{g[0].subject}</b>
            <div className="tl">
              {g.map((d) => (
                <div key={d.id} className={`item ${d.valid_to ? "old" : "cur"}`}>
                  <span className="mono">{d10(d.valid_from)}</span> · {d.value}
                  <span className={`tag ${d.status}`}>{d.status}</span>
                  {!d.confirmed && (
                    <button
                      className="btn ghost sm"
                      style={{ marginLeft: 8 }}
                      onClick={() =>
                        api(`/decisions/${d.id}/confirm`, { method: "POST" })
                          .then(() => {
                            notifyToast("Decision confirmed.");
                            load();
                          })
                          .catch((e: any) => setErr(e.message))
                      }
                    >
                      Confirm
                    </button>
                  )}
                  {d.reason && (
                    <div>
                      <small>Why: {d.reason}</small>
                    </div>
                  )}
                  <blockquote>
                    “{d.evidence_quote}” <small>{d.source}</small>
                  </blockquote>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </>
  );
}

function Tasks() {
  const [ts, setTs] = useState<J[] | null>(null),
    [filter, setFilter] = useState("active"),
    [search, setSearch] = useState(""),
    [err, setErr] = useState("");
  const load = useCallback(() => {
    api("/tasks")
      .then(setTs)
      .catch((e: any) => setErr(e?.message ?? "Failed to load tasks."));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  if (err) return <div className="alert">{err}</div>;
  if (!ts) return <LoadingSkeleton rows={3} />;
  const set = (id: number, status: string) =>
    api(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ status }) })
      .then(() => {
        notifyToast(`Task marked ${status}.`);
        load();
      })
      .catch((e: any) => setErr(e.message));
  const q = search.trim().toLowerCase();
  const matches = (t: J) =>
    !q ||
    String(t.description || "")
      .toLowerCase()
      .includes(q);
  const sect = (title: string, f: (t: J) => boolean) => {
    const l = ts.filter((t) => f(t) && matches(t));
    return l.length ? (
      <>
        <h3>{title}</h3>
        <div className="list-card">
          {l.map((t) => (
            <div className="item" key={t.id}>
              <div>
                {t.description}
                <span className={`tag ${t.status}`}>{t.status}</span>
              </div>
              <small>
                {t.deadline ? `Due ${d10(t.deadline)} (“${t.deadline_phrase}”)` : "No deadline"} ·{" "}
                {t.source}
              </small>
              <blockquote>“{t.evidence_quote}”</blockquote>
              <div className="row" style={{ marginTop: 10, marginBottom: 0 }}>
                {t.status === "suggested" && (
                  <button className="btn sm" onClick={() => set(t.id, "pending")}>
                    Make it a task
                  </button>
                )}
                {t.status === "pending" && (
                  <button className="btn sm" onClick={() => set(t.id, "done")}>
                    Mark done
                  </button>
                )}
                {t.status === "dismissed" && (
                  <button className="btn ghost sm" onClick={() => set(t.id, "pending")}>
                    Restore
                  </button>
                )}
                {t.status !== "dismissed" && (
                  <button className="btn ghost sm" onClick={() => set(t.id, "dismissed")}>
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </>
    ) : null;
  };
  const suggestedN = ts.filter((t) => t.status === "suggested").length;
  const pendingN = ts.filter((t) => t.status === "pending").length;
  const doneN = ts.filter((t) => t.status === "done").length;
  const dismissedN = ts.filter((t) => t.status === "dismissed").length;
  const visibleAny = ts.some((t) => {
    if (!matches(t)) return false;
    if (filter === "active") return t.status !== "dismissed";
    return t.status === filter;
  });
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Tasks</h2>
          <p className="sub">Commitments and suggested follow-ups extracted from your sources.</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="tabs">
          {[
            ["active", `Active (${suggestedN + pendingN})`],
            ["suggested", `Suggestions (${suggestedN})`],
            ["pending", `Pending (${pendingN})`],
            ["done", `Done (${doneN})`],
            ["dismissed", `Dismissed (${dismissedN})`],
          ].map(([k, label]) => (
            <button
              key={k}
              className={`tab-btn ${filter === k ? "on" : ""}`}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="search-box">
          <Icon name="search" size={14} />
          <input
            placeholder="Filter tasks…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      {!visibleAny ? (
        <EmptyState
          icon="tasks"
          title={ts.length === 0 ? "No tasks found yet" : "No matching tasks"}
          body={
            ts.length === 0
              ? "Action items and commitments extracted from your documents will appear here."
              : "Try switching tabs or clearing your search filter."
          }
        />
      ) : (
        <>
          {(filter === "active" || filter === "suggested") &&
            sect("Review inbox: suggestions, not commitments", (t) => t.status === "suggested")}
          {(filter === "active" || filter === "pending") &&
            sect("Pending", (t) => t.status === "pending")}
          {(filter === "active" || filter === "done") && sect("Done", (t) => t.status === "done")}
          {filter === "dismissed" && sect("Dismissed", (t) => t.status === "dismissed")}
        </>
      )}
    </>
  );
}

function Ask({ onNav }: { onNav: (tab: string) => void }) {
  const [q, setQ] = useState(""),
    [histSearch, setHistSearch] = useState(""),
    [thread, setThread] = useState<{ question: string; res: J }[]>([]),
    [history, setHistory] = useState<{ q: string; at: string; preview?: string }[]>(() => {
      try {
        const raw = JSON.parse(localStorage.getItem("ask_hist_v2") || "[]");
        return Array.isArray(raw) ? raw : [];
      } catch {
        return [];
      }
    }),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  const runQuery = async (text: string) => {
    if (busy) return;
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setErr("Enter at least 3 characters.");
      return;
    }
    setBusy(true);
    setErr("");
    setQ("");
    try {
      const res = await api("/search", {
        method: "POST",
        body: JSON.stringify({ question: trimmed }),
      });
      setThread((prev) => [...prev, { question: trimmed, res }]);
      const entry = {
        q: trimmed,
        at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        preview: String(res.answer || "").slice(0, 56),
      };
      const next = [entry, ...history.filter((x) => x.q !== trimmed)].slice(0, 12);
      setHistory(next);
      localStorage.setItem("ask_hist_v2", JSON.stringify(next));
    } catch (e: any) {
      setErr(e.message);
      setQ(trimmed);
    } finally {
      setBusy(false);
    }
  };
  const starters = [
    {
      icon: "decisions" as IconName,
      title: "Architecture rationale",
      prompt: "Why did we change the database?",
    },
    {
      icon: "tasks" as IconName,
      title: "Upcoming commitments",
      prompt: "What tasks are due this week?",
    },
    {
      icon: "docs" as IconName,
      title: "Decision summary",
      prompt: "Summarize recent architecture decisions",
    },
  ];
  const copyAns = (text: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => notifyToast("Answer copied to clipboard."))
      .catch(() => {});
  };
  const filteredHist = history.filter(
    (h) => !histSearch.trim() || h.q.toLowerCase().includes(histSearch.trim().toLowerCase()),
  );
  const greeting = (() => {
    const hr = new Date().getHours();
    return hr < 12 ? "Good Morning" : hr < 18 ? "Good Afternoon" : "Good Evening";
  })();
  return (
    <div className="axora-layout">
      <aside className="axora-rail" aria-label="Chat history">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <b style={{ fontSize: 13.5 }}>AI Assistant</b>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              setThread([]);
              setErr("");
            }}
          >
            New chat
          </button>
        </div>
        <div className="search-box" style={{ flex: "none", minWidth: 0 }}>
          <Icon name="search" size={13} />
          <input
            placeholder="Search chats…"
            value={histSearch}
            onChange={(e) => setHistSearch(e.target.value)}
          />
        </div>
        <div className="history-list">
          {filteredHist.length === 0 ? (
            <p className="empty" style={{ textAlign: "center", marginTop: 20 }}>
              No recent chats yet.
            </p>
          ) : (
            filteredHist.map((h, i) => (
              <button
                type="button"
                className="history-item"
                key={i}
                onClick={() => void runQuery(h.q)}
              >
                <b>{truncate(h.q, 32)}</b>
                <span>
                  {h.preview ? truncate(h.preview, 36) : "Re-run query"} · {h.at}
                </span>
              </button>
            ))
          )}
        </div>
      </aside>
      <div className="axora-main">
        <div className="chat-thread">
          {thread.length === 0 ? (
            <div className="chat-hero">
              <div className="axora-orb" aria-hidden="true" />
              <h3>{greeting}. Can I help you with anything?</h3>
              <p>
                Ask ContextOS across your indexed documents, decision timelines, and open tasks.
              </p>
            </div>
          ) : (
            thread.map((turn, idx) => {
              const r = turn.res;
              return (
                <div key={idx} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="chat-msg-user">{turn.question}</div>
                  <div className="ans">
                    <div className="toolbar" style={{ marginBottom: 8 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--mute)" }}>
                        CONTEXTOS
                      </span>
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => copyAns(r.answer)}
                      >
                        <Icon name="copy" size={12} /> Copy
                      </button>
                    </div>
                    {r.answer}
                  </div>
                  {r.grounding && (
                    <div className="card" style={{ marginBottom: 0, padding: "12px 16px" }}>
                      <div className="toolbar" style={{ marginBottom: 4 }}>
                        <span style={{ fontWeight: 600, fontSize: 12.5 }}>
                          Grounding verification
                        </span>
                        <span
                          className={`tag ${r.grounding.score >= 0.8 ? "done" : r.grounding.score >= 0.5 ? "processing" : "failed"}`}
                        >
                          {r.grounding.abstained
                            ? "Abstained (insufficient evidence)"
                            : `${Math.round(r.grounding.score * 100)}% supported`}
                        </span>
                      </div>
                      {!r.grounding.abstained && (
                        <div className="meter">
                          <div
                            style={{
                              width: `${Math.round(r.grounding.score * 100)}%`,
                              background:
                                r.grounding.score >= 0.8
                                  ? "var(--ok)"
                                  : r.grounding.score >= 0.5
                                    ? "var(--warn)"
                                    : "var(--bad)",
                            }}
                          />
                        </div>
                      )}
                      {r.grounding.unsupported.length > 0 && (
                        <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--mute)" }}>
                          Unverified claims: {r.grounding.unsupported.join(" | ")}
                        </p>
                      )}
                      {r.grounding.badCitations.length > 0 && (
                        <p className="err" style={{ margin: "6px 0 0", fontSize: 12 }}>
                          Invalid citations: {r.grounding.badCitations.join(", ")}
                        </p>
                      )}
                    </div>
                  )}
                  {Array.isArray(r.decisions) && r.decisions.length > 0 && (
                    <div className="list-card">
                      {r.decisions.map((d: J, dIdx: number) => (
                        <div className="item" key={dIdx} style={{ padding: "10px 14px" }}>
                          <b>{d.subject}:</b> {d.value}
                          <span className={`tag ${d.status}`}>{d.status}</span>
                          <br />
                          <small>
                            {d10(d.valid_from)}
                            {d.valid_to ? ` → ${d10(d.valid_to)}` : " → current"} · {d.title}
                          </small>
                        </div>
                      ))}
                    </div>
                  )}
                  {Array.isArray(r.sources) && r.sources.length > 0 && (
                    <div className="list-card">
                      {r.sources.map((s: J) => (
                        <div className="item" key={s.n} style={{ padding: "10px 14px" }}>
                          <b>
                            [{s.n}] {s.title}
                          </b>
                          <blockquote>{s.snippet}…</blockquote>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
          {busy && <LoadingSkeleton rows={1} />}
          {err && <div className="alert">{err}</div>}
        </div>
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void runQuery(q);
          }}
        >
          <input
            placeholder="Message AI Chat…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <div className="composer-bar">
            <div className="composer-pills">
              <button type="button" className="composer-pill" onClick={() => onNav("Documents")}>
                <Icon name="upload" size={12} /> Attach doc
              </button>
              <button type="button" className="composer-pill" onClick={() => onNav("Decisions")}>
                <Icon name="decisions" size={12} /> Decisions
              </button>
              <button type="button" className="composer-pill" onClick={() => onNav("Tasks")}>
                <Icon name="tasks" size={12} /> Tasks
              </button>
            </div>
            <button
              type="submit"
              className="send-circle"
              disabled={busy}
              aria-label="Send question"
            >
              <Icon name="send" size={14} />
            </button>
          </div>
        </form>
        {thread.length === 0 && (
          <div className="starter-grid" style={{ marginTop: 14 }}>
            {starters.map((s) => (
              <button
                type="button"
                className="starter-card"
                key={s.prompt}
                onClick={() => void runQuery(s.prompt)}
              >
                <div className="starter-card-icon">
                  <Icon name={s.icon} size={15} />
                </div>
                <b>{s.title}</b>
                <span>{s.prompt}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Graph() {
  const [g, setG] = useState<J>(null),
    [msg, setM] = useState(""),
    [err, setErr] = useState(""),
    [syncing, setSyncing] = useState(false);
  useEffect(() => {
    let active = true;
    api("/graph")
      .then((data) => {
        if (active) setG(data);
      })
      .catch((e: any) => {
        if (active) setErr(e?.message ?? "Failed to load graph.");
      });
    return () => {
      active = false;
    };
  }, []);
  if (err) return <div className="alert">{err}</div>;
  if (!g) return <LoadingSkeleton rows={2} />;
  const col = (a: J[], x: number) => a.map((n, i) => [n.key, { x, y: 44 + i * 44, n }] as const);
  const pos: Record<string, J> = Object.fromEntries([
    ...col(g.documents, 10),
    ...col(g.decisions, 360),
    ...col(g.tasks, 710),
  ]);
  const h = Math.max(g.documents.length, g.decisions.length, g.tasks.length) * 44 + 60;
  const sync = () =>
    void runAction(
      setM,
      async () => {
        const r = await api("/graph/sync", { method: "POST" });
        return `Synced ${r.nodes} nodes and ${r.edges} links to Neo4j.`;
      },
      { setBusy: setSyncing },
    );
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Knowledge graph</h2>
          <p className="sub">Trace how documents support decisions and mention tasks.</p>
        </div>
        <div className="mono" style={{ color: "var(--mute)" }}>
          {g.documents.length} docs · {g.decisions.length} decisions · {g.tasks.length} tasks ·{" "}
          {g.edges.length} edges
        </div>
      </div>
      <div className="card">
        {g.documents.length === 0 ? (
          <EmptyState
            icon="graph"
            title="Nothing to connect yet"
            body="Add and index a document to visualize relationships between documents, decisions, and tasks."
          />
        ) : (
          <div className="graph-wrap graph-canvas">
            <svg
              viewBox={`0 0 1000 ${h}`}
              width="100%"
              role="img"
              aria-label="Documents linked to decisions and tasks"
            >
              {[
                ["Documents", 10],
                ["Decisions", 360],
                ["Tasks", 710],
              ].map(([l, x]) => (
                <text
                  key={l}
                  x={x as number}
                  y={16}
                  fontSize="13"
                  fontWeight="600"
                  fill="var(--mute)"
                >
                  {l}
                </text>
              ))}
              {g.edges.map((e: J, i: number) => {
                const a = pos[e.from],
                  b = pos[e.to];
                if (!a || !b) return null;
                const same = a.x === b.x;
                if (same)
                  return (
                    <path
                      key={i}
                      d={`M${a.x + 280} ${a.y} C${a.x + 340} ${a.y} ${a.x + 340} ${b.y} ${b.x + 280} ${b.y}`}
                      fill="none"
                      stroke="var(--warn)"
                      strokeWidth={2}
                    />
                  ); // arcs beside the cards, never behind them
                return (
                  <line
                    key={i}
                    x1={a.x + 280}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="var(--line-strong)"
                  />
                );
              })}
              {Object.values(pos).map((p: J) => {
                const clip = `clip-${String(p.n.key).replace(/[^a-z0-9]/gi, "-")}`;
                return (
                  <g key={p.n.key}>
                    <title>{p.n.label}</title>
                    <clipPath id={clip}>
                      <rect x={p.x + 4} y={p.y - 16} width={272} height={32} />
                    </clipPath>
                    <rect
                      x={p.x}
                      y={p.y - 16}
                      width={280}
                      height={32}
                      rx={6}
                      fill="var(--surface)"
                      stroke="var(--line-strong)"
                    />
                    <text
                      x={p.x + 8}
                      y={p.y + 4}
                      fontSize="12"
                      fill="var(--ink)"
                      clipPath={`url(#${clip})`}
                    >
                      {truncate(p.n.label, 38)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
        <p style={{ margin: "12px 0 12px" }}>
          <small style={{ color: "var(--mute)" }}>
            Amber arcs link a decision to the one it superseded (SUPERSEDES).
          </small>
        </p>
        <div className="row" style={{ marginBottom: 0 }}>
          <button className="btn ghost" disabled={syncing} onClick={sync}>
            {syncing ? "Syncing…" : "Sync to Neo4j"}
          </button>
          {msg && <span className="notice">{msg}</span>}
        </div>
      </div>
    </>
  );
}

function Automation() {
  const [runs, setRuns] = useState<J[] | null>(null),
    [ns, setNs] = useState<J[] | null>(null),
    [err, setErr] = useState("");
  const load = useCallback(() => {
    Promise.all([api("/workflows"), api("/notifications")])
      .then(([w, n]) => {
        setRuns(w);
        setNs(n);
      })
      .catch((e: any) => setErr(e?.message ?? "Failed to load automation data."));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  if (err) return <div className="alert">{err}</div>;
  if (!runs || !ns) return <LoadingSkeleton rows={3} />;
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Automation</h2>
          <p className="sub">Proactive reminders and n8n workflow execution logs.</p>
        </div>
      </div>
      <h3>Notifications</h3>
      {ns.length === 0 ? (
        <EmptyState
          icon="automation"
          title="All caught up"
          body="Overdue tasks and unconfirmed decisions will surface here."
        />
      ) : (
        <div className="list-card">
          {ns.map((n) => (
            <div
              className="item doc-row"
              key={n.id}
              style={{ opacity: n.is_read ? 0.55 : 1, alignItems: "center" }}
            >
              <span>{n.message}</span>
              {!n.is_read && (
                <button
                  className="btn ghost sm"
                  onClick={() =>
                    api(`/notifications/${n.id}/read`, { method: "POST" })
                      .then(load)
                      .catch((e: any) => setErr(e.message))
                  }
                >
                  Dismiss
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <h3>Workflow runs</h3>
      {runs.length === 0 ? (
        <EmptyState
          icon="automation"
          title="No n8n runs yet"
          body="Import the workflows from the n8n folder and upload a document to see execution logs."
        />
      ) : (
        <div className="list-card">
          {runs.map((r) => (
            <div className="item" key={r.id}>
              {r.title || `Document ${r.document_id}`}
              <span className={`tag ${r.status === "success" ? "done" : "failed"}`}>
                {r.status}
              </span>
              <br />
              <small>
                {r.workflow} · run {r.execution_id} · {r.created_at.slice(0, 16).replace("T", " ")}
                {r.error && ` · ${r.error}`}
              </small>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function GitHubBox({
  rows,
  reload,
  setMsg,
}: {
  rows: J[];
  reload: () => void;
  setMsg: (m: string) => void;
}) {
  const gh = rows.find((i) => i.provider === "github");
  const [pat, setPat] = useState(""),
    [repos, setRepos] = useState(""),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!dirty) setRepos(gh ? gh.query : "");
  }, [gh, dirty]);
  const connect = () => {
    if (busy) return;
    void runAction(
      setMsg,
      async () => {
        const r = await api("/integrations/github", {
          method: "POST",
          body: JSON.stringify({ token: pat, repos }),
        });
        setPat("");
        setDirty(false);
        return `GitHub connected as ${r.account}.`;
      },
      { setBusy, after: reload },
    );
  };
  const save = () =>
    void runAction(
      setMsg,
      async () => {
        await api("/integrations/github", { method: "PATCH", body: JSON.stringify({ repos }) });
        setDirty(false);
        return "Repositories saved.";
      },
      { setBusy, after: reload },
    );
  const sync = async () => {
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await api("/integrations/github/sync", { method: "POST" });
      const text = `Imported ${r.added} new and ${r.updated} updated issues and pull requests, skipped ${r.skipped}.${r.errors.length ? " Problems: " + r.errors.join("; ") : ""}`;
      setMsg(text);
      notifyToast(text, "ok");
    } catch (e: any) {
      setMsg(e.message);
      notifyToast(e.message, "err");
    } finally {
      setBusy(false);
      reload();
    }
  };
  const off = () => {
    if (
      !confirm("Disconnect GitHub? Items already imported stay in Documents until you delete them.")
    )
      return;
    void runAction(
      setMsg,
      async () => {
        await api("/integrations/github", { method: "DELETE" });
        setDirty(false);
        return "GitHub disconnected.";
      },
      { setBusy, after: reload },
    );
  };
  const needsToken = !gh || gh.status === "needs_reconnect";
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>GitHub</h3>
      {gh && (
        <p>
          {gh.account}{" "}
          <span className={`tag ${gh.status === "connected" ? "done" : "failed"}`}>
            {gh.status.replace("_", " ")}
          </span>
          <br />
          <small style={{ color: "var(--mute)" }}>
            {gh.last_sync
              ? `Last sync ${gh.last_sync.slice(0, 16).replace("T", " ")}`
              : "Not synced yet"}
            {gh.last_error && <span className="err"> · {gh.last_error}</span>}
          </small>
        </p>
      )}
      {!gh && (
        <p className="sub" style={{ marginBottom: 12 }}>
          Imports issues, pull requests and their discussion from up to 5 repositories, read-only.
          Create a fine-grained token limited to those repositories with read access to Issues and
          Pull requests.
        </p>
      )}
      <label className="field">
        Repositories (owner/name, comma separated)
        <input
          value={repos}
          placeholder="your-name/contextos"
          onChange={(e) => {
            setDirty(true);
            setRepos(e.target.value);
          }}
        />
      </label>
      {needsToken && (
        <label className="field">
          Access token
          <input
            type="password"
            value={pat}
            placeholder="github_pat_…"
            onChange={(e) => setPat(e.target.value)}
          />
        </label>
      )}
      <div className="row" style={{ marginBottom: 0 }}>
        {needsToken ? (
          <button className="btn accent" disabled={busy} onClick={connect}>
            {busy ? "Connecting…" : gh ? "Replace token" : "Connect GitHub"}
          </button>
        ) : (
          <>
            <button className="btn ghost" disabled={busy} onClick={save}>
              Save repositories
            </button>
            <button className="btn accent" disabled={busy} onClick={sync}>
              {busy ? "Syncing…" : "Sync now"}
            </button>
          </>
        )}
        {gh && (
          <button className="btn ghost" disabled={busy} onClick={off}>
            Disconnect
          </button>
        )}
      </div>
    </div>
  );
}

function SlackBox({ setMsg }: { setMsg: (m: string) => void }) {
  const [state, setState] = useState<{ configured: boolean; active: boolean } | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api("/integrations/slack")
      .then(setState)
      .catch(() => setState({ configured: false, active: false }));
  }, []);
  if (state === null) return null;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Slack alerts</h3>
      <p className="sub" style={{ marginBottom: state.active ? 12 : 0 }}>
        {state.active
          ? "Active for this account. Failed processing, overdue tasks and decisions that need confirmation are posted to your Slack channel."
          : state.configured
            ? "Slack is configured, but alerts are limited to one account (SLACK_USER_EMAIL), so none are sent for this account."
            : "Not configured. Set SLACK_WEBHOOK_URL in backend/.env and restart the backend."}
      </p>
      {state.active && (
        <button
          className="btn ghost"
          disabled={busy}
          onClick={() =>
            void runAction(
              setMsg,
              async () => {
                await api("/integrations/slack/test", { method: "POST" });
                return "Test message sent to Slack.";
              },
              { setBusy },
            )
          }
        >
          {busy ? "Sending…" : "Send test message"}
        </button>
      )}
    </div>
  );
}

function Integrations() {
  const [rows, setRows] = useState<J[]>([]),
    [view, setView] = useState<"graph" | "table">("graph"),
    [selected, setSelected] = useState<"gmail" | "github" | "slack" | "whatsapp">("gmail"),
    [q, setQ] = useState(""),
    [dirty, setDirty] = useState(false),
    [msg, setM] = useState(() => {
      let m = "";
      try {
        m = decodeURIComponent(location.hash.split("msg=")[1] || "");
      } catch {
        // malformed link text: ignore it and show no message
      }
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      return m;
    }),
    [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api("/integrations")
      .then((r) => {
        setRows(r);
        const x = r.find((i: J) => i.provider === "gmail");
        if (x && !dirty) setQ(x.query);
      })
      .catch((e: any) => setM(e?.message ?? "Failed to load integrations."));
  }, [dirty]);
  useEffect(() => {
    load();
  }, [load]);
  const g = rows.find((i) => i.provider === "gmail");
  const connect = () => {
    if (busy) return;
    setBusy(true);
    setM("");
    api("/integrations/gmail/auth-url")
      .then((r) => {
        location.href = r.url;
      })
      .catch((e) => {
        setM(e.message);
        setBusy(false);
      });
  };
  const sync = async () => {
    if (busy) return;
    setBusy(true);
    setM("");
    try {
      const r = await api("/integrations/gmail/sync", { method: "POST" });
      const text = `Imported ${r.added} new emails, skipped ${r.skipped}.${r.failed ? ` ${r.failed} could not be read (${r.errors.join("; ")}).` : ""} They are being analyzed now.`;
      setM(text);
      notifyToast(text, "ok");
    } catch (e: any) {
      setM(e.message);
      notifyToast(e.message, "err");
    } finally {
      setBusy(false);
      load();
    }
  };
  const save = () =>
    void runAction(
      setM,
      async () => {
        await api("/integrations/gmail", { method: "PATCH", body: JSON.stringify({ query: q }) });
        setDirty(false);
        return "Search filter saved.";
      },
      { setBusy, after: load },
    );
  const off = () => {
    if (
      !confirm("Disconnect Gmail? Emails already imported stay in Documents until you delete them.")
    )
      return;
    void runAction(
      setM,
      async () => {
        await api("/integrations/gmail", { method: "DELETE" });
        setDirty(false);
        return "Gmail disconnected.";
      },
      { setBusy, after: load },
    );
  };
  const gh = rows.find((i) => i.provider === "github");
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Integrations</h2>
          <p className="sub">Data sources, extraction pipeline, and outbound alert channels.</p>
        </div>
        <div className="tabs">
          <button
            className={`tab-btn ${view === "table" ? "on" : ""}`}
            onClick={() => setView("table")}
          >
            TABLE
          </button>
          <button
            className={`tab-btn ${view === "graph" ? "on" : ""}`}
            onClick={() => setView("graph")}
          >
            GRAPH
          </button>
        </div>
      </div>
      {view === "graph" && (
        <div className="pipe-canvas">
          <div className="pipe-cols">
            <div className="pipe-col">
              <div className="pipe-col-head">Sources</div>
              <button
                type="button"
                className={`pipe-node ${selected === "gmail" ? "selected" : ""}`}
                onClick={() => setSelected("gmail")}
              >
                <div>
                  <b>Gmail</b>
                  <small>{g ? g.status.replace("_", " ") : "not connected"}</small>
                </div>
                <span className={`dot ${g?.status === "connected" ? "up" : "down"}`} />
              </button>
              <button
                type="button"
                className={`pipe-node ${selected === "github" ? "selected" : ""}`}
                onClick={() => setSelected("github")}
              >
                <div>
                  <b>GitHub</b>
                  <small>{gh ? gh.status.replace("_", " ") : "not connected"}</small>
                </div>
                <span className={`dot ${gh?.status === "connected" ? "up" : "down"}`} />
              </button>
              <button
                type="button"
                className={`pipe-node ${selected === "whatsapp" ? "selected" : ""}`}
                onClick={() => setSelected("whatsapp")}
              >
                <div>
                  <b>WhatsApp</b>
                  <small>n8n webhook ready</small>
                </div>
                <span className="dot" />
              </button>
            </div>
            <div className="pipe-col">
              <div className="pipe-col-head">Ingestion</div>
              <div className="pipe-node" style={{ cursor: "default" }}>
                <div>
                  <b>Chunker &amp; Cleaner</b>
                  <small>Quote stripping · deduplication</small>
                </div>
                <span className="dot up" />
              </div>
              <div className="pipe-node" style={{ cursor: "default" }}>
                <div>
                  <b>Ollama LLM</b>
                  <small>Structured JSON extraction</small>
                </div>
                <span className="dot up" />
              </div>
            </div>
            <div className="pipe-col">
              <div className="pipe-col-head">Memory</div>
              <div className="pipe-node" style={{ cursor: "default" }}>
                <div>
                  <b>pgvector Store</b>
                  <small>768-dim HNSW cosine index</small>
                </div>
                <span className="dot up" />
              </div>
              <div className="pipe-node" style={{ cursor: "default" }}>
                <div>
                  <b>Decisions &amp; Tasks</b>
                  <small>Timelines · deadlines</small>
                </div>
                <span className="dot up" />
              </div>
            </div>
            <div className="pipe-col">
              <div className="pipe-col-head">Notifications</div>
              <button
                type="button"
                className={`pipe-node ${selected === "slack" ? "selected" : ""}`}
                onClick={() => setSelected("slack")}
              >
                <div>
                  <b>Slack Alerts</b>
                  <small>Overdue &amp; failure webhook</small>
                </div>
                <span className="dot up" />
              </button>
            </div>
          </div>
        </div>
      )}
      {msg && <div className="card notice">{msg}</div>}
      {(view === "table" || selected === "gmail") && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Gmail</h3>
          {!g ? (
            <>
              <p className="sub" style={{ marginBottom: 12 }}>
                Read-only access. ContextOS imports up to 25 recent emails per sync and analyzes
                them with your local model, so email text is not sent to a cloud AI.
              </p>
              <button className="btn accent" disabled={busy} onClick={connect}>
                {busy ? "Redirecting…" : "Connect Gmail"}
              </button>
            </>
          ) : (
            <>
              <p>
                {g.account}{" "}
                <span className={`tag ${g.status === "connected" ? "done" : "failed"}`}>
                  {g.status.replace("_", " ")}
                </span>
                <br />
                <small style={{ color: "var(--mute)" }}>
                  {g.last_sync
                    ? `Last sync ${g.last_sync.slice(0, 16).replace("T", " ")}`
                    : "Not synced yet"}
                  {g.last_error && <span className="err"> · {g.last_error}</span>}
                </small>
              </p>
              <label className="field">
                Gmail search filter
                <input
                  value={q}
                  onChange={(e) => {
                    setDirty(true);
                    setQ(e.target.value);
                  }}
                />
              </label>
              <div className="row" style={{ marginBottom: 0 }}>
                <button className="btn ghost" disabled={busy} onClick={save}>
                  Save filter
                </button>
                {g.status === "needs_reconnect" ? (
                  <button className="btn accent" disabled={busy} onClick={connect}>
                    Reconnect
                  </button>
                ) : (
                  <button className="btn accent" disabled={busy} onClick={sync}>
                    {busy ? "Syncing…" : "Sync now"}
                  </button>
                )}
                <button className="btn ghost" disabled={busy} onClick={off}>
                  Disconnect
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {(view === "table" || selected === "github") && (
        <GitHubBox rows={rows} reload={load} setMsg={setM} />
      )}
      {(view === "table" || selected === "slack") && <SlackBox setMsg={setM} />}
      {(view === "table" || selected === "whatsapp") && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>WhatsApp (n8n Bridge)</h3>
          <p className="sub" style={{ marginBottom: 0 }}>
            Forward WhatsApp Cloud API messages into{" "}
            <span className="mono">/api/documents/note</span> via your n8n workflow to index chat
            commitments automatically.
          </p>
        </div>
      )}
    </>
  );
}

function Calendar() {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [tasks, setTasks] = useState<J[]>([]);
  const [decisions, setDecisions] = useState<J[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([api("/tasks"), api("/decisions")])
      .then(([t, d]) => {
        if (!active) return;
        setTasks(t);
        setDecisions(d);
      })
      .catch((e: any) => {
        if (active) setErr(e?.message ?? "Failed to load calendar.");
      });
    return () => {
      active = false;
    };
  }, []);
  if (err) return <div className="alert">{err}</div>;
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const start = new Date(year, month, 1 - firstDow);
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { d, key, inMonth: d.getMonth() === month };
  });
  const todayKey = d10(new Date().toISOString());
  const eventsByDay = new Map<string, { label: string; kind: "task" | "dec" | "warn" }[]>();
  for (const t of tasks) {
    if (!t.deadline || t.status === "dismissed") continue;
    const k = d10(t.deadline);
    const arr = eventsByDay.get(k) ?? [];
    arr.push({ label: t.description, kind: t.status === "suggested" ? "warn" : "task" });
    eventsByDay.set(k, arr);
  }
  for (const dec of decisions) {
    const k = d10(dec.valid_from);
    if (!k) continue;
    const arr = eventsByDay.get(k) ?? [];
    arr.push({ label: `${dec.subject}: ${dec.value}`, kind: "dec" });
    eventsByDay.set(k, arr);
  }
  const monthLabel = cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return (
    <>
      <div className="cal-banner">
        <div>
          <h2>{monthLabel}</h2>
          <p>
            Task deadlines and decision milestones plotted chronologically from your workspace
            memory.
          </p>
        </div>
        <div className="row" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              const now = new Date();
              setCursor(new Date(now.getFullYear(), now.getMonth(), 1));
            }}
          >
            Today
          </button>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
          >
            ‹ Prev
          </button>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
          >
            Next ›
          </button>
        </div>
      </div>
      <div className="cal-grid">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div className="cal-dow" key={d}>
            {d}
          </div>
        ))}
        {cells.map((c) => {
          const evs = eventsByDay.get(c.key) ?? [];
          return (
            <div key={c.key} className={`cal-cell ${c.inMonth ? "" : "muted"}`}>
              <span className={`cal-day-num ${c.key === todayKey ? "today" : ""}`}>
                {c.d.getDate()}
              </span>
              {evs.slice(0, 3).map((ev, i) => (
                <div
                  key={i}
                  title={ev.label}
                  className={`cal-ev ${ev.kind === "dec" ? "dec" : ev.kind === "warn" ? "warn" : ""}`}
                >
                  {ev.label}
                </div>
              ))}
              {evs.length > 3 && (
                <small style={{ color: "var(--mute)", fontSize: 10 }}>+{evs.length - 3} more</small>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function ChatDrawer({ onOpenAsk }: { onOpenAsk: () => void }) {
  const [open, setOpen] = useState(false),
    [q, setQ] = useState(""),
    [msgs, setMsgs] = useState<{ q: string; a: string; score?: number }[]>([]),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  const ask = async () => {
    if (busy) return;
    const t = q.trim();
    if (t.length < 3) {
      setErr("Enter at least 3 characters.");
      return;
    }
    setBusy(true);
    setErr("");
    setQ("");
    try {
      const r = await api("/search", { method: "POST", body: JSON.stringify({ question: t }) });
      setMsgs((prev) => [...prev, { q: t, a: r.answer, score: r.grounding?.score }]);
    } catch (e: any) {
      setErr(e.message);
      setQ(t);
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <button type="button" className="bot-fab" onClick={() => setOpen(true)}>
        <Icon name="bot" size={16} />
        <span>Ask ContextOS</span>
      </button>
    );
  }
  return (
    <div className="bot-drawer" role="dialog" aria-label="ContextOS Assistant">
      <div className="bot-head">
        <span
          style={{ fontWeight: 600, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}
        >
          <Icon name="bot" size={15} /> ContextOS Assistant
        </span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              setOpen(false);
              onOpenAsk();
            }}
          >
            Expand
          </button>
          <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
      </div>
      <div className="bot-body">
        {msgs.length === 0 ? (
          <p className="empty" style={{ margin: "auto", textAlign: "center" }}>
            Ask a quick question about your decisions, tasks, or documents.
          </p>
        ) : (
          msgs.map((m, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="chat-msg-user" style={{ maxWidth: "85%", fontSize: 12.5 }}>
                {m.q}
              </div>
              <div className="ans" style={{ padding: "10px 12px", fontSize: 12.5 }}>
                {m.a}
                {typeof m.score === "number" && (
                  <div style={{ marginTop: 6 }}>
                    <span className="tag done" style={{ marginLeft: 0 }}>
                      {Math.round(m.score * 100)}% grounded
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        {busy && <LoadingSkeleton rows={1} />}
        {err && (
          <div className="err" style={{ fontSize: 12 }}>
            {err}
          </div>
        )}
      </div>
      <form
        className="bot-foot"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <input placeholder="Ask a question…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="send-circle" disabled={busy} aria-label="Send">
          <Icon name="send" size={14} />
        </button>
      </form>
    </div>
  );
}

const NAV_GROUPS: { section: string; items: { id: string; icon: IconName; kbd?: string }[] }[] = [
  {
    section: "Workspace",
    items: [
      { id: "Overview", icon: "overview" },
      { id: "Ask", icon: "ask", kbd: "⌘K" },
    ],
  },
  {
    section: "Memory",
    items: [
      { id: "Documents", icon: "docs" },
      { id: "Decisions", icon: "decisions" },
      { id: "Tasks", icon: "tasks" },
      { id: "Calendar", icon: "calendar" },
      { id: "Graph", icon: "graph" },
    ],
  },
  {
    section: "System",
    items: [
      { id: "Automation", icon: "automation" },
      { id: "Integrations", icon: "integrations" },
    ],
  },
];

export default function App() {
  const [banner, setBanner] = useState(""),
    [toasts, setToasts] = useState<{ id: number; text: string; kind: "ok" | "err" }[]>([]),
    [theme, setTheme] = useState<"light" | "dark">(() => {
      const saved = localStorage.getItem("theme");
      if (saved === "light" || saved === "dark") return saved;
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }),
    [health, setHealth] = useState<Health>(null),
    [stats, setStats] = useState<{
      docs?: number;
      decisions?: number;
      pending?: number;
      review?: number;
    } | null>(null),
    [authed, setAuthed] = useState(!!tok()),
    [tab, setTab] = useState(
      location.hash.startsWith("#integrations") ? "Integrations" : "Overview",
    );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);

  useEffect(() => {
    const f = (e: any) => setBanner(e.detail);
    const t = (e: any) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev.slice(-2), { id, text: e.detail.text, kind: e.detail.kind }]);
      setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 4000);
    };
    window.addEventListener("apierror", f);
    window.addEventListener("toast", t);
    return () => {
      window.removeEventListener("apierror", f);
      window.removeEventListener("toast", t);
    };
  }, []);

  useEffect(() => {
    if (!authed) return;
    const check = () => {
      fetch(API + "/api/health")
        .then((r) => r.json())
        .then(setHealth)
        .catch(() => setHealth({ db: false, ollama: false, slack: false, ranker: false }));
    };
    check();
    api("/stats")
      .then(setStats)
      .catch(() => {});
    const id = setInterval(check, 30000);
    return () => clearInterval(id);
  }, [authed, tab]);

  useEffect(() => {
    if (!authed) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setTab("Ask");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [authed]);

  if (!authed) return <Login onIn={() => setAuthed(true)} />;

  const V: Record<string, ReactNode> = {
    Overview: <Overview onNav={setTab} health={health} />,
    Ask: <Ask onNav={setTab} />,
    Documents: <Documents />,
    Decisions: <Decisions />,
    Tasks: <Tasks />,
    Calendar: <Calendar />,
    Graph: <Graph />,
    Automation: <Automation />,
    Integrations: <Integrations />,
  };

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Primary">
        <Brand subtitle="Workspace" />
        <button className="sidebar-cta" onClick={() => setTab("Documents")}>
          <Icon name="plus" size={15} />
          <span>New document</span>
        </button>
        {NAV_GROUPS.map((g) => (
          <div key={g.section}>
            <div className="nav-section">{g.section}</div>
            {g.items.map((it) => (
              <button
                key={it.id}
                className={`nav-btn ${tab === it.id ? "on" : ""}`}
                onClick={() => setTab(it.id)}
              >
                <Icon name={it.icon} size={15} />
                <span>{it.id}</span>
                {it.id === "Tasks" && Number(stats?.review) > 0 && (
                  <span className="nav-badge">{stats?.review}</span>
                )}
                {it.kbd && <span className="nav-kbd">{it.kbd}</span>}
              </button>
            ))}
          </div>
        ))}
        <div className="sp" />
        {stats && (
          <div className="sidebar-quota">
            <span style={{ fontWeight: 600 }}>Index summary</span>
            <div className="sidebar-quota-row">
              <span>Documents</span>
              <b>{stats.docs ?? 0}</b>
            </div>
            <div className="sidebar-quota-row">
              <span>Decisions</span>
              <b>{stats.decisions ?? 0}</b>
            </div>
          </div>
        )}
        <div className="sidebar-foot">
          <button
            className="nav-btn"
            onClick={() => {
              localStorage.removeItem("t");
              setAuthed(false);
            }}
          >
            <Icon name="logout" size={15} />
            <span>Sign out</span>
          </button>
        </div>
      </nav>
      <div className="workspace">
        <header className="topbar">
          <div className="crumbs">
            <span>Workspace</span>
            <span>/</span>
            <b>{tab}</b>
          </div>
          <div className="topbar-right">
            <button className="quick-ask" onClick={() => setTab("Ask")}>
              <Icon name="search" size={13} />
              <span>Ask workspace…</span>
              <span className="nav-kbd">⌘K</span>
            </button>
            {health && (
              <div className="health-bar" title="Live backend pipeline status">
                <span className="health-item">
                  <span className={`dot ${health.db ? "up" : "err"}`} /> DB
                </span>
                <span className="health-item">
                  <span className={`dot ${health.ollama ? "up" : "down"}`} /> LLM
                </span>
                <span className="health-item">
                  <span className={`dot ${health.ranker ? "up" : "down"}`} /> Ranker
                </span>
              </div>
            )}
            <div className="theme-pill" role="group" aria-label="Color theme">
              <button
                type="button"
                className={theme === "dark" ? "on" : ""}
                aria-label="Dark mode"
                onClick={() => setTheme("dark")}
              >
                <Icon name="moon" size={13} />
              </button>
              <button
                type="button"
                className={theme === "light" ? "on" : ""}
                aria-label="Light mode"
                onClick={() => setTheme("light")}
              >
                <Icon name="sun" size={13} />
              </button>
            </div>
          </div>
        </header>
        <main key={tab}>
          {banner && (
            <div className="alert" role="alert">
              <span>{banner}</span>
              <button className="btn ghost sm" onClick={() => setBanner("")}>
                Dismiss
              </button>
            </div>
          )}
          {V[tab]}
        </main>
      </div>
      {tab !== "Ask" && <ChatDrawer onOpenAsk={() => setTab("Ask")} />}
      {toasts.length > 0 && (
        <div className="toast-stack" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind === "err" ? "err" : ""}`}>
              <span>{t.text}</span>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
