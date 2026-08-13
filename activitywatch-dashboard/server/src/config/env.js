import dotenv from "dotenv";

// `quiet` suppresses dotenv's own stdout banner (which now includes rotating
// self-promotional "tips" for unrelated third-party products) on every boot
// and test run. Purely cosmetic — has no effect on which vars get loaded.
dotenv.config({ quiet: true });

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

const isProduction = process.env.NODE_ENV === "production";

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

  // Ingest always requires a signed-in employee Bearer (see ingestAuth.js).
  // This flag is retained for docs/compat; anonymous ingest is never allowed.
  ingest: {
    requireAuth: isProduction ? true : process.env.REQUIRE_INGEST_AUTH === "true",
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

  // IANA zone (e.g. "America/New_York") used to compute "day/week/month" report
  // boundaries and the timeline's hour-of-day buckets. Unset (default) preserves
  // the previous behavior of using the API server process's own local time,
  // which is ambiguous for a distributed team but kept as the default so
  // existing deployments see no change unless they opt in.
  reportTimezone: process.env.REPORT_TIMEZONE || "",

  // Bootstrap admin created by `npm run seed` when it does not already exist.
  // No static password default: seed.js requires SEED_ADMIN_PASSWORD in
  // production and generates a random one-off password in dev/test.
  seedAdmin: {
    email: process.env.SEED_ADMIN_EMAIL || "admin@example.com",
    password: process.env.SEED_ADMIN_PASSWORD || "",
    name: process.env.SEED_ADMIN_NAME || "Company Admin",
  },

  isProduction,
};

if (env.jwt.secret === "dev-insecure-change-me" && env.isProduction) {
  throw new Error("JWT_SECRET must be set to a strong secret in production");
}

// AGENT_TOKEN secures fleet routes (/api/idle, /api/breaks) for the desktop agent.
// Ingest requires a signed-in employee Bearer instead (see ingestAuth.js). An empty
// AGENT_TOKEN is silently permissive on those idle/break middlewares, so in production
// we fail fast at boot instead of starting with an effectively open agent surface.
if (env.isProduction && !env.agent.token) {
  throw new Error(
    "AGENT_TOKEN must be set in production. Generate a strong random value (e.g. `openssl rand -hex 32`) " +
      "and set it as the AGENT_TOKEN environment variable; it is required to authenticate the desktop agent " +
      "for /api/idle and /api/breaks (activity ingest uses the employee Bearer from login)."
  );
}

if (env.reportTimezone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: env.reportTimezone });
  } catch {
    throw new Error(
      `REPORT_TIMEZONE "${env.reportTimezone}" is not a recognised IANA timezone name (e.g. "America/New_York", "Europe/London").`
    );
  }
}
