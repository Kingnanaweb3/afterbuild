// Shared helpers for every Afterbuild page: sessions, API calls, small DOM tools.
// Two sessions can live side by side: your own review, and a copy of the sample indie hacker.

const KEYS = { own: "ab_token", sample: "ab_sample_token" };

export const session = {
  get(kind = "own") { try { return localStorage.getItem(KEYS[kind]); } catch { return null; } },
  set(kind, token) { try { localStorage.setItem(KEYS[kind], token); } catch {} },
  clear(kind) { try { localStorage.removeItem(KEYS[kind]); } catch {} },
};

/** Which session a page works with: ?sample in the address means the sample indie hacker. */
export function pageKind() {
  return new URLSearchParams(location.search).has("sample") ? "sample" : "own";
}

export class ApiError extends Error {
  constructor(status, body) {
    const e = body?.error && typeof body.error === "object" ? body.error : null;
    super(e?.message || body?.message || `Request failed (${status})`);
    this.status = status; this.code = e?.code ?? null; this.body = body;
  }
}

export async function api(method, path, { token, body, raw, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { h["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch("/api" + path, { method, headers: h, body: payload });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/** Makes a sample-founder copy if this browser has none (or the old one is gone), and returns its token. */
export async function ensureSample() {
  let t = session.get("sample");
  if (t) {
    try { await api("GET", "/me", { token: t }); return t; } catch (e) { if (e.status !== 401 && e.status !== 404) throw e; }
  }
  const r = await api("POST", "/sample");
  session.set("sample", r.session_token);
  return r.session_token;
}

/** Your own token, or null. Clears a token the server no longer knows. */
export async function ownToken() {
  const t = session.get("own");
  if (!t) return null;
  try { await api("GET", "/me", { token: t }); return t; }
  catch (e) { if (e.status === 401 || e.status === 404) { session.clear("own"); return null; } throw e; }
}

export const STEP_ORDER = ["classify", "cluster", "status", "goals", "metrics", "ideas", "followthrough", "skills",
  "write_1", "write_2", "write_3", "write_opening", "recommend", "finalize"];
export const STEP_LABELS = {
  classify: "Reading your AI chats", cluster: "Grouping work into projects", status: "Working out what shipped",
  goals: "Comparing projects with your goal", metrics: "Counting your period", ideas: "Finding buried ideas",
  followthrough: "Checking AI advice you used", skills: "Separating your skills from your AI's work",
  write_1: "Writing chapter 1", write_2: "Writing chapter 2", write_3: "Writing chapter 3",
  write_opening: "Choosing your theme", recommend: "Writing what to do next", finalize: "Binding the yearbook",
};

/**
 * Runs build steps one request at a time until the review is ready.
 * onStep gets each step's result. Stops on an error and throws it.
 */
export async function runBuild(token, onStep, { maxCalls = 80 } = {}) {
  for (let i = 0; i < maxCalls; i++) {
    const r = await api("POST", "/build/step", { token });
    onStep?.(r);
    if (r.done) return r;
  }
  throw new Error("The build is taking longer than expected. Try again in a moment.");
}

// ---------- DOM ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** Tagged template that escapes every value unless it is wrapped with raw(). */
export function html(strings, ...vals) {
  return strings.reduce((out, s, i) => {
    if (i >= vals.length) return out + s;
    const v = vals[i];
    const part = Array.isArray(v) ? v.map((x) => (x && x.__raw !== undefined ? x.__raw : esc(x))).join("")
      : v && v.__raw !== undefined ? v.__raw : esc(v);
    return out + s + part;
  }, "");
}
export const raw = (s) => ({ __raw: String(s) });

export function toast(msg, ms = 2600) {
  const el = document.createElement("div");
  el.className = "toast in"; el.setAttribute("role", "status"); el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied"); }
  catch { toast("Select the text and copy it"); }
}

export const fmt = (n) => (n === null || n === undefined ? "–" : Number(n).toLocaleString("en-US"));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function day(iso) {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** A friendly sentence for an API error. */
export function errText(e) {
  if (e?.code === "ai_unavailable") return "The AI part is not reachable right now. Your data is safe. Try again in a minute.";
  if (e?.status === 401) return "Your session ended. Start again from the home page.";
  return e?.message || "Something went wrong.";
}

export const LOGO = `<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><defs><radialGradient id="lg" cx="35%" cy="25%" r="85%"><stop offset="0" stop-color="#ffb46b"/><stop offset=".55" stop-color="#e07b24"/><stop offset="1" stop-color="#b85a12"/></radialGradient></defs><rect x="2" y="2" width="28" height="28" rx="9" fill="url(#lg)"/><path d="M9.5 22 16 9.5 22.5 22M12.3 17h7.4" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
