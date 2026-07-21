import mongoose from "mongoose";
import { env } from "../config/env.js";

// Single shared connection for the process. Callers await this once at boot.
export async function connectDatabase() {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.mongodbUri);
  return mongoose.connection;
}
