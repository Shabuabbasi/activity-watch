import { Router } from "express";
import { z } from "zod";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { agentOrUser } from "../middleware/agentAuth.js";
import { agentLimiter } from "../middleware/rateLimit.js";
import { BREAK_REASONS, BREAK_SESSION_STATUSES } from "../utils/idleDefaults.js";
import * as breakController from "../controllers/breakController.js";

export const breaksRouter = Router();

const startSchema = z.object({
  hostname: z.string().min(1).max(300).optional(),
  nonce: z.string().min(1).max(100).optional(),
  reason: z.enum(BREAK_REASONS).optional(),
});

const resumeSchema = z.object({
  hostname: z.string().min(1).max(300).optional(),
});

const sessionQuerySchema = z.object({
  userId: z.string().optional(),
  hostname: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  status: z.enum(BREAK_SESSION_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

// Both the desktop popup ("Start Break") and the dashboard ("Resume Work") post here.
breaksRouter.post("/start", agentLimiter, validate(startSchema), agentOrUser, breakController.startBreak);
breaksRouter.post("/resume", agentLimiter, validate(resumeSchema), agentOrUser, breakController.resumeWork);

breaksRouter.get(
  "/sessions",
  requireAuth,
  validate(sessionQuerySchema, "query"),
  breakController.listSessions
);
