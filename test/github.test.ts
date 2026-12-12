import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importGitHub } from "../src/server/importers/github.js";
import { q } from "../src/server/db.js";
import { api } from "./helpers.js";
import { makePeriod } from "../src/server/period.js";

const Y26 = makePeriod("2026-01-01", "2026-12-31", "this_year");

function mockGitHub(routes: Record<string, unknown>, status: Record<string, number> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.replace("https://api.github.com", "").split("?")[0];
    const st = status[path] ?? (path in routes ? 200 : 404);
    return new Response(JSON.stringify(routes[path] ?? { message: "Not Found" }), { status: st,
      headers: { "x-ratelimit-reset": "1798000000" } });
  }));
}

describe("GitHub import", () => {
  beforeEach(() => vi.stubEnv("GITHUB_TOKEN", ""));
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("turns repos, monthly commits and releases into events, skipping forks", async () => {
    mockGitHub({
      "/users/ada": { login: "ada" },
      "/users/ada/repos": [
        { name: "quotebot", full_name: "ada/quotebot", fork: false, private: false, html_url: "https://github.com/ada/quotebot", homepage: null,
          has_pages: false, created_at: "2026-02-01T00:00:00Z", pushed_at: "2026-05-01T00:00:00Z", description: "Quotes", owner: { login: "ada" } },
        { name: "site", full_name: "ada/site", fork: false, private: false, html_url: "https://github.com/ada/site", homepage: "https://ada.dev",
          has_pages: false, created_at: "2025-02-01T00:00:00Z", pushed_at: "2026-03-01T00:00:00Z", description: null, owner: { login: "ada" } },
        { name: "forked", full_name: "ada/forked", fork: true, private: false, html_url: "x", homepage: null, has_pages: false,
          created_at: "2026-01-01T00:00:00Z", pushed_at: "2026-06-01T00:00:00Z", description: null, owner: { login: "ada" } },
      ],
      "/repos/ada/quotebot/commits": [
        { sha: "c3", html_url: "u3", commit: { author: { date: "2026-03-05T00:00:00Z" } } },
        { sha: "c2", html_url: "u2", commit: { author: { date: "2026-02-10T00:00:00Z" } } },
        { sha: "c1", html_url: "u1", commit: { author: { date: "2026-02-02T00:00:00Z" } } },
      ],
      "/repos/ada/quotebot/releases": [{ tag_name: "v1", draft: false, published_at: "2026-03-06T00:00:00Z", html_url: "r1" }],
      "/repos/ada/site/commits": [{ sha: "s1", html_url: "su", commit: { author: { date: "2026-02-20T00:00:00Z" } } }],
      "/repos/ada/site/releases": [],
    });
    const { body } = await api("POST", "/founders", { body: {} });
    const me = await api("GET", "/me", { token: body.session_token });
    const r = await importGitHub(me.body.founder.id, Y26, "ada");
    expect(r).toMatchObject({ repos_scanned: 2, commits: 4, events_imported: 6, used_token: false });
    const ev = await q<{ title: string; is_shipped_signal: boolean }>(
      `SELECT title, is_shipped_signal FROM activity_events WHERE founder_id = $1 ORDER BY occurred_at`, [me.body.founder.id]);
    expect(ev.map((e) => e.title)).toEqual(["Created repo quotebot", "2 commits to quotebot in February", "1 commit to site in February",
      "Published site", "1 commit to quotebot in March", "Released quotebot v1"]);
    expect(ev.filter((e) => e.is_shipped_signal)).toHaveLength(2);
    // Same import again adds nothing.
    expect((await importGitHub(me.body.founder.id, Y26, "ada")).events_imported).toBe(0);
  });

  it("keeps only what falls inside a custom period", async () => {
    mockGitHub({
      "/users/ada": { login: "ada" },
      "/users/ada/repos": [
        { name: "quotebot", full_name: "ada/quotebot", fork: false, private: false, html_url: "https://github.com/ada/quotebot", homepage: null,
          has_pages: false, created_at: "2026-02-01T00:00:00Z", pushed_at: "2026-05-01T00:00:00Z", description: "Quotes", owner: { login: "ada" } },
      ],
      "/repos/ada/quotebot/commits": [
        { sha: "c3", html_url: "u3", commit: { author: { date: "2026-03-05T00:00:00Z" } } },
        { sha: "c1", html_url: "u1", commit: { author: { date: "2026-02-02T00:00:00Z" } } },
      ],
      "/repos/ada/quotebot/releases": [{ tag_name: "v1", draft: false, published_at: "2026-03-06T00:00:00Z", html_url: "r1" }],
    });
    const { body } = await api("POST", "/founders", { body: {} });
    const me = await api("GET", "/me", { token: body.session_token });
    const march = makePeriod("2026-03-01", "2026-03-31", "custom");
    await importGitHub(me.body.founder.id, march, "ada");
    const ev = await q<{ title: string }>(`SELECT title FROM activity_events WHERE founder_id = $1 ORDER BY occurred_at`, [me.body.founder.id]);
    expect(ev.map((e) => e.title)).toEqual(["1 commit to quotebot in March", "Released quotebot v1"]);
  });

  it("explains a missing user and a rate limit", async () => {
    mockGitHub({});
    await expect(importGitHub("00000000-0000-4000-8000-000000000000", Y26, "nobody")).rejects.toThrow(/no user named nobody/);
    mockGitHub({}, { "/users/busy": 403 });
    await expect(importGitHub("00000000-0000-4000-8000-000000000000", Y26, "busy")).rejects.toThrow(/rate limit/);
    await expect(importGitHub("00000000-0000-4000-8000-000000000000", Y26, "bad name!")).rejects.toThrow(/not a valid/);
  });
});
