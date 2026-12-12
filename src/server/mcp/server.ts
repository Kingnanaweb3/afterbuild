import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { q, q1 } from "../db.js";
import type { Founder } from "../auth.js";
import { insertEvents } from "../importers/events.js";
import { AI_ROLES, projectKey, slugify } from "../pipeline/constants.js";
import { queueRebuild, runUntil } from "../pipeline/build.js";
import { refreshLiveCards } from "../live.js";
import { founderPeriod, periodFromInput, PRESETS } from "../period.js";
import { publicPeriod, setFounderPeriod } from "../founders.js";

const MAX_ROWS = 200;

function text(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }], structuredContent: data as Record<string, unknown> };
}

async function findOrCreateProject(founderId: string, name: string) {
  const key = projectKey(name);
  const existing = await q<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE founder_id = $1`, [founderId]);
  const hit = existing.find((p) => projectKey(p.name) === key);
  if (hit) return hit.id;
  let slug = slugify(name);
  const taken = new Set((await q<{ slug: string }>(`SELECT slug FROM projects WHERE founder_id = $1`, [founderId])).map((r) => r.slug));
  for (let n = 2; taken.has(slug); n++) slug = `${slugify(name)}-${n}`;
  const row = await q1<{ id: string }>(`INSERT INTO projects (founder_id, name, slug) VALUES ($1, $2, $3) RETURNING id`, [founderId, name, slug]);
  return row!.id;
}

function siteUrl() {
  return (process.env.URL || process.env.DEPLOY_PRIME_URL || "").replace(/\/$/, "");
}

/** Builds an MCP server whose six tools all act on one founder (the owner of the API key). */
export function buildMcpServer(f: Founder) {
  // Optional date range for read tools; defaults to the founder's review period.
  const RANGE = {
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD, defaults to the review period start"),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD inclusive, defaults to the review period end"),
  };
  const range = (a: { start?: string; end?: string }) => {
    const fp = founderPeriod(f);
    const p = a.start || a.end ? periodFromInput({ start: a.start ?? fp.start_date, end: a.end ?? fp.end_date }) : fp;
    return { from: p.start.toISOString(), to: p.end.toISOString(), period: publicPeriod(p) };
  };
  const server = new McpServer({ name: "afterbuild", version: "1.0.0" }, {
    instructions: "Afterbuild records what AI agents do for a founder. Call log_activity after each task you finish or fail, so it appears in the founder's yearbook. Read tools return this founder's agent history and stats.",
  });

  server.registerTool("log_activity", {
    title: "Log an agent task",
    description: "Record a task this agent did for the founder: what it was, which project, tools used and the outcome. It appears on the founder's dashboard and yearbook straight away.",
    inputSchema: {
      agent_name: z.string().min(1).max(60).describe("Your agent's name, for example research-agent"),
      task: z.string().min(1).max(200).describe("Short title of the task"),
      outcome: z.enum(["completed", "failed", "in_progress", "abandoned"]),
      project: z.string().max(80).optional().describe("Project or product the task was for"),
      tools_used: z.array(z.string().max(60)).max(20).optional().describe("Tools or integrations used, for example github, notion, web_search"),
      role: z.enum(AI_ROLES).optional().describe("Kind of work: research, coding, writing, planning, automation, design, other"),
      details: z.string().max(500).optional().describe("One or two sentences on what happened"),
      error_reason: z.string().max(200).optional().describe("Why it failed, if it failed"),
      launched: z.boolean().optional().describe("True if this task launched or deployed the project to users"),
      time_saved_minutes: z.number().int().min(0).max(10000).optional().describe("Only if you can estimate it"),
      occurred_at: z.string().datetime().optional().describe("ISO time; defaults to now"),
    },
  }, async (a) => {
    const projectId = a.project ? await findOrCreateProject(f.id, a.project) : null;
    const callId = randomUUID();
    const [eventId] = await insertEvents(f.id, null, [{
      source: "mcp", actor_type: "agent", actor_name: a.agent_name, occurred_at: a.occurred_at ?? new Date().toISOString(),
      activity_type: a.outcome === "failed" ? "error" : "task", title: a.task, summary: a.details ?? null, outcome: a.outcome,
      evidence_ref: `mcp:${callId}`, ai_tool: a.agent_name.toLowerCase(), ai_role: a.role ?? "automation",
      stage: a.launched ? "launched" : null, is_shipped_signal: Boolean(a.launched), project_hint: a.project ?? null,
      project_id: projectId, classified: true,
      metadata: { mcp_call_id: callId, tools_used: a.tools_used ?? [], error: a.error_reason ?? null,
        time_saved_minutes: a.time_saved_minutes ?? null, launch: Boolean(a.launched) },
    }]);
    await refreshLiveCards(f);
    return text({ ok: true, event_id: eventId, mcp_call_id: callId, project_id: projectId,
      message: "Logged. It now shows in the founder's agent record." });
  });

  server.registerTool("get_agent_history", {
    title: "Get agent history",
    description: "Events logged by one agent or all agents, newest first, optionally filtered by project and date range.",
    inputSchema: {
      agent_name: z.string().optional(), project: z.string().optional(),
      since: z.string().datetime().optional(), until: z.string().datetime().optional(),
      limit: z.number().int().min(1).max(MAX_ROWS).optional(),
    },
  }, async (a) => {
    const rows = await q(
      `SELECT e.id, e.actor_name AS agent, e.occurred_at, e.title AS task, e.outcome, e.summary AS details, p.name AS project,
              e.metadata->'tools_used' AS tools_used, e.metadata->>'error' AS error_reason, e.evidence_ref
       FROM activity_events e LEFT JOIN projects p ON p.id = e.project_id
       WHERE e.founder_id = $1 AND e.source = 'mcp'
         AND ($2::text IS NULL OR lower(e.actor_name) = lower($2))
         AND ($3::text IS NULL OR lower(p.name) = lower($3))
         AND ($4::timestamptz IS NULL OR e.occurred_at >= $4) AND ($5::timestamptz IS NULL OR e.occurred_at < $5)
       ORDER BY e.occurred_at DESC LIMIT $6`,
      [f.id, a.agent_name ?? null, a.project ?? null, a.since ?? null, a.until ?? null, a.limit ?? 50]);
    return text({ count: rows.length, events: rows });
  });

  server.registerTool("get_completed_tasks", {
    title: "Get completed tasks",
    description: "Tasks with outcome completed, newest first, optionally for one agent or project.",
    inputSchema: { agent_name: z.string().optional(), project: z.string().optional(), since: z.string().datetime().optional(),
      limit: z.number().int().min(1).max(MAX_ROWS).optional() },
  }, async (a) => {
    const rows = await q(
      `SELECT e.id, e.actor_name AS agent, e.occurred_at, e.title AS task, p.name AS project, e.summary AS details
       FROM activity_events e LEFT JOIN projects p ON p.id = e.project_id
       WHERE e.founder_id = $1 AND e.source = 'mcp' AND e.outcome = 'completed'
         AND ($2::text IS NULL OR lower(e.actor_name) = lower($2)) AND ($3::text IS NULL OR lower(p.name) = lower($3))
         AND ($4::timestamptz IS NULL OR e.occurred_at >= $4)
       ORDER BY e.occurred_at DESC LIMIT $5`,
      [f.id, a.agent_name ?? null, a.project ?? null, a.since ?? null, a.limit ?? 50]);
    return text({ count: rows.length, tasks: rows });
  });

  server.registerTool("get_tool_usage", {
    title: "Get tool usage",
    description: "How often each tool or integration was used, by agent, within the founder's review period unless start and end dates are given.",
    inputSchema: { agent_name: z.string().optional(), ...RANGE },
  }, async (a) => {
    const r = range(a);
    const rows = await q(
      `SELECT e.actor_name AS agent, t.tool, count(*)::int AS uses
       FROM activity_events e, jsonb_array_elements_text(COALESCE(e.metadata->'tools_used', '[]'::jsonb)) AS t(tool)
       WHERE e.founder_id = $1 AND e.source = 'mcp' AND ($2::text IS NULL OR lower(e.actor_name) = lower($2))
         AND e.occurred_at >= $3 AND e.occurred_at < $4
       GROUP BY 1, 2 ORDER BY 1, 3 DESC`, [f.id, a.agent_name ?? null, r.from, r.to]);
    const byAgent: Record<string, { tool: string; uses: number }[]> = {};
    for (const row of rows as any[]) (byAgent[row.agent] ??= []).push({ tool: row.tool, uses: row.uses });
    return text({ period: r.period, by_agent: byAgent });
  });

  server.registerTool("get_productivity_stats", {
    title: "Get productivity stats",
    description: "Totals of logged agent work by agent, project, month and activity type, with completed and failed counts, within the founder's review period unless start and end dates are given.",
    inputSchema: { ...RANGE },
  }, async (a) => {
    const r = range(a);
    const base = `FROM activity_events e LEFT JOIN projects p ON p.id = e.project_id
                  WHERE e.founder_id = $1 AND e.source = 'mcp' AND e.occurred_at >= $2 AND e.occurred_at < $3`;
    const args = [f.id, r.from, r.to];
    const agg = `count(*)::int AS total, count(*) FILTER (WHERE e.outcome = 'completed')::int AS completed,
                 count(*) FILTER (WHERE e.outcome = 'failed')::int AS failed,
                 COALESCE(sum((e.metadata->>'time_saved_minutes')::int), 0)::int AS time_saved_minutes_recorded`;
    const [byAgent, byProject, byMonth, byType] = await Promise.all([
      q(`SELECT e.actor_name AS agent, ${agg} ${base} GROUP BY 1 ORDER BY total DESC`, args),
      q(`SELECT COALESCE(p.name, '(no project)') AS project, ${agg} ${base} GROUP BY 1 ORDER BY total DESC`, args),
      q(`SELECT to_char(date_trunc('month', e.occurred_at), 'YYYY-MM') AS month, ${agg} ${base} GROUP BY 1 ORDER BY 1`, args),
      q(`SELECT e.activity_type, ${agg} ${base} GROUP BY 1 ORDER BY total DESC`, args),
    ]);
    return text({ period: r.period, by_agent: byAgent, by_project: byProject, by_month: byMonth, by_activity_type: byType });
  });

  server.registerTool("generate_review", {
    title: "Generate review",
    description: "Builds or refreshes the founder's Afterbuild yearbook for their review period and returns its link. Pass preset or start and end to review a different period first (this changes the founder's period). Long periods can take more than one call: call again while done is false.",
    inputSchema: {
      rebuild: z.boolean().optional().describe("Start a fresh build even if one is already finished"),
      preset: z.enum(PRESETS).optional().describe("this_year, last_year, this_quarter, last_quarter, last_30_days, last_90_days or custom"),
      start: z.string().optional().describe("Custom period start, YYYY-MM-DD"),
      end: z.string().optional().describe("Custom period end, YYYY-MM-DD"),
    },
  }, async (a) => {
    let founder = f;
    let periodChanged = false;
    if (a.preset || a.start || a.end) {
      const p = periodFromInput({ preset: a.preset, start: a.start, end: a.end });
      if (p.start_date !== f.period_start || p.end_date !== f.period_end) {
        await setFounderPeriod(f, p);
        founder = { ...f, period_start: p.start_date, period_end: p.end_date, period_preset: p.preset };
        periodChanged = true;
      }
    }
    const rep = await q1<{ pending: number; status: string }>(
      `SELECT cardinality(pending_steps) AS pending, status FROM reports WHERE founder_id = $1`, [f.id]);
    if (!rep || a.rebuild || periodChanged || rep.pending === 0) await queueRebuild(f.id, founderPeriod(founder));
    const result = await runUntil(founder);
    const share = await q1<{ share_slug: string | null; enabled: boolean }>(
      `SELECT share_slug, (share_settings->>'enabled')::boolean AS enabled FROM reports WHERE founder_id = $1`, [f.id]);
    return text({
      done: result.done, remaining_steps: (result as any).remaining_steps ?? null, ai_errors: result.ai_errors,
      period: publicPeriod(founderPeriod(founder)),
      yearbook_url: `${siteUrl()}/yearbook`,
      share_url: share?.enabled && share.share_slug ? `${siteUrl()}/y/${share.share_slug}` : null,
      message: result.done ? "Yearbook is ready." : "Still building. Call generate_review again to continue.",
    });
  });

  return server;
}
