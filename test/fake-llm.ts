import type { Llm, LlmCall } from "../src/server/ai/gateway.js";

/**
 * A stand-in for the AI Gateway model. It answers each prompt kind with valid JSON built from the
 * request itself, so the whole pipeline runs without network access. Every call is recorded.
 */
export function fakeLlm(opts: { failOn?: RegExp } = {}) {
  const calls: LlmCall[] = [];
  const llm: Llm = async (call) => {
    calls.push(call);
    if (opts.failOn?.test(call.system)) throw Object.assign(new Error("simulated gateway outage"), { status: 503 });
    const firstLine = call.user.split("\n\nYour previous reply was rejected")[0];
    const u = JSON.parse(firstLine);
    const schema: string = u.schema ?? "";
    if (schema.includes("project_name")) {
      return JSON.stringify({ events: u.conversations.map((c: any) => {
        const name = /invoice/i.test(c.title) ? "Invoice Tool" : /token|nft|coin/i.test(c.title) ? "Token Thing" : null;
        const decided = /decide/i.test(c.title);
        return { id: c.id, project_name: name, stage: name ? (/launch/i.test(c.title) ? "launched" : "building") : null,
          activity_type: decided ? "decision" : "conversation", ai_role: "coding", blocker_tag: /auth/i.test(c.title) ? "auth" : null,
          summary: `Talked about ${c.title}`, decision: decided ? { text: c.title, reason: "it was simpler", kind: "choose" } : null,
          idea: /idea/i.test(c.title) ? { text: c.title } : null, advice: /advice/i.test(c.title) ? { text: "Use magic links" } : null,
          skill_topic: /learn/i.test(c.title) ? "Postgres" : null, shipped_signal: /launch/i.test(c.title) };
      }) });
    }
    if (schema.includes("on_goal")) return JSON.stringify({ projects: u.projects.map((p: any, i: number) => ({ id: p.id, on_goal: i % 2 === 0 })) });
    if (schema.includes("why_it_matters")) {
      return JSON.stringify({ enough_data: true, ideas: u.ideas.slice(0, 5).map((i: any) => ({ title: i.idea.slice(0, 60), why_it_matters: "It came up more than once.",
        event_ids: [i.event_id, "00000000-0000-4000-8000-000000000000"] })) });
    }
    if (schema.includes("dropped")) {
      const a = u.advice;
      return JSON.stringify({ confidence: "medium",
        used: a.slice(0, 2).map((x: any) => ({ advice: x.advice.slice(0, 150), outcome: "Linked to shipped work", event_ids: [x.event_id] })),
        dropped: a.slice(2, 4).map((x: any) => ({ advice: x.advice.slice(0, 150), event_ids: [x.event_id] })) });
    }
    if (schema.includes("skills_built")) {
      const t = u.topics;
      return JSON.stringify({ enough_data: true,
        skills_built: t.slice(0, 2).map((x: any) => ({ skill: x.topic, evidence: "You did it yourself later.", event_ids: [x.event_id] })),
        ai_did_for_you: t.slice(2, 3).map((x: any) => ({ work: x.topic, evidence: "The AI did it each time.", event_ids: [x.event_id] })) });
    }
    if (schema.includes("card_key, body")) {
      return JSON.stringify({ cards: u.cards.map((c: any) => ({ card_key: c.card_key, body: `About ${c.headline}.` })) });
    }
    if (schema.includes("theme")) return JSON.stringify({ theme: "starting more than you finished", summary: "You built a lot and shipped some of it." });
    if (schema.includes("recommendations")) {
      const keys = u.insights.map((i: any) => i.card_key);
      return JSON.stringify({ recommendations: [
        { title: "Finish before you start", body: "Ship one project before opening the next.", based_on: [keys[0], "not_a_card"] },
        { title: "Solve auth once", body: "Reuse one auth setup.", based_on: [keys[1]] },
        { title: "Keep fewer AI tools", body: "Pick one research tool.", based_on: [keys[2] ?? keys[0]] },
      ] });
    }
    throw new Error(`fakeLlm: unknown prompt with schema ${schema}`);
  };
  return { llm, calls };
}
