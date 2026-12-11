import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { runMigrations } from "./db/migrate.ts";
import { pool } from "./db/pool.ts";
import { sweepOrphanFiles } from "./services/documents.ts";
import { failInterruptedIngests } from "./services/ingest.ts";

async function main() {
  await runMigrations(pool);
  await failInterruptedIngests();
  const swept = await sweepOrphanFiles();
  if (swept) console.log(`storage sweep: deleted ${swept} orphaned file(s)`);
  createApp().listen(config.port, () => {
    console.log(`api listening on :${config.port}`);
  });
}

// Start-up only (migrations, recovery, sweep): no request has been served yet, so
// the message can't contain a user's content, and it's what an operator needs.
main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
