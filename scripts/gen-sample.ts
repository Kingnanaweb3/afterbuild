/**
 * Generates netlify/database/migrations/0002_sample_founder.sql: the seeded sample founder that every
 * "Try the sample" visitor gets a copy of. Deterministic (seeded PRNG), so re-running gives the same file.
 *
 *   npm run gen:sample            writes the migration
 *   npm run gen:sample -- --check prints the targets without writing
 *
 * Targets from the spec (section 8): goal "Build a profitable AI tool for small businesses"; 18 projects,
 * 5 shipped, 9 stalled, 4 dropped; most unfinished projects stop at deploying; auth blocks 4 projects;
 * about 40% of activity on-goal; pace ~60 days in Q1 to ~35 in Q4; 3 research tools, 2 paid; buried ideas;
 * three MCP agents with completed, failed and retried tasks and one repeated failure reason.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const SAMPLE_ID = "0a0a0a0a-0000-4000-8000-000000000001";
export const AS_OF = "2026-12-12";
const AS_OF_TS = Date.parse(`${AS_OF}T23:59:59Z`);
const DAY = 86_400_000;
const YEAR = 2026;

// ---------- deterministic randomness ----------
let seed = 0xaf7e2b11;
function rand() {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
function uuid() {
  const h = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16));
  h[12] = "4"; h[16] = "89ab"[Math.floor(rand() * 4)];
  const s = h.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
const d = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
/** A working-hours timestamp on the given day. */
const at = (day: number) => new Date(day + int(8, 21) * 3_600_000 + int(0, 59) * 60_000).toISOString();

// ---------- the founder's year ----------
const STAGES = ["idea", "research", "planning", "building", "testing", "deploying", "launched"] as const;
type Stage = (typeof STAGES)[number];
type Status = "shipped" | "stalled" | "dropped";

type ProjectSpec = {
  name: string; onGoal: boolean; repo?: string; start: string; end: string; reached: Stage; expect: Status;
  blockers?: { tag: string; stage: Stage; n: number }[];
  chats: number; stop?: { text: string; reason: string };
  pitch: string;
};

const P: ProjectSpec[] = [
  // Shipped. Time to ship: 60, 57, 46, 35, 35 days.
  { name: "InvoicePilot", onGoal: true, repo: "invoicepilot", start: "2026-01-06", end: "2026-03-07", reached: "launched", expect: "shipped", chats: 14,
    blockers: [{ tag: "payments", stage: "building", n: 2 }], pitch: "AI that chases unpaid invoices for small shops" },
  { name: "ReviewReply", onGoal: true, repo: "reviewreply", start: "2026-03-02", end: "2026-04-28", reached: "launched", expect: "shipped", chats: 12,
    pitch: "drafts replies to Google and Yelp reviews for local businesses" },
  { name: "ShiftSwap", onGoal: true, repo: "shiftswap", start: "2026-06-10", end: "2026-07-26", reached: "launched", expect: "shipped", chats: 10,
    pitch: "lets small teams swap shifts over WhatsApp with an AI scheduler" },
  { name: "QuoteBot", onGoal: true, repo: "quotebot", start: "2026-09-01", end: "2026-10-06", reached: "launched", expect: "shipped", chats: 9,
    blockers: [{ tag: "payments", stage: "deploying", n: 1 }], pitch: "turns a customer's message into a priced quote for tradespeople" },
  { name: "Gas Tracker Bot", onGoal: false, repo: "gas-tracker", start: "2026-10-20", end: "2026-11-24", reached: "launched", expect: "shipped", chats: 7,
    pitch: "a Telegram bot that pings when Ethereum gas is cheap" },
  // Stalled: last activity 30 to 89 days before the review date.
  { name: "StockSense", onGoal: true, repo: "stocksense", start: "2026-08-04", end: "2026-10-20", reached: "deploying", expect: "stalled", chats: 10,
    blockers: [{ tag: "auth", stage: "deploying", n: 3 }], pitch: "forecasts inventory for corner shops from sales photos" },
  { name: "BookingBuddy", onGoal: true, start: "2026-07-01", end: "2026-09-25", reached: "deploying", expect: "stalled", chats: 9,
    blockers: [{ tag: "auth", stage: "building", n: 2 }, { tag: "deploy", stage: "deploying", n: 2 }], pitch: "an AI receptionist that books salon appointments" },
  { name: "NFT Mint Studio", onGoal: false, repo: "nft-mint-studio", start: "2026-08-15", end: "2026-10-05", reached: "deploying", expect: "stalled", chats: 9,
    blockers: [{ tag: "auth", stage: "deploying", n: 2 }], pitch: "no-code NFT collection minting" },
  { name: "Yield Dashboard", onGoal: false, start: "2026-09-10", end: "2026-11-02", reached: "deploying", expect: "stalled", chats: 8,
    blockers: [{ tag: "deploy", stage: "deploying", n: 2 }], pitch: "tracks DeFi yields across wallets" },
  { name: "Token Airdrop Tool", onGoal: false, start: "2026-09-20", end: "2026-11-08", reached: "deploying", expect: "stalled", chats: 7,
    blockers: [{ tag: "deploy", stage: "deploying", n: 1 }], pitch: "sends token airdrops from a spreadsheet" },
  { name: "Menu Translator", onGoal: true, start: "2026-08-20", end: "2026-10-12", reached: "building", expect: "stalled", chats: 7,
    blockers: [{ tag: "scope", stage: "building", n: 2 }], pitch: "translates restaurant menus with allergy notes" },
  { name: "DAO Voting App", onGoal: false, start: "2026-07-20", end: "2026-09-20", reached: "building", expect: "stalled", chats: 8,
    blockers: [{ tag: "auth", stage: "building", n: 2 }], pitch: "token-weighted voting for small DAOs" },
  { name: "Podcast Clipper", onGoal: false, start: "2026-09-05", end: "2026-10-28", reached: "testing", expect: "stalled", chats: 7,
    blockers: [{ tag: "time", stage: "testing", n: 1 }], pitch: "cuts podcasts into short social clips" },
  { name: "Freelancer CRM", onGoal: true, start: "2026-10-01", end: "2026-10-30", reached: "planning", expect: "stalled", chats: 5,
    blockers: [{ tag: "scope", stage: "planning", n: 1 }], pitch: "a tiny CRM for one-person service businesses" },
  // Dropped: an explicit stop, or idle 90+ days.
  { name: "Crypto Arbitrage Bot", onGoal: false, start: "2026-02-01", end: "2026-04-10", reached: "building", expect: "dropped", chats: 9,
    stop: { text: "Stop the arbitrage bot", reason: "After fees the spreads were gone; the backtest made money only on paper." },
    pitch: "spots price gaps between exchanges" },
  { name: "Meme Coin Launcher", onGoal: false, start: "2026-04-15", end: "2026-05-30", reached: "deploying", expect: "dropped", chats: 7,
    stop: { text: "Shelve the meme coin launcher", reason: "Legal risk was too high and it had nothing to do with my goal." },
    pitch: "one-click meme coin launches" },
  { name: "AI Resume Writer", onGoal: false, start: "2026-01-20", end: "2026-03-15", reached: "planning", expect: "dropped", chats: 5,
    pitch: "rewrites CVs for each job post" },
  { name: "Wallet Analytics", onGoal: false, start: "2026-05-10", end: "2026-07-20", reached: "deploying", expect: "dropped", chats: 7,
    pitch: "portfolio analytics for crypto wallets" },
];

const STAGE_TITLES: Record<Stage, string[]> = {
  idea: ["Idea: {p}", "Is there a market for {n}?", "Brainstorm names for {n}"],
  research: ["Competitors to {n}", "Who would pay for {n}?", "Pricing research for {n}", "User interviews plan for {n}"],
  planning: ["MVP scope for {n}", "Data model for {n}", "Roadmap for {n}", "Tech stack for {n}"],
  building: ["Build the core flow of {n}", "Fix API errors in {n}", "Database schema for {n}", "Wire up the dashboard for {n}"],
  testing: ["Write tests for {n}", "Bug bash on {n}", "Edge cases in {n}"],
  deploying: ["Deploy {n} to production", "Environment variables for {n}", "Custom domain for {n}", "Login flow before launch of {n}"],
  launched: ["Launch post for {n}", "Onboarding email for {n}", "First customer feedback on {n}"],
};
const ROLE_FOR: Record<Stage, string> = {
  idea: "research", research: "research", planning: "planning", building: "coding", testing: "coding", deploying: "coding", launched: "writing",
};
const BLOCKER_TITLES: Record<string, string[]> = {
  auth: ["Auth keeps breaking in {n}", "Sessions expire randomly in {n}", "OAuth callback error in {n}"],
  deploy: ["Build fails on deploy for {n}", "Serverless timeout in {n}"],
  payments: ["Stripe webhook not firing for {n}", "Subscription billing edge cases in {n}"],
  scope: ["{n} is getting too big", "Cutting features from {n}"],
  time: ["No time for {n} this month"],
};

type Ev = {
  id: string; source: "chatgpt" | "claude" | "github" | "mcp"; actor_type: "human" | "agent"; actor_name: string;
  occurred_at: string; project: string | null; activity_type: string; title: string; summary: string | null; outcome: string;
  evidence_ref: string; stage: Stage | null; blocker_tag: string | null; ai_tool: string | null; ai_role: string | null;
  is_decision: boolean; is_idea: boolean; is_shipped_signal: boolean; metadata: Record<string, unknown>;
};
const events: Ev[] = [];

function chat(project: string | null, day: number, stage: Stage | null, title: string, extra: Partial<Ev> = {}) {
  const source = rand() < 0.55 ? "chatgpt" : "claude";
  const conv = uuid();
  const e: Ev = {
    id: uuid(), source, actor_type: "human", actor_name: source === "chatgpt" ? "ChatGPT" : "Claude", occurred_at: at(day),
    project, activity_type: stage === "research" ? "research" : "conversation", title, summary: null, outcome: "unknown",
    evidence_ref: `${source}:conversation:${conv}`, stage, blocker_tag: null, ai_tool: source,
    ai_role: stage ? ROLE_FOR[stage] : "research", is_decision: false, is_idea: false, is_shipped_signal: false,
    metadata: { conversation_id: conv, sample: true, message_count: int(4, 40) }, ...extra,
  };
  if (extra.source) {
    e.source = extra.source; e.ai_tool = extra.source; e.actor_name = extra.source === "chatgpt" ? "ChatGPT" : "Claude";
    e.evidence_ref = `${extra.source}:conversation:${conv}`;
  }
  events.push(e);
  return e;
}
const fill = (t: string, p: ProjectSpec) => t.replaceAll("{n}", p.name).replaceAll("{p}", p.pitch);

// ---------- chats and GitHub per project ----------
const shipDay = new Map<string, number>();
for (const p of P) {
  const start = d(p.start), end = d(p.end);
  const stages = STAGES.slice(0, STAGES.indexOf(p.reached) + 1);
  const span = end - start;
  // Stage boundaries: planning stages take ~35% of the time, building stages the rest.
  const cut = (i: number) => start + Math.round((span * i) / stages.length / DAY) * DAY;
  const chatsPer = Math.max(1, Math.round((p.chats * 0.5) / stages.length));
  stages.forEach((s, i) => {
    const a = cut(i), b = i === stages.length - 1 ? end : cut(i + 1) - DAY;
    if (s === "launched") return; // launch events are placed below
    for (let k = 0; k < chatsPer; k++) {
      const day = i === 0 && k === 0 ? start : a + Math.floor(rand() * Math.max(1, (b - a) / DAY + 1)) * DAY;
      chat(p.name, Math.min(day, end), s, fill(pick(STAGE_TITLES[s]), p));
    }
  });
  for (const bl of p.blockers ?? []) {
    const i = stages.indexOf(bl.stage);
    for (let k = 0; k < bl.n; k++) {
      const a = cut(i), b = i === stages.length - 1 ? end : cut(i + 1) - DAY;
      const day = a + Math.floor(rand() * Math.max(1, (b - a) / DAY + 1)) * DAY;
      chat(p.name, Math.min(day, end - DAY), bl.stage, fill(pick(BLOCKER_TITLES[bl.tag]), p), { blocker_tag: bl.tag, ai_role: "coding" });
    }
  }
  if (p.expect === "shipped") {
    shipDay.set(p.name, end);
    chat(p.name, end, "launched", fill("Launch checklist for {n}", p), { ai_role: "writing" });
    chat(p.name, Math.min(end + int(3, 12) * DAY, d("2026-12-10")), "launched", fill(pick(STAGE_TITLES.launched), p), { ai_role: "writing" });
  } else {
    // The last thing that happened on an unfinished project is a chat at the stage it reached.
    chat(p.name, end, p.reached, fill(pick(STAGE_TITLES[p.reached]), p));
  }
  if (p.stop) {
    const e = chat(p.name, end, p.reached, `Should I keep going with ${p.name}?`, {
      activity_type: "decision", is_decision: true, ai_role: "planning", summary: `${p.stop.text}. ${p.stop.reason}`,
    });
    e.metadata.decision = { text: p.stop.text, reason: p.stop.reason, kind: "stop" };
  }
  if (p.repo) {
    const repo = `afterbuild-sample/${p.repo}`;
    const buildStart = cut(Math.max(0, stages.indexOf("building")));
    events.push({ id: uuid(), source: "github", actor_type: "human", actor_name: "founder", occurred_at: at(buildStart), project: p.name,
      activity_type: "code", title: `Created repository ${p.repo}`, summary: null, outcome: "completed", evidence_ref: `github:${repo}:created`,
      stage: "building", blocker_tag: null, ai_tool: null, ai_role: null, is_decision: false, is_idea: false, is_shipped_signal: false,
      metadata: { repo, sample: true } });
    const lastCommitDay = p.expect === "shipped" ? Math.min(end + 40 * DAY, d("2026-12-08")) : end;
    for (let m = new Date(buildStart); m.getTime() <= lastCommitDay; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
      const month = m.toISOString().slice(0, 7);
      const monthEnd = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0);
      const day = Math.min(monthEnd, lastCommitDay, Math.max(buildStart, m.getTime()) + int(0, 20) * DAY);
      const shippedAlready = p.expect === "shipped" && day > end;
      events.push({ id: uuid(), source: "github", actor_type: "human", actor_name: "founder", occurred_at: at(day), project: p.name,
        activity_type: "commit", title: `${int(4, 46)} commits to ${p.repo} in ${month}`, summary: null, outcome: "completed",
        evidence_ref: `github:${repo}:commits:${month}`, stage: shippedAlready ? null : "building", blocker_tag: null, ai_tool: null, ai_role: null,
        is_decision: false, is_idea: false, is_shipped_signal: false, metadata: { repo, month, sample: true } });
    }
    if (p.expect === "shipped") {
      events.push({ id: uuid(), source: "github", actor_type: "human", actor_name: "founder", occurred_at: new Date(end + 17 * 3_600_000).toISOString(),
        project: p.name, activity_type: "release", title: `Released ${p.repo} v1.0.0`, summary: "First public release", outcome: "completed",
        evidence_ref: `github:${repo}:release:v1.0.0`, stage: "launched", blocker_tag: null, ai_tool: null, ai_role: null,
        is_decision: false, is_idea: false, is_shipped_signal: true, metadata: { repo, tag: "v1.0.0", sample: true } });
    }
  }
}
// Projects without a repo ship through a chat marked launched (only repo-backed ones ship in this sample).

// ---------- decisions that aren't stops ----------
const DECISIONS: { project: string; on: string; text: string; reason: string; kind: "pivot" | "choose" | "other" }[] = [
  { project: "InvoicePilot", on: "2026-01-28", text: "Use Stripe instead of Paddle", reason: "Stripe's invoice API already does reminders.", kind: "choose" },
  { project: "InvoicePilot", on: "2026-02-20", text: "Charge $19 a month, no free tier", reason: "Free users never converted in the pilot.", kind: "choose" },
  { project: "ReviewReply", on: "2026-03-25", text: "Support all review sites, not just Google", reason: "Three pilot shops lived on Yelp.", kind: "pivot" },
  { project: "ShiftSwap", on: "2026-06-18", text: "Build on WhatsApp instead of a mobile app", reason: "Every team already used WhatsApp.", kind: "pivot" },
  { project: "QuoteBot", on: "2026-09-08", text: "Start with plumbers only", reason: "One trade means one price list to model.", kind: "choose" },
  { project: "StockSense", on: "2026-09-02", text: "Roll my own auth", reason: "I wanted full control over shop accounts.", kind: "choose" },
  { project: "BookingBuddy", on: "2026-07-30", text: "Use Google Calendar as the source of truth", reason: "Salons already book there.", kind: "choose" },
  { project: "Yield Dashboard", on: "2026-09-22", text: "Support only Ethereum and Base", reason: "Other chains doubled the indexing work.", kind: "other" },
  { project: "Menu Translator", on: "2026-09-10", text: "Add allergy detection to the first version", reason: "Restaurants asked for it in every call.", kind: "other" },
];
for (const x of DECISIONS) {
  const p = P.find((pp) => pp.name === x.project)!;
  const e = chat(x.project, d(x.on), null, `Decide: ${x.text.toLowerCase()}`, {
    activity_type: "decision", is_decision: true, ai_role: "planning", summary: `${x.text}. ${x.reason}`,
  });
  e.metadata.decision = { text: x.text, reason: x.reason, kind: x.kind };
  void p;
}

// ---------- buried ideas (unlinked chats that never became projects) ----------
const IDEAS: [string, string, string][] = [
  ["2026-02-11", "Voice notes to invoices", "Tradespeople could send a voice note and get an invoice back. Pairs with InvoicePilot."],
  ["2026-03-19", "Review insights digest", "Weekly email summarising what customers complain about across all reviews."],
  ["2026-05-04", "AI bookkeeping for market stalls", "Photograph the cash box, get a daily ledger. No app to learn."],
  ["2026-06-27", "Supplier price watcher", "Track wholesale prices and tell a shop when to reorder."],
  ["2026-07-15", "WhatsApp storefront builder", "Turn a WhatsApp catalogue into a payment link page."],
  ["2026-08-08", "Staff training quizzes", "Generate five-minute quizzes from a shop's own manuals."],
  ["2026-10-14", "Late payment risk score", "Warn a business which customers will probably pay late."],
  ["2026-11-03", "NFT loyalty cards", "Loyalty stamps as NFTs for cafes."],
];
for (const [on, title, text] of IDEAS) {
  const e = chat(null, d(on), "idea", `Idea: ${title}`, { is_idea: true, ai_role: "research", summary: text });
  e.metadata.idea = { text: `${title}: ${text}` };
}

// ---------- advice the AI gave (for the follow-through card) ----------
const ADVICE: [string, string, string, Stage][] = [
  ["StockSense", "2026-09-15", "Use a hosted auth service with magic links instead of rolling your own.", "deploying"],
  ["BookingBuddy", "2026-08-12", "Launch with one salon on a manual setup before automating calendars.", "building"],
  ["InvoicePilot", "2026-02-02", "Charge from day one and skip the free tier.", "building"],
  ["NFT Mint Studio", "2026-09-12", "Use wallet sign-in only and drop email accounts.", "deploying"],
  ["QuoteBot", "2026-09-05", "Talk to five plumbers before writing code.", "research"],
  ["Menu Translator", "2026-09-01", "Cut the scope to one cuisine and one language pair.", "building"],
  ["Yield Dashboard", "2026-10-01", "Deploy to a long-running server; the indexer won't fit serverless timeouts.", "deploying"],
];
for (const [project, on, text, stage] of ADVICE) {
  const p = P.find((pp) => pp.name === project)!;
  const day = Math.min(d(on), d(p.end) - DAY);
  const e = chat(project, day, stage, `Advice on ${project}`, { ai_role: stage === "research" ? "research" : "coding" });
  e.metadata.advice = { text };
}

// ---------- skills (things learned) ----------
const SKILLS: [string, string, string | null][] = [
  ["2026-01-15", "Stripe webhooks", "InvoicePilot"], ["2026-02-09", "Postgres indexes", "InvoicePilot"],
  ["2026-03-12", "Prompt engineering for replies", "ReviewReply"], ["2026-04-02", "Prompt engineering for replies", "ReviewReply"],
  ["2026-05-20", "Solidity basics", "Meme Coin Launcher"], ["2026-06-20", "WhatsApp Business API", "ShiftSwap"],
  ["2026-07-08", "WhatsApp Business API", "ShiftSwap"], ["2026-08-25", "OAuth flows", "BookingBuddy"],
  ["2026-09-18", "OAuth flows", "StockSense"], ["2026-10-02", "Serverless deploys", "Yield Dashboard"],
  ["2026-11-01", "Telegram bots", "Gas Tracker Bot"], ["2026-11-20", "Telegram bots", "Gas Tracker Bot"],
];
for (const [on, topic, project] of SKILLS) {
  const p = project ? P.find((pp) => pp.name === project)! : null;
  const day = p ? Math.min(Math.max(d(on), d(p.start)), d(p.end) - DAY) : d(on);
  const e = chat(project, day, null, `Explain ${topic}`, { ai_role: "research" });
  e.metadata.skill_topic = topic;
}

// ---------- general chats without a project ----------
const GENERAL = ["Weekly planning", "How to price a SaaS", "Cold email to small business owners", "Summarise this article",
  "Write a LinkedIn post", "Tax basics for a one-person company", "Compare no-code tools", "Explain vector databases"];
for (let i = 0; i < 8; i++) chat(null, d("2026-01-03") + int(0, 330) * DAY, null, pick(GENERAL), { ai_role: pick(["research", "writing", "planning"]) });

// ---------- MCP agents (from April) ----------
type Agent = { name: string; role: string; tools: string[]; tasks: string[]; fail: [string, number][] };
const AGENTS: Agent[] = [
  { name: "research-agent", role: "research", tools: ["web_search", "notion"], fail: [["Source site blocked the request", 1]],
    tasks: ["Research competitors for {n}", "Summarise user interviews for {n}", "Find pricing pages similar to {n}", "Collect market size data for {n}"] },
  { name: "coding-agent", role: "coding", tools: ["github", "terminal"], fail: [["Tests failed after a dependency update", 2], ["Merge conflict on main", 1]],
    tasks: ["Fix failing tests in {n}", "Open a PR for {n}", "Refactor the API layer of {n}", "Add logging to {n}", "Upgrade dependencies in {n}"] },
  { name: "automation-agent", role: "automation", tools: ["zapier", "stripe", "gmail"], fail: [["Stripe webhook signature check failed", 4], ["Gmail rate limit hit", 1]],
    tasks: ["Send weekly usage report for {n}", "Sync new customers from {n} to the CRM", "Retry failed payments for {n}", "Post release notes for {n}"] },
];
const AGENT_COUNTS: Record<string, number> = { "research-agent": 95, "coding-agent": 120, "automation-agent": 75 };
const MCP_START = d("2026-04-06");
const MCP_END = d("2026-12-11");
function projectsOpenOn(day: number) {
  return P.filter((p) => d(p.start) <= day && (p.expect === "shipped" ? day <= MCP_END : day < d(p.end)));
}
function mcpEvent(a: Agent, day: number, project: ProjectSpec | null, title: string, outcome: "completed" | "failed", reason: string | null, ts?: string) {
  const call = uuid();
  events.push({ id: uuid(), source: "mcp", actor_type: "agent", actor_name: a.name, occurred_at: ts ?? at(day), project: project?.name ?? null,
    activity_type: outcome === "failed" ? "error" : "task", title, summary: null, outcome, evidence_ref: `mcp:${call}`, stage: null,
    blocker_tag: null, ai_tool: a.name, ai_role: a.role, is_decision: false, is_idea: false, is_shipped_signal: false,
    metadata: { mcp_call_id: call, tools_used: a.tools.filter(() => rand() < 0.8), error: reason, time_saved_minutes: outcome === "completed" ? int(5, 90) : null,
      launch: false, sample: true } });
}
for (const a of AGENTS) {
  const failPool = a.fail.flatMap(([r, w]) => Array(w).fill(r) as string[]);
  for (let i = 0; i < AGENT_COUNTS[a.name]; i++) {
    const day = MCP_START + Math.floor(Math.pow(rand(), 0.8) * ((MCP_END - MCP_START) / DAY)) * DAY;
    const open = projectsOpenOn(day);
    // Agents mostly work on what's open; automation runs on shipped products.
    const pool = a.name === "automation-agent"
      ? open.filter((p) => (p.expect === "shipped" && shipDay.get(p.name)! < day) || !p.onGoal) : open;
    // Side projects pulled the agents in more often than the goal did.
    const weighted = pool.flatMap((p) => Array(p.onGoal ? 1 : 4).fill(p) as ProjectSpec[]);
    const project = weighted.length && rand() < 0.85 ? pick(weighted) : null;
    const title = project ? fill(pick(a.tasks), project) : pick(a.tasks).replace(" for {n}", "").replace(" in {n}", "").replace(" of {n}", "").replace(" to {n}", "").replace("{n}", "the backlog");
    const failed = rand() < (a.name === "automation-agent" ? 0.17 : 0.09);
    const reason = failed ? pick(failPool) : null;
    const ts = at(day);
    mcpEvent(a, day, project, title, failed ? "failed" : "completed", reason, ts);
    // Many failures get retried within a few hours with the same title.
    if (failed && rand() < 0.6) {
      const retryTs = new Date(Date.parse(ts) + int(1, 6) * 3_600_000).toISOString();
      const stillFails = a.name === "automation-agent" && reason?.startsWith("Stripe") && rand() < 0.5;
      mcpEvent(a, day, project, title, stillFails ? "failed" : "completed", stillFails ? reason : null, retryTs);
    }
  }
}

// ---------- derive project rows exactly as refreshProjectStatus would ----------
events.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
const stageIdx = (s: string | null) => (s ? STAGES.indexOf(s as Stage) : -1);
const projectRows = P.map((p) => {
  const evs = events.filter((e) => e.project === p.name);
  const first = evs[0].occurred_at, last = evs[evs.length - 1].occurred_at;
  const shipped = evs.find((e) => e.is_shipped_signal || e.stage === "launched")?.occurred_at ?? null;
  const reached = evs.reduce<string | null>((b, e) => (stageIdx(e.stage) > stageIdx(b) ? e.stage : b), null);
  const stopped = evs.some((e) => e.is_decision && (e.metadata.decision as any)?.kind === "stop");
  const idle = (AS_OF_TS - Date.parse(last)) / DAY;
  const status: Status | "active" = shipped ? "shipped" : stopped ? "dropped" : idle >= 90 ? "dropped" : idle >= 30 ? "stalled" : "active";
  if (status !== p.expect) throw new Error(`${p.name}: expected ${p.expect}, got ${status} (last activity ${last}, ${idle.toFixed(0)} days idle)`);
  if (reached !== p.reached) throw new Error(`${p.name}: expected to reach ${p.reached}, got ${reached}`);
  return { id: uuid(), p, first, last, shipped, reached, status, slug: p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") };
});
const projectId = new Map(projectRows.map((r) => [r.p.name, r.id]));

// ---------- checks against the spec's targets ----------
const tagged = events.filter((e) => e.project);
const onGoal = tagged.filter((e) => P.find((p) => p.name === e.project)!.onGoal);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const daysToShip = (q: number) => projectRows.filter((r) => r.shipped && Math.floor(new Date(r.shipped).getUTCMonth() / 3) === q)
  .map((r) => Math.round((Date.parse(r.shipped!) - Date.parse(r.first)) / DAY));
const counts = {
  events: events.length,
  conversations: events.filter((e) => e.source === "chatgpt" || e.source === "claude").length,
  repos: new Set(events.filter((e) => e.source === "github").map((e) => e.metadata.repo)).size,
  mcp_tasks: events.filter((e) => e.source === "mcp").length,
  mcp_failed: events.filter((e) => e.source === "mcp" && e.outcome === "failed").length,
  projects: projectRows.length,
  shipped: projectRows.filter((r) => r.status === "shipped").length,
  stalled: projectRows.filter((r) => r.status === "stalled").length,
  dropped: projectRows.filter((r) => r.status === "dropped").length,
  unfinished_at_deploying: projectRows.filter((r) => r.status !== "shipped" && r.reached === "deploying").length,
  auth_projects: new Set(events.filter((e) => e.blocker_tag === "auth").map((e) => e.project)).size,
  on_goal_pct: Math.round((onGoal.length / tagged.length) * 100),
  q1_days: median(daysToShip(0)), q4_days: median(daysToShip(3)),
  ideas: events.filter((e) => e.is_idea).length,
};

// ---------- SQL ----------
const lit = (v: unknown): string => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  return `'${String(v).replaceAll("'", "''")}'`;
};
const jsonLit = (v: unknown) => `${lit(JSON.stringify(v))}::jsonb`;
function inserts(table: string, cols: string[], rows: unknown[][], raw: Set<number> = new Set()) {
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => `  (${r.map((v, j) => (raw.has(j) ? String(v) : lit(v))).join(", ")})`);
    out.push(`INSERT INTO ${table} (${cols.join(", ")}) VALUES\n${chunk.join(",\n")};`);
  }
  return out.join("\n\n");
}

const SRC = { chatgpt: uuid(), claude: uuid(), github: uuid(), mcp: uuid() };
const sql = [
  `-- Generated by scripts/gen-sample.ts. Do not edit by hand; change the script and run \`npm run gen:sample\`.`,
  `-- The sample founder that "Try the sample" visitors get their own copy of. Its review date is fixed at ${AS_OF}.`,
  `-- Targets: ${JSON.stringify(counts)}`,
  ``,
  inserts("founders", ["id", "display_name", "stated_goal", "stated_goal_set_at", "period_start", "period_end", "period_preset", "review_as_of", "is_sample", "is_sample_template"],
    [[SAMPLE_ID, "Sample founder", "Build a profitable AI tool for small businesses", "2026-01-02T09:00:00Z", `${YEAR}-01-01`, `${YEAR}-12-31`, "this_year", AS_OF, true, true]]),
  inserts("sources", ["id", "founder_id", "kind", "label", "item_count"], [
    [SRC.chatgpt, SAMPLE_ID, "chatgpt", "ChatGPT export (sample)", events.filter((e) => e.source === "chatgpt").length],
    [SRC.claude, SAMPLE_ID, "claude", "Claude export (sample)", events.filter((e) => e.source === "claude").length],
    [SRC.github, SAMPLE_ID, "github", "GitHub: afterbuild-sample", events.filter((e) => e.source === "github").length],
    [SRC.mcp, SAMPLE_ID, "mcp", "MCP agents", events.filter((e) => e.source === "mcp").length],
  ]),
  inserts("ai_tools", ["founder_id", "name", "category", "is_paid", "monthly_cost"], [
    [SAMPLE_ID, "chatgpt", "assistant", true, 20], [SAMPLE_ID, "claude", "assistant", true, 20],
    [SAMPLE_ID, "research-agent", "agent", false, null], [SAMPLE_ID, "coding-agent", "agent", false, null],
    [SAMPLE_ID, "automation-agent", "agent", false, null],
  ]),
  inserts("projects", ["id", "founder_id", "name", "slug", "repo", "on_goal", "status", "stage_reached", "first_seen", "last_seen", "first_shipped_at"],
    projectRows.map((r) => [r.id, SAMPLE_ID, r.p.name, r.slug, r.p.repo ? `afterbuild-sample/${r.p.repo}` : null, r.p.onGoal, r.status, r.reached,
      r.first, r.last, r.shipped])),
  inserts("activity_events", ["id", "founder_id", "source_id", "source", "actor_type", "actor_name", "occurred_at", "project_id", "activity_type", "title",
    "summary", "outcome", "evidence_ref", "stage", "blocker_tag", "ai_tool", "ai_role", "is_decision", "is_idea", "is_shipped_signal", "project_hint",
    "classified", "metadata"],
    events.map((e) => [e.id, SAMPLE_ID, SRC[e.source], e.source, e.actor_type, e.actor_name, e.occurred_at, e.project ? projectId.get(e.project) : null,
      e.activity_type, e.title, e.summary, e.outcome, e.evidence_ref, e.stage, e.blocker_tag, e.ai_tool, e.ai_role, e.is_decision, e.is_idea,
      e.is_shipped_signal, e.project, true, jsonLit(e.metadata)]), new Set([22])),
  ``,
].join("\n\n");

export const SAMPLE_COUNTS = counts;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(JSON.stringify(counts, null, 2));
  if (!process.argv.includes("--check")) {
    const out = join(dirname(fileURLToPath(import.meta.url)), "..", "netlify", "database", "migrations", "0002_sample_founder.sql");
    writeFileSync(out, sql);
    console.log(`Wrote ${out} (${(sql.length / 1024).toFixed(0)} KB)`);
  }
}
