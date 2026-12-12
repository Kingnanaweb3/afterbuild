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

export const LOGO = `<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><defs><radialGradient id="lg" cx="35%" cy="25%" r="85%"><stop offset="0" stop-color="#ffb46b"/><stop offset=".55" stop-color="#e07b24"/><stop offset="1" stop-color="#b85a12"/></radialGradient></defs><path d="M13.25,3.67C12.98,3.83 12.29,4.48 12.12,4.67C11.95,4.85 12.69,3.53 11.62,5.42C10.55,7.31 2.96,20.77 1.91,22.70C0.86,24.63 1.63,23.58 1.60,23.83C1.57,24.08 1.55,24.80 1.60,25.08C1.65,25.35 1.94,26.23 2.04,26.46C2.14,26.69 2.38,27.09 2.54,27.27C2.70,27.45 3.34,28.06 3.54,28.21C3.74,28.36 4.28,28.63 4.48,28.71C4.68,28.79 5.18,28.93 5.42,28.96C5.66,28.99 6.49,28.99 6.80,28.96C7.10,28.93 7.98,28.75 8.30,28.65C8.62,28.54 9.51,28.16 9.86,27.96C10.22,27.75 11.40,26.88 11.68,26.71C11.96,26.53 12.33,26.35 12.56,26.27C12.79,26.18 13.58,25.94 13.87,25.89C14.16,25.84 14.98,25.76 15.31,25.77C15.65,25.77 16.71,25.89 17.06,25.95C17.42,26.02 18.30,26.25 18.69,26.39C19.08,26.54 20.38,27.13 20.76,27.33C21.14,27.53 21.99,28.12 22.32,28.27C22.65,28.42 23.57,28.71 23.89,28.77C24.21,28.84 25.16,28.90 25.39,28.90C25.62,28.90 25.90,28.82 26.08,28.77C26.26,28.72 26.89,28.50 27.08,28.40C27.27,28.30 27.71,28.02 27.90,27.83C28.09,27.65 28.75,26.87 28.90,26.64C29.05,26.41 29.27,25.85 29.34,25.64C29.40,25.44 29.51,24.93 29.52,24.70C29.54,24.48 29.49,23.71 29.46,23.51C29.43,23.32 29.43,23.16 29.27,22.82C29.12,22.49 28.21,20.79 27.96,20.32C27.70,19.85 27.15,18.54 26.83,18.38C26.51,18.22 25.24,18.77 24.89,18.82C24.54,18.86 23.78,18.84 23.51,18.82C23.24,18.80 22.57,18.69 22.32,18.63C22.08,18.57 21.45,18.37 21.20,18.25C20.94,18.14 20.10,17.70 19.88,17.57C19.66,17.43 19.32,17.17 19.13,17.00C18.94,16.83 18.27,16.19 18.07,15.94C17.86,15.69 17.34,14.91 17.19,14.62C17.04,14.34 16.72,13.56 16.63,13.25C16.53,12.93 16.35,11.93 16.31,11.62C16.28,11.31 16.28,10.61 16.31,10.30C16.35,9.99 16.53,8.99 16.63,8.67C16.72,8.36 17.04,7.58 17.19,7.30C17.34,7.01 17.85,6.25 18.07,5.98C18.28,5.72 19.21,5.00 19.26,4.79C19.30,4.58 18.64,4.10 18.50,3.98C18.37,3.85 18.09,3.68 17.94,3.60C17.80,3.52 17.29,3.29 17.13,3.23C16.96,3.17 16.64,3.05 16.38,3.04C16.11,3.03 14.95,3.04 14.62,3.10C14.29,3.17 13.51,3.50 13.25,3.67Z" fill="url(#lg)"/><path d="M23.58,4.73C23.44,4.74 23.56,4.79 23.51,4.79C23.47,4.80 23.18,4.79 23.14,4.79C23.09,4.80 23.11,4.85 23.07,4.86C23.04,4.86 22.86,4.85 22.82,4.86C22.79,4.86 22.81,4.91 22.76,4.92C22.71,4.93 22.41,4.95 22.32,4.98C22.24,5.01 22.00,5.15 21.95,5.17C21.90,5.19 21.93,5.12 21.82,5.17C21.72,5.21 21.05,5.55 20.95,5.61C20.84,5.67 20.85,5.71 20.82,5.73C20.79,5.75 20.67,5.77 20.63,5.79C20.59,5.82 20.47,5.96 20.45,5.98C20.42,6.00 20.42,5.95 20.38,5.98C20.34,6.02 20.11,6.26 20.07,6.30C20.03,6.33 20.08,6.23 20.01,6.30C19.93,6.36 19.45,6.85 19.38,6.92C19.32,6.99 19.40,6.96 19.38,6.98C19.36,7.01 19.21,7.15 19.19,7.17C19.17,7.20 19.23,7.18 19.19,7.23C19.15,7.29 18.86,7.66 18.82,7.74C18.77,7.81 18.77,7.89 18.75,7.92C18.74,7.96 18.66,8.01 18.63,8.05C18.60,8.09 18.52,8.26 18.50,8.30C18.49,8.34 18.52,8.38 18.50,8.42C18.48,8.47 18.34,8.67 18.32,8.74C18.29,8.80 18.27,9.01 18.25,9.05C18.24,9.09 18.20,9.09 18.19,9.11C18.18,9.14 18.20,9.27 18.19,9.30C18.18,9.33 18.14,9.34 18.13,9.36C18.12,9.39 18.14,9.53 18.13,9.55C18.12,9.58 18.07,9.59 18.07,9.61C18.06,9.64 18.07,9.78 18.07,9.80C18.06,9.83 18.01,9.81 18.00,9.86C18.00,9.92 18.01,10.25 18.00,10.30C18.00,10.36 17.95,10.23 17.94,10.37C17.93,10.50 17.93,11.42 17.94,11.55C17.95,11.69 18.00,11.57 18.00,11.62C18.01,11.66 18.00,11.95 18.00,11.99C18.01,12.04 18.06,12.02 18.07,12.06C18.07,12.09 18.06,12.27 18.07,12.31C18.07,12.34 18.12,12.32 18.13,12.37C18.14,12.42 18.17,12.72 18.19,12.81C18.22,12.89 18.36,13.13 18.38,13.18C18.40,13.24 18.36,13.26 18.38,13.31C18.40,13.35 18.55,13.57 18.57,13.62C18.59,13.67 18.56,13.72 18.57,13.75C18.57,13.77 18.61,13.85 18.63,13.87C18.65,13.90 18.72,13.93 18.75,14.00C18.79,14.06 18.93,14.39 19.01,14.50C19.08,14.61 19.45,15.00 19.51,15.06C19.56,15.13 19.41,15.03 19.51,15.12C19.60,15.22 20.28,15.85 20.38,15.94C20.48,16.02 20.42,15.92 20.45,15.94C20.47,15.96 20.57,16.09 20.63,16.13C20.69,16.16 20.96,16.28 21.01,16.31C21.06,16.35 21.08,16.41 21.13,16.44C21.19,16.47 21.46,16.61 21.51,16.63C21.56,16.65 21.60,16.61 21.63,16.63C21.67,16.64 21.79,16.74 21.82,16.75C21.86,16.76 21.91,16.74 21.95,16.75C21.98,16.76 22.10,16.86 22.14,16.88C22.17,16.89 22.24,16.87 22.26,16.88C22.28,16.88 22.30,16.93 22.32,16.94C22.35,16.95 22.49,16.93 22.51,16.94C22.54,16.95 22.55,17.00 22.57,17.00C22.60,17.01 22.74,17.00 22.76,17.00C22.79,17.01 22.79,17.06 22.82,17.06C22.86,17.07 23.04,17.06 23.07,17.06C23.11,17.07 23.09,17.12 23.14,17.13C23.18,17.13 23.47,17.12 23.51,17.13C23.56,17.13 23.44,17.18 23.58,17.19C23.71,17.20 24.63,17.20 24.77,17.19C24.90,17.18 24.78,17.13 24.83,17.13C24.87,17.12 25.16,17.13 25.20,17.13C25.25,17.12 25.23,17.07 25.27,17.06C25.30,17.06 25.48,17.07 25.52,17.06C25.55,17.06 25.53,17.01 25.58,17.00C25.63,16.99 25.96,16.95 26.02,16.94C26.07,16.93 26.04,16.89 26.08,16.88C26.12,16.86 26.34,16.83 26.39,16.81C26.45,16.79 26.55,16.70 26.58,16.69C26.61,16.68 26.67,16.70 26.71,16.69C26.75,16.68 26.92,16.59 26.96,16.56C27.00,16.54 27.06,16.45 27.08,16.44C27.11,16.43 27.16,16.46 27.21,16.44C27.25,16.41 27.47,16.22 27.52,16.19C27.57,16.15 27.64,16.18 27.71,16.13C27.78,16.07 28.15,15.73 28.21,15.69C28.27,15.64 28.17,15.79 28.27,15.69C28.37,15.59 29.04,14.87 29.15,14.75C29.25,14.62 29.24,14.54 29.27,14.50C29.31,14.45 29.43,14.36 29.46,14.31C29.49,14.26 29.56,14.04 29.59,14.00C29.61,13.95 29.69,13.91 29.71,13.87C29.74,13.83 29.82,13.66 29.84,13.62C29.85,13.58 29.82,13.54 29.84,13.50C29.86,13.45 30.00,13.25 30.02,13.18C30.05,13.12 30.07,12.91 30.09,12.87C30.10,12.83 30.14,12.83 30.15,12.81C30.16,12.78 30.14,12.65 30.15,12.62C30.16,12.59 30.21,12.58 30.21,12.56C30.22,12.53 30.21,12.39 30.21,12.37C30.22,12.34 30.27,12.33 30.27,12.31C30.28,12.28 30.27,12.14 30.27,12.12C30.28,12.09 30.33,12.11 30.34,12.06C30.34,12.00 30.33,11.67 30.34,11.62C30.34,11.56 30.39,11.69 30.40,11.55C30.41,11.42 30.41,10.50 30.40,10.37C30.39,10.23 30.34,10.35 30.34,10.30C30.33,10.26 30.34,9.97 30.34,9.93C30.33,9.88 30.28,9.90 30.27,9.86C30.27,9.83 30.28,9.65 30.27,9.61C30.27,9.58 30.23,9.60 30.21,9.55C30.20,9.50 30.18,9.20 30.15,9.11C30.12,9.03 29.99,8.81 29.96,8.74C29.94,8.67 29.93,8.51 29.90,8.42C29.87,8.34 29.70,8.01 29.65,7.92C29.60,7.84 29.43,7.66 29.40,7.61C29.37,7.56 29.39,7.50 29.34,7.42C29.28,7.34 28.89,6.92 28.83,6.86C28.78,6.79 28.93,6.89 28.83,6.80C28.74,6.70 28.06,6.07 27.96,5.98C27.86,5.90 27.92,6.00 27.90,5.98C27.87,5.96 27.75,5.82 27.71,5.79C27.67,5.77 27.55,5.75 27.52,5.73C27.49,5.71 27.43,5.63 27.39,5.61C27.36,5.59 27.24,5.56 27.21,5.54C27.17,5.52 27.12,5.45 27.08,5.42C27.04,5.39 26.87,5.31 26.83,5.29C26.79,5.28 26.75,5.31 26.71,5.29C26.66,5.27 26.46,5.13 26.39,5.11C26.33,5.08 26.12,5.06 26.08,5.04C26.04,5.03 26.04,4.99 26.02,4.98C25.99,4.97 25.86,4.99 25.83,4.98C25.80,4.97 25.79,4.92 25.77,4.92C25.74,4.91 25.61,4.92 25.58,4.92C25.55,4.91 25.54,4.86 25.52,4.86C25.49,4.85 25.35,4.86 25.33,4.86C25.30,4.85 25.32,4.80 25.27,4.79C25.21,4.79 24.88,4.80 24.83,4.79C24.78,4.79 24.90,4.74 24.77,4.73C24.63,4.72 23.71,4.72 23.58,4.73Z" fill="url(#lg)"/></svg>`;
