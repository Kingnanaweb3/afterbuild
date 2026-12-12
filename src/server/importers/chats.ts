import { q1 } from "../db.js";
import type { ChatSource, ConversationDigest } from "./conversations.js";
import { insertEvents } from "./events.js";

const ACTOR: Record<ChatSource, string> = { chatgpt: "ChatGPT", claude: "Claude" };

/** Turns conversation digests into unclassified activity events. Only conversations in the review year are kept. */
export async function importConversations(founderId: string, year: number, source: ChatSource, convs: ConversationDigest[], label?: string) {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const inYear = convs.filter((c) => {
    const t = Date.parse(c.created_at);
    return t >= start && t < end;
  });
  const src = await q1<{ id: string }>(
    `INSERT INTO sources (founder_id, kind, label, item_count) VALUES ($1, $2, $3, 0) RETURNING id`,
    [founderId, source, label ?? `${ACTOR[source]} export`],
  );
  const ids = await insertEvents(
    founderId,
    src!.id,
    inYear.map((c) => ({
      source,
      actor_type: "human",
      actor_name: ACTOR[source],
      occurred_at: c.created_at,
      activity_type: "conversation",
      title: c.title,
      evidence_ref: `${source}:conversation:${c.id}`,
      ai_tool: source,
      classified: false,
      metadata: {
        conversation_id: c.id,
        message_count: c.message_count,
        user_message_count: c.user_message_count,
        updated_at: c.updated_at,
        excerpt: c.excerpt,
      },
    })),
  );
  await q1(`UPDATE sources SET item_count = $2 WHERE id = $1`, [src!.id, ids.length]);
  return {
    source_id: src!.id,
    received: convs.length,
    in_year: inYear.length,
    imported: ids.length,
    skipped_duplicates: inYear.length - ids.length,
    skipped_other_years: convs.length - inYear.length,
  };
}
