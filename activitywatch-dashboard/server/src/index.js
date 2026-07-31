import http from "node:http";
import { env } from "./config/env.js";
import { connectDatabase } from "./db/connect.js";
import { runMigrations } from "./db/migrate.js";
import { createApp } from "./app.js";
import { initSockets } from "./sockets/index.js";
import { ensureGlobalConfig } from "./services/configService.js";
import { startIdleReaper } from "./services/idleReaperService.js";
import { startEventRetention } from "./services/eventRetentionService.js";

// Application entry point: connect DB, run idempotent migrations, wire sockets,
// then start listening.
async function main() {
  await connectDatabase();
  await runMigrations();
  await ensureGlobalConfig();

  const app = createApp();
  const httpServer = http.createServer(app);
  initSockets(httpServer);

  // Enforces popup countdowns and closes sessions at offline boundaries. Safe to run
  // on every instance: work is claimed per device with a lease.
  if (env.idle.reaperEnabled) {
    startIdleReaper({
      intervalMs: env.idle.sweepIntervalMs,
      batchSize: env.idle.sweepBatchSize,
    });
  }

  // Bounds Mongo growth for mid-size fleets (~100 employees).
  startEventRetention();

  httpServer.listen(env.port, () => {
    // eslint-disable-next-line no-console
    console.log(`Enterprise API listening on http://localhost:${env.port}`);
  });
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error("Fatal startup error:", error);
  process.exit(1);
});
