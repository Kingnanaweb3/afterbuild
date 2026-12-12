import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    env: { NETLIFY_DB_URL: process.env.TEST_DB_URL ?? "postgres://postgres@localhost:5432/afterbuild_test", URL: "https://afterbuild.test" },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
