import { HttpError } from "./http.js";

/**
 * The review period a founder looks back on. Netlify Unwrapped is a year-in-review event, so a new founder
 * starts on "this_year", but any range from 7 days to 2 years works. Presets are resolved to fixed dates
 * when they are chosen, so a yearbook never shifts under the founder.
 */
export const PRESETS = ["this_year", "last_year", "this_quarter", "last_quarter", "last_30_days", "last_90_days", "custom"] as const;
export type Preset = (typeof PRESETS)[number];

export const MIN_DAYS = 7;
export const MAX_DAYS = 731;

export type Period = {
  preset: Preset;
  /** Inclusive dates, YYYY-MM-DD (UTC). */
  start_date: string;
  end_date: string;
  /** start of start_date and start of the day after end_date, for half-open queries. */
  start: Date;
  end: Date;
  days: number;
  /** Short name for headings: "2026", "Q3 2026", "Last 30 days", "Mar 1 to May 31, 2026". */
  label: string;
  /** Phrase for sentences: "this year", "in Q3 2026", "in the last 30 days", "from Mar 1 to May 31". */
  phrase: string;
  is_calendar_year: boolean;
};

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const shortDate = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;

function parseDate(s: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, "bad_period", `${field} must be a date like 2026-03-01.`);
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || iso(d) !== s) throw new HttpError(400, "bad_period", `${field} is not a real date.`);
  return d;
}

/** Fixed dates for a preset, relative to today (UTC). */
export function resolvePreset(preset: Exclude<Preset, "custom">, today: Date = new Date()): { start_date: string; end_date: string } {
  const y = today.getUTCFullYear();
  const t = utc(y, today.getUTCMonth(), today.getUTCDate());
  const q = Math.floor(today.getUTCMonth() / 3);
  switch (preset) {
    case "this_year": return { start_date: `${y}-01-01`, end_date: `${y}-12-31` };
    case "last_year": return { start_date: `${y - 1}-01-01`, end_date: `${y - 1}-12-31` };
    case "this_quarter": return { start_date: iso(utc(y, q * 3, 1)), end_date: iso(new Date(utc(y, q * 3 + 3, 1).getTime() - DAY)) };
    case "last_quarter": return { start_date: iso(utc(y, q * 3 - 3, 1)), end_date: iso(new Date(utc(y, q * 3, 1).getTime() - DAY)) };
    case "last_30_days": return { start_date: iso(new Date(t.getTime() - 29 * DAY)), end_date: iso(t) };
    case "last_90_days": return { start_date: iso(new Date(t.getTime() - 89 * DAY)), end_date: iso(t) };
  }
}

/** Validates a range and builds the Period. Throws 400 bad_period on anything unusable. */
export function makePeriod(start_date: string, end_date: string, preset: Preset = "custom"): Period {
  const start = parseDate(start_date, "start");
  const endDay = parseDate(end_date, "end");
  if (endDay < start) throw new HttpError(400, "bad_period", "The end date must be on or after the start date.");
  const days = Math.round((endDay.getTime() - start.getTime()) / DAY) + 1;
  if (days < MIN_DAYS) throw new HttpError(400, "bad_period", `Pick at least ${MIN_DAYS} days so there is something to look back on.`);
  if (days > MAX_DAYS) throw new HttpError(400, "bad_period", "Pick at most two years.");
  const sy = start.getUTCFullYear();
  const isYear = start_date === `${sy}-01-01` && end_date === `${sy}-12-31`;
  const isQuarter = start.getUTCDate() === 1 && start.getUTCMonth() % 3 === 0 && days >= 90 && days <= 92
    && iso(new Date(utc(sy, start.getUTCMonth() + 3, 1).getTime() - DAY)) === end_date;
  let label: string;
  let phrase: string;
  if (isYear) {
    label = String(sy);
    phrase = preset === "this_year" ? "this year" : `in ${sy}`;
  } else if (isQuarter) {
    label = `Q${start.getUTCMonth() / 3 + 1} ${sy}`;
    phrase = preset === "this_quarter" ? "this quarter" : `in ${label}`;
  } else if (preset === "last_30_days" || preset === "last_90_days") {
    label = preset === "last_30_days" ? "Last 30 days" : "Last 90 days";
    phrase = `in the ${label.toLowerCase()}`;
  } else {
    const ey = endDay.getUTCFullYear();
    label = sy === ey ? `${shortDate(start)} to ${shortDate(endDay)}, ${ey}` : `${shortDate(start)}, ${sy} to ${shortDate(endDay)}, ${ey}`;
    phrase = `from ${shortDate(start)} to ${shortDate(endDay)}`;
  }
  return { preset, start_date, end_date, start, end: new Date(endDay.getTime() + DAY), days, label, phrase, is_calendar_year: isYear };
}

/** A request body's period: either { preset } or { start, end }. */
export function periodFromInput(input: { preset?: string; start?: string; end?: string }, today: Date = new Date()): Period {
  if (input.preset && input.preset !== "custom") {
    if (!(PRESETS as readonly string[]).includes(input.preset)) {
      throw new HttpError(400, "bad_period", `preset must be one of ${PRESETS.join(", ")}.`);
    }
    const r = resolvePreset(input.preset as Exclude<Preset, "custom">, today);
    return makePeriod(r.start_date, r.end_date, input.preset as Preset);
  }
  if (!input.start || !input.end) throw new HttpError(400, "bad_period", "Send a preset, or both start and end dates.");
  return makePeriod(input.start, input.end, "custom");
}

export function founderPeriod(f: { period_start: string; period_end: string; period_preset: string }): Period {
  return makePeriod(f.period_start, f.period_end, f.period_preset as Preset);
}

/**
 * Splits a period into four equal parts for the pace card. A calendar year gives Q1 to Q4.
 */
export function periodParts(p: Period): { label: string; start: Date; end: Date }[] {
  if (p.is_calendar_year) {
    const y = p.start.getUTCFullYear();
    return [0, 1, 2, 3].map((i) => ({ label: `Q${i + 1}`, start: utc(y, i * 3, 1), end: utc(y, i * 3 + 3, 1) }));
  }
  const span = p.end.getTime() - p.start.getTime();
  return [0, 1, 2, 3].map((i) => {
    const start = new Date(p.start.getTime() + Math.round((span * i) / 4 / DAY) * DAY);
    const end = i === 3 ? p.end : new Date(p.start.getTime() + Math.round((span * (i + 1)) / 4 / DAY) * DAY);
    const label = `${shortDate(start)} to ${shortDate(new Date(end.getTime() - DAY))}`;
    return { label, start, end };
  });
}

/** "Today" for the review: the period end if it has passed, otherwise now. A fixed review_as_of (sample founder) wins. */
export function asOfDate(f: { review_as_of: string | null }, p: Period, now: Date = new Date()): Date {
  const periodLast = new Date(p.end.getTime() - 1000);
  if (f.review_as_of) {
    const fixed = new Date(f.review_as_of + "T23:59:59Z");
    return fixed < periodLast ? fixed : periodLast;
  }
  return now < periodLast ? now : periodLast;
}
