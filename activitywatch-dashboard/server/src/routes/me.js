import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { ApiError } from "../middleware/error.js";
import { recordAudit } from "../models/AuditLog.js";
import { resolveRange } from "../utils/time.js";
import { normalizeWorkSchedule } from "../utils/workSchedule.js";
import {
  buildMatch,
  getTopApps,
  getTopWebsites,
  getTimeline,
  getProductivity,
  getRecentEvents,
} from "../services/activityService.js";
import { buildEmployeeDashboard, sanitizeEvents } from "../services/summaryService.js";

export const meRouter = Router();

const rangeSchema = z.object({
  period: z.enum(["day", "week", "month"]).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  hostname: z.string().min(1).max(300).optional(),
});

// Every /me endpoint is hard-scoped to the authenticated user's own id, so one
// employee can never read another's data.
meRouter.use(requireAuth);

function scope(req) {
  const { from, to } = resolveRange(req.validatedQuery || {});
  return {
    userId: req.auth.id,
    hostname: req.validatedQuery?.hostname,
    from,
    to,
    canViewFullUrls: req.auth.user.permissions?.canViewFullUrls,
  };
}

meRouter.get("/dashboard", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    res.json(await buildEmployeeDashboard(scope(req)));
  } catch (error) {
    next(error);
  }
});

meRouter.get("/activity", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    const { userId, from, to, canViewFullUrls } = scope(req);
    const events = await getRecentEvents(buildMatch({ userId, from, to }), 200);
    res.json(sanitizeEvents(events, canViewFullUrls));
  } catch (error) {
    next(error);
  }
});

meRouter.get("/apps", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    const { userId, from, to } = scope(req);
    res.json(await getTopApps(buildMatch({ userId, from, to }), 25));
  } catch (error) {
    next(error);
  }
});

meRouter.get("/websites", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    const { userId, from, to } = scope(req);
    // getTopWebsites already returns domain-only aggregates (no full URLs).
    res.json(await getTopWebsites(buildMatch({ userId, from, to }), 25));
  } catch (error) {
    next(error);
  }
});

meRouter.get("/timeline", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    const { userId, from, to } = scope(req);
    res.json(await getTimeline(buildMatch({ userId, from, to })));
  } catch (error) {
    next(error);
  }
});

meRouter.get("/productivity", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    const { userId, from, to } = scope(req);
    res.json(await getProductivity(buildMatch({ userId, from, to })));
  } catch (error) {
    next(error);
  }
});

const hhmmOrEmpty = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value == null) return null;
    const trimmed = String(value).trim();
    return trimmed === "" ? null : trimmed;
  });

const workHoursSchema = z.object({
  workStartTime: hhmmOrEmpty,
  workEndTime: hhmmOrEmpty,
});

// Employees set their own workday so admins do not have to enter hours for
// every account. Empty start and end keep 24-hour tracking.
meRouter.patch("/work-hours", validate(workHoursSchema), async (req, res, next) => {
  try {
    const user = req.auth.user;
    let schedule;
    try {
      schedule = normalizeWorkSchedule(req.body.workStartTime, req.body.workEndTime);
    } catch (error) {
      throw new ApiError(400, error.message);
    }
    user.workStartTime = schedule?.workStartTime || null;
    user.workEndTime = schedule?.workEndTime || null;
    await user.save();
    recordAudit({
      userId: user._id,
      action: "me.work-hours.update",
      req,
      meta: { workStartTime: user.workStartTime, workEndTime: user.workEndTime },
    });
    res.json({ user: user.toSafeJSON() });
  } catch (error) {
    next(error);
  }
});
