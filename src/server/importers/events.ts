import { q, type Queryable } from "../db.js";

export type NewEvent = {
  source: "chatgpt" | "claude" | "github" | "mcp";
  actor_type: "human" | "agent";
  actor_name: string | null;
  occurred_at: string;
  activity_type: string;
  title: string;
  summary?: string | null;
  outcome?: string;
  evidence_ref: string;
  stage?: string | null;
  blocker_tag?: string | null;
  ai_tool?: string | null;
  ai_role?: string | null;
  is_decision?: boolean;
  is_idea?: boolean;
  is_shipped_signal?: boolean;
  project_hint?: string | null;
  project_id?: string | null;
  classified?: boolean;
  metadata?: Record<string, unknown>;
};

const COLS = [
  "founder_id", "source_id", "source", "actor_type", "actor_name", "occurred_at", "activity_type", "title", "summary",
  "outcome", "evidence_ref", "stage", "blocker_tag", "ai_tool", "ai_role", "is_decision", "is_idea", "is_shipped_signal",
  "project_hint", "project_id", "classified", "metadata",
] as const;

/** Bulk insert; re-importing the same item is a no-op thanks to UNIQUE(founder_id, source, evidence_ref). Returns inserted ids. */
export async function insertEvents(founderId: string, sourceId: string | null, events: NewEvent[], client?: Queryable) {
  const ids: string[] = [];
  const CHUNK = 200;
  for (let i = 0; i < events.length; i += CHUNK) {
    const chunk = events.slice(i, i + CHUNK);
    const params: unknown[] = [];
    const rows = chunk.map((e) => {
      const vals = [
        founderId, sourceId, e.source, e.actor_type, e.actor_name, e.occurred_at, e.activity_type, e.title,
        e.summary ?? null, e.outcome ?? "unknown", e.evidence_ref, e.stage ?? null, e.blocker_tag ?? null,
        e.ai_tool ?? null, e.ai_role ?? null, e.is_decision ?? false, e.is_idea ?? false, e.is_shipped_signal ?? false,
        e.project_hint ?? null, e.project_id ?? null, e.classified ?? false, JSON.stringify(e.metadata ?? {}),
      ];
      const ph = vals.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      return `(${ph.join(", ")})`;
    });
    const res = await q<{ id: string }>(
      `INSERT INTO activity_events (${COLS.join(", ")}) VALUES ${rows.join(", ")}
       ON CONFLICT (founder_id, source, evidence_ref) DO NOTHING RETURNING id`,
      params,
      client,
    );
    ids.push(...res.map((r) => r.id));
  }
  return ids;
}
