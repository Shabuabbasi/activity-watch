import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { requireRole } from "../middleware/rbac.js";
import { validate } from "../middleware/validate.js";
import * as idleConfigController from "../controllers/idleConfigController.js";

export const idleConfigRouter = Router();

// Idle policy is company configuration, so the whole router is admin-only.
idleConfigRouter.use(requireAuth, requireRole("admin"));

const matcherList = z.array(z.string().trim().min(1).max(200)).max(200);

const updateSchema = z
  .object({
    passiveThresholdSeconds: z.number().int().min(30).max(3600).optional(),
    idleTimeoutSeconds: z.number().int().min(60).max(7200).optional(),
    popupCountdownSeconds: z.number().int().min(10).max(600).optional(),
    popupEnabled: z.boolean().optional(),
    allowUserQuit: z.boolean().optional(),
    passiveWorkMaxSeconds: z.number().int().min(0).max(28800).optional(),
    offlineThresholdSeconds: z.number().int().min(60).max(3600).optional(),
    idleMaxSeconds: z.number().int().min(60).max(28800).optional(),
    breakMaxSeconds: z.number().int().min(60).max(28800).optional(),
    meetingApps: matcherList.optional(),
    meetingTitles: matcherList.optional(),
    readingApps: matcherList.optional(),
    readingTitles: matcherList.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No configuration fields provided" });

idleConfigRouter.get("/", idleConfigController.getConfig);
idleConfigRouter.put("/", validate(updateSchema), idleConfigController.updateConfig);
