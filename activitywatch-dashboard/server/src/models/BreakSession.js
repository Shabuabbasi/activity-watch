import mongoose from "mongoose";
import { BREAK_SESSION_STATUSES, BREAK_REASONS, BREAK_END_REASONS } from "../utils/idleDefaults.js";

// An intentional break. Unlike idle, a break only ends when the employee resumes:
// input activity during a break must never end it automatically.
const breakSessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    deviceId: { type: mongoose.Schema.Types.ObjectId, ref: "Device", required: true },
    hostname: { type: String, required: true },

    startTime: { type: Date, required: true },
    endTime: { type: Date, default: null },
    durationSeconds: { type: Number, default: 0, min: 0 },

    status: { type: String, enum: BREAK_SESSION_STATUSES, default: "active" },
    reason: { type: String, enum: BREAK_REASONS, default: "manual" },
    endReason: { type: String, enum: BREAK_END_REASONS, default: null },

    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

breakSessionSchema.index({ userId: 1, startTime: -1 });
breakSessionSchema.index({ deviceId: 1, status: 1, startTime: -1 });
breakSessionSchema.index({ status: 1, startTime: 1 });
breakSessionSchema.index({ deviceId: 1 }, { unique: true, partialFilterExpression: { status: "active" } });

export const BreakSession = mongoose.model("BreakSession", breakSessionSchema);
