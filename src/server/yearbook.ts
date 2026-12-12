import { q, q1 } from "./db.js";
import { HttpError } from "./http.js";
import { openingLead, STEP_LABELS } from "./pipeline/build.js";
import { makePeriod, type Period, type Preset } from "./period.js";

const chapters = (p: Period) => [
  { chapter: 1, title: "What you built", intro: `Everything you made ${p.phrase}, in one place.` },
  { chapter: 2, title: "What you didn't see", intro: "Patterns that are hard to notice while you're in the middle of them." },
  { chapter: 3, title: "What your AI really did", intro: "Which tools and agents moved your work forward." },
  { chapter: 4, title: p.is_calendar_year ? "Next year" : "What's next", intro: "What to keep, and what to change." },
];

type InsightRow = {
  id: string; category: string; card_key: string; chapter: number; title: string; body: string | null; numbers: any; items: any;
  evidence_event_ids: string[]; is_private: boolean; enough_data: boolean; sort: number;
};

export async function getYearbook(founderId: string, view: { share?: { show_private: boolean; highlights: string[] } } = {}) {
  const report = await q1<any>(
    `SELECT r.period_start::text AS period_start, r.period_end::text AS period_end, r.status, r.pending_steps, r.theme, r.summary, r.generated, r.ai_status, r.share_slug, r.share_settings,
            r.generated_at, f.display_name, f.is_sample, f.stated_goal,
            f.period_start::text AS f_start, f.period_end::text AS f_end, f.period_preset
     FROM reports r JOIN founders f ON f.id = r.founder_id WHERE r.founder_id = $1`, [founderId]);
  if (!report) throw new HttpError(404, "no_yearbook", "No yearbook yet. Import data or load the sample founder, then build it.");
  let cards = await q<InsightRow>(
    `SELECT id, category, card_key, chapter, title, body, numbers, items, evidence_event_ids, is_private, enough_data, sort
     FROM insights WHERE founder_id = $1 ORDER BY chapter, sort`, [founderId]);
  const recs = await q<any>(`SELECT id, title, body, based_on_insight_ids FROM recommendations WHERE founder_id = $1 ORDER BY sort`, [founderId]);

  if (view.share) {
    const { show_private, highlights } = view.share;
    // Public page: opening numbers, chapter 1, and the cards the founder picked. Private cards only if turned on.
    cards = cards.filter((c) => (c.chapter === 1 || highlights.includes(c.card_key)) && (show_private || !c.is_private));
  }
  // The founder's preset names the period only while it still matches what this report was built for.
  const preset = (report.f_start === report.period_start && report.f_end === report.period_end ? report.period_preset : "custom") as Preset;
  const period = makePeriod(report.period_start, report.period_end, preset);
  const failedAi = Object.entries(report.ai_status ?? {}).filter(([, v]: any) => v?.status === "failed")
    .map(([step, v]: any) => ({ step, label: (STEP_LABELS as any)[step] ?? step, error: v.error }));

  return {
    period: { preset: period.preset, start: period.start_date, end: period.end_date, days: period.days, label: period.label },
    status: report.status,
    building: report.pending_steps.length > 0 ? { remaining_steps: report.pending_steps.length, next: (STEP_LABELS as any)[report.pending_steps[0]] } : null,
    is_sample: report.is_sample,
    founder_name: report.display_name,
    stated_goal: view.share && !view.share.show_private ? null : report.stated_goal,
    opening: {
      headline: report.theme ? `${openingLead(period)} ${report.theme}.` : `Your ${period.label}, rebuilt.`,
      theme: report.theme,
      summary: report.summary,
      numbers: report.generated?.opening ?? null,
    },
    chapters: chapters(period).filter((ch) => !view.share || cards.some((c) => c.chapter === ch.chapter)).map((ch) => ({
      ...ch,
      cards: cards.filter((c) => c.chapter === ch.chapter).map((c) => ({
        id: c.id, card_key: c.card_key, category: c.category, title: c.title, body: c.body, numbers: c.numbers, items: c.items,
        enough_data: c.enough_data, is_private: c.is_private, evidence_count: c.evidence_event_ids.length,
        // In the share view the "Show me" drawer is not offered, so evidence ids are not exposed publicly.
        evidence_event_ids: view.share ? [] : c.evidence_event_ids,
      })),
    })),
    recommendations: view.share && !view.share.highlights.includes("next_year") ? [] : recs,
    closing: "Afterbuild keeps recording through your agents from today. Your next review builds itself.",
    share: view.share ? null : { slug: report.share_slug, settings: report.share_settings, path: report.share_slug ? `/y/${report.share_slug}` : null },
    ai: { gateway: "Netlify AI Gateway", failed_steps: failedAi },
    as_of: report.generated?.as_of ?? null,
    generated_at: report.generated_at,
  };
}

export async function getSharedYearbook(slug: string) {
  const r = await q1<{ founder_id: string; share_settings: any; status: string }>(
    `SELECT founder_id, share_settings, status FROM reports WHERE share_slug = $1`, [slug]);
  if (!r || !r.share_settings?.enabled || r.status !== "ready") {
    throw new HttpError(404, "not_shared", "This yearbook isn't shared, or the link is wrong.");
  }
  return getYearbook(r.founder_id, {
    share: { show_private: Boolean(r.share_settings.show_private), highlights: Array.isArray(r.share_settings.highlights) ? r.share_settings.highlights : [] },
  });
}
