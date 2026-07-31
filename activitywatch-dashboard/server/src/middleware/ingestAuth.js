import { env } from "../config/env.js";
import { ApiError } from "./error.js";
import { optionalBearerAuth } from "./optionalBearerAuth.js";

function agentTokenFrom(req) {
  const header = req.headers["x-agent-token"] || req.headers["x-ingest-token"];
  return typeof header === "string" ? header.trim() : "";
}

// After optionalBearerAuth: when REQUIRE_INGEST_AUTH is on, require either a
// valid employee Bearer (already attached) or the shared AGENT_TOKEN header.
export function requireIngestAuth(req, _res, next) {
  if (!env.ingest.requireAuth) return next();

  if (req.auth?.id) return next();

  const shared = env.agent.token;
  if (shared && agentTokenFrom(req) === shared) return next();

  return next(
    new ApiError(
      401,
      shared
        ? "Ingest requires Authorization Bearer or X-Agent-Token"
        : "Ingest requires a signed-in employee Bearer token (REQUIRE_INGEST_AUTH=true)"
    )
  );
}

// Convenience chain for the ingest route.
export const ingestAuthChain = [optionalBearerAuth, requireIngestAuth];
