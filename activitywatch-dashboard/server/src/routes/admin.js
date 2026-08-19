import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { User } from "../models/User.js";
import { Device } from "../models/Device.js";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { Category } from "../models/Category.js";
import { Session } from "../models/Session.js";
import { recordAudit } from "../models/AuditLog.js";
import { hashPassword } from "../utils/password.js";
import { resolveRange } from "../utils/time.js";
import { normalizeWorkSchedule } from "../utils/workSchedule.js";
import { requireAuth } from "../middleware/auth.js";
import { requireRole } from "../middleware/rbac.js";
import { validate } from "../middleware/validate.js";
import { ApiError } from "../middleware/error.js";
import {
  buildAdminDashboard,
  buildEmployeeDashboard,
  buildEmployeeRoster,
  sanitizeEvents,
  attachUserNamesToEvents,
} from "../services/summaryService.js";
import { findActiveSessionsByDeviceIds, findActiveAgentSession } from "../services/agentSessionService.js";
import { buildActivityView } from "../services/activityViewService.js";
import { resolveConfig } from "../services/configService.js";
import * as activityStateRepository from "../repositories/activityStateRepository.js";
import { buildMatch, getRecentEvents } from "../services/activityService.js";
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));

const rangeSchema = z.object({
  period: z.enum(["day", "week", "month"]).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  hostname: z.string().min(1).max(300).optional(),
});

const hhmmOrEmpty = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value == null) return undefined;
    const trimmed = String(value).trim();
    return trimmed === "" ? null : trimmed;
  });

function applyWorkSchedule(body) {
  if (!("workStartTime" in body) && !("workEndTime" in body)) return body;
  try {
    const schedule = normalizeWorkSchedule(body.workStartTime, body.workEndTime);
    body.workStartTime = schedule?.workStartTime || null;
    body.workEndTime = schedule?.workEndTime || null;
  } catch (error) {
    throw new ApiError(400, error.message);
  }
  return body;
}

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
  role: z.enum(["admin", "employee"]).default("employee"),
  workStartTime: hhmmOrEmpty,
  workEndTime: hhmmOrEmpty,
});

const updateUserSchema = z.object({
  name: z.string().min(1).optional(),
  role: z.enum(["admin", "employee"]).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  password: z.string().min(8).optional(),
  permissions: z.object({ canViewFullUrls: z.boolean() }).partial().optional(),
  workStartTime: hhmmOrEmpty,
  workEndTime: hhmmOrEmpty,
});

const assignSchema = z.object({
  userId: z.string().nullable(),
});

function assertObjectId(id) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(400, "Invalid id");
}

// Prevents an admin from demoting or disabling the last remaining active
// admin account (including themselves), which would lock every admin out of
// the dashboard with no way back in short of direct database access.
export async function assertNotLastActiveAdmin(userId, update) {
  const willDemote = update.role === "employee";
  const willDisable = update.status === "disabled";
  if (!willDemote && !willDisable) return;

  const current = await User.findById(userId).select("role status").lean();
  if (!current || current.role !== "admin" || current.status !== "active") return;

  const remainingActiveAdmins = await User.countDocuments({
    _id: { $ne: userId },
    role: "admin",
    status: "active",
  });
  if (remainingActiveAdmins === 0) {
    throw new ApiError(409, "Cannot demote or disable the last remaining admin account");
  }
}

// --- Dashboard ---------------------------------------------------------------

adminRouter.get("/dashboard", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    const { from, to } = resolveRange(req.validatedQuery);
    res.json(await buildAdminDashboard({ from, to }));
  } catch (error) {
    next(error);
  }
});

// --- User management ---------------------------------------------------------

adminRouter.get("/users", async (_req, res, next) => {
  try {
    res.json(await buildEmployeeRoster());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/users", validate(createUserSchema), async (req, res, next) => {
  try {
    const { email, password, name, role } = req.body;
    applyWorkSchedule(req.body);
    const user = await User.create({
      email: email.toLowerCase(),
      name,
      role,
      passwordHash: await hashPassword(password),
      workStartTime: req.body.workStartTime ?? null,
      workEndTime: req.body.workEndTime ?? null,
    });
    recordAudit({ userId: req.auth.id, action: "user.create", req, meta: { targetId: user._id, role } });
    res.status(201).json(user.toSafeJSON());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/users/:id", async (req, res, next) => {
  try {
    assertObjectId(req.params.id);
    const user = await User.findById(req.params.id);
    if (!user) throw new ApiError(404, "User not found");
    const session = await findActiveAgentSession({ userId: user._id });
    let devices = [];
    if (session?.deviceId) {
      const device = await Device.findOne({ deviceId: session.deviceId }).lean();
      if (device) devices = [device];
    }
    res.json({ ...user.toSafeJSON(), devices });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/users/:id", validate(updateUserSchema), async (req, res, next) => {
  try {
    assertObjectId(req.params.id);
    const update = { ...req.body };
    await assertNotLastActiveAdmin(req.params.id, update);
    const current = await User.findById(req.params.id).select("workStartTime workEndTime").lean();
    if (!current) throw new ApiError(404, "User not found");
    const hasStart = Object.prototype.hasOwnProperty.call(update, "workStartTime");
    const hasEnd = Object.prototype.hasOwnProperty.call(update, "workEndTime");
    if (hasStart || hasEnd) {
      try {
        const schedule = normalizeWorkSchedule(
          hasStart ? update.workStartTime : current.workStartTime,
          hasEnd ? update.workEndTime : current.workEndTime
        );
        update.workStartTime = schedule?.workStartTime || null;
        update.workEndTime = schedule?.workEndTime || null;
      } catch (error) {
        throw new ApiError(400, error.message);
      }
    }
    const passwordReset = Boolean(update.password);
    if (update.password) {
      update.passwordHash = await hashPassword(update.password);
      delete update.password;
    }
    const user = await User.findByIdAndUpdate(req.params.id, update, { returnDocument: "after" });
    if (!user) throw new ApiError(404, "User not found");

    // Admin-set password: drop all of this user's sessions (dashboard + agent).
    if (passwordReset) {
      await Session.deleteMany({ userId: user._id });
      recordAudit({
        userId: req.auth.id,
        action: "user.password.reset",
        req,
        meta: { targetId: user._id },
      });
    }

    recordAudit({
      userId: req.auth.id,
      action: "user.update",
      req,
      meta: { targetId: user._id, fields: Object.keys(req.body) },
    });
    res.json(user.toSafeJSON());
  } catch (error) {
    next(error);
  }
});

// --- Per-employee activity (admin view) --------------------------------------

adminRouter.get("/users/:id/dashboard", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    assertObjectId(req.params.id);
    const { from, to } = resolveRange(req.validatedQuery);
    res.json(
      await buildEmployeeDashboard({
        userId: req.params.id,
        hostname: req.validatedQuery.hostname,
        from,
        to,
        canViewFullUrls: false,
      })
    );
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/users/:id/activity", validate(rangeSchema, "query"), async (req, res, next) => {
  try {
    assertObjectId(req.params.id);
    const { from, to } = resolveRange(req.validatedQuery);
    const events = await getRecentEvents(buildMatch({ userId: req.params.id, from, to }), 200);
    const eventsWithNames = await attachUserNamesToEvents(events);
    res.json(sanitizeEvents(eventsWithNames, false));
  } catch (error) {
    next(error);
  }
});

// --- Device management -------------------------------------------------------

adminRouter.get("/devices", async (_req, res, next) => {
  try {
    const devices = await Device.find().sort({ lastSeen: -1 }).lean();
    const deviceIds = devices.map((d) => d.deviceId).filter(Boolean);
    const [sessionsByDeviceId, config, states] = await Promise.all([
      findActiveSessionsByDeviceIds(deviceIds),
      resolveConfig(null),
      activityStateRepository.findByDeviceObjectIds(devices.map((d) => d._id)),
    ]);
    const stateByMongoId = new Map(states.map((state) => [String(state.deviceId), state]));

    res.json(
      devices.map((d) => {
        const session = d.deviceId ? sessionsByDeviceId.get(String(d.deviceId)) : null;
        const activeUser = session?.userId
          ? {
              id: session.userId._id || session.userId,
              name: session.userId.name || null,
              email: session.userId.email || null,
            }
          : null;
        const presenceView = buildActivityView({
          state: stateByMongoId.get(String(d._id)) || {},
          device: d,
          config,
        });

        return {
          deviceId: d.deviceId || null,
          hostname: d.hostname,
          os: d.os || null,
          appVersion: d.appVersion || null,
          clients: d.clients,
          events: d.eventCount,
          totalDuration: d.totalDuration,
          firstSeen: d.firstSeen,
          lastSeen: d.lastSeen,
          lastLoginAt: d.lastLoginAt || null,
          online: presenceView.online,
          activeUser,
          activeSessionId: session?._id || null,
          employee: activeUser,
          assignedTo: activeUser,
        };
      })
    );
  } catch (error) {
    next(error);
  }
});

// Legacy admin ownership changes for historical event re-attribution only.
// Does not affect agent login or session-based tracking.
adminRouter.post("/devices/:hostname/assign", validate(assignSchema), async (req, res, next) => {
  try {
    const { userId } = req.body;
    if (userId) {
      assertObjectId(userId);
      const user = await User.findById(userId);
      if (!user) throw new ApiError(404, "User not found");
    }

    const previous = await Device.findOne({ hostname: req.params.hostname }).lean();
    if (!previous) throw new ApiError(404, "Device not found");

    // Reassigning a device also re-attributes all of its historical events, so
    // both writes happen in one transaction: a crash between them must never
    // leave the device pointing at a new owner while its past events still
    // show the previous one (or vice versa). Requires a replica set, which is
    // how this app's MongoDB Atlas connection string is always provisioned
    // (see MONGODB_URI in .env.example), even on the free tier.
    const session = await mongoose.startSession();
    let device;
    try {
      await session.withTransaction(async () => {
        device = await Device.findOneAndUpdate(
          { hostname: req.params.hostname },
          { assignedUserId: userId || null },
          { returnDocument: "after", session }
        );
        await ActivityEvent.updateMany(
          { hostname: req.params.hostname },
          { userId: userId || null },
          { session }
        );
      });
    } finally {
      await session.endSession();
    }

    recordAudit({
      userId: req.auth.id,
      action: userId ? "device.assign" : "device.unassign",
      req,
      meta: {
        hostname: req.params.hostname,
        userId: userId || null,
        previousUserId: previous.assignedUserId ? String(previous.assignedUserId) : null,
      },
    });

    res.json({ ok: true, hostname: device.hostname, assignedUserId: device.assignedUserId });
  } catch (error) {
    next(error);
  }
});

// --- Productivity categories (optional overrides) ----------------------------

adminRouter.get("/categories", async (_req, res, next) => {
  try {
    res.json(await Category.find().sort({ kind: 1, match: 1 }).lean());
  } catch (error) {
    next(error);
  }
});

const categorySchema = z.object({
  match: z.string().min(1),
  kind: z.enum(["app", "domain"]),
  category: z.enum(["productive", "neutral", "distracting"]),
});

adminRouter.post("/categories", validate(categorySchema), async (req, res, next) => {
  try {
    const { match, kind, category } = req.body;
    const doc = await Category.findOneAndUpdate(
      { match: match.toLowerCase(), kind },
      { category },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
    res.status(201).json(doc);
  } catch (error) {
    next(error);
  }
});
