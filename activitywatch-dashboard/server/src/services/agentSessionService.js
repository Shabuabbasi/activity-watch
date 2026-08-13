import { Session } from "../models/Session.js";
import { ApiError } from "../middleware/error.js";

export const USER_ALREADY_LOGGED_IN = "USER_ALREADY_LOGGED_IN";
export const DEVICE_SESSION_ACTIVE = "DEVICE_SESSION_ACTIVE";

export const USER_ALREADY_LOGGED_IN_MESSAGE =
  "You are already logged in on another device. Please log out from that device first.";

export const DEVICE_SESSION_ACTIVE_MESSAGE =
  "Another employee is signed in on this device. Please sign out from that device first.";

function isActiveAgentSession(session, now = new Date()) {
  if (!session || session.kind !== "agent") return false;
  if (!session.refreshExpiresAt) return false;
  return new Date(session.refreshExpiresAt).getTime() > now.getTime();
}

/** Find an active agent session for a user and/or device. */
export async function findActiveAgentSession({ userId = null, deviceId = null, now = new Date() } = {}) {
  const query = {
    kind: "agent",
    refreshExpiresAt: { $gt: now },
  };
  if (userId) query.userId = userId;
  if (deviceId) query.deviceId = deviceId;
  if (!userId && !deviceId) return null;

  const session = await Session.findOne(query).sort({ lastUsedAt: -1 }).lean();
  return isActiveAgentSession(session, now) ? session : null;
}

/** Find active agent sessions for login policy (user + device in parallel). */
export async function findLoginSessions({ userId, deviceId, now = new Date() }) {
  const [userSession, deviceSession] = await Promise.all([
    findActiveAgentSession({ userId, now }),
    findActiveAgentSession({ deviceId, now }),
  ]);
  return { userSession, deviceSession };
}

/**
 * Pure login policy. Returns { allowed: true } or { allowed: false, code, message }.
 * Session docs must include userId and deviceId as strings for comparison.
 */
export function evaluateAgentLogin({
  userSession = null,
  deviceSession = null,
  requestedUserId,
  requestedDeviceId,
}) {
  const userId = String(requestedUserId);
  const deviceId = String(requestedDeviceId);

  if (userSession) {
    const sessionUserId = String(userSession.userId);
    const sessionDeviceId = String(userSession.deviceId || "");
    if (sessionUserId === userId && sessionDeviceId !== deviceId) {
      return { allowed: false, code: USER_ALREADY_LOGGED_IN, message: USER_ALREADY_LOGGED_IN_MESSAGE };
    }
  }

  if (deviceSession) {
    const sessionUserId = String(deviceSession.userId);
    if (sessionUserId !== userId) {
      return { allowed: false, code: DEVICE_SESSION_ACTIVE, message: DEVICE_SESSION_ACTIVE_MESSAGE };
    }
  }

  return { allowed: true };
}

/** Throws ApiError(409) when login is not allowed. */
export async function assertAgentLoginAllowed({ userId, deviceId, now = new Date() }) {
  const { userSession, deviceSession } = await findLoginSessions({ userId, deviceId, now });
  const result = evaluateAgentLogin({
    userSession,
    deviceSession,
    requestedUserId: userId,
    requestedDeviceId: deviceId,
  });
  if (!result.allowed) {
    throw new ApiError(409, result.message, { code: result.code });
  }
}

/** Revoke all active agent sessions for a user and/or device before issuing a new one. */
export async function revokeAgentSessions({ userId = null, deviceId = null } = {}) {
  const clauses = [];
  if (userId) clauses.push({ userId });
  if (deviceId) clauses.push({ deviceId });
  if (!clauses.length) return;

  await Session.deleteMany({
    kind: "agent",
    $or: clauses,
  });
}

/** Batch-load active agent sessions keyed by deviceId (for admin device list). */
export async function findActiveSessionsByDeviceIds(deviceIds, now = new Date()) {
  if (!deviceIds.length) return new Map();

  const sessions = await Session.find({
    kind: "agent",
    deviceId: { $in: deviceIds },
    refreshExpiresAt: { $gt: now },
  })
    .populate("userId", "name email")
    .lean();

  const byDeviceId = new Map();
  for (const session of sessions) {
    if (!session.deviceId) continue;
    byDeviceId.set(String(session.deviceId), session);
  }
  return byDeviceId;
}

/** All active agent sessions (for admin online counts). */
export async function findActiveAgentSessions(now = new Date()) {
  return Session.find({
    kind: "agent",
    refreshExpiresAt: { $gt: now },
  })
    .select("userId deviceId")
    .lean();
}

/** All userIds with an active agent session. */
export async function findActiveAgentUserIds(now = new Date()) {
  const sessions = await findActiveAgentSessions(now);
  return new Set(sessions.map((s) => String(s.userId)));
}
