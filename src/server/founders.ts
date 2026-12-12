import { q, q1, tx, type Queryable } from "./db.js";
import { HttpError } from "./http.js";
import { API_KEY_PREFIX, hashToken, newToken, SESSION_PREFIX, type Founder } from "./auth.js";

/** Fixed id of the seeded sample founder (see migration 0002). Visitors get their own copy of it. */
export const SAMPLE_TEMPLATE_ID = "0a0a0a0a-0000-4000-8000-000000000001";

export async function createFounder(input: { display_name?: string | null; stated_goal?: string | null; review_year?: number }) {
  const token = newToken(SESSION_PREFIX);
  const f = await q1<{ id: string }>(
    `INSERT INTO founders (display_name, stated_goal, stated_goal_set_at, review_year, session_token_hash)
     VALUES ($1, $2, CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, $3, $4) RETURNING id`,
    [input.display_name ?? null, input.stated_goal ?? null, input.review_year ?? 2026, hashToken(token)]);
  return { founder_id: f!.id, session_token: token };
}

export async function updateFounder(f: Founder, patch: { display_name?: string | null; stated_goal?: string | null }) {
  if (patch.stated_goal !== undefined) {
    await q(`UPDATE founders SET stated_goal = $2, stated_goal_set_at = now() WHERE id = $1`, [f.id, patch.stated_goal]);
    // The goal changed, so every project needs re-tagging against it.
    await q(`UPDATE projects SET on_goal = NULL WHERE founder_id = $1`, [f.id]);
  }
  if (patch.display_name !== undefined) await q(`UPDATE founders SET display_name = $2 WHERE id = $1`, [f.id, patch.display_name]);
}

export async function deleteFounder(founderId: string) {
  // ON DELETE CASCADE removes sources, events, projects, insights, reports, keys and tool settings.
  await q(`DELETE FROM founders WHERE id = $1 AND is_sample_template = false`, [founderId]);
}

export async function summary(founderId: string) {
  const counts = await q1<any>(
    `SELECT (SELECT count(*)::int FROM activity_events WHERE founder_id = $1) AS events,
            (SELECT count(*)::int FROM activity_events WHERE founder_id = $1 AND classified = false) AS unclassified,
            (SELECT count(*)::int FROM projects WHERE founder_id = $1) AS projects,
            (SELECT count(*)::int FROM api_keys WHERE founder_id = $1 AND revoked_at IS NULL) AS api_keys`, [founderId]);
  const sources = await q(`SELECT id, kind, label, status, item_count, error, created_at FROM sources WHERE founder_id = $1 ORDER BY created_at`, [founderId]);
  return { counts, sources };
}

/**
 * Gives a visitor their own copy of the sample founder, so they can click around, connect an agent and
 * log tasks without touching anyone else's data. If the template's yearbook is already built, the copy is ready at once.
 */
export async function cloneSample() {
  const tpl = await q1<{ id: string }>(`SELECT id FROM founders WHERE id = $1 AND is_sample_template`, [SAMPLE_TEMPLATE_ID]);
  if (!tpl) throw new HttpError(503, "sample_missing", "The sample founder hasn't been seeded. The 0002 migration runs on deploy.");
  const token = newToken(SESSION_PREFIX);
  const founderId = await tx(async (c) => {
    const f = await q1<{ id: string }>(
      `INSERT INTO founders (display_name, stated_goal, stated_goal_set_at, review_year, review_as_of, is_sample, session_token_hash)
       SELECT display_name, stated_goal, stated_goal_set_at, review_year, review_as_of, true, $2 FROM founders WHERE id = $1 RETURNING id`,
      [SAMPLE_TEMPLATE_ID, hashToken(token)], c);
    await copyFounderData(SAMPLE_TEMPLATE_ID, f!.id, c);
    return f!.id;
  });
  return { founder_id: founderId, session_token: token };
}

/** Copies every row of one founder to another with fresh ids, remapping event/insight references. */
export async function copyFounderData(fromId: string, toId: string, c: Queryable) {
  await q(`CREATE TEMP TABLE pmap ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM projects WHERE founder_id = $1`, [fromId], c);
  await q(`CREATE TEMP TABLE emap ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM activity_events WHERE founder_id = $1`, [fromId], c);
  await q(`CREATE TEMP TABLE imap ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM insights WHERE founder_id = $1`, [fromId], c);
  await q(`INSERT INTO projects (id, founder_id, name, slug, repo, on_goal, status, stage_reached, first_seen, last_seen, first_shipped_at)
           SELECT m.new_id, $2, name, slug, repo, on_goal, status, stage_reached, first_seen, last_seen, first_shipped_at
           FROM projects p JOIN pmap m ON m.old_id = p.id WHERE p.founder_id = $1`, [fromId, toId], c);
  await q(`INSERT INTO activity_events (id, founder_id, source, actor_type, actor_name, occurred_at, project_id, activity_type, title, summary,
             outcome, evidence_ref, stage, blocker_tag, ai_tool, ai_role, is_decision, is_idea, is_shipped_signal, project_hint, classified, metadata)
           SELECT m.new_id, $2, source, actor_type, actor_name, occurred_at, pm.new_id, activity_type, title, summary,
             outcome, evidence_ref, stage, blocker_tag, ai_tool, ai_role, is_decision, is_idea, is_shipped_signal, project_hint, classified, metadata
           FROM activity_events e JOIN emap m ON m.old_id = e.id LEFT JOIN pmap pm ON pm.old_id = e.project_id
           WHERE e.founder_id = $1`, [fromId, toId], c);
  await q(`INSERT INTO sources (founder_id, kind, label, item_count) SELECT $2, kind, label, item_count FROM sources WHERE founder_id = $1`, [fromId, toId], c);
  await q(`INSERT INTO ai_tools (founder_id, name, category, is_paid, monthly_cost) SELECT $2, name, category, is_paid, monthly_cost FROM ai_tools WHERE founder_id = $1`, [fromId, toId], c);
  await q(`INSERT INTO insights (id, founder_id, year, category, card_key, chapter, title, body, numbers, items, evidence_event_ids, is_private, enough_data, sort)
           SELECT m.new_id, $2, year, category, card_key, chapter, title, body, numbers, items,
             ARRAY(SELECT em.new_id FROM unnest(i.evidence_event_ids) WITH ORDINALITY u(eid, ord) JOIN emap em ON em.old_id = u.eid ORDER BY u.ord),
             is_private, enough_data, sort
           FROM insights i JOIN imap m ON m.old_id = i.id WHERE i.founder_id = $1`, [fromId, toId], c);
  await q(`INSERT INTO recommendations (founder_id, year, title, body, based_on_insight_ids, sort)
           SELECT $2, year, title, body, ARRAY(SELECT im.new_id FROM unnest(r.based_on_insight_ids) u(iid) JOIN imap im ON im.old_id = u.iid), sort
           FROM recommendations r WHERE r.founder_id = $1`, [fromId, toId], c);
  // A finished yearbook gets its own share link on the copy (share links are unique and start switched off).
  await q(`INSERT INTO reports (founder_id, year, status, pending_steps, theme, summary, generated, ai_status, generated_at, share_slug)
           SELECT $2, year, status, pending_steps, theme, summary, generated, ai_status, generated_at,
                  CASE WHEN status = 'ready' THEN substr(md5(gen_random_uuid()::text), 1, 10) END
           FROM reports WHERE founder_id = $1`, [fromId, toId], c);
  // Event, project and insight ids inside card items are remapped too, so "Show me" works on the copy.
  const rows = await q<{ id: string; items: any }>(`SELECT id, items FROM insights WHERE founder_id = $1`, [toId], c);
  if (rows.length) {
    const map = new Map((await q<{ old_id: string; new_id: string }>(
      `SELECT old_id, new_id FROM emap UNION ALL SELECT old_id, new_id FROM pmap UNION ALL SELECT old_id, new_id FROM imap`, [], c))
      .map((r) => [r.old_id, r.new_id]));
    for (const r of rows) {
      const text = JSON.stringify(r.items).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => map.get(id) ?? id);
      await q(`UPDATE insights SET items = $2::jsonb WHERE id = $1`, [r.id, text], c);
    }
  }
}

/**
 * The first visitor whose sample copy finishes building hands its yearbook back to the template,
 * so later visitors get a finished yearbook instantly instead of spending AI credits again.
 */
export async function promoteSampleYearbook(founderId: string, year: number) {
  const tplReady = await q1<{ status: string }>(`SELECT status FROM reports WHERE founder_id = $1 AND year = $2`, [SAMPLE_TEMPLATE_ID, year]);
  if (tplReady?.status === "ready") return false;
  const same = await q1<{ a: number; b: number }>(
    `SELECT (SELECT count(*)::int FROM activity_events WHERE founder_id = $1) AS a,
            (SELECT count(*)::int FROM activity_events WHERE founder_id = $2) AS b`, [founderId, SAMPLE_TEMPLATE_ID]);
  if (!same || same.a !== same.b) return false; // the copy has extra agent tasks; don't leak them into the template
  const failed = await q1<{ n: number }>(
    `SELECT count(*)::int AS n FROM reports r, jsonb_each(r.ai_status) s WHERE r.founder_id = $1 AND r.year = $2 AND s.value->>'status' = 'failed'`,
    [founderId, year]);
  if (failed && failed.n > 0) return false; // only a fully written yearbook becomes the shared sample
  await tx(async (c) => {
    await q(`DELETE FROM recommendations WHERE founder_id = $1`, [SAMPLE_TEMPLATE_ID], c);
    await q(`DELETE FROM insights WHERE founder_id = $1`, [SAMPLE_TEMPLATE_ID], c);
    await q(`DELETE FROM reports WHERE founder_id = $1`, [SAMPLE_TEMPLATE_ID], c);
    // Map the copy's event ids back to the template's by their shared evidence_ref.
    await q(`CREATE TEMP TABLE back ON COMMIT DROP AS
             SELECT c.id AS old_id, t.id AS new_id FROM activity_events c JOIN activity_events t
               ON t.founder_id = $2 AND t.source = c.source AND t.evidence_ref = c.evidence_ref WHERE c.founder_id = $1`,
      [founderId, SAMPLE_TEMPLATE_ID], c);
    await q(`CREATE TEMP TABLE iback ON COMMIT DROP AS SELECT id AS old_id, gen_random_uuid() AS new_id FROM insights WHERE founder_id = $1`, [founderId], c);
    await q(`INSERT INTO insights (id, founder_id, year, category, card_key, chapter, title, body, numbers, items, evidence_event_ids, is_private, enough_data, sort)
             SELECT m.new_id, $2, year, category, card_key, chapter, title, body, numbers, items,
               ARRAY(SELECT b.new_id FROM unnest(i.evidence_event_ids) WITH ORDINALITY u(eid, ord) JOIN back b ON b.old_id = u.eid ORDER BY u.ord),
               is_private, enough_data, sort FROM insights i JOIN iback m ON m.old_id = i.id WHERE i.founder_id = $1`, [founderId, SAMPLE_TEMPLATE_ID], c);
    await q(`INSERT INTO recommendations (founder_id, year, title, body, based_on_insight_ids, sort)
             SELECT $2, year, title, body, ARRAY(SELECT ib.new_id FROM unnest(r.based_on_insight_ids) u(iid) JOIN iback ib ON ib.old_id = u.iid), sort
             FROM recommendations r WHERE founder_id = $1`, [founderId, SAMPLE_TEMPLATE_ID], c);
    await q(`INSERT INTO reports (founder_id, year, status, pending_steps, theme, summary, generated, ai_status, generated_at)
             SELECT $2, year, status, '{}', theme, summary, generated, ai_status, generated_at FROM reports WHERE founder_id = $1`, [founderId, SAMPLE_TEMPLATE_ID], c);
    const map = new Map((await q<{ old_id: string; new_id: string }>(`SELECT old_id, new_id FROM back`, [], c)).map((r) => [r.old_id, r.new_id]));
    for (const r of await q<{ id: string; items: any }>(`SELECT id, items FROM insights WHERE founder_id = $1`, [SAMPLE_TEMPLATE_ID], c)) {
      const text = JSON.stringify(r.items).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => map.get(id) ?? id);
      await q(`UPDATE insights SET items = $2::jsonb WHERE id = $1`, [r.id, text], c);
    }
    // Project ids in card items belong to the copy; map them by slug.
    const pmap = await q<{ old_id: string; new_id: string }>(
      `SELECT c.id AS old_id, t.id AS new_id FROM projects c JOIN projects t ON t.founder_id = $2 AND t.slug = c.slug WHERE c.founder_id = $1`,
      [founderId, SAMPLE_TEMPLATE_ID], c);
    if (pmap.length) {
      const pm = new Map(pmap.map((r) => [r.old_id, r.new_id]));
      for (const r of await q<{ id: string; items: any }>(`SELECT id, items FROM insights WHERE founder_id = $1`, [SAMPLE_TEMPLATE_ID], c)) {
        const text = JSON.stringify(r.items).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => pm.get(id) ?? id);
        await q(`UPDATE insights SET items = $2::jsonb WHERE id = $1`, [r.id, text], c);
      }
    }
  });
  return true;
}

export async function createApiKey(founderId: string, name: string) {
  const key = newToken(API_KEY_PREFIX);
  const row = await q1<{ id: string; created_at: string }>(
    `INSERT INTO api_keys (founder_id, name, key_prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
    [founderId, name, key.slice(0, 14), hashToken(key)]);
  return { id: row!.id, name, key, key_prefix: key.slice(0, 14), created_at: row!.created_at };
}
