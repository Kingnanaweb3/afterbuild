import { z } from "zod";
import { q, q1 } from "../db.js";
import { HttpError, json, parseWith, readJson } from "../http.js";
import { requireFounder, type Founder } from "../auth.js";
import { cloneSample, createApiKey, createFounder, deleteFounder, publicPeriod, setFounderPeriod, summary, updateFounder } from "../founders.js";
import { parseExportBytes, type ConversationDigest } from "../importers/conversations.js";
import { importConversations } from "../importers/chats.js";
import { importGitHub } from "../importers/github.js";
import { ALL_STEPS, queueRebuild, runStep, STEP_LABELS } from "../pipeline/build.js";
import { getSharedYearbook, getYearbook } from "../yearbook.js";
import { slugify } from "../pipeline/constants.js";
import { refreshProjectStatus } from "../pipeline/projects.js";
import { asOfDate, founderPeriod, MAX_DAYS, MIN_DAYS, PRESETS, periodFromInput, resolvePreset } from "../period.js";

type Handler = (req: Request, params: Record<string, string>) => Promise<Response>;
type Route = { method: string; pattern: RegExp; keys: string[]; handler: Handler };
const routes: Route[] = [];

function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp("^" + path.replace(/:([a-z_]+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "/?$");
  routes.push({ method, pattern, keys, handler });
}

/** Wraps a handler that needs a signed-in founder. */
const authed = (fn: (req: Request, f: Founder, params: Record<string, string>) => Promise<Response>): Handler =>
  async (req, params) => fn(req, await requireFounder(req), params);

export async function handleApi(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const candidates = routes.filter((r) => r.pattern.test(path));
  if (!candidates.length) throw new HttpError(404, "not_found", `No API route for ${path}.`);
  const r = candidates.find((c) => c.method === req.method);
  if (!r) throw new HttpError(405, "method_not_allowed", `${req.method} is not supported on ${path}.`);
  const m = r.pattern.exec(path)!;
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  return r.handler(req, params);
}

const UUID = z.string().uuid();

// ---------- Health ----------
const AI_ENV_NAMES = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "NETLIFY_AI_GATEWAY_KEY", "NETLIFY_AI_GATEWAY_URL",
  "NETLIFY_AI_GATEWAY_BASE_URL", "OPENAI_API_KEY", "OPENAI_BASE_URL"] as const;
route("GET", "/health", async () => {
  const row = await q1<{ now: string; sample: boolean }>(
    `SELECT now()::text AS now, EXISTS (SELECT 1 FROM founders WHERE is_sample_template) AS sample`);
  return json({ ok: true, database: "netlify-database", db_time: row?.now, sample_seeded: row?.sample,
    ai_gateway_configured: Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_BASE_URL),
    // Which AI settings this function can see, as yes or no only. Values are never shown.
    ai_env_present: Object.fromEntries(AI_ENV_NAMES.map((n) => [n, Boolean(process.env[n])])) });
});

// ---------- Founder session ----------
const NewFounder = z.object({
  display_name: z.string().max(80).nullish(),
  stated_goal: z.string().min(3).max(300).nullish(),
  period: z.object({ preset: z.string().optional(), start: z.string().optional(), end: z.string().optional() }).optional(),
});
route("POST", "/founders", async (req) => {
  const body = parseWith<z.infer<typeof NewFounder>>(NewFounder, await readJson(req));
  return json(await createFounder(body), 201);
});
route("POST", "/sample", async () => {
  const copy = await cloneSample();
  // Until the first visitor's build finishes and is handed back to the template, the copy has no yearbook.
  // Queue one so GET /yearbook says "building" and the front end knows to run the build steps.
  const f = await q1<{ period_start: string; period_end: string; period_preset: string }>(
    `SELECT period_start::text AS period_start, period_end::text AS period_end, period_preset FROM founders WHERE id = $1`, [copy.founder_id]);
  const hasReport = await q1(`SELECT 1 FROM reports WHERE founder_id = $1`, [copy.founder_id]);
  if (!hasReport) await queueRebuild(copy.founder_id, founderPeriod(f!));
  return json(copy, 201);
});
route("GET", "/me", authed(async (_req, f) => json({ founder: f, period: publicPeriod(founderPeriod(f)), ...(await summary(f.id)) })));
const PatchMe = z.object({ display_name: z.string().max(80).nullish(), stated_goal: z.string().min(3).max(300).nullish() });
route("PATCH", "/me", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof PatchMe>>(PatchMe, await readJson(req));
  await updateFounder(f, body);
  if (body.stated_goal !== undefined) await queueRebuild(f.id, founderPeriod(f));
  return json({ ok: true });
}));
route("DELETE", "/me", authed(async (_req, f) => {
  await deleteFounder(f.id);
  return json({ ok: true, deleted: true });
}));

// ---------- Review period ----------
route("GET", "/period", authed(async (_req, f) => json({
  period: publicPeriod(founderPeriod(f)),
  presets: PRESETS.filter((x) => x !== "custom").map((preset) => ({ preset, ...resolvePreset(preset) })),
  limits: { min_days: MIN_DAYS, max_days: MAX_DAYS },
})));
const PeriodBody = z.object({ preset: z.string().optional(), start: z.string().optional(), end: z.string().optional() });
/** Pick a preset ({ preset: "last_90_days" }) or a custom range ({ start: "2026-03-01", end: "2026-05-31" }). Queues a rebuild. */
route("PUT", "/period", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof PeriodBody>>(PeriodBody, await readJson(req));
  const p = periodFromInput(body);
  const { reimport_suggested } = await setFounderPeriod(f, p);
  await queueRebuild(f.id, p);
  return json({ period: publicPeriod(p), rebuild_queued: true, reimport_suggested,
    ...(reimport_suggested ? { note: "Your new period reaches outside what you imported before. Import your chat exports and GitHub again to fill it in; duplicates are skipped." } : {}) });
}));

// ---------- Import ----------
const Digest = z.object({
  id: z.string().min(1).max(200), title: z.string().max(300), created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }).nullable(), message_count: z.number().int().min(0),
  user_message_count: z.number().int().min(0), excerpt: z.string().max(1500),
});
const ConvBatch = z.object({ source: z.enum(["chatgpt", "claude"]), conversations: z.array(Digest).min(1).max(500), label: z.string().max(80).optional() });

/** Preferred import path: the browser parses the export with the same parser and sends trimmed digests in batches. */
route("POST", "/import/conversations", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof ConvBatch>>(ConvBatch, await readJson(req));
  const result = await importConversations(f.id, founderPeriod(f), body.source, body.conversations as ConversationDigest[], body.label);
  await queueRebuild(f.id, founderPeriod(f));
  return json(result, 201);
}));

/** Upload the export zip or conversations.json directly (up to ~5.5 MB). ?source=chatgpt|claude */
route("POST", "/import/file", authed(async (req, f) => {
  const source = new URL(req.url).searchParams.get("source");
  if (source !== "chatgpt" && source !== "claude") throw new HttpError(400, "invalid_source", "Add ?source=chatgpt or ?source=claude.");
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length === 0) throw new HttpError(400, "empty_body", "The upload is empty.");
  if (buf.length > 5_500_000) {
    throw new HttpError(413, "payload_too_large", "This export is too big to upload in one go. Use the in-browser import, which sends it in batches.");
  }
  const convs = parseExportBytes(source, buf);
  const result = await importConversations(f.id, founderPeriod(f), source, convs);
  await queueRebuild(f.id, founderPeriod(f));
  return json(result, 201);
}));

const GitHubBody = z.object({ username: z.string().min(1).max(39), token: z.string().max(200).optional() });
route("POST", "/import/github", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof GitHubBody>>(GitHubBody, await readJson(req));
  // The optional token is used for this request only and never stored.
  const result = await importGitHub(f.id, founderPeriod(f), body.username, body.token);
  await queueRebuild(f.id, founderPeriod(f));
  return json(result, 201);
}));

route("GET", "/sources", authed(async (_req, f) => json(await summary(f.id))));

// ---------- Build (step by step) ----------
route("POST", "/build/step", authed(async (_req, f) => json(await runStep(f))));
route("POST", "/build/restart", authed(async (_req, f) => {
  await queueRebuild(f.id, founderPeriod(f));
  return json({ ok: true, steps: ALL_STEPS.map((s) => ({ step: s, label: STEP_LABELS[s] })) });
}));
route("GET", "/build/status", authed(async (_req, f) => {
  const r = await q1<any>(`SELECT status, pending_steps, ai_status FROM reports WHERE founder_id = $1`, [f.id]);
  const left = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM activity_events WHERE founder_id = $1 AND classified = false`, [f.id]);
  return json({ status: r?.status ?? "none", remaining_steps: r?.pending_steps?.length ?? ALL_STEPS.length,
    next: r?.pending_steps?.[0] ? STEP_LABELS[r.pending_steps[0] as keyof typeof STEP_LABELS] : null,
    unclassified_events: left?.n ?? 0, ai_status: r?.ai_status ?? {} });
}));

// ---------- Dashboard ----------
route("GET", "/dashboard", authed(async (_req, f) => {
  // Everything on the dashboard is scoped to the founder's review period.
  const p = founderPeriod(f);
  const range = [f.id, p.start.toISOString(), p.end.toISOString()];
  const inP = "founder_id = $1 AND occurred_at >= $2 AND occurred_at < $3";
  const [head] = await q<any>(
    `SELECT (SELECT count(*)::int FROM projects WHERE founder_id = $1 AND first_seen IS NOT NULL) AS projects_found,
            (SELECT count(*)::int FROM projects WHERE founder_id = $1 AND first_seen IS NOT NULL AND status = 'shipped') AS products_shipped,
            (SELECT count(DISTINCT actor_name)::int FROM activity_events WHERE ${inP} AND source = 'mcp') AS ai_agents_tracked,
            (SELECT count(*)::int FROM activity_events WHERE ${inP} AND source = 'mcp') AS agent_tasks_recorded,
            (SELECT count(*)::int FROM activity_events WHERE ${inP}) AS total_events`, range);
  // Daily buckets for periods up to 92 days, monthly otherwise.
  const unit = p.days <= 92 ? "day" : "month";
  const timeline = await q(
    `SELECT to_char(date_trunc('${unit}', occurred_at), '${unit === "day" ? "YYYY-MM-DD" : "YYYY-MM"}') AS bucket, source, count(*)::int AS events
     FROM activity_events WHERE ${inP} GROUP BY 1, 2 ORDER BY 1, 2`, range);
  const projects = await q(
    `SELECT p.id, p.name, p.slug, p.status, p.stage_reached, p.on_goal, p.repo, p.first_seen, p.last_seen, p.first_shipped_at,
            count(e.id)::int AS events, array_remove(array_agg(DISTINCT e.source), NULL) AS sources
     FROM projects p JOIN activity_events e ON e.project_id = p.id AND e.occurred_at >= $2 AND e.occurred_at < $3
     WHERE p.founder_id = $1 GROUP BY p.id ORDER BY p.last_seen DESC NULLS LAST`, range);
  const recentAgentTasks = await q(
    `SELECT id, actor_name AS agent, title AS task, outcome, occurred_at FROM activity_events
     WHERE ${inP} AND source = 'mcp' ORDER BY occurred_at DESC, created_at DESC LIMIT 10`, range);
  return json({ period: publicPeriod(p), is_sample: f.is_sample, headline: head, timeline: { unit, rows: timeline }, projects,
    recent_agent_tasks: recentAgentTasks });
}));

// ---------- Projects (rename / merge) ----------
const RenameBody = z.object({ name: z.string().min(1).max(80) });
route("PATCH", "/projects/:id", authed(async (req, f, p) => {
  parseWith(UUID, p.id);
  const body = parseWith<z.infer<typeof RenameBody>>(RenameBody, await readJson(req));
  const row = await q1(`UPDATE projects SET name = $3, slug = $4 || '-' || substr(md5(id::text), 1, 4), renamed_by_user = true
                        WHERE id = $1 AND founder_id = $2 RETURNING id, name, slug`, [p.id, f.id, body.name, slugify(body.name)]);
  if (!row) throw new HttpError(404, "not_found", "Project not found.");
  await queueRebuild(f.id, founderPeriod(f));
  return json(row);
}));
const MergeBody = z.object({ into: UUID, from: z.array(UUID).min(1).max(20) });
route("POST", "/projects/merge", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof MergeBody>>(MergeBody, await readJson(req));
  const target = await q1(`SELECT id FROM projects WHERE id = $1 AND founder_id = $2`, [body.into, f.id]);
  if (!target) throw new HttpError(404, "not_found", "Target project not found.");
  const from = body.from.filter((id) => id !== body.into);
  const moved = await q(`UPDATE activity_events SET project_id = $1 WHERE founder_id = $2 AND project_id = ANY($3::uuid[]) RETURNING id`, [body.into, f.id, from]);
  { const p = founderPeriod(f); await refreshProjectStatus(f.id, asOfDate(f, p), p); }
  await queueRebuild(f.id, founderPeriod(f));
  return json({ ok: true, events_moved: moved.length });
}));

// ---------- Evidence ("Show me" drawer) ----------
route("GET", "/events", authed(async (req, f) => {
  const u = new URL(req.url).searchParams;
  const ids = (u.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const insightId = u.get("insight");
  const from = u.get("from"), to = u.get("to"), project = u.get("project"), source = u.get("source");
  let evidenceIds: string[] | null = ids.length ? ids : null;
  if (insightId) {
    parseWith(UUID, insightId);
    const ins = await q1<{ evidence_event_ids: string[] }>(`SELECT evidence_event_ids FROM insights WHERE id = $1 AND founder_id = $2`, [insightId, f.id]);
    if (!ins) throw new HttpError(404, "not_found", "Insight not found.");
    evidenceIds = ins.evidence_event_ids;
  }
  if (evidenceIds) for (const id of evidenceIds) parseWith(UUID, id);
  const rows = await q(
    `SELECT e.id, e.source, e.actor_type, e.actor_name, e.occurred_at, e.activity_type, e.title, e.summary, e.outcome, e.stage,
            e.blocker_tag, e.ai_tool, e.ai_role, e.evidence_ref, e.is_decision, e.is_idea, e.is_shipped_signal,
            p.id AS project_id, p.name AS project,
            e.metadata - 'excerpt' AS metadata
     FROM activity_events e LEFT JOIN projects p ON p.id = e.project_id
     WHERE e.founder_id = $1
       AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[]))
       AND ($3::timestamptz IS NULL OR e.occurred_at >= $3) AND ($4::timestamptz IS NULL OR e.occurred_at < $4)
       AND ($5::uuid IS NULL OR e.project_id = $5) AND ($6::text IS NULL OR e.source = $6)
     ORDER BY e.occurred_at LIMIT 300`,
    [f.id, evidenceIds, from, to, project, source]);
  return json({ count: rows.length, events: rows.map((r: any) => ({ ...r, source_link: sourceLink(r) })) });
}));

/** Where the "Show me" drawer links each event to: the commit, release, repo, or the id of the chat or MCP call. */
function sourceLink(e: any) {
  const m = e.metadata ?? {};
  if (e.source === "github") return { kind: "url", url: m.release_url ?? m.commit_url ?? m.url ?? null, label: m.repo ?? "GitHub" };
  if (e.source === "chatgpt") return { kind: "chatgpt_conversation", id: m.conversation_id ?? null,
    url: m.conversation_id && !m.sample ? `https://chatgpt.com/c/${m.conversation_id}` : null, label: "ChatGPT chat" };
  if (e.source === "claude") return { kind: "claude_conversation", id: m.conversation_id ?? null,
    url: m.conversation_id && !m.sample ? `https://claude.ai/chat/${m.conversation_id}` : null, label: "Claude chat" };
  return { kind: "mcp_call", id: m.mcp_call_id ?? e.evidence_ref, url: null, label: `MCP call by ${e.actor_name}` };
}

// ---------- Yearbook & share ----------
route("GET", "/yearbook", authed(async (_req, f) => json(await getYearbook(f.id))));
route("GET", "/share/:slug", async (_req, p) => {
  if (!/^[a-z0-9-]{4,40}$/.test(p.slug)) throw new HttpError(404, "not_shared", "This yearbook isn't shared, or the link is wrong.");
  return json(await getSharedYearbook(p.slug), 200, { "cache-control": "public, max-age=60" });
});
const ShareBody = z.object({ enabled: z.boolean(), show_private: z.boolean().optional(), highlights: z.array(z.string().max(40)).max(15).optional() });
route("PATCH", "/share", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof ShareBody>>(ShareBody, await readJson(req));
  const r = await q1<{ share_slug: string | null; share_settings: any }>(
    `UPDATE reports SET share_settings = $2 WHERE founder_id = $1 RETURNING share_slug, share_settings`,
    [f.id, JSON.stringify({ enabled: body.enabled, show_private: body.show_private ?? false, highlights: body.highlights ?? [] })]);
  if (!r) throw new HttpError(404, "no_yearbook", "Build the yearbook before sharing it.");
  return json({ ...r, path: r.share_slug ? `/y/${r.share_slug}` : null });
}));

// ---------- AI tools (paid / cost settings for the overlap card) ----------
route("GET", "/tools", authed(async (_req, f) => {
  const rows = await q(
    `SELECT t.name, COALESCE(s.is_paid, false) AS is_paid, s.monthly_cost::float AS monthly_cost, t.events, t.kind
     FROM (SELECT ai_tool AS name, count(*)::int AS events, CASE WHEN bool_or(source = 'mcp') THEN 'agent' ELSE 'assistant' END AS kind
           FROM activity_events WHERE founder_id = $1 AND ai_tool IS NOT NULL GROUP BY ai_tool) t
     LEFT JOIN ai_tools s ON s.founder_id = $1 AND s.name = t.name ORDER BY t.events DESC`, [f.id]);
  return json({ tools: rows });
}));
const ToolBody = z.object({ is_paid: z.boolean(), monthly_cost: z.number().min(0).max(100000).nullable().optional(), category: z.string().max(40).optional() });
route("PUT", "/tools/:name", authed(async (req, f, p) => {
  const body = parseWith<z.infer<typeof ToolBody>>(ToolBody, await readJson(req));
  const name = p.name.toLowerCase().slice(0, 60);
  const row = await q1(
    `INSERT INTO ai_tools (founder_id, name, category, is_paid, monthly_cost) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (founder_id, name) DO UPDATE SET is_paid = EXCLUDED.is_paid, monthly_cost = EXCLUDED.monthly_cost,
       category = COALESCE(EXCLUDED.category, ai_tools.category)
     RETURNING name, is_paid, monthly_cost::float AS monthly_cost, category`,
    [f.id, name, body.category ?? null, body.is_paid, body.monthly_cost ?? null]);
  await queueRebuild(f.id, founderPeriod(f));
  return json(row);
}));

// ---------- API keys for MCP ----------
route("GET", "/keys", authed(async (_req, f) => json({
  keys: await q(`SELECT id, name, key_prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE founder_id = $1 ORDER BY created_at DESC`, [f.id]),
})));
const KeyBody = z.object({ name: z.string().min(1).max(60).default("My agent") });
route("POST", "/keys", authed(async (req, f) => {
  const body = parseWith<z.infer<typeof KeyBody>>(KeyBody, await readJson(req).catch(() => ({})));
  const k = await createApiKey(f.id, body.name);
  const base = (process.env.URL || new URL(req.url).origin).replace(/\/$/, "");
  return json({ ...k, mcp_url: `${base}/mcp`, config: mcpConfigs(`${base}/mcp`, k.key),
    note: "This is the only time the full key is shown. Afterbuild stores only its hash." }, 201);
}));
route("DELETE", "/keys/:id", authed(async (_req, f, p) => {
  parseWith(UUID, p.id);
  const r = await q1(`UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND founder_id = $2 AND revoked_at IS NULL RETURNING id`, [p.id, f.id]);
  if (!r) throw new HttpError(404, "not_found", "Key not found or already revoked.");
  return json({ ok: true });
}));

/** Copy-paste snippets for the "Connect your agent" page. */
export function mcpConfigs(url: string, key: string) {
  return {
    claude_code: `claude mcp add --transport http afterbuild ${url} --header "Authorization: Bearer ${key}"`,
    claude_desktop: {
      mcpServers: { afterbuild: { command: "npx", args: ["-y", "mcp-remote", url, "--header", "Authorization:${AFTERBUILD_AUTH}"],
        env: { AFTERBUILD_AUTH: `Bearer ${key}` } } },
    },
    cursor: { mcpServers: { afterbuild: { url, headers: { Authorization: `Bearer ${key}` } } } },
  };
}
