import { q } from "./db.js";
import type { Founder } from "./auth.js";
import { computeCards, loadPeriod } from "./pipeline/metrics.js";
import { refreshProjectStatus } from "./pipeline/projects.js";
import { asOfDate, founderPeriod } from "./period.js";

/** Cards whose numbers can change the moment an agent logs a task. Their AI-written text is kept. */
const LIVE_KEYS = ["timeline", "shipped_stalled_dropped", "agent_record", "ai_workforce"];

/**
 * Recomputes the live cards without any AI call, so a log_activity from an agent shows up in the
 * agent record right away (the demo's MCP moment). A full rebuild re-writes the words later.
 */
export async function refreshLiveCards(f: Founder) {
  const period = founderPeriod(f);
  const asOf = asOfDate(f, period);
  await refreshProjectStatus(f.id, asOf, period);
  const existing = await q<{ card_key: string }>(`SELECT card_key FROM insights WHERE founder_id = $1 AND card_key = ANY($2)`,
    [f.id, LIVE_KEYS]);
  if (existing.length === 0) return { updated: 0 };
  const data = await loadPeriod(f.id, period);
  const { cards, opening } = computeCards(data, { asOf, period, statedGoal: f.stated_goal });
  let updated = 0;
  for (const c of cards.filter((c) => existing.some((e) => e.card_key === c.card_key))) {
    await q(`UPDATE insights SET title = $3, numbers = $4, items = $5, evidence_event_ids = $6::uuid[], enough_data = $7
             WHERE founder_id = $1 AND card_key = $2`,
      [f.id, c.card_key, c.title, JSON.stringify(c.numbers), JSON.stringify(c.items), c.evidence_event_ids, c.enough_data]);
    updated++;
  }
  await q(`UPDATE reports SET generated = jsonb_set(jsonb_set(generated, '{opening}', $2::jsonb), '{live_updated_at}', to_jsonb(now()::text))
           WHERE founder_id = $1`, [f.id, JSON.stringify(opening)]);
  return { updated };
}
