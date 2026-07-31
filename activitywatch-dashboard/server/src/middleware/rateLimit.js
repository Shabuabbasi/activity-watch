import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";

// Paths that carry fleet traffic (100+ Macs behind one office NAT). These must
// NOT share the browser global budget or the whole company gets throttled.
const FLEET_PATH_PREFIXES = [
  "/api/events/ingest",
  "/api/idle",
  "/api/breaks",
  "/api/agent",
  "/health",
];

export function skipGlobalForFleetTraffic(req) {
  const path = req.path || "";
  return FLEET_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

// Browser / dashboard traffic only. Fleet routes use their own limiters.
export const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.rateLimit.globalPerMinute,
  standardHeaders: true,
  legacyHeaders: false,
  skip: skipGlobalForFleetTraffic,
});

// Stricter limiter for auth endpoints to slow brute-force attempts.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts, please try again later" },
});

// ActivityWatch forwarder heartbeats from the whole fleet (often one public IP).
// Sized for ~100 Macs with window+AFK bursts.
export const ingestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.rateLimit.ingestPerMinute,
  standardHeaders: true,
  legacyHeaders: false,
});

// Desktop idle agents (~6–12 heartbeats/min each) + queued retries after outages.
export const agentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.rateLimit.agentPerMinute,
  standardHeaders: true,
  legacyHeaders: false,
});
