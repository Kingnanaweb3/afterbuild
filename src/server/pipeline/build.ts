import { randomBytes } from "node:crypto";
import { z } from "zod";
import { q, q1 } from "../db.js";
import { AiError, llmJson } from "../ai/gateway.js";
import type { Founder } from "../auth.js";
import { classifyBatch } from "./classify.js";
import { aiCandidates, computeCards, loadPeriod, type Card } from "./metrics.js";
import { promoteSampleYearbook } from "../founders.js";
import { clusterProjects, refreshProjectStatus, tagProjectGoals } from "./projects.js";
import { asOfDate, founderPeriod, type Period } from "../period.js";

/**
 * The yearbook is built in small steps so each HTTP call stays well inside a function's time limit.
 * The client (or the MCP tool) calls runStep until done. Steps that only add AI wording are allowed to fail:
 * the failure is recorded in reports.ai_status and shown to the user, and the numeric cards still render.
 */
export const ALL_STEPS = [
  "classify", "cluster", "status", "goals", "metrics", "ideas", "followthrough", "skills",
  "write_1", "write_2", "write_3", "write_opening", "recommend", "finalize",
] as const;
type Step = (typeof ALL_STEPS)[number];
const AI_OPTIONAL: Step[] = ["goals", "ideas", "followthrough", "skills", "write_1", "write_2", "write_3", "write_opening", "recommend"];

export const STEP_LABELS: Record<Step, string> = {
  classify: "Reading your AI chats", cluster: "Grouping work into projects", status: "Working out what shipped",
  goals: "Comparing projects with your goal", metrics: "Counting your period", ideas: "Finding buried ideas",
  followthrough: "Checking AI advice you used", skills: "Separating your skills from your AI's work",
  write_1: "Writing chapter 1", write_2: "Writing chapter 2", write_3: "Writing chapter 3",
  write_opening: "Choosing your theme", recommend: "Writing what to do next", finalize: "Binding the yearbook",
};

type Report = { id: string; pending_steps: Step[]; status: string; ai_status: Record<string, any>; share_slug: string | null };

export async function ensureReport(founderId: string, p: Period): Promise<Report> {
  const r = await q1<Report>(
    `INSERT INTO reports (founder_id, period_start, period_end, pending_steps) VALUES ($1, $2, $3, $4)
     ON CONFLICT (founder_id) DO UPDATE SET updated_at = reports.updated_at
     RETURNING id, pending_steps, status, ai_status, share_slug`,
    [founderId, p.start_date, p.end_date, [...ALL_STEPS]]);
  return r!;
}

/** Called after any import or MCP-driven rebuild: queue every step again. Classification is kept per event. */
export async function queueRebuild(founderId: string, p: Period) {
  await ensureReport(founderId, p);
  await q(`UPDATE reports SET pending_steps = $2, status = 'building', ai_status = '{}'::jsonb, updated_at = now(),
             period_start = $3, period_end = $4
           WHERE founder_id = $1`, [founderId, [...ALL_STEPS], p.start_date, p.end_date]);
}

export type StepResult = {
  done: boolean; step: Step | null; label: string | null; remaining_steps: number; progress: number;
  detail?: unknown; ai_error?: string;
};

export async function runStep(f: Founder): Promise<StepResult> {
  const period = founderPeriod(f);
  const report = await ensureReport(f.id, period);
  const pending = report.pending_steps;
  if (pending.length === 0) return { done: true, step: null, label: null, remaining_steps: 0, progress: 1 };
  const step = pending[0];
  const asOf = asOfDate(f, period);
  let detail: unknown;
  let aiError: string | undefined;
  let finished = true;

  try {
    detail = await execute(step, f, period, asOf);
    if (step === "classify" && (detail as any).remaining > 0) finished = false;
  } catch (e) {
    if (e instanceof AiError && AI_OPTIONAL.includes(step)) {
      aiError = e.message;
      await q(`UPDATE reports SET ai_status = ai_status || jsonb_build_object($2::text, jsonb_build_object('status','failed','error',$3::text))
               WHERE founder_id = $1`, [f.id, step, e.message]);
    } else {
      throw e;
    }
  }
  if (!aiError && AI_OPTIONAL.includes(step)) {
    await q(`UPDATE reports SET ai_status = ai_status || jsonb_build_object($2::text, jsonb_build_object('status','ok'))
             WHERE founder_id = $1`, [f.id, step]);
  }
  const rest = finished ? pending.slice(1) : pending;
  await q(`UPDATE reports SET pending_steps = $2, updated_at = now() WHERE founder_id = $1`, [f.id, rest]);
  return {
    done: rest.length === 0, step, label: STEP_LABELS[step], remaining_steps: rest.length,
    progress: +(1 - rest.length / ALL_STEPS.length).toFixed(2), detail, ...(aiError ? { ai_error: aiError } : {}),
  };
}

/**
 * Runs steps until done or the time budget is spent. Used by the MCP generate_review tool.
 * A new step starts only if the slowest step so far would still finish inside the budget, so one call
 * stays under the function time limit (10 seconds by default on Netlify).
 */
export async function runUntil(f: Founder, budgetMs = functionBudgetMs()) {
  const start = Date.now();
  let last: StepResult | undefined;
  let slowest = 0;
  const errors: string[] = [];
  while (!last || Date.now() - start + slowest * 1.2 < budgetMs) {
    const t0 = Date.now();
    last = await runStep(f);
    slowest = Math.max(slowest, Date.now() - t0);
    if (last.ai_error) errors.push(`${last.step}: ${last.ai_error}`);
    if (last.done) break;
  }
  return { ...last, ai_errors: errors };
}

/** Time one function call may spend on build steps. Raise it if your Netlify plan allows longer functions. */
export function functionBudgetMs() {
  return Number(process.env.AFTERBUILD_STEP_BUDGET_MS) || 7000;
}

async function execute(step: Step, f: Founder, period: Period, asOf: Date): Promise<unknown> {
  switch (step) {
    case "classify": return classifyBatch(f.id, f.stated_goal);
    case "cluster": return clusterProjects(f.id);
    case "status": return refreshProjectStatus(f.id, asOf, period);
    case "goals": return tagProjectGoals(f.id, f.stated_goal);
    case "metrics": return stepMetrics(f, period, asOf);
    case "ideas": return stepIdeas(f, period, asOf);
    case "followthrough": return stepFollowthrough(f, period, asOf);
    case "skills": return stepSkills(f, period, asOf);
    case "write_1": return stepWrite(f, period, 1);
    case "write_2": return stepWrite(f, period, 2);
    case "write_3": return stepWrite(f, period, 3);
    case "write_opening": return stepOpening(f, period);
    case "recommend": return stepRecommend(f, period);
    case "finalize": return stepFinalize(f, period, asOf);
  }
}

async function saveCard(founderId: string, c: Card) {
  await q(
    `INSERT INTO insights (founder_id, category, card_key, chapter, title, body, numbers, items, evidence_event_ids, is_private, enough_data, sort)
     VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8::uuid[],$9,$10,$11)
     ON CONFLICT (founder_id, card_key) DO UPDATE SET category = EXCLUDED.category, chapter = EXCLUDED.chapter,
       title = EXCLUDED.title, body = NULL, numbers = EXCLUDED.numbers, items = EXCLUDED.items,
       evidence_event_ids = EXCLUDED.evidence_event_ids, is_private = EXCLUDED.is_private, enough_data = EXCLUDED.enough_data, sort = EXCLUDED.sort`,
    [founderId, c.category, c.card_key, c.chapter, c.title, JSON.stringify(c.numbers), JSON.stringify(c.items),
      c.evidence_event_ids, c.is_private, c.enough_data, c.sort]);
}

async function stepMetrics(f: Founder, period: Period, asOf: Date) {
  const data = await loadPeriod(f.id, period);
  const { cards, opening } = computeCards(data, { asOf, period, statedGoal: f.stated_goal });
  await q(`DELETE FROM insights WHERE founder_id = $1`, [f.id]);
  await q(`DELETE FROM recommendations WHERE founder_id = $1`, [f.id]);
  for (const c of cards) await saveCard(f.id, c);
  // Placeholders for the AI-judged cards so the yearbook layout is complete even before those steps run.
  const placeholders: Card[] = [
    { card_key: "buried_ideas", category: "buried_ideas", chapter: 3, title: "Ideas you left in your chats", numbers: {}, items: [], evidence_event_ids: [], is_private: true, enough_data: false, sort: 50 },
    { card_key: "ai_followthrough", category: "ai_followthrough", chapter: 3, title: "Advice you used vs advice you dropped", numbers: { best_effort: true }, items: [], evidence_event_ids: [], is_private: false, enough_data: false, sort: 51 },
    { card_key: "skills", category: "skills", chapter: 3, title: "Skills you built and work your AI did", numbers: {}, items: [], evidence_event_ids: [], is_private: false, enough_data: false, sort: 52 },
  ];
  for (const c of placeholders) await saveCard(f.id, c);
  await q(`UPDATE reports SET generated = jsonb_set(generated, '{opening}', $2::jsonb) WHERE founder_id = $1`,
    [f.id, JSON.stringify(opening)]);
  return { cards: cards.length, opening };
}

async function updateAiCard(founderId: string, key: string, patch: { title?: string; numbers?: object; items?: unknown[]; evidence?: string[]; enough?: boolean }) {
  await q(`UPDATE insights SET title = COALESCE($3, title), numbers = COALESCE($4::jsonb, numbers), items = COALESCE($5::jsonb, items),
             evidence_event_ids = COALESCE($6::uuid[], evidence_event_ids), enough_data = COALESCE($7, enough_data)
           WHERE founder_id = $1 AND card_key = $2`,
    [founderId, key, patch.title ?? null, patch.numbers ? JSON.stringify(patch.numbers) : null,
      patch.items ? JSON.stringify(patch.items) : null, patch.evidence ?? null, patch.enough ?? null]);
}

/** Keep only event ids that really were in the candidate list, so the model can't point at evidence that doesn't exist. */
const keepKnown = (ids: string[], known: Set<string>) => ids.filter((id) => known.has(id));

const IdeasSchema = z.object({
  enough_data: z.boolean(),
  ideas: z.array(z.object({ title: z.string().max(80), why_it_matters: z.string().max(200), event_ids: z.array(z.string()).min(1) })).max(5),
});

async function stepIdeas(f: Founder, period: Period, asOf: Date) {
  const data = await loadPeriod(f.id, period);
  const { ideas, projectNames } = aiCandidates(data);
  if (ideas.length === 0) return { skipped: "no unbuilt ideas found" };
  const out = await llmJson({ tier: "fast", maxTokens: 1500,
    system: "From ideas a founder discussed with AI but never turned into projects, pick the strongest five. Rank by how often and how seriously each came up. Merge duplicates. Never pick an idea that matches an existing project.",
    user: JSON.stringify({ existing_projects: projectNames, ideas: ideas.slice(0, 100),
      schema: "{ enough_data, ideas: [{ title, why_it_matters, event_ids }] }" }) }, IdeasSchema);
  const known = new Set(ideas.map((i) => i.event_id));
  const byId = new Map(ideas.map((i) => [i.event_id, i]));
  const items = out.ideas.map((i) => {
    const ids = keepKnown(i.event_ids, known);
    const first = ids.map((id) => byId.get(id)!).sort((a, b) => a.date.localeCompare(b.date))[0];
    return { title: i.title, why_it_matters: i.why_it_matters, mentions: ids.length, first_mentioned: first?.date ?? null,
      source: first?.source ?? null, event_ids: ids };
  }).filter((i) => i.event_ids.length > 0);
  await updateAiCard(f.id, "buried_ideas", {
    title: items.length ? `${items.length} idea${items.length === 1 ? "" : "s"} you left in your chats` : "No strong unbuilt ideas found",
    numbers: { ideas: items.length, candidates: ideas.length }, items, evidence: items.flatMap((i) => i.event_ids),
    enough: out.enough_data && items.length > 0 });
  return { ideas: items.length };
}

const FollowSchema = z.object({
  confidence: z.enum(["high", "medium", "low"]),
  used: z.array(z.object({ advice: z.string().max(160), outcome: z.string().max(160), event_ids: z.array(z.string()).min(1) })).max(4),
  dropped: z.array(z.object({ advice: z.string().max(160), event_ids: z.array(z.string()).min(1) })).max(4),
});

async function stepFollowthrough(f: Founder, period: Period, asOf: Date) {
  const data = await loadPeriod(f.id, period);
  const { advice } = aiCandidates(data);
  if (advice.length < 3) return { skipped: "fewer than 3 pieces of concrete advice" };
  const later = data.events.filter((e) => e.project_id).map((e) => ({ event_id: e.id, date: new Date(e.occurred_at).toISOString().slice(0, 10),
    project_id: e.project_id, text: (e.summary ?? e.title).slice(0, 120) })).slice(-60);
  const out = await llmJson({ tier: "fast", maxTokens: 900,
    system: "Check whether concrete advice an AI gave a founder was acted on later. Use later events as evidence of use, and note whether the related project shipped. This is best effort: set confidence to low if the evidence is thin.",
    user: JSON.stringify({ advice: advice.slice(0, 20), later_events: later, schema: "{ confidence, used: [{ advice, outcome, event_ids }], dropped: [{ advice, event_ids }] }" }) }, FollowSchema);
  const known = new Set([...advice.map((a) => a.event_id), ...later.map((l) => l.event_id)]);
  const used = out.used.map((u) => ({ ...u, event_ids: keepKnown(u.event_ids, known) })).filter((u) => u.event_ids.length);
  const dropped = out.dropped.map((u) => ({ ...u, event_ids: keepKnown(u.event_ids, known) })).filter((u) => u.event_ids.length);
  const enough = out.confidence !== "low" && used.length + dropped.length > 0;
  await updateAiCard(f.id, "ai_followthrough", {
    title: enough ? `You used ${used.length} pieces of AI advice and dropped ${dropped.length}` : "Not enough signal to check AI advice",
    numbers: { best_effort: true, confidence: out.confidence, used: used.length, dropped: dropped.length },
    items: [{ kind: "used", entries: used }, { kind: "dropped", entries: dropped }],
    evidence: [...used, ...dropped].flatMap((u) => u.event_ids), enough });
  return { confidence: out.confidence };
}

const SkillsSchema = z.object({
  enough_data: z.boolean(),
  skills_built: z.array(z.object({ skill: z.string().max(60), evidence: z.string().max(160), event_ids: z.array(z.string()).min(1) })).max(6),
  ai_did_for_you: z.array(z.object({ work: z.string().max(60), evidence: z.string().max(160), event_ids: z.array(z.string()).min(1) })).max(6),
});

async function stepSkills(f: Founder, period: Period, asOf: Date) {
  const data = await loadPeriod(f.id, period);
  const { skills, ownWork } = aiCandidates(data);
  if (skills.length < 3) return { skipped: "fewer than 3 learning topics" };
  const out = await llmJson({ tier: "fast", maxTokens: 900,
    system: "List topics the founder researched or asked AI about. For each, decide whether later events show the founder doing it themselves (their own commits or decisions) or whether the AI kept doing it each time. Keep the tone neutral.",
    user: JSON.stringify({ topics: skills.slice(0, 40), own_work: ownWork.slice(-40).map((o) => ({ ...o, title: o.title.slice(0, 100) })), schema: "{ enough_data, skills_built: [{ skill, evidence, event_ids }], ai_did_for_you: [{ work, evidence, event_ids }] }" }) }, SkillsSchema);
  const known = new Set([...skills.map((s) => s.event_id), ...ownWork.map((o) => o.event_id)]);
  const built = out.skills_built.map((s) => ({ ...s, event_ids: keepKnown(s.event_ids, known) })).filter((s) => s.event_ids.length);
  const aiDid = out.ai_did_for_you.map((s) => ({ ...s, event_ids: keepKnown(s.event_ids, known) })).filter((s) => s.event_ids.length);
  await updateAiCard(f.id, "skills", {
    title: built.length || aiDid.length ? `${built.length} skills you built, ${aiDid.length} jobs your AI did for you` : "Not enough data to separate skills",
    numbers: { skills_built: built.length, ai_did: aiDid.length },
    items: [{ column: "skills_you_built", entries: built }, { column: "work_your_ai_did", entries: aiDid }],
    evidence: [...built, ...aiDid].flatMap((s) => s.event_ids), enough: out.enough_data && built.length + aiDid.length > 0 });
  return { built: built.length, ai_did: aiDid.length };
}

const WriteSchema = z.object({ cards: z.array(z.object({ card_key: z.string(), body: z.string().max(400) })) });

async function stepWrite(f: Founder, period: Period, chapter: number) {
  const cards = await q<{ id: string; card_key: string; title: string; numbers: any; items: any; enough_data: boolean; evidence_event_ids: string[] }>(
    `SELECT id, card_key, title, numbers, items, enough_data, evidence_event_ids FROM insights
     WHERE founder_id = $1 AND chapter = $2 ORDER BY sort`, [f.id, chapter]);
  if (!cards.length) return { skipped: "no cards" };
  const evIds = [...new Set(cards.flatMap((c) => c.evidence_event_ids.slice(0, 4)))];
  const ev = evIds.length ? await q<{ id: string; t: string }>(
    `SELECT id, COALESCE(summary, title) AS t FROM activity_events WHERE founder_id = $1 AND id = ANY($2::uuid[])`, [f.id, evIds]) : [];
  const evMap = new Map(ev.map((e) => [e.id, e.t]));
  const payload = cards.map((c) => ({ card_key: c.card_key, headline: c.title, enough_data: c.enough_data, numbers: c.numbers,
    items: JSON.stringify(c.items).slice(0, 1500), sample_evidence: c.evidence_event_ids.slice(0, 4).map((id) => evMap.get(id)).filter(Boolean) }));
  const out = await llmJson({ tier: "writer", maxTokens: 1800,
    system: `You write the body text of cards in chapter ${chapter} of a founder's look-back yearbook covering ${period.label}. The headline is already written. For each card write one or two short sentences (under 40 words) that explain what the numbers mean for the founder, in second person. If enough_data is false, write one sentence saying what data would make this card work. Write "linked to shipped work", never "caused".`,
    user: JSON.stringify({ stated_goal: f.stated_goal, cards: payload, schema: "{ cards: [{ card_key, body }] }" }) }, WriteSchema);
  const keys = new Set(cards.map((c) => c.card_key));
  let written = 0;
  for (const c of out.cards) {
    if (!keys.has(c.card_key)) continue;
    await q(`UPDATE insights SET body = $3 WHERE founder_id = $1 AND card_key = $2`, [f.id, c.card_key, c.body]);
    written++;
  }
  return { written };
}

/**
 * The theme finishes a sentence ("Your 2026 was a year of quiet, focused shipping"), so drop a repeated lead-in
 * and lowercase a capitalised first word, unless that word is a name: all capitals, or written capitalised in the cards.
 */
export function cleanTheme(raw: string, context = ""): string {
  const t = raw.trim().replace(/^(a (year|quarter|stretch|season|period) of\s+)/i, "").replace(/\.$/, "");
  const first = t.match(/^[A-Za-z][\w'-]*/)?.[0];
  if (!first || first === first.toUpperCase() || first[0] !== first[0].toUpperCase()) return t;
  if (new RegExp(`\\b${first}\\b`).test(context)) return t;
  return first[0].toLowerCase() + t.slice(1);
}

const OpeningSchema = z.object({ theme: z.string().max(60), summary: z.string().max(220) });

async function stepOpening(f: Founder, period: Period) {
  const rep = await q1<{ generated: any }>(`SELECT generated FROM reports WHERE founder_id = $1`, [f.id]);
  const cards = await q<{ card_key: string; title: string }>(`SELECT card_key, title FROM insights WHERE founder_id = $1 AND enough_data ORDER BY chapter, sort`, [f.id]);
  const out = await llmJson({ tier: "writer", maxTokens: 400,
    system: `Choose the theme of a founder's ${period.label} in two to five words, to complete the sentence "${openingLead(period)} ...". It continues the sentence, so start in lowercase unless the first word is a name. Then write a one-line summary (under 30 words) of that time from the numbers and headlines.`,
    user: JSON.stringify({ opening_numbers: rep?.generated?.opening ?? {}, headlines: cards, schema: "{ theme, summary }" }) }, OpeningSchema);
  const theme = cleanTheme(out.theme, JSON.stringify(cards));
  await q(`UPDATE reports SET theme = $2, summary = $3 WHERE founder_id = $1`, [f.id, theme, out.summary]);
  return { theme };
}

const RecSchema = z.object({ recommendations: z.array(z.object({ title: z.string().max(80), body: z.string().max(240), based_on: z.array(z.string()).min(1) })).min(1).max(5) });

async function stepRecommend(f: Founder, period: Period) {
  const ins = await q<{ id: string; card_key: string; category: string; title: string; body: string | null }>(
    `SELECT id, card_key, category, title, body FROM insights WHERE founder_id = $1 AND enough_data AND chapter < 4 ORDER BY chapter, sort`, [f.id]);
  if (ins.length < 2) return { skipped: "not enough insights" };
  const out = await llmJson({ tier: "writer", maxTokens: 1200,
    system: "Read a founder's yearbook insights and write 3 to 5 plain recommendations for the next stretch of work. Each must be tied to one or more insights by card_key in based_on. Short, kind, specific.",
    user: JSON.stringify({ insights: ins.map((i) => ({ card_key: i.card_key, title: i.title, body: i.body })), schema: "{ recommendations: [{ title, body, based_on }] }" }) }, RecSchema);
  const idByKey = new Map(ins.map((i) => [i.card_key, i.id]));
  await q(`DELETE FROM recommendations WHERE founder_id = $1`, [f.id]);
  let n = 0;
  const items: unknown[] = [];
  for (const r of out.recommendations) {
    const based = r.based_on.map((k) => idByKey.get(k)).filter(Boolean) as string[];
    if (!based.length) continue;
    await q(`INSERT INTO recommendations (founder_id, title, body, based_on_insight_ids, sort) VALUES ($1,$2,$3,$4::uuid[],$5)`,
      [f.id, r.title, r.body, based, n]);
    items.push({ title: r.title, body: r.body, based_on_insight_ids: based, based_on_card_keys: r.based_on.filter((k) => idByKey.has(k)) });
    n++;
  }
  await saveCard(f.id, { card_key: "next_year", category: "recommendation", chapter: 4,
    title: n ? `${n} things to do differently ${period.is_calendar_year ? "next year" : "next"}` : "No recommendations yet", numbers: { recommendations: n }, items,
    evidence_event_ids: [], is_private: false, enough_data: n > 0, sort: 90 });
  return { recommendations: n };
}

export async function stepFinalize(f: Founder, period: Period, asOf: Date) {
  const slug = (await q1<{ share_slug: string | null }>(`SELECT share_slug FROM reports WHERE founder_id = $1`, [f.id]))?.share_slug
    ?? randomBytes(6).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x");
  await q(`UPDATE reports SET status = 'ready', share_slug = $2, generated_at = now(),
             generated = generated || jsonb_build_object('as_of', $3::text, 'period_start', $4::text, 'period_end', $5::text)
           WHERE founder_id = $1`, [f.id, slug, asOf.toISOString().slice(0, 10), period.start_date, period.end_date]);
  const promoted = f.is_sample ? await promoteSampleYearbook(f.id, period) : false;
  return { share_slug: slug, promoted_to_sample_template: promoted };
}

/** "Your 2026 was a year of", "Your Q3 2026 was a quarter of", "Your last 30 days were". */
export function openingLead(p: Period): string {
  if (p.is_calendar_year) return `Your ${p.label} was a year of`;
  if (/^Q\d /.test(p.label)) return `Your ${p.label} was a quarter of`;
  if (p.preset === "last_30_days" || p.preset === "last_90_days") return `Your ${p.label.toLowerCase()} were a stretch of`;
  return `Your ${p.label} was a stretch of`;
}
