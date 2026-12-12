import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q, q1 } from "../src/server/db.js";
import { setLlm } from "../src/server/ai/gateway.js";
import { SAMPLE_TEMPLATE_ID } from "../src/server/founders.js";
import { computeCards, loadPeriod } from "../src/server/pipeline/metrics.js";
import { refreshProjectStatus } from "../src/server/pipeline/projects.js";
import { asOfDate, makePeriod } from "../src/server/period.js";

const YEAR_2026 = makePeriod("2026-01-01", "2026-12-31", "this_year");
import { fakeLlm } from "./fake-llm.js";
import { api, buildAll } from "./helpers.js";

const card = (cards: any[], key: string) => cards.find((c) => c.card_key === key);

describe("sample founder (migration 0002)", () => {
  const fake = fakeLlm();
  beforeAll(async () => {
    setLlm(fake.llm);
    // Other test files may already have promoted a yearbook to the template; start this file from the seeded state.
    for (const t of ["recommendations", "insights", "reports"]) await q(`DELETE FROM ${t} WHERE founder_id = $1`, [SAMPLE_TEMPLATE_ID]);
  });
  afterAll(() => setLlm(null));

  it("is seeded with the year the spec describes", async () => {
    const f = await q1<any>(`SELECT * FROM founders WHERE id = $1`, [SAMPLE_TEMPLATE_ID]);
    expect(f.stated_goal).toBe("Build a profitable AI tool for small businesses");
    expect([f.period_preset, f.period_start.toISOString().slice(0, 10), f.period_end.toISOString().slice(0, 10)])
      .toEqual(["this_year", "2026-01-01", "2026-12-31"]);
    const asOf = asOfDate({ review_as_of: "2026-12-12" }, YEAR_2026);
    const data = await loadPeriod(SAMPLE_TEMPLATE_ID, YEAR_2026);
    const { cards, opening } = computeCards(data, { asOf, period: YEAR_2026, statedGoal: f.stated_goal });

    expect(opening).toMatchObject({ projects_found: 18, products_shipped: 5 });
    expect(card(cards, "shipped_stalled_dropped").numbers).toMatchObject({ shipped: 5, stalled: 9, dropped: 4, active: 0 });
    expect(card(cards, "biggest_discovery").title).toBe("You planned 18 projects and shipped 5");
    expect(card(cards, "stall_pattern").numbers.most_common_last_stage).toBe("deploying");
    expect(card(cards, "repeated_blockers").items[0]).toMatchObject({ tag: "auth", project_count: 4 });
    const goal = card(cards, "goal_vs_reality").numbers.on_goal_pct;
    expect(goal).toBeGreaterThanOrEqual(35);
    expect(goal).toBeLessThanOrEqual(48);
    const pace = card(cards, "your_pace").numbers.by_part;
    expect(pace[0].median_days_to_ship).toBe(60);
    expect(pace[3].median_days_to_ship).toBe(35);
    expect(card(cards, "your_pace").title).toBe("You shipped 42% faster in Q4 than in Q1");
    const overlap = card(cards, "overlap");
    expect(overlap.items[0].role).toBe("research");
    expect(overlap.items[0].tools.map((t: any) => t.tool).sort()).toEqual(["chatgpt", "claude", "research-agent"]);
    expect(overlap.numbers).toMatchObject({ paid_overlapping_tools: 2, monthly_cost_of_overlapping_paid_tools: 40 });
    const agents = card(cards, "agent_record").items;
    expect(agents.map((a: any) => a.agent).sort()).toEqual(["automation-agent", "coding-agent", "research-agent"]);
    expect(agents.every((a: any) => a.completed > 0 && a.failed > 0)).toBe(true);
    expect(agents.some((a: any) => a.retried > 0)).toBe(true);
    const auto = agents.find((a: any) => a.agent === "automation-agent");
    expect(auto.top_failure_reasons[0]).toMatchObject({ reason: "Stripe webhook signature check failed" });
    expect(auto.top_failure_reasons[0].count).toBeGreaterThanOrEqual(3);
    expect(card(cards, "decision_log").numbers.stops).toBe(2);
  });

  it("has project rows that match what the status rules compute", async () => {
    const before = await q(`SELECT name, status, stage_reached, first_seen, last_seen, first_shipped_at FROM projects WHERE founder_id = $1 ORDER BY name`, [SAMPLE_TEMPLATE_ID]);
    // Check on a copy so the template itself is untouched.
    const { body } = await api("POST", "/sample");
    const me = await api("GET", "/me", { token: body.session_token });
    await refreshProjectStatus(me.body.founder.id, asOfDate({ review_as_of: "2026-12-12" }, YEAR_2026), YEAR_2026);
    const after = await q(`SELECT name, status, stage_reached, first_seen, last_seen, first_shipped_at FROM projects WHERE founder_id = $1 ORDER BY name`, [me.body.founder.id]);
    expect(after).toEqual(before);
  });

  it("builds a full yearbook for a visitor copy, promotes it, and later copies are ready at once", async () => {
    const { body } = await api("POST", "/sample");
    const token = body.session_token;
    const steps = await buildAll(token);
    expect(steps.map((s) => s.step)).toEqual(["classify", "cluster", "status", "goals", "metrics", "ideas", "followthrough", "skills",
      "write_1", "write_2", "write_3", "write_opening", "recommend", "finalize"]);
    expect(steps.every((s) => !s.ai_error)).toBe(true);
    expect(steps.at(-1).detail.promoted_to_sample_template).toBe(true);

    const yb = await api("GET", "/yearbook", { token });
    expect(yb.status).toBe(200);
    expect(yb.body.opening.headline).toBe("Your 2026 was a year of starting more than you finished.");
    expect(yb.body.chapters).toHaveLength(4);
    const all = yb.body.chapters.flatMap((c: any) => c.cards);
    expect(card(all, "buried_ideas").numbers.ideas).toBe(5);
    // Evidence the model invented was dropped; only real candidate ids remain.
    expect(card(all, "buried_ideas").items.every((i: any) => i.event_ids.length === 1)).toBe(true);
    expect(card(all, "timeline").body).toMatch(/^About /);
    expect(yb.body.recommendations.length).toBe(3);

    // Template is now ready; a new visitor gets the finished yearbook without any AI calls.
    const callsBefore = fake.calls.length;
    const second = await api("POST", "/sample");
    const yb2 = await api("GET", "/yearbook", { token: second.body.session_token });
    expect(yb2.body.status).toBe("ready");
    expect(fake.calls.length).toBe(callsBefore);
    expect(yb2.body.share.slug).toMatch(/^[a-f0-9]{10}$/);
    const me2 = await api("GET", "/me", { token: second.body.session_token });
    const ids2 = new Set((await q<{ id: string }>(`SELECT id FROM activity_events WHERE founder_id = $1`, [me2.body.founder.id])).map((r) => r.id));
    const ev = card(yb2.body.chapters.flatMap((c: any) => c.cards), "shipped_stalled_dropped").evidence_event_ids;
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((id: string) => ids2.has(id))).toBe(true); // evidence points at the copy's own events
  });
});
