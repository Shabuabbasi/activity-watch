import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { User } from "../models/User.js";
import { Session } from "../models/Session.js";
import { Device } from "../models/Device.js";
import { recordAudit } from "../models/AuditLog.js";
import { verifyPassword, hashPassword } from "../utils/password.js";
import {
  signAccessToken,
  verifyAccessToken,
  newSessionId,
  newRefreshToken,
  hashRefreshToken,
  refreshExpiresAt,
} from "../utils/jwt.js";
import {
  assertDeviceBindable,
  bindDeviceToUser,
  deviceToJSON,
} from "../services/deviceBindingService.js";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { authLimiter } from "../middleware/rateLimit.js";
import { ApiError } from "../middleware/error.js";

function auditDeviceDenied({ userId, action, req, deviceId, hostname, error }) {
  if (!(error instanceof ApiError) || error.status !== 409) return;
  recordAudit({
    userId,
    action,
    req,
    meta: { deviceId, hostname, reason: error.message },
  });
}

export const agentAuthRouter = Router();

const deviceFields = {
  deviceId: z.string().uuid(),
  hostname: z.string().min(1).max(300),
  os: z.string().max(120).optional().nullable(),
  appVersion: z.string().max(120).optional().nullable(),
};

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  ...deviceFields,
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20),
  deviceId: z.string().uuid(),
  hostname: z.string().min(1).max(300).optional(),
  os: z.string().max(120).optional().nullable(),
  appVersion: z.string().max(120).optional().nullable(),
});

const registerSchema = z.object(deviceFields);

const signupSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email(),
  password: z.string().min(8),
  companyCode: z.string().max(200).optional().nullable(),
  ...deviceFields,
});

async function issueAgentSession({ user, device, req }) {
  const sessionId = newSessionId();
  const accessToken = signAccessToken({ userId: user._id, role: user.role, sessionId });
  const { exp } = verifyAccessToken(accessToken);
  const refreshToken = newRefreshToken();
  const refreshExp = refreshExpiresAt();

  await Session.create({
    _id: sessionId,
    userId: user._id,
    userAgent: req.headers["user-agent"],
    ip: req.ip,
    expiresAt: new Date(Math.max(exp * 1000, refreshExp.getTime())),
    kind: "agent",
    deviceId: device.deviceId,
    refreshTokenHash: hashRefreshToken(refreshToken),
    refreshExpiresAt: refreshExp,
  });

  device.boundSessionId = sessionId;
  await device.save();

  return {
    accessToken,
    refreshToken,
    sessionId,
    expiresAt: new Date(exp * 1000).toISOString(),
    refreshExpiresAt: refreshExp.toISOString(),
    user: user.toSafeJSON(),
    device: deviceToJSON(device),
  };
}

// Lets the desktop login window show or hide "Register" (and the company code
// field) without shipping a new build when the policy changes.
agentAuthRouter.get("/config", (_req, res) => {
  res.json({
    signupEnabled: env.agentSignup.enabled,
    requireCompanyCode: Boolean(env.agentSignup.enabled && env.agentSignup.code),
    requiresApproval: env.agentSignup.enabled && env.agentSignup.status !== "active",
  });
});

// Employee desktop login: authenticate, auto-bind the device, return tokens.
agentAuthRouter.post("/login", authLimiter, validate(loginSchema), async (req, res, next) => {
  try {
    const { email, password, deviceId, hostname, os, appVersion } = req.body;
    const user = await User.findOne({ email: email.toLowerCase() });

    if (!user || user.status !== "active" || !(await verifyPassword(password, user.passwordHash))) {
      recordAudit({ userId: user?._id, action: "agent.login.failed", req, meta: { email, deviceId } });
      throw new ApiError(401, "Invalid email or password");
    }

    let device;
    try {
      device = await bindDeviceToUser({
        userId: user._id,
        deviceId,
        hostname,
        os,
        appVersion,
      });
    } catch (error) {
      auditDeviceDenied({
        userId: user._id,
        action: "agent.login.device_denied",
        req,
        deviceId,
        hostname,
        error,
      });
      throw error;
    }

    // One active agent session per device: revoke prior agent sessions for this deviceId.
    await Session.deleteMany({ kind: "agent", deviceId });

    const payload = await issueAgentSession({ user, device, req });
    user.lastLoginAt = new Date();
    await user.save();
    recordAudit({
      userId: user._id,
      action: "agent.login.success",
      req,
      meta: { deviceId, hostname },
    });

    res.json(payload);
  } catch (error) {
    next(error);
  }
});

// "Register" on the desktop login window. Disabled unless ALLOW_AGENT_SIGNUP=true,
// and optionally gated behind a shared company code.
agentAuthRouter.post("/register", authLimiter, validate(signupSchema), async (req, res, next) => {
  try {
    if (!env.agentSignup.enabled) {
      throw new ApiError(403, "Registration is disabled. Ask your administrator for an account.");
    }

    const { name, email, password, companyCode, deviceId, hostname, os, appVersion } = req.body;

    if (env.agentSignup.code && (companyCode || "").trim() !== env.agentSignup.code) {
      throw new ApiError(403, "That company code is not valid.");
    }

    const normalizedEmail = email.toLowerCase();
    if (await User.findOne({ email: normalizedEmail })) {
      throw new ApiError(409, "An account with this email already exists. Try signing in.");
    }

    // Strict binding: do not create an account on a machine already owned by someone else.
    try {
      await assertDeviceBindable({ deviceId, hostname, requireUnassigned: true });
    } catch (error) {
      auditDeviceDenied({
        userId: null,
        action: "agent.signup.device_denied",
        req,
        deviceId,
        hostname,
        error,
      });
      throw error;
    }

    const user = await User.create({
      email: normalizedEmail,
      passwordHash: await hashPassword(password),
      name,
      role: "employee",
      status: env.agentSignup.status,
    });
    recordAudit({
      userId: user._id,
      action: "agent.signup",
      req,
      meta: { deviceId, hostname, status: user.status },
    });

    // Approval mode: the account exists but must not track until an admin enables it.
    if (user.status !== "active") {
      return res.status(202).json({
        pendingApproval: true,
        message: "Account created. An administrator must approve it before tracking starts.",
      });
    }

    let device;
    try {
      device = await bindDeviceToUser({
        userId: user._id,
        deviceId,
        hostname,
        os,
        appVersion,
      });
    } catch (error) {
      auditDeviceDenied({
        userId: user._id,
        action: "agent.signup.device_denied",
        req,
        deviceId,
        hostname,
        error,
      });
      throw error;
    }
    user.lastLoginAt = new Date();
    await user.save();

    res.status(201).json(await issueAgentSession({ user, device, req }));
  } catch (error) {
    next(error);
  }
});

agentAuthRouter.post("/refresh", authLimiter, validate(refreshSchema), async (req, res, next) => {
  try {
    const { refreshToken, deviceId, hostname, os, appVersion } = req.body;
    const tokenHash = hashRefreshToken(refreshToken);

    const session = await Session.findOne({
      kind: "agent",
      deviceId,
      refreshTokenHash: tokenHash,
    }).select("+refreshTokenHash");

    if (!session) throw new ApiError(401, "Invalid refresh token");
    if (session.refreshExpiresAt && session.refreshExpiresAt.getTime() < Date.now()) {
      await Session.deleteOne({ _id: session._id });
      throw new ApiError(401, "Refresh token expired");
    }

    const user = await User.findById(session.userId);
    if (!user || user.status !== "active") {
      await Session.deleteOne({ _id: session._id });
      throw new ApiError(401, "Account unavailable");
    }

    const resolvedHostname =
      hostname || (await Device.findOne({ deviceId }).lean())?.hostname || "unknown";
    let device;
    try {
      device = await bindDeviceToUser({
        userId: user._id,
        deviceId,
        hostname: resolvedHostname,
        os,
        appVersion,
        sessionId: session._id,
      });
    } catch (error) {
      auditDeviceDenied({
        userId: user._id,
        action: "agent.refresh.device_denied",
        req,
        deviceId,
        hostname: resolvedHostname,
        error,
      });
      throw error;
    }

    // Rotate: drop old session, issue a new one.
    await Session.deleteOne({ _id: session._id });
    const payload = await issueAgentSession({ user, device, req });
    recordAudit({
      userId: user._id,
      action: "agent.token.refresh",
      req,
      meta: { deviceId },
    });
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

// Clears the agent session/token only. Device assignment (assignedUserId) is sticky
// until an administrator unassigns or reassigns the machine.
agentAuthRouter.post("/logout", requireAuth, async (req, res, next) => {
  try {
    await Session.deleteOne({ _id: req.auth.sessionId });
    if (req.auth.sessionId) {
      await Device.updateMany(
        { boundSessionId: req.auth.sessionId },
        { $set: { boundSessionId: null } }
      );
    }
    recordAudit({ userId: req.auth.id, action: "agent.logout", req });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

agentAuthRouter.post("/register-device", requireAuth, validate(registerSchema), async (req, res, next) => {
  try {
    const { deviceId, hostname, os, appVersion } = req.body;
    let device;
    try {
      device = await bindDeviceToUser({
        userId: req.auth.id,
        deviceId,
        hostname,
        os,
        appVersion,
        sessionId: req.auth.sessionId,
      });
    } catch (error) {
      auditDeviceDenied({
        userId: req.auth.id,
        action: "agent.device.register_denied",
        req,
        deviceId,
        hostname,
        error,
      });
      throw error;
    }
    recordAudit({
      userId: req.auth.id,
      action: "agent.device.register",
      req,
      meta: { deviceId, hostname },
    });
    res.json({ device: deviceToJSON(device) });
  } catch (error) {
    next(error);
  }
});

agentAuthRouter.get("/me", requireAuth, async (req, res, next) => {
  try {
    const session = await Session.findById(req.auth.sessionId).lean();
    let device = null;
    if (session?.deviceId) {
      device = await Device.findOne({ deviceId: session.deviceId }).lean();
    }
    if (!device) {
      device = await Device.findOne({ assignedUserId: req.auth.id }).sort({ lastSeen: -1 }).lean();
    }
    res.json({
      user: req.auth.user.toSafeJSON(),
      device: deviceToJSON(device),
      sessionId: req.auth.sessionId,
    });
  } catch (error) {
    next(error);
  }
});
