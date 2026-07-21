import http from "node:http";
import { env } from "./config/env.js";
import { connectDatabase } from "./db/connect.js";
import { runMigrations } from "./db/migrate.js";
import { createApp } from "./app.js";
import { initSockets } from "./sockets/index.js";

// Application entry point: connect DB, run idempotent migrations, wire sockets,
// then start listening.
async function main() {
  await connectDatabase();
  await runMigrations();

  const app = createApp();
  const httpServer = http.createServer(app);
  initSockets(httpServer);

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
