import pg from "pg";
import { runMigrations } from "../src/db/migrate.ts";
import { TEST_DATABASE_URL, testDbName } from "./testDb.ts";

// Fresh test database for every run: drop, create, migrate.
export default async function setup(): Promise<void> {
  const name = testDbName();
  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`Tests need Postgres at ${adminUrl.host}. Start it with: docker compose up -d db`, { cause: err });
  }
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  try {
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
}
