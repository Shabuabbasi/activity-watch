import { ApiError } from "./error.js";
import { optionalBearerAuth } from "./optionalBearerAuth.js";

// After optionalBearerAuth: ingest always needs a signed-in employee Bearer.
// X-Agent-Token alone is not enough — that would create unclaimed (userId: null)
// events after logout. Shared AGENT_TOKEN may still satisfy other agent routes.
export function requireIngestAuth(req, _res, next) {
  if (req.auth?.id) return next();
  return next(new ApiError(401, "Employee login required to ingest activity"));
}

// Convenience chain for the ingest route.
export const ingestAuthChain = [optionalBearerAuth, requireIngestAuth];
