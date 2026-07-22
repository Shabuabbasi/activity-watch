import dotenv from "dotenv";

dotenv.config();

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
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
