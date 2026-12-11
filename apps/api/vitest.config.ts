import { defineConfig } from "vitest/config";
import { TEST_DATABASE_URL } from "./tests/testDb.ts";

// Tests run against a separate database (docchat_test) on the same Postgres as
// `docker compose up db`. globalSetup drops and recreates it on every run.
export default defineConfig({
  test: {
    globalSetup: ["./tests/globalSetup.ts"],
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      JWT_SECRET: "test-only-secret",
      OPENAI_API_KEY: "",
      STORAGE_DIR: "./storage-test",
    },
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
