import { env } from "../config/env.js";
import { Device } from "../models/Device.js";
import { Session } from "../models/Session.js";
import { User } from "../models/User.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { ApiError } from "./error.js";
import { requireAuth } from "./auth.js";

// Desktop agent auth. Prefer a Bearer employee token from agent login; fall back to
// the legacy hostname (+ optional shared AGENT_TOKEN) trust model so older installs
// keep working until they upgrade.
function assertSharedAgentToken(req) {
  if (!env.agent.token) return;
  const presented = req.headers["x-agent-token"];
  if (presented !== env.agent.token) throw new ApiError(401, "Invalid agent token");
}

function hostnameFrom(req) {
  return req.body?.hostname || req.validatedQuery?.hostname || req.query?.hostname || null;
}

async function authenticateBearer(req) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return null;

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw new ApiError(401, "Invalid or expired token");
  }

  const session = await Session.findById(payload.jti);
  if (!session) throw new ApiError(401, "Session revoked or expired");

  const user = await User.findById(payload.sub);
  if (!user || user.status !== "active") throw new ApiError(401, "Account unavailable");

  Session.updateOne({ _id: session._id }, { lastUsedAt: new Date() }).catch(() => {});
  return { id: String(user._id), role: user.role, sessionId: session._id, user };
}

export async function requireAgent(req, _res, next) {
  try {
    const hostname = hostnameFrom(req);

    if ((req.headers.authorization || "").startsWith("Bearer ")) {
      req.auth = await authenticateBearer(req);

      let device = null;
      if (hostname) {
        device = await Device.findOne({ hostname }).lean();
        if (device?.assignedUserId && String(device.assignedUserId) !== String(req.auth.id)) {
          throw new ApiError(403, "This device is already assigned to another employee. Please contact your administrator.");
        }
      }
      if (!device) {
        device = await Device.findOne({ assignedUserId: req.auth.id }).sort({ lastSeen: -1 }).lean();
      }
      if (!device) throw new ApiError(404, "No device is bound to this employee yet");

      req.agent = { device, hostname: device.hostname, userId: req.auth.id };
      return next();
    }

    assertSharedAgentToken(req);
    if (!hostname) throw new ApiError(400, "hostname is required");

    const device = await Device.findOne({ hostname }).lean();
    if (!device) throw new ApiError(404, "Unknown device hostname");

    req.agent = { device, hostname };
    next();
  } catch (error) {
    next(error);
  }
}

// Actions that both the desktop popup and the dashboard can trigger (Start Break,
// Resume Work, read current state). A Bearer token means a signed-in human; anything
// else must satisfy the agent contract.
export function agentOrUser(req, res, next) {
  const hasBearer = (req.headers.authorization || "").startsWith("Bearer ");
  if (!hasBearer) return requireAgent(req, res, next);
  return requireAuth(req, res, next);
}
