import { createHash, randomBytes } from "node:crypto";
import { q1 } from "./db.js";
import { HttpError } from "./http.js";

export const SESSION_PREFIX = "ab_sess_";
export const API_KEY_PREFIX = "ab_live_";

export function newToken(prefix: string) {
  return prefix + randomBytes(24).toString("base64url");
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : null;
}

export type Founder = {
  id: string;
  display_name: string | null;
  stated_goal: string | null;
  stated_goal_set_at: string | null;
  period_start: string;
  period_end: string;
  period_preset: string;
  review_as_of: string | null;
  is_sample: boolean;
};

const FOUNDER_COLS = "id, display_name, stated_goal, stated_goal_set_at, period_start::text AS period_start, period_end::text AS period_end, period_preset, review_as_of::text AS review_as_of, is_sample";

/** Dashboard calls: Authorization: Bearer ab_sess_... */
export async function requireFounder(req: Request): Promise<Founder> {
  const token = bearer(req);
  if (!token || !token.startsWith(SESSION_PREFIX)) {
    throw new HttpError(401, "unauthorized", "Missing or invalid session token. Send Authorization: Bearer ab_sess_...");
  }
  const f = await q1<Founder>(`SELECT ${FOUNDER_COLS} FROM founders WHERE session_token_hash = $1`, [hashToken(token)]);
  if (!f) throw new HttpError(401, "unauthorized", "Session not found. It may have been deleted.");
  return f;
}

/** MCP calls: Authorization: Bearer ab_live_... */
export async function requireApiKey(req: Request): Promise<Founder & { api_key_id: string }> {
  const token = bearer(req);
  if (!token || !token.startsWith(API_KEY_PREFIX)) {
    throw new HttpError(401, "unauthorized", "Missing or invalid API key. Send Authorization: Bearer ab_live_...");
  }
  const row = await q1<Founder & { api_key_id: string }>(
    `SELECT f.id, f.display_name, f.stated_goal, f.stated_goal_set_at, f.period_start::text AS period_start, f.period_end::text AS period_end, f.period_preset,
            f.review_as_of::text AS review_as_of, f.is_sample, k.id AS api_key_id
     FROM api_keys k JOIN founders f ON f.id = k.founder_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
    [hashToken(token)],
  );
  if (!row) throw new HttpError(401, "unauthorized", "API key not found or revoked.");
  await q1(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [row.api_key_id]);
  return row;
}

export { FOUNDER_COLS };
