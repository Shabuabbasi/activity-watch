import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "./config/env.js";
import { connectDatabase } from "./db/connect.js";
import { User } from "./models/User.js";
import { hashPassword } from "./utils/password.js";

// Creates the bootstrap admin account if it does not already exist.
// Run with: npm run seed
async function seed() {
  let password = env.seedAdmin.password;
  if (!password) {
    if (env.isProduction) {
      throw new Error(
        "SEED_ADMIN_PASSWORD must be set before seeding in production. Generate a strong random value " +
          "(e.g. `openssl rand -hex 16`), set it as the SEED_ADMIN_PASSWORD environment variable, then re-run `npm run seed`."
      );
    }
    // Dev/test convenience only: generate a random one-off password instead of
    // a predictable static default so local installs are never guessable.
    password = crypto.randomBytes(9).toString("base64url");
  }

  await connectDatabase();

  const email = env.seedAdmin.email.toLowerCase();
  const existing = await User.findOne({ email });
  if (existing) {
    // eslint-disable-next-line no-console
    console.log(`Admin already exists: ${email}`);
  } else {
    await User.create({
      email,
      name: env.seedAdmin.name,
      role: "admin",
      passwordHash: await hashPassword(password),
    });
    // eslint-disable-next-line no-console
    console.log(`Created admin: ${email}`);
    if (env.isProduction) {
      // Never print real credentials to production logs: the operator already
      // knows the password because they supplied it via SEED_ADMIN_PASSWORD.
      // eslint-disable-next-line no-console
      console.log("Password was supplied via SEED_ADMIN_PASSWORD (not printed). Store it securely.");
    } else {
      // eslint-disable-next-line no-console
      console.log(`Password: ${password}`);
      // eslint-disable-next-line no-console
      console.log("Change this password after first login.");
    }
  }

  await mongoose.disconnect();
}

seed().catch((error) => {
  // eslint-disable-next-line no-console
  console.error("Seed failed:", error);
  process.exit(1);
});
