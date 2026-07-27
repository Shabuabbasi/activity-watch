import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import { globalLimiter } from "./middleware/rateLimit.js";
import { notFound, errorHandler } from "./middleware/error.js";
import { ingestRouter } from "./routes/ingest.js";
import { authRouter } from "./routes/auth.js";
import { meRouter } from "./routes/me.js";
import { adminRouter } from "./routes/admin.js";
import { reportsRouter } from "./routes/reports.js";

// Assembles the Express application. Kept separate from server bootstrap so it
// can be imported in tests without opening a port.
export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors({ origin: env.clientOrigin }));
  app.use(express.json({ limit: "1mb" }));
  app.use(globalLimiter);

  app.get("/health", (_req, res) => res.json({ ok: true }));

  // Public ingest seam for the ActivityWatch forwarder (no auth, rate-limited).
  app.use("/api", ingestRouter);

  // Enterprise API surface.
  app.use("/api/auth", authRouter);
  app.use("/api/me", meRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/reports", reportsRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
