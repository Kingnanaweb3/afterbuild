/**
 * Applies netlify/database/migrations/*.sql to a local Postgres, in order, from a clean schema.
 * Netlify applies the same files itself on every production and preview deploy; this is only for local runs and tests.
 *   NETLIFY_DB_URL=postgres://postgres@localhost:5432/afterbuild npm run db:local
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

export async function resetAndMigrate(url: string) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "netlify", "database", "migrations");
  const files = readdirSync(dir).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    for (const f of files) await client.query(readFileSync(join(dir, f), "utf8"));
    return files;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.NETLIFY_DB_URL;
  if (!url) throw new Error("Set NETLIFY_DB_URL to a local Postgres URL first.");
  if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error("db:local drops the public schema, so it only runs against localhost.");
  const files = await resetAndMigrate(url);
  console.log(`Applied ${files.join(", ")}`);
}
