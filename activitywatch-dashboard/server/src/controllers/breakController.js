import mongoose from "mongoose";
import { ApiError } from "../middleware/error.js";
import { recordAudit } from "../models/AuditLog.js";
import * as idleService from "../services/idleService.js";
import * as breakSessionRepository from "../repositories/breakSessionRepository.js";

function isAdmin(req) {
  return req.auth?.role === "admin";
}

// Breaks can be started from the desktop popup or from the dashboard, so the device is
// either supplied by the agent or resolved from the signed-in employee.
async function deviceForRequest(req) {
  if (req.agent?.device) return req.agent.device;

  const hostname = req.body?.hostname;
  if (isAdmin(req) && hostname) return idleService.findDeviceByHostname(hostname);
  return idleService.resolveDeviceForUser(req.auth.id, hostname);
}

export async function startBreak(req, res, next) {
  try {
    const device = await deviceForRequest(req);
    const result = await idleService.startBreak({
      device,
      nonce: req.body.nonce,
      reason: req.body.reason,
    });
    if (req.auth) {
      recordAudit({ userId: req.auth.id, action: "break.start", req, meta: { hostname: device.hostname } });
    }
    res.json({ ok: true, ignored: result.ignored, state: result.view });
  } catch (error) {
    next(error);
  }
}

export async function resumeWork(req, res, next) {
  try {
    const device = await deviceForRequest(req);
    const result = await idleService.resumeWork({ device });
    if (req.auth) {
      recordAudit({ userId: req.auth.id, action: "break.resume", req, meta: { hostname: device.hostname } });
    }
    res.json({ ok: true, ignored: result.ignored, state: result.view });
  } catch (error) {
    next(error);
  }
}

export async function listSessions(req, res, next) {
  try {
    const { from, to, status, page, pageSize, hostname } = req.validatedQuery;
    let { userId } = req.validatedQuery;

    if (!isAdmin(req)) userId = req.auth.id;
    if (userId && !mongoose.isValidObjectId(userId)) throw new ApiError(400, "Invalid userId");

    res.json(
      await breakSessionRepository.listSessions({
        userId: userId || undefined,
        hostname: isAdmin(req) ? hostname : undefined,
        from,
        to,
        status,
        page,
        pageSize,
      })
    );
  } catch (error) {
    next(error);
  }
}
