import { env } from "../config/env.js";
import { Device } from "../models/Device.js";
import { ApiError } from "./error.js";
import { requireAuth } from "./auth.js";

// The desktop agent authenticates exactly like the existing ingest seam: the machine
// is identified by its ActivityWatch hostname, which an admin has already bound to an
// employee on the Devices page. Setting AGENT_TOKEN additionally requires a shared
// secret header on every agent call; when it is unset the behaviour matches
// /api/events/ingest so existing deployments keep working.
function assertAgentToken(req) {
  if (!env.agent.token) return;
  const presented = req.headers["x-agent-token"];
  if (presented !== env.agent.token) throw new ApiError(401, "Invalid agent token");
}

function hostnameFrom(req) {
  return req.body?.hostname || req.validatedQuery?.hostname || req.query?.hostname || null;
}

export async function requireAgent(req, _res, next) {
  try {
    assertAgentToken(req);
    const hostname = hostnameFrom(req);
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
