import mongoose from "mongoose";
import { ApiError } from "../middleware/error.js";
import * as idleService from "../services/idleService.js";
import * as idleSessionRepository from "../repositories/idleSessionRepository.js";

// Thin controllers: resolve who is asking, delegate to the service, shape the response.
function isAdmin(req) {
  return req.auth?.role === "admin";
}

async function deviceForRequest(req) {
  if (req.agent?.device) return req.agent.device;

  const hostname = req.body?.hostname || req.validatedQuery?.hostname;
  if (isAdmin(req)) {
    if (hostname) return idleService.findDeviceByHostname(hostname);
    const userId = req.validatedQuery?.userId || req.body?.userId;
    if (userId) {
      if (!mongoose.isValidObjectId(userId)) throw new ApiError(400, "Invalid userId");
      return idleService.findPrimaryDeviceForUser(userId);
    }
  }
  return idleService.resolveDeviceForUser(req.auth.id, hostname);
}

export async function reportState(req, res, next) {
  try {
    const { lastInputAt, idleSeconds, foreground, agentVersion } = req.body;
    const view = await idleService.reportAgentState({
      hostname: req.agent.hostname,
      userId: req.agent.userId || null,
      lastInputAt,
      idleSeconds,
      foreground,
      agentVersion,
    });
    res.json(view);
  } catch (error) {
    next(error);
  }
}

export async function continueWorking(req, res, next) {
  try {
    const result = await idleService.continueWorking({
      hostname: req.agent.hostname,
      userId: req.agent.userId || null,
      nonce: req.body.nonce,
    });
    res.json({ ok: true, ignored: result.ignored, state: result.view });
  } catch (error) {
    next(error);
  }
}

export async function confirmIdle(req, res, next) {
  try {
    const result = await idleService.confirmIdle({
      hostname: req.agent.hostname,
      userId: req.agent.userId || null,
      nonce: req.body.nonce,
    });
    res.json({ ok: true, ignored: result.ignored, state: result.view });
  } catch (error) {
    next(error);
  }
}

export async function current(req, res, next) {
  try {
    const device = await deviceForRequest(req);
    res.json(await idleService.getCurrentState({ device }));
  } catch (error) {
    next(error);
  }
}

export async function listSessions(req, res, next) {
  try {
    const { from, to, status, page, pageSize, hostname } = req.validatedQuery;
    let { userId } = req.validatedQuery;

    // Employees can only ever read their own sessions.
    if (!isAdmin(req)) userId = req.auth.id;
    if (userId && !mongoose.isValidObjectId(userId)) throw new ApiError(400, "Invalid userId");

    res.json(
      await idleSessionRepository.listSessions({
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
