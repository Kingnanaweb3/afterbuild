import { q } from "./db.js";
import type { Founder } from "./auth.js";
import { computeCards, loadYear } from "./pipeline/metrics.js";
import { asOfDate, refreshProjectStatus } from "./pipeline/projects.js";

/** Cards whose numbers can change the moment an agent logs a task. Their AI-written text is kept. */
const LIVE_KEYS = ["timeline", "shipped_stalled_dropped", "agent_record", "ai_workforce"];

/**
 * Recomputes the live cards without any AI call, so a log_activity from an agent shows up in the
 * agent record right away (the demo's MCP moment). A full rebuild re-writes the words later.
 */
export async function refreshLiveCards(f: Founder) {
  const year = f.review_year;
  const asOf = asOfDate(f);
  await refreshProjectStatus(f.id, asOf);
  const existing = await q<{ card_key: string }>(`SELECT card_key FROM insights WHERE founder_id = $1 AND year = $2 AND card_key = ANY($3)`,
    [f.id, year, LIVE_KEYS]);
  if (existing.length === 0) return { updated: 0 };
  const data = await loadYear(f.id, year, asOf);
  const { cards, opening } = computeCards(data, { asOf, year, statedGoal: f.stated_goal });
  let updated = 0;
  for (const c of cards.filter((c) => existing.some((e) => e.card_key === c.card_key))) {
    await q(`UPDATE insights SET title = $4, numbers = $5, items = $6, evidence_event_ids = $7::uuid[], enough_data = $8
             WHERE founder_id = $1 AND year = $2 AND card_key = $3`,
      [f.id, year, c.card_key, c.title, JSON.stringify(c.numbers), JSON.stringify(c.items), c.evidence_event_ids, c.enough_data]);
    updated++;
  }
  await q(`UPDATE reports SET generated = jsonb_set(jsonb_set(generated, '{opening}', $3::jsonb), '{live_updated_at}', to_jsonb(now()::text))
           WHERE founder_id = $1 AND year = $2`, [f.id, year, JSON.stringify(opening)]);
  return { updated };
}
