import { afterEach, describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { setLlm } from "../src/server/ai/gateway.js";
import { makePeriod, periodParts, resolvePreset } from "../src/server/period.js";
import { fakeLlm } from "./fake-llm.js";
import { api, buildAll } from "./helpers.js";

const today = new Date(Date.UTC(2026, 11, 12, 9)); // Dec 12, 2026

describe("Review period", () => {
  afterEach(() => setLlm(null));

  it("resolves presets to fixed dates", () => {
    expect(resolvePreset("this_year", today)).toEqual({ start_date: "2026-01-01", end_date: "2026-12-31" });
    expect(resolvePreset("last_year", today)).toEqual({ start_date: "2025-01-01", end_date: "2025-12-31" });
    expect(resolvePreset("this_quarter", today)).toEqual({ start_date: "2026-10-01", end_date: "2026-12-31" });
    expect(resolvePreset("last_quarter", today)).toEqual({ start_date: "2026-07-01", end_date: "2026-09-30" });
    expect(resolvePreset("last_30_days", today)).toEqual({ start_date: "2026-11-13", end_date: "2026-12-12" });
    expect(resolvePreset("last_90_days", today)).toEqual({ start_date: "2026-09-14", end_date: "2026-12-12" });
  });

  it("labels periods and splits them into four parts", () => {
    const year = makePeriod("2026-01-01", "2026-12-31", "this_year");
    expect([year.label, year.is_calendar_year, year.days]).toEqual(["2026", true, 365]);
    expect(periodParts(year).map((p) => p.label)).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    expect(makePeriod("2026-07-01", "2026-09-30").label).toBe("Q3 2026");
    const custom = makePeriod("2026-03-01", "2026-05-31");
    expect(custom.label).toBe("Mar 1 to May 31, 2026");
    const parts = periodParts(custom);
    expect(parts[0].start.toISOString().slice(0, 10)).toBe("2026-03-01");
    expect(parts[3].end.toISOString().slice(0, 10)).toBe("2026-06-01"); // end is exclusive
    expect(parts.every((p, i) => i === 0 || p.start.getTime() === parts[i - 1].end.getTime())).toBe(true);
  });

  it("refuses bad periods", () => {
    expect(() => makePeriod("2026-05-01", "2026-04-01")).toThrow(/before|after/);
    expect(() => makePeriod("2026-05-01", "2026-05-03")).toThrow(/7 days/);
    expect(() => makePeriod("2020-01-01", "2026-12-31")).toThrow(/731|two years|2 years/);
    expect(() => makePeriod("2026-02-30", "2026-03-31")).toThrow();
  });

  it("lets a founder pick a period over the API and rebuilds for it", async () => {
    const fake = fakeLlm();
    setLlm(fake.llm);
    const { body: f } = await api("POST", "/founders", { body: { stated_goal: "Ship one profitable tool" } });
    const token = f.session_token;
    const g = await api("GET", "/period", { token });
    expect(g.body.period.preset).toBe("this_year");
    expect(g.body.presets.map((p: any) => p.preset)).toContain("last_30_days");

    // Start with March only, import a year of chats, and only March is kept.
    const put = await api("PUT", "/period", { token, body: { start: "2026-03-01", end: "2026-03-31" } });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ rebuild_queued: true, reimport_suggested: false, period: { preset: "custom", start: "2026-03-01", end: "2026-03-31" } });
    const convs = Array.from({ length: 12 }, (_, i) => ({
      uuid: `c-${i}`, name: `Invoice tool work #${i}`, created_at: new Date(Date.UTC(2026, i, 10, 10)).toISOString(), updated_at: null,
      chat_messages: [{ sender: "human", text: `Message ${i}` }, { sender: "assistant", text: "Reply" }],
    }));
    const zip = zipSync({ "data/conversations.json": strToU8(JSON.stringify(convs)) });
    const imp = await api("POST", "/import/file?source=claude", { token, raw: zip });
    expect(imp.body).toMatchObject({ imported: 1, skipped_outside_period: 11 });

    await buildAll(token);
    const yb = await api("GET", "/yearbook", { token });
    expect(yb.body.status).toBe("ready");
    expect(yb.body.period).toMatchObject({ start: "2026-03-01", end: "2026-03-31", label: "Mar 1 to Mar 31, 2026" });
    expect(yb.body.opening.headline).toMatch(/^Your Mar 1 to Mar 31, 2026 was a stretch of /);
    const pace = yb.body.chapters.flatMap((c: any) => c.cards).find((c: any) => c.card_key === "your_pace");
    expect(pace.numbers.by_part).toHaveLength(4);

    // Widening the period asks for a re-import, and the old yearbook shows as out of date until rebuilt.
    const wide = await api("PUT", "/period", { token, body: { preset: "this_year" } });
    expect(wide.body).toMatchObject({ rebuild_queued: true, reimport_suggested: true });
    expect(wide.body.period.preset).toBe("this_year");
    const again = await api("POST", "/import/file?source=claude", { token, raw: zip });
    expect(again.body).toMatchObject({ imported: 11 }); // March was already there
    const dash = await api("GET", "/dashboard", { token });
    expect(dash.body.period).toMatchObject({ start: "2026-01-01", end: "2026-12-31" });

    // Bad input is refused with a clear reason.
    const bad = await api("PUT", "/period", { token, body: { start: "2026-05-01", end: "2026-04-01" } });
    expect(bad.status).toBe(400);
    expect((await api("PUT", "/period", { token, body: { preset: "forever" } })).status).toBe(400);
  });
});
