import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { runMigrations } from "./db/migrate.ts";
import { pool } from "./db/pool.ts";

async function main() {
  await runMigrations(pool);
  createApp().listen(config.port, () => {
    console.log(`api listening on :${config.port}`);
  });
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
