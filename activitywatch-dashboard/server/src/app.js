import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import { env } from "./config/env.js";
import { globalLimiter } from "./middleware/rateLimit.js";
import { notFound, errorHandler } from "./middleware/error.js";
import { ingestRouter } from "./routes/ingest.js";
import { authRouter } from "./routes/auth.js";
import { agentAuthRouter } from "./routes/agentAuth.js";
import { meRouter } from "./routes/me.js";
import { adminRouter } from "./routes/admin.js";
import { reportsRouter } from "./routes/reports.js";
import { idleRouter } from "./routes/idle.js";
import { breaksRouter } from "./routes/breaks.js";
import { idleConfigRouter } from "./routes/idleConfig.js";

// Assembles the Express application. Kept separate from server bootstrap so it
// can be imported in tests without opening a port.
export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  // CORP defaults to same-origin, which blocks the React app when it is on a
  // different host (activity.sterlingstech.com → api-activity.sterlingstech.com).
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: env.clientOrigin }));
  app.use(express.json({ limit: "1mb" }));
  app.use(globalLimiter);

  app.get("/health", async (_req, res) => {
    const mongoState = mongoose.connection.readyState;
    // 1 = connected
    const mongoOk = mongoState === 1;
    const body = {
      ok: mongoOk,
      mongo: mongoOk ? "up" : "down",
      mongoReadyState: mongoState,
      time: new Date().toISOString(),
    };
    res.status(mongoOk ? 200 : 503).json(body);
  });

  // Ingest seam for the ActivityWatch forwarder (auth optional unless REQUIRE_INGEST_AUTH).
  app.use("/api", ingestRouter);

  // Enterprise API surface.
  app.use("/api/auth", authRouter);
  // Desktop agent employee login / refresh / device bind (Time Doctor-style).
  app.use("/api/agent", agentAuthRouter);
  app.use("/api/me", meRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/reports", reportsRouter);

  // Idle & attendance. /api/idle and /api/breaks are shared by the desktop agent and
  // the dashboard; /api/config/idle is admin-only.
  app.use("/api/idle", idleRouter);
  app.use("/api/breaks", breaksRouter);
  app.use("/api/config/idle", idleConfigRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
