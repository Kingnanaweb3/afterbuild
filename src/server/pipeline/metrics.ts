import { q } from "../db.js";
import { BUILD_STAGES, DAY, PLAN_STAGES, SOURCES, stageIndex } from "./constants.js";
import { periodParts, type Period } from "../period.js";

export type Ev = {
  id: string; source: string; actor_type: string; actor_name: string | null; occurred_at: Date; project_id: string | null;
  activity_type: string; title: string; summary: string | null; outcome: string; stage: string | null;
  blocker_tag: string | null; ai_tool: string | null; ai_role: string | null; is_decision: boolean; is_idea: boolean;
  is_shipped_signal: boolean; metadata: any;
};
export type Proj = {
  id: string; name: string; status: "shipped" | "stalled" | "dropped" | "active"; stage_reached: string | null;
  first_seen: Date; last_seen: Date; first_shipped_at: Date | null; on_goal: boolean | null;
};
export type Tool = { name: string; is_paid: boolean; monthly_cost: number | null };

export type Card = {
  card_key: string;
  category: string;
  chapter: number;
  title: string;
  numbers: Record<string, unknown>;
  items: unknown[];
  evidence_event_ids: string[];
  is_private: boolean;
  enough_data: boolean;
  sort: number;
};

export type Opening = { projects_found: number; products_shipped: number; ai_tools_and_agents: number; agent_tasks_recorded: number };

const MAX_EVIDENCE = 60;
const pct = (n: number) => Math.round(n * 100);
const iso = (d: Date) => new Date(d).toISOString().slice(0, 10);
const cap = (ids: string[]) => [...new Set(ids)].slice(0, MAX_EVIDENCE);
const label = (t: string) => ({ chatgpt: "ChatGPT", claude: "Claude", github: "GitHub", mcp: "MCP agents" } as Record<string, string>)[t] ?? t;
const toolLabel = (t: string) => ({ chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", cursor: "Cursor" } as Record<string, string>)[t] ?? t;

function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function weekStart(d: Date) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (t.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(t.getTime() - dow * DAY);
}

/** Everything inside the review period. Events after the review date still count (for example an agent task logged during a demo). */
export async function loadPeriod(founderId: string, period: Period) {
  const start = period.start;
  const end = period.end;
  const events = await q<Ev>(
    `SELECT id, source, actor_type, actor_name, occurred_at, project_id, activity_type, title, summary, outcome, stage,
            blocker_tag, ai_tool, ai_role, is_decision, is_idea, is_shipped_signal, metadata
     FROM activity_events WHERE founder_id = $1 AND occurred_at >= $2 AND occurred_at < $3 ORDER BY occurred_at`,
    [founderId, start.toISOString(), end.toISOString()]);
  const projects = await q<Proj>(
    `SELECT id, name, status, stage_reached, first_seen, last_seen, first_shipped_at, on_goal FROM projects
     WHERE founder_id = $1 AND first_seen IS NOT NULL ORDER BY first_seen`, [founderId]);
  const tools = await q<Tool>(`SELECT name, is_paid, monthly_cost::float AS monthly_cost FROM ai_tools WHERE founder_id = $1`, [founderId]);
  return { events, projects, tools };
}

/** Pure computation of every numeric card. The AI later writes words around these numbers; it never changes them. */
export function computeCards(
  input: { events: Ev[]; projects: Proj[]; tools: Tool[] },
  ctx: { asOf: Date; period: Period; statedGoal: string | null },
): { cards: Card[]; opening: Opening } {
  const { events, projects, tools } = input;
  const projById = new Map(projects.map((p) => [p.id, p]));
  const cards: Card[] = [];
  let sort = 0;
  const add = (c: Omit<Card, "sort">) => cards.push({ ...c, sort: sort++ });

  const shipped = projects.filter((p) => p.status === "shipped");
  const stalled = projects.filter((p) => p.status === "stalled");
  const dropped = projects.filter((p) => p.status === "dropped");
  const active = projects.filter((p) => p.status === "active");
  const mcp = events.filter((e) => e.source === "mcp");
  const shippedSignalIds = events.filter((e) => e.is_shipped_signal || e.stage === "launched").map((e) => e.id);

  // ---------- Chapter 1: What you built ----------
  {
    const weeks = new Map<string, Record<string, number>>();
    for (const e of events) {
      const k = iso(weekStart(new Date(e.occurred_at)));
      const w = weeks.get(k) ?? Object.fromEntries(SOURCES.map((s) => [s, 0]));
      w[e.source] = (w[e.source] ?? 0) + 1;
      weeks.set(k, w);
    }
    const series = [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week_start, c]) => ({ week_start, ...c }));
    const sourcesUsed = SOURCES.filter((s) => events.some((e) => e.source === s));
    const labels = projects.map((p) => ({ project_id: p.id, name: p.name, status: p.status,
      first_week: iso(weekStart(new Date(p.first_seen))), last_week: iso(weekStart(new Date(p.last_seen))) }));
    add({ card_key: "timeline", category: "built", chapter: 1, is_private: false, enough_data: events.length > 0,
      title: events.length ? `${events.length} moments across ${sourcesUsed.length} source${sourcesUsed.length === 1 ? "" : "s"}` : "Not enough data yet",
      numbers: { total_events: events.length, by_source: Object.fromEntries(SOURCES.map((s) => [s, events.filter((e) => e.source === s).length])),
        sources: sourcesUsed.map(label) },
      items: [{ weeks: series, project_labels: labels }], evidence_event_ids: [] });
  }
  {
    const lastEvent = (pid: string) => [...events].reverse().find((e) => e.project_id === pid)?.id;
    const item = (p: Proj) => ({ project_id: p.id, name: p.name, status: p.status, stage_reached: p.stage_reached,
      first_seen: iso(p.first_seen), last_seen: iso(p.last_seen), first_shipped_at: p.first_shipped_at ? iso(p.first_shipped_at) : null });
    const ev = [
      ...events.filter((e) => e.project_id && projById.get(e.project_id)?.status === "shipped" && (e.is_shipped_signal || e.stage === "launched")).map((e) => e.id),
      ...[...stalled, ...dropped].map((p) => lastEvent(p.id)).filter(Boolean) as string[],
    ];
    add({ card_key: "shipped_stalled_dropped", category: "built", chapter: 1, is_private: false, enough_data: projects.length > 0,
      title: projects.length ? `${shipped.length} shipped, ${stalled.length} stalled, ${dropped.length} dropped` : "No projects found yet",
      numbers: { shipped: shipped.length, stalled: stalled.length, dropped: dropped.length, active: active.length, total: projects.length },
      items: [
        { status: "shipped", projects: shipped.map(item) },
        { status: "stalled", projects: stalled.map(item) },
        { status: "dropped", projects: dropped.map(item) },
        { status: "active", projects: active.map(item) },
      ],
      evidence_event_ids: cap(ev) });
  }
  {
    const decisions = events.filter((e) => e.is_decision && e.metadata?.decision);
    add({ card_key: "decision_log", category: "decisions", chapter: 1, is_private: true, enough_data: decisions.length > 0,
      title: decisions.length ? `${decisions.length} decision${decisions.length === 1 ? "" : "s"} you made ${ctx.period.phrase}` : "No clear decisions found in your chats",
      numbers: { decisions: decisions.length, stops: decisions.filter((d) => d.metadata.decision.kind === "stop").length,
        pivots: decisions.filter((d) => d.metadata.decision.kind === "pivot").length },
      items: decisions.map((d) => ({ event_id: d.id, date: iso(d.occurred_at), project: d.project_id ? projById.get(d.project_id)?.name ?? null : null,
        text: d.metadata.decision.text, reason: d.metadata.decision.reason, kind: d.metadata.decision.kind, source: d.source })),
      evidence_event_ids: cap(decisions.map((d) => d.id)) });
  }

  // ---------- Chapter 2: What you didn't see ----------
  {
    const reachedPlanning = projects.filter((p) => {
      const evs = events.filter((e) => e.project_id === p.id);
      return evs.some((e) => e.stage === "research" || e.stage === "planning") || stageIndex(p.stage_reached) >= stageIndex("planning");
    });
    const staged = events.filter((e) => e.stage);
    const planEvents = staged.filter((e) => PLAN_STAGES.includes(e.stage as any));
    const buildEvents = staged.filter((e) => BUILD_STAGES.includes(e.stage as any));
    const ratio = shipped.length ? +(reachedPlanning.length / shipped.length).toFixed(2) : null;
    add({ card_key: "biggest_discovery", category: "discovery", chapter: 2, is_private: false,
      enough_data: reachedPlanning.length >= 2,
      title: reachedPlanning.length >= 2 ? `You planned ${reachedPlanning.length} projects and shipped ${shipped.length}` : "Not enough data to compare planning and shipping",
      numbers: { planned: reachedPlanning.length, shipped: shipped.length, plan_to_ship_ratio: ratio,
        planning_events: planEvents.length, shipping_events: buildEvents.length,
        planning_share_pct: staged.length ? pct(planEvents.length / staged.length) : null,
        shipping_share_pct: staged.length ? pct(buildEvents.length / staged.length) : null },
      items: [], evidence_event_ids: cap([...shippedSignalIds, ...planEvents.filter((e) => e.stage === "planning").map((e) => e.id)]) });
  }
  {
    const ended = [...stalled, ...dropped];
    const counts = new Map<string, number>();
    for (const p of ended) if (p.stage_reached) counts.set(p.stage_reached, (counts.get(p.stage_reached) ?? 0) + 1);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const [topStage, topCount] = ranked[0] ?? [null, 0];
    // A project counts as started "while another was unfinished" if, on its first day, another project
    // had already started, had not shipped yet, and still had activity after that day.
    const overlapping = projects.filter((p) => projects.some((o) => o.id !== p.id && o.first_seen < p.first_seen &&
      (!o.first_shipped_at || o.first_shipped_at > p.first_seen) && o.last_seen > p.first_seen));
    const lastEvents = ended.map((p) => [...events].reverse().find((e) => e.project_id === p.id && e.stage === p.stage_reached)?.id)
      .filter(Boolean) as string[];
    add({ card_key: "stall_pattern", category: "stall_pattern", chapter: 2, is_private: false, enough_data: ended.length >= 2,
      title: ended.length >= 2 && topStage ? `Most of your unfinished projects stopped at the ${topStage} stage` : "Not enough unfinished projects to find a pattern",
      numbers: { unfinished: ended.length, most_common_last_stage: topStage, at_that_stage: topCount,
        last_stage_counts: Object.fromEntries(ranked), started_while_another_unfinished: overlapping.length },
      items: ended.map((p) => ({ project_id: p.id, name: p.name, status: p.status, last_stage: p.stage_reached })),
      evidence_event_ids: cap(lastEvents) });
  }
  {
    const tagged = events.filter((e) => e.project_id && projById.get(e.project_id)?.on_goal !== null && projById.get(e.project_id)?.on_goal !== undefined);
    const onGoal = tagged.filter((e) => projById.get(e.project_id!)!.on_goal);
    const offProjects = projects.filter((p) => p.on_goal === false)
      .map((p) => ({ project_id: p.id, name: p.name, events: events.filter((e) => e.project_id === p.id).length }))
      .sort((a, b) => b.events - a.events);
    const enough = Boolean(ctx.statedGoal) && tagged.length >= 10;
    add({ card_key: "goal_vs_reality", category: "goal_drift", chapter: 2, is_private: true, enough_data: enough,
      title: enough ? `${pct(onGoal.length / tagged.length)}% of your activity went to your stated goal` : "Add your goal to see this",
      numbers: { stated_goal: ctx.statedGoal, on_goal_pct: tagged.length ? pct(onGoal.length / tagged.length) : null,
        on_goal_events: onGoal.length, project_events: tagged.length },
      items: offProjects.slice(0, 5),
      evidence_event_ids: cap(events.filter((e) => offProjects.slice(0, 5).some((o) => o.project_id === e.project_id)).map((e) => e.id)) });
  }
  {
    const byTag = new Map<string, Set<string>>();
    const evByTag = new Map<string, string[]>();
    for (const e of events) {
      if (!e.blocker_tag || !e.project_id) continue;
      byTag.set(e.blocker_tag, (byTag.get(e.blocker_tag) ?? new Set()).add(e.project_id));
      evByTag.set(e.blocker_tag, [...(evByTag.get(e.blocker_tag) ?? []), e.id]);
    }
    const repeated = [...byTag.entries()].filter(([, s]) => s.size >= 2).sort((a, b) => b[1].size - a[1].size)
      .map(([tag, s]) => ({ tag, project_count: s.size, mentions: evByTag.get(tag)!.length,
        projects: [...s].map((id) => projById.get(id)?.name).filter(Boolean) }));
    const top = repeated[0];
    const tagWord = (t: string) => t === "auth" ? "Auth" : t[0].toUpperCase() + t.slice(1);
    add({ card_key: "repeated_blockers", category: "blockers", chapter: 2, is_private: false, enough_data: repeated.length > 0,
      title: top ? `${tagWord(top.tag)} slowed down ${top.project_count} of your projects` : "No blocker showed up in more than one project",
      numbers: { repeated_blockers: repeated.length, top_tag: top?.tag ?? null, top_project_count: top?.project_count ?? 0 },
      items: repeated, evidence_event_ids: cap(repeated.flatMap((r) => evByTag.get(r.tag)!)) });
  }
  {
    // The period is split into four equal parts (Q1 to Q4 for a calendar year) and time to ship is compared across them.
    const parts = periodParts(ctx.period);
    const partOf = (d: Date) => {
      const t = new Date(d).getTime();
      return parts.find((pp) => t >= pp.start.getTime() && t < pp.end.getTime())?.label ?? parts[parts.length - 1].label;
    };
    const byQ = new Map<string, number[]>();
    for (const p of shipped) {
      if (!p.first_shipped_at) continue;
      const days = Math.round((new Date(p.first_shipped_at).getTime() - new Date(p.first_seen).getTime()) / DAY);
      byQ.set(partOf(p.first_shipped_at), [...(byQ.get(partOf(p.first_shipped_at)) ?? []), days]);
    }
    const series = parts.map((pp) => ({ part: pp.label, start: iso(pp.start), end: iso(new Date(pp.end.getTime() - DAY)),
      median_days_to_ship: median(byQ.get(pp.label) ?? []), shipped: (byQ.get(pp.label) ?? []).length }));
    const withData = series.filter((s) => s.median_days_to_ship !== null);
    let title = "Not enough shipped projects to measure your pace";
    let change: number | null = null;
    if (withData.length >= 2) {
      const first = withData[0], last = withData[withData.length - 1];
      change = pct((first.median_days_to_ship! - last.median_days_to_ship!) / first.median_days_to_ship!);
      title = change > 0 ? `You shipped ${change}% faster in ${last.part} than in ${first.part}`
        : change < 0 ? `Shipping took ${-change}% longer in ${last.part} than in ${first.part}`
        : `Your time to ship held steady from ${first.part} to ${last.part}`;
    }
    add({ card_key: "your_pace", category: "pace", chapter: 2, is_private: false, enough_data: withData.length >= 2,
      title, numbers: { by_part: series, faster_pct: change }, items: [],
      evidence_event_ids: cap(shipped.flatMap((p) => events.filter((e) => e.project_id === p.id &&
        (e.is_shipped_signal || e.stage === "launched" || new Date(e.occurred_at).getTime() === new Date(p.first_seen).getTime())).map((e) => e.id))) });
  }

  // ---------- Chapter 3: What your AI really did ----------
  const aiEvents = events.filter((e) => e.ai_tool);
  const toolNames = [...new Set(aiEvents.map((e) => e.ai_tool!))];
  {
    const rows = toolNames.map((t) => {
      const evs = aiEvents.filter((e) => e.ai_tool === t);
      const withProject = evs.filter((e) => e.project_id);
      const linkedShipped = withProject.filter((e) => projById.get(e.project_id!)?.status === "shipped");
      const roles = new Map<string, number>();
      for (const e of evs) if (e.ai_role) roles.set(e.ai_role, (roles.get(e.ai_role) ?? 0) + 1);
      const isAgent = evs.some((e) => e.source === "mcp");
      return {
        tool: t, display_name: toolLabel(t), kind: isAgent ? "agent" : "assistant", events: evs.length,
        main_job: [...roles.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
        roles: Object.fromEntries(roles), projects_touched: new Set(withProject.map((e) => e.project_id)).size,
        linked_to_shipped_pct: withProject.length ? pct(linkedShipped.length / withProject.length) : null,
        completed: isAgent ? evs.filter((e) => e.outcome === "completed").length : null,
        failed: isAgent ? evs.filter((e) => e.outcome === "failed").length : null,
      };
    }).sort((a, b) => (b.linked_to_shipped_pct ?? -1) - (a.linked_to_shipped_pct ?? -1) || b.events - a.events);
    const top = rows[0];
    add({ card_key: "ai_workforce", category: "ai_workforce", chapter: 3, is_private: false, enough_data: rows.length > 0,
      title: top ? `${top.display_name} was linked to the most shipped work` : "No AI tools or agents found yet",
      numbers: { tools_and_agents: rows.length, ai_events: aiEvents.length }, items: rows,
      evidence_event_ids: cap(toolNames.flatMap((t) => aiEvents.filter((e) => e.ai_tool === t).slice(-5).map((e) => e.id))) });
  }
  {
    const agents = [...new Set(mcp.map((e) => e.actor_name ?? "agent"))];
    const rows = agents.map((a) => {
      const evs = mcp.filter((e) => (e.actor_name ?? "agent") === a).sort((x, y) => +new Date(x.occurred_at) - +new Date(y.occurred_at));
      let retried = 0;
      for (let i = 1; i < evs.length; i++) {
        const prev = evs.slice(0, i).reverse().find((p) => p.title.toLowerCase() === evs[i].title.toLowerCase());
        if (prev && +new Date(evs[i].occurred_at) - +new Date(prev.occurred_at) <= DAY) retried++;
      }
      const reasons = new Map<string, number>();
      for (const e of evs) {
        const r = e.outcome === "failed" ? (e.metadata?.error ?? e.metadata?.failure_reason) : null;
        if (r) reasons.set(String(r), (reasons.get(String(r)) ?? 0) + 1);
      }
      return { agent: a, tasks: evs.length, completed: evs.filter((e) => e.outcome === "completed").length,
        failed: evs.filter((e) => e.outcome === "failed").length, retried,
        top_failure_reasons: [...reasons.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([reason, count]) => ({ reason, count })),
        last_task_at: evs.length ? new Date(evs[evs.length - 1].occurred_at).toISOString() : null };
    }).sort((a, b) => b.tasks - a.tasks);
    const completed = mcp.filter((e) => e.outcome === "completed").length;
    const failed = mcp.filter((e) => e.outcome === "failed").length;
    add({ card_key: "agent_record", category: "agent_record", chapter: 3, is_private: false, enough_data: mcp.length > 0,
      title: mcp.length ? `Your agents logged ${mcp.length} tasks: ${completed} completed, ${failed} failed` : "Connect an agent to start its record",
      numbers: { tasks: mcp.length, completed, failed, agents: agents.length }, items: rows,
      evidence_event_ids: cap([...mcp].reverse().filter((e) => e.outcome === "failed").map((e) => e.id).concat([...mcp].reverse().map((e) => e.id))) });
  }
  {
    const roleTools = new Map<string, Map<string, number>>();
    for (const e of aiEvents) {
      if (!e.ai_role || e.ai_role === "other") continue;
      const m = roleTools.get(e.ai_role) ?? new Map();
      m.set(e.ai_tool!, (m.get(e.ai_tool!) ?? 0) + 1);
      roleTools.set(e.ai_role, m);
    }
    const MIN_USES = 3; // a tool must be used at least 3 times for a role to count as covering it
    const overlaps = [...roleTools.entries()].map(([role, m]) => ({ role, tools: [...m.entries()].filter(([, n]) => n >= MIN_USES).map(([t]) => t) }))
      .filter((o) => o.tools.length >= 2).sort((a, b) => b.tools.length - a.tools.length);
    const toolInfo = new Map(tools.map((t) => [t.name, t]));
    const overlappingTools = [...new Set(overlaps.flatMap((o) => o.tools))];
    const paid = overlappingTools.map((t) => toolInfo.get(t)).filter((t): t is Tool => Boolean(t?.is_paid));
    const costKnown = paid.filter((t) => t.monthly_cost !== null);
    const monthly = costKnown.reduce((s, t) => s + Number(t.monthly_cost), 0);
    const top = overlaps[0];
    add({ card_key: "overlap", category: "ai_overlap", chapter: 3, is_private: false, enough_data: overlaps.length > 0,
      title: top ? `You used ${top.tools.length} tools for ${top.role}` : "No overlapping AI tools found",
      numbers: { overlapping_roles: overlaps.length, paid_overlapping_tools: paid.length,
        monthly_cost_of_overlapping_paid_tools: costKnown.length ? Math.round(monthly * 100) / 100 : null },
      items: overlaps.map((o) => ({ role: o.role, tools: o.tools.map((t) => ({ tool: t, display_name: toolLabel(t),
        is_paid: toolInfo.get(t)?.is_paid ?? false, monthly_cost: toolInfo.get(t)?.monthly_cost ?? null })) })),
      evidence_event_ids: cap(aiEvents.filter((e) => top && e.ai_role === top.role && top.tools.includes(e.ai_tool!)).slice(-20).map((e) => e.id)) });
  }

  const opening: Opening = {
    projects_found: projects.length,
    products_shipped: shipped.length,
    ai_tools_and_agents: toolNames.length,
    agent_tasks_recorded: mcp.length,
  };
  return { cards, opening };
}

/** Candidate lists for the AI-judged cards (buried ideas, advice follow-through, skills). */
export function aiCandidates(input: { events: Ev[]; projects: Proj[] }) {
  const projById = new Map(input.projects.map((p) => [p.id, p]));
  const ideas = input.events.filter((e) => e.is_idea && e.metadata?.idea?.text)
    .map((e) => ({ event_id: e.id, date: iso(e.occurred_at), source: e.source, idea: e.metadata.idea.text as string }));
  const advice = input.events.filter((e) => e.metadata?.advice?.text)
    .map((e) => ({ event_id: e.id, date: iso(e.occurred_at), source: e.source, advice: e.metadata.advice.text as string,
      project: e.project_id ? projById.get(e.project_id)?.name ?? null : null,
      project_status: e.project_id ? projById.get(e.project_id)?.status ?? null : null }));
  const skills = input.events.filter((e) => e.metadata?.skill_topic)
    .map((e) => ({ event_id: e.id, date: iso(e.occurred_at), source: e.source, actor: e.actor_type, topic: e.metadata.skill_topic as string,
      activity_type: e.activity_type, ai_tool: e.ai_tool }));
  // Later signs of doing it yourself: own commits and own decisions, with dates, so the AI can compare.
  const ownWork = input.events.filter((e) => e.source === "github" || e.is_decision)
    .map((e) => ({ event_id: e.id, date: iso(e.occurred_at), title: e.summary ?? e.title }));
  const projectNames = input.projects.map((p) => ({ name: p.name, status: p.status }));
  return { ideas, advice, skills, ownWork, projectNames };
}
