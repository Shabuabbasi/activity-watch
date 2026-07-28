import { Router } from "express";
import { z } from "zod";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { requireAgent, agentOrUser } from "../middleware/agentAuth.js";
import { agentLimiter } from "../middleware/rateLimit.js";
import { IDLE_SESSION_STATUSES } from "../utils/idleDefaults.js";
import * as idleController from "../controllers/idleController.js";

export const idleRouter = Router();

const foregroundSchema = z.object({
  app: z.string().max(300).nullish(),
  title: z.string().max(1000).nullish(),
  url: z.string().max(2000).nullish(),
});

const stateReportSchema = z.object({
  hostname: z.string().min(1).max(300),
  lastInputAt: z.string().datetime({ offset: true }).optional(),
  idleSeconds: z.number().min(0).max(86400).optional(),
  foreground: foregroundSchema.optional(),
  agentVersion: z.string().max(50).optional(),
});

const popupReplySchema = z.object({
  hostname: z.string().min(1).max(300),
  nonce: z.string().min(1).max(100).optional(),
});

const currentQuerySchema = z.object({
  hostname: z.string().min(1).max(300).optional(),
  // Admins may address an employee instead of a machine.
  userId: z.string().optional(),
});

const sessionQuerySchema = z.object({
  userId: z.string().optional(),
  hostname: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  status: z.enum(IDLE_SESSION_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

// --- Desktop agent surface ---------------------------------------------------
// Same trust model as /api/events/ingest: the device is identified by hostname and,
// when AGENT_TOKEN is configured, by a shared secret header.

idleRouter.post(
  "/state",
  agentLimiter,
  validate(stateReportSchema),
  requireAgent,
  idleController.reportState
);

idleRouter.post(
  "/continue",
  agentLimiter,
  validate(popupReplySchema),
  requireAgent,
  idleController.continueWorking
);

idleRouter.post(
  "/confirm",
  agentLimiter,
  validate(popupReplySchema),
  requireAgent,
  idleController.confirmIdle
);

// --- Shared / dashboard surface ----------------------------------------------

idleRouter.get(
  "/current",
  validate(currentQuerySchema, "query"),
  agentOrUser,
  idleController.current
);

idleRouter.get(
  "/sessions",
  requireAuth,
  validate(sessionQuerySchema, "query"),
  idleController.listSessions
);
