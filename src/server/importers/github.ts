import { q1 } from "../db.js";
import { HttpError } from "../http.js";
import { insertEvents, type NewEvent } from "./events.js";
import type { Period } from "../period.js";

const API = "https://api.github.com";
// Without a token GitHub allows 60 requests an hour, so fewer repos are scanned.
const MAX_REPOS = 20;
const MAX_REPOS_NO_TOKEN = 10;
const CONCURRENCY = 6;
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

type Repo = {
  name: string; full_name: string; fork: boolean; private: boolean; html_url: string; homepage: string | null;
  has_pages: boolean; created_at: string; pushed_at: string; description: string | null; owner: { login: string };
};

async function gh(path: string, token: string | undefined): Promise<{ status: number; body: any }> {
  const res = await fetch(API + path, {
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "afterbuild-importer",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get("x-ratelimit-reset");
    const when = reset ? new Date(Number(reset) * 1000).toISOString() : "later";
    throw new HttpError(429, "github_rate_limited",
      `GitHub's rate limit was reached. Try again after ${when}, or add a GitHub token for a higher limit.`);
  }
  if (res.status === 401) throw new HttpError(400, "github_bad_token", "GitHub rejected the token.");
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, body };
}

async function pages<T>(path: string, token: string | undefined, maxPages: number): Promise<T[]> {
  const out: T[] = [];
  for (let p = 1; p <= maxPages; p++) {
    const sep = path.includes("?") ? "&" : "?";
    const r = await gh(`${path}${sep}per_page=100&page=${p}`, token);
    if (r.status === 409) return out; // empty repository
    if (r.status !== 200) throw new HttpError(502, "github_error", `GitHub returned ${r.status} for ${path.split("?")[0]}.`);
    out.push(...(r.body as T[]));
    if ((r.body as T[]).length < 100) break;
  }
  return out;
}

/**
 * Public GitHub activity for one username inside the review period: repo creation, commits grouped per repo per month,
 * releases, and published repos (homepage or GitHub Pages). Releases and published repos are shipped signals.
 */
export async function importGitHub(founderId: string, period: Period, username: string, userToken?: string) {
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(username)) {
    throw new HttpError(400, "invalid_username", "That is not a valid GitHub username.");
  }
  const token = userToken || process.env.GITHUB_TOKEN || undefined;
  const user = await gh(`/users/${encodeURIComponent(username)}`, token);
  if (user.status === 404) throw new HttpError(404, "github_user_not_found", `GitHub has no user named ${username}.`);
  if (user.status !== 200) throw new HttpError(502, "github_error", `GitHub returned ${user.status} for the user lookup.`);

  const periodStart = period.start.toISOString();
  const periodEnd = period.end.toISOString();

  // A user-supplied token can include their private repos; otherwise public repos only.
  const repos = userToken
    ? await pages<Repo>(`/user/repos?affiliation=owner&sort=pushed`, userToken, 3)
    : await pages<Repo>(`/users/${encodeURIComponent(username)}/repos?type=owner&sort=pushed`, token, 3);
  const relevant = repos
    .filter((r) => !r.fork && r.pushed_at >= periodStart)
    .sort((a, b) => b.pushed_at.localeCompare(a.pushed_at))
    .slice(0, token ? MAX_REPOS : MAX_REPOS_NO_TOKEN);

  const events: NewEvent[] = [];
  let commitTotal = 0;
  // Repos are fetched a few at a time so a whole import fits inside one function call.
  const scanRepo = async (repo: Repo) => {
    const base = { source: "github" as const, actor_type: "human" as const, actor_name: username, project_hint: repo.name,
      classified: true, outcome: "completed" };
    const meta = { repo: repo.full_name, url: repo.html_url, private: repo.private };
    if (repo.created_at >= periodStart && repo.created_at < periodEnd) {
      events.push({ ...base, occurred_at: repo.created_at, activity_type: "code", stage: "building",
        title: `Created repo ${repo.name}`, summary: repo.description ? repo.description.slice(0, 200) : null,
        evidence_ref: `github:repo:${repo.full_name}`, metadata: meta });
    }
    const commits = await pages<any>(
      `/repos/${repo.full_name}/commits?author=${encodeURIComponent(username)}&since=${periodStart}&until=${periodEnd}`, token, 3);
    const byMonth = new Map<string, any[]>();
    for (const c of commits) {
      const d: string = c?.commit?.author?.date ?? c?.commit?.committer?.date;
      // GitHub filters since/until by committer date; keep only commits whose author date is in the period too.
      if (!d || Date.parse(d) < period.start.getTime() || Date.parse(d) >= period.end.getTime()) continue;
      const key = d.slice(0, 7);
      byMonth.set(key, [...(byMonth.get(key) ?? []), c]);
    }
    for (const [month, list] of byMonth) {
      commitTotal += list.length;
      const dates = list.map((c) => c.commit.author?.date ?? c.commit.committer?.date).sort();
      events.push({ ...base, occurred_at: dates[dates.length - 1], activity_type: "commit", stage: "building",
        title: `${list.length} commit${list.length === 1 ? "" : "s"} to ${repo.name} in ${MONTHS[Number(month.slice(5)) - 1]}`,
        evidence_ref: `github:commits:${repo.full_name}:${month}`,
        metadata: { ...meta, month, count: list.length, first_sha: list[list.length - 1].sha, last_sha: list[0].sha,
          commit_url: list[0].html_url } });
    }
    const releases = await pages<any>(`/repos/${repo.full_name}/releases`, token, 1);
    const periodReleases = releases.filter((r) => !r.draft && r.published_at && r.published_at >= periodStart && r.published_at < periodEnd);
    for (const rel of periodReleases) {
      events.push({ ...base, occurred_at: rel.published_at, activity_type: "release", stage: "launched", is_shipped_signal: true,
        title: `Released ${repo.name} ${rel.tag_name}`, evidence_ref: `github:release:${repo.full_name}:${rel.tag_name}`,
        metadata: { ...meta, tag: rel.tag_name, release_url: rel.html_url } });
    }
    if (periodReleases.length === 0 && (repo.homepage || repo.has_pages) && byMonth.size > 0) {
      // GitHub doesn't date a homepage; we use the latest commit in the period as the best known publish date.
      const last = [...byMonth.values()].flat().map((c) => c.commit.author?.date).sort().pop();
      events.push({ ...base, occurred_at: last, activity_type: "release", stage: "launched", is_shipped_signal: true,
        title: `Published ${repo.name}`, summary: repo.homepage ? `Live at ${repo.homepage}` : "Published with GitHub Pages",
        evidence_ref: `github:published:${repo.full_name}`, metadata: { ...meta, signal: "homepage", homepage: repo.homepage,
        date_is_estimate: true } });
    }
  };
  for (let i = 0; i < relevant.length; i += CONCURRENCY) await Promise.all(relevant.slice(i, i + CONCURRENCY).map(scanRepo));

  const src = await q1<{ id: string }>(
    `INSERT INTO sources (founder_id, kind, label, item_count) VALUES ($1, 'github', $2, 0) RETURNING id`,
    [founderId, `GitHub @${username}`],
  );
  const ids = await insertEvents(founderId, src!.id, events);
  await q1(`UPDATE sources SET item_count = $2 WHERE id = $1`, [src!.id, ids.length]);
  return { source_id: src!.id, repos_scanned: relevant.length, commits: commitTotal, events_imported: ids.length,
    used_token: Boolean(token) };
}
