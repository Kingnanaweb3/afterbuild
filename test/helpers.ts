import { handleApi } from "../src/server/api/router.js";
import { errorResponse } from "../src/server/http.js";

/** Calls the API the same way the Netlify function does, including error mapping. */
export async function api(method: string, path: string, opts: { token?: string; body?: unknown; raw?: BodyInit } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const req = new Request(`https://afterbuild.test/api${path}`, { method, headers,
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  let res: Response;
  try { res = await handleApi(req); } catch (e) { res = errorResponse(e); }
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

export async function buildAll(token: string, max = 200) {
  const steps: any[] = [];
  for (let i = 0; i < max; i++) {
    const r = await api("POST", "/build/step", { token });
    if (r.status !== 200) throw new Error(`build step failed: ${JSON.stringify(r.body)}`);
    steps.push(r.body);
    if (r.body.done) return steps;
  }
  throw new Error("build did not finish");
}
