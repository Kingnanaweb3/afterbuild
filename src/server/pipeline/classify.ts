import { z } from "zod";
import { q } from "../db.js";
import { llmJson } from "../ai/gateway.js";
import { AI_ROLES, BLOCKER_TAGS, STAGES } from "./constants.js";

// Small batches keep each model call well inside one function call's time limit.
export const CLASSIFY_BATCH = Number(process.env.AFTERBUILD_CLASSIFY_BATCH) || 10;

const ItemSchema = z.object({
  id: z.string(),
  project_name: z.string().max(80).nullable(),
  stage: z.enum(STAGES).nullable(),
  activity_type: z.enum(["conversation", "decision", "research", "code", "task"]),
  ai_role: z.enum(AI_ROLES).nullable(),
  blocker_tag: z.enum(BLOCKER_TAGS).nullable(),
  summary: z.string().max(300),
  decision: z.object({ text: z.string().max(200), reason: z.string().max(200), kind: z.enum(["stop", "pivot", "choose", "other"]) }).nullable(),
  idea: z.object({ text: z.string().max(160) }).nullable(),
  advice: z.object({ text: z.string().max(200) }).nullable(),
  skill_topic: z.string().max(60).nullable(),
  shipped_signal: z.boolean(),
});
const BatchSchema = z.object({ events: z.array(ItemSchema) });

const SYSTEM = `You classify a founder's AI chat conversations into a year-in-review dataset.
For each conversation decide:
- project_name: the product or project it is about (reuse a name from KNOWN PROJECTS when it is the same thing), or null if it is not about a project.
- stage of that project: idea, research, planning, building, testing, deploying or launched.
- activity_type: decision if the founder decides something, research, code, task, or conversation.
- ai_role: what the AI was used for (research, coding, writing, planning, automation, design, other).
- blocker_tag: if the chat is about something blocking progress, one of ${BLOCKER_TAGS.join(", ")}; else null.
- summary: one plain sentence in your own words about what happened (no quotes from the chat).
- decision: if the founder decided something, {text, reason, kind}; kind "stop" means they dropped a project.
- idea: a product idea discussed here that is NOT one of the known projects, else null.
- advice: one concrete recommendation the AI gave (for example a library or launch channel), else null.
- skill_topic: the main skill or subject being learned, else null.
- shipped_signal: true only if the founder says this project launched, deployed to users or released.`;

type Row = { id: string; source: string; occurred_at: string; title: string; excerpt: string | null; attempts: number };

/** Classifies one batch of unclassified chat events. Returns how many were processed. */
export async function classifyBatch(founderId: string, statedGoal: string | null): Promise<{ processed: number; remaining: number }> {
  const rows = await q<Row>(
    `SELECT id, source, occurred_at::text, title, metadata->>'excerpt' AS excerpt,
            COALESCE((metadata->>'classify_attempts')::int, 0) AS attempts
     FROM activity_events WHERE founder_id = $1 AND classified = false
     ORDER BY occurred_at LIMIT $2`,
    [founderId, CLASSIFY_BATCH],
  );
  if (rows.length === 0) return { processed: 0, remaining: 0 };

  const known = await q<{ name: string }>(
    `SELECT name FROM (
       SELECT name, 0 AS pri FROM projects WHERE founder_id = $1
       UNION SELECT DISTINCT project_hint, 1 FROM activity_events WHERE founder_id = $1 AND project_hint IS NOT NULL
     ) x ORDER BY pri LIMIT 80`,
    [founderId],
  );

  const user = JSON.stringify({
    stated_goal: statedGoal ?? "(not given)",
    known_projects: known.map((k) => k.name),
    conversations: rows.map((r) => ({ id: r.id, source: r.source, date: r.occurred_at.slice(0, 10), title: r.title,
      excerpt: r.excerpt ?? "" })),
    schema: "{ events: [{ id, project_name, stage, activity_type, ai_role, blocker_tag, summary, decision, idea, advice, skill_topic, shipped_signal }] }",
  });

  let result: z.infer<typeof BatchSchema>;
  try {
    result = await llmJson({ tier: "fast", system: SYSTEM, user, maxTokens: 4000 }, BatchSchema);
  } catch (e) {
    // Count the failed attempt so a poisoned batch can't loop forever, then surface the error.
    await q(`UPDATE activity_events SET metadata = jsonb_set(metadata, '{classify_attempts}', to_jsonb(COALESCE((metadata->>'classify_attempts')::int,0)+1))
             WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.id)]);
    const stuck = rows.filter((r) => r.attempts + 1 >= 3).map((r) => r.id);
    if (stuck.length) await markUnclassifiable(stuck);
    throw e;
  }

  const byId = new Map(result.events.map((e) => [e.id, e]));
  for (const r of rows) {
    const c = byId.get(r.id);
    if (!c) {
      if (r.attempts + 1 >= 3) await markUnclassifiable([r.id]);
      else await q(`UPDATE activity_events SET metadata = jsonb_set(metadata, '{classify_attempts}', to_jsonb($2::int)) WHERE id = $1`, [r.id, r.attempts + 1]);
      continue;
    }
    const activity = c.decision ? "decision" : c.activity_type;
    await q(
      `UPDATE activity_events SET classified = true, project_hint = $2, stage = $3, activity_type = $4, ai_role = $5,
         blocker_tag = $6, summary = $7, is_decision = $8, is_idea = $9, is_shipped_signal = $10,
         metadata = (metadata - 'excerpt' - 'classify_attempts') || $11::jsonb
       WHERE id = $1 AND founder_id = $12`,
      [r.id, c.project_name, c.project_name ? c.stage : null, activity, c.ai_role, c.blocker_tag, c.summary,
        Boolean(c.decision), Boolean(c.idea), c.shipped_signal,
        JSON.stringify({ decision: c.decision, idea: c.idea, advice: c.advice, skill_topic: c.skill_topic }), founderId],
    );
  }
  const left = await q<{ n: number }>(`SELECT count(*)::int AS n FROM activity_events WHERE founder_id = $1 AND classified = false`, [founderId]);
  return { processed: rows.length, remaining: left[0].n };
}

/** After 3 failed tries an event is kept but marked, so the yearbook can say it was left out. Its excerpt is still deleted. */
async function markUnclassifiable(ids: string[]) {
  await q(`UPDATE activity_events SET classified = true,
             metadata = (metadata - 'excerpt') || '{"classify_failed": true}'::jsonb WHERE id = ANY($1::uuid[])`, [ids]);
}
