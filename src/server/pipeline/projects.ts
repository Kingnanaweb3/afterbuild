import { z } from "zod";
import { q } from "../db.js";
import { llmJson } from "../ai/gateway.js";
import { DAY, projectKey, slugify, STAGES, stageIndex } from "./constants.js";
import type { Period } from "../period.js";

/** Links every event that has a project_hint to a project row, creating projects as needed. */
export async function clusterProjects(founderId: string) {
  const projects = await q<{ id: string; name: string; slug: string; repo: string | null }>(
    `SELECT id, name, slug, repo FROM projects WHERE founder_id = $1`, [founderId]);
  const byKey = new Map<string, string>();
  for (const p of projects) {
    byKey.set(projectKey(p.name), p.id);
    if (p.repo) byKey.set(projectKey(p.repo), p.id);
  }
  const hints = await q<{ project_hint: string; from_github: boolean }>(
    `SELECT project_hint, bool_or(source = 'github') AS from_github FROM activity_events
     WHERE founder_id = $1 AND project_id IS NULL AND project_hint IS NOT NULL GROUP BY project_hint`, [founderId]);
  let created = 0;
  for (const h of hints) {
    const key = projectKey(h.project_hint);
    if (!key) continue;
    let id = byKey.get(key);
    if (!id) {
      let slug = slugify(h.project_hint);
      const taken = new Set(projects.map((p) => p.slug));
      for (let n = 2; taken.has(slug); n++) slug = `${slugify(h.project_hint)}-${n}`;
      const row = await q<{ id: string }>(
        `INSERT INTO projects (founder_id, name, slug, repo) VALUES ($1, $2, $3, $4)
         ON CONFLICT (founder_id, slug) DO UPDATE SET name = projects.name RETURNING id`,
        [founderId, h.project_hint, slug, h.from_github ? h.project_hint : null]);
      id = row[0].id;
      projects.push({ id, name: h.project_hint, slug, repo: h.from_github ? h.project_hint : null });
      byKey.set(key, id);
      created++;
    }
    await q(`UPDATE activity_events SET project_id = $3 WHERE founder_id = $1 AND project_hint = $2 AND project_id IS NULL`,
      [founderId, h.project_hint, id]);
  }
  return { created };
}

/**
 * Status rules from the spec:
 * shipped = a release, deploy, launched-stage event, or an MCP task marking launch;
 * dropped = an explicit decision to stop, or no activity for 90+ days;
 * stalled = no activity for 30+ days and not shipped; active = activity in the last 30 days.
 */
export async function refreshProjectStatus(founderId: string, asOf: Date, period: Period) {
  // Only events inside the review period count, so a project's status is "as of" that period.
  const rows = await q<{
    id: string; first_seen: Date | null; last_seen: Date | null; first_shipped_at: Date | null; stages: string[]; stopped: boolean;
  }>(
    `SELECT p.id, min(e.occurred_at) AS first_seen, max(e.occurred_at) AS last_seen,
            min(e.occurred_at) FILTER (WHERE e.is_shipped_signal OR e.stage = 'launched') AS first_shipped_at,
            array_remove(array_agg(DISTINCT e.stage), NULL) AS stages,
            COALESCE(bool_or(e.is_decision AND e.metadata->'decision'->>'kind' = 'stop'), false) AS stopped
     FROM projects p LEFT JOIN activity_events e ON e.project_id = p.id AND e.occurred_at >= $2 AND e.occurred_at < $3
     WHERE p.founder_id = $1 GROUP BY p.id`,
    [founderId, period.start.toISOString(), period.end.toISOString()]);
  let inPeriod = 0;
  for (const r of rows) {
    if (!r.last_seen) {
      // No activity in this period: the project is left out of this review (first_seen NULL hides it).
      await q(`UPDATE projects SET first_seen = NULL, last_seen = NULL, first_shipped_at = NULL, stage_reached = NULL WHERE id = $1`, [r.id]);
      continue;
    }
    inPeriod++;
    const stageReached = r.stages.reduce((best, s) => (stageIndex(s) > stageIndex(best) ? s : best), r.stages[0] ?? null);
    const idleDays = (asOf.getTime() - new Date(r.last_seen).getTime()) / DAY;
    const status = r.first_shipped_at ? "shipped" : r.stopped ? "dropped" : idleDays >= 90 ? "dropped" : idleDays >= 30 ? "stalled" : "active";
    await q(`UPDATE projects SET first_seen = $2, last_seen = $3, first_shipped_at = $4, stage_reached = $5, status = $6 WHERE id = $1`,
      [r.id, r.first_seen, r.last_seen, r.first_shipped_at, stageReached && STAGES.includes(stageReached as any) ? stageReached : null, status]);
  }
  // Projects whose events all moved elsewhere (merge) are removed.
  await q(`DELETE FROM projects p WHERE p.founder_id = $1 AND NOT EXISTS (SELECT 1 FROM activity_events e WHERE e.project_id = p.id)`, [founderId]);
  return { projects: inPeriod, outside_period: rows.length - inPeriod };
}

const GoalSchema = z.object({ projects: z.array(z.object({ id: z.string(), on_goal: z.boolean() })) });

/** AI tags each untagged project as on or off the founder's stated goal. Skipped when there is no stated goal. */
export async function tagProjectGoals(founderId: string, statedGoal: string | null) {
  if (!statedGoal) return { tagged: 0, skipped: "no stated goal" };
  const projects = await q<{ id: string; name: string; stage_reached: string | null; titles: string[] }>(
    `SELECT p.id, p.name, p.stage_reached,
            (array_agg(COALESCE(e.summary, e.title) ORDER BY e.occurred_at))[1:4] AS titles
     FROM projects p JOIN activity_events e ON e.project_id = p.id
     WHERE p.founder_id = $1 AND p.on_goal IS NULL AND p.first_seen IS NOT NULL GROUP BY p.id LIMIT 40`, [founderId]);
  if (projects.length === 0) return { tagged: 0 };
  const out = await llmJson({
    tier: "fast",
    system: "You decide whether each project serves the founder's stated goal. on_goal is true only when the project clearly moves that goal forward.",
    user: JSON.stringify({ stated_goal: statedGoal, projects, schema: "{ projects: [{ id, on_goal }] }" }),
    maxTokens: 1500,
  }, GoalSchema);
  const ids = new Set(projects.map((p) => p.id));
  let tagged = 0;
  for (const p of out.projects) {
    if (!ids.has(p.id)) continue;
    await q(`UPDATE projects SET on_goal = $2 WHERE id = $1 AND founder_id = $3`, [p.id, p.on_goal, founderId]);
    tagged++;
  }
  return { tagged };
}
