import rateLimit from "express-rate-limit";

// Global limiter to blunt abusive clients without affecting normal usage.
export const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
});

// Stricter limiter for auth endpoints to slow brute-force attempts.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts, please try again later" },
});

// The forwarder can burst many heartbeats; keep a generous but bounded cap.
export const ingestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
});

// Desktop idle agents heartbeat every few seconds and retry queued reports after an
// outage, so the cap sits well above the steady-state rate per source IP.
export const agentLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
});
