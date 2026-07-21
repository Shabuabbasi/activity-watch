import mongoose from "mongoose";
import { env } from "./config/env.js";
import { connectDatabase } from "./db/connect.js";
import { User } from "./models/User.js";
import { hashPassword } from "./utils/password.js";

// Creates the bootstrap admin account if it does not already exist.
// Run with: npm run seed
async function seed() {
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
      passwordHash: await hashPassword(env.seedAdmin.password),
    });
    // eslint-disable-next-line no-console
    console.log(`Created admin: ${email} / ${env.seedAdmin.password}`);
    console.log("Change this password after first login.");
  }

  await mongoose.disconnect();
}

seed().catch((error) => {
  // eslint-disable-next-line no-console
  console.error("Seed failed:", error);
  process.exit(1);
});
