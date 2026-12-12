import { getDatabase } from "@netlify/database";
import type { PoolClient } from "pg";

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

let cached: ReturnType<typeof getDatabase> | undefined;

/** One database client per function instance. Netlify sets NETLIFY_DB_URL; tests set it to a local Postgres. */
export function db() {
  if (!cached) cached = getDatabase();
  return cached;
}

/** Parameterized query. Every caller passes values as params, never by string concatenation. */
export async function q<T = any>(text: string, params: unknown[] = [], client?: Queryable): Promise<T[]> {
  const runner: Queryable = client ?? (db().pool as unknown as Queryable);
  const res = await runner.query(text, params);
  return res.rows as T[];
}

export async function q1<T = any>(text: string, params: unknown[] = [], client?: Queryable): Promise<T | undefined> {
  const rows = await q<T>(text, params, client);
  return rows[0];
}

/** Runs fn inside one transaction on one connection. */
export async function tx<T>(fn: (client: Queryable) => Promise<T>): Promise<T> {
  const client = (await (db().pool as any).connect()) as PoolClient;
  try {
    await client.query("BEGIN");
    const out = await fn(client as unknown as Queryable);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export type { Queryable };
