import dotenv from "dotenv";

dotenv.config();

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function intEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

// Centralised, typed access to configuration. Import this instead of touching
// process.env directly so misconfiguration fails fast at boot.
export const env = {
  mongodbUri: required("MONGODB_URI"),
  port: Number(process.env.PORT || 4000),
  clientOrigin: process.env.CLIENT_ORIGIN || "http://localhost:5173",

  jwt: {
    secret: process.env.JWT_SECRET || "dev-insecure-change-me",
    // Access token lifetime. Sessions are tracked server-side so tokens can be revoked.
    accessTtl: process.env.JWT_ACCESS_TTL || "12h",
    // Opaque refresh tokens for desktop agents (hashed at rest on the Session).
    refreshTtl: process.env.JWT_REFRESH_TTL || "30d",
  },

  // Desktop idle agent. The token is optional: when set, every /api/idle and
  // /api/breaks agent call must present it as X-Agent-Token.
  agent: {
    token: process.env.AGENT_TOKEN || "",
  },

  // When true, POST /api/events/ingest requires a valid employee Bearer token
  // (from desktop login) or X-Agent-Token matching AGENT_TOKEN.
  ingest: {
    requireAuth: process.env.REQUIRE_INGEST_AUTH === "true",
  },

  // Rate limits sized for ~100 Macs behind one office NAT by default.
  rateLimit: {
    globalPerMinute: intEnv("RATE_LIMIT_GLOBAL_PER_MIN", 1200),
    ingestPerMinute: intEnv("RATE_LIMIT_INGEST_PER_MIN", 20000),
    agentPerMinute: intEnv("RATE_LIMIT_AGENT_PER_MIN", 8000),
  },

  // Delete ActivityEvent rows older than N days (0 = disabled).
  retention: {
    eventDays: intEnv("EVENT_RETENTION_DAYS", 90),
    intervalMs: intEnv("EVENT_RETENTION_INTERVAL_MS", 24 * 60 * 60 * 1000),
  },

  // "Register" on the desktop login window. Off by default: in an employee
  // monitoring product an open endpoint would let anyone create a tracked account.
  agentSignup: {
    enabled: process.env.ALLOW_AGENT_SIGNUP === "true",
    // When set, registration also requires this shared company code.
    code: process.env.AGENT_SIGNUP_CODE || "",
    // "active" starts tracking immediately; "disabled" waits for an admin to
    // enable the user under Admin → Users.
    status: process.env.AGENT_SIGNUP_STATUS === "disabled" ? "disabled" : "active",
  },

  // Idle sweeper. The source of truth for popup countdowns and offline session
  // closing; safe to run on every API instance.
  idle: {
    reaperEnabled: process.env.IDLE_REAPER_ENABLED !== "false",
    sweepIntervalMs: Number(process.env.IDLE_SWEEP_INTERVAL_MS || 15000),
    sweepBatchSize: Number(process.env.IDLE_SWEEP_BATCH_SIZE || 400),
  },

  // Bootstrap admin created by `npm run seed` when it does not already exist.
  seedAdmin: {
    email: process.env.SEED_ADMIN_EMAIL || "admin@sterlingsworks.com",
    password: process.env.SEED_ADMIN_PASSWORD || "password1234",
    name: process.env.SEED_ADMIN_NAME || "Company Admin",
  },

  isProduction: process.env.NODE_ENV === "production",
};

if (env.jwt.secret === "dev-insecure-change-me" && env.isProduction) {
  throw new Error("JWT_SECRET must be set to a strong secret in production");
}

if (env.ingest.requireAuth && !env.agent.token && env.isProduction) {
  // eslint-disable-next-line no-console
  console.warn(
    "[config] REQUIRE_INGEST_AUTH=true without AGENT_TOKEN: only signed-in employee Bearer tokens will be accepted for ingest"
  );
}
