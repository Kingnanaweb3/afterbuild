import { resetAndMigrate } from "../scripts/migrate-local.js";

export default async function setup() {
  const url = process.env.TEST_DB_URL ?? "postgres://postgres@localhost:5432/afterbuild_test";
  if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error("Tests drop the public schema, so they only run against a local Postgres.");
  await resetAndMigrate(url);
}
