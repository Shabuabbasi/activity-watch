import mongoose from "mongoose";
import { IDLE_SESSION_STATUSES, IDLE_REASONS, IDLE_END_REASONS } from "../utils/idleDefaults.js";

// A confirmed period of the employee being away from the machine. Only sessions in
// this collection are deducted from working time — suspected idleness (PASSIVE_WORK /
// POSSIBLE_IDLE) never creates one.
const idleSessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    deviceId: { type: mongoose.Schema.Types.ObjectId, ref: "Device", required: true },
    hostname: { type: String, required: true },

    startTime: { type: Date, required: true },
    endTime: { type: Date, default: null },
    durationSeconds: { type: Number, default: 0, min: 0 },

    status: { type: String, enum: IDLE_SESSION_STATUSES, default: "active" },

    // Why the session was opened / closed. Kept as enums with room to grow so
    // LOCKED vs IDLE vs SLEEP can be distinguished later without a migration.
    reason: { type: String, enum: IDLE_REASONS, default: "no_response" },
    endReason: { type: String, enum: IDLE_END_REASONS, default: null },

    // Extension point for future features (screenshots, project attribution, ...).
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

// Range queries per employee and per device.
idleSessionSchema.index({ userId: 1, startTime: -1 });
idleSessionSchema.index({ deviceId: 1, status: 1, startTime: -1 });
idleSessionSchema.index({ status: 1, startTime: 1 });
// At most one open session per device. Makes the "open" write idempotent under retries.
idleSessionSchema.index({ deviceId: 1 }, { unique: true, partialFilterExpression: { status: "active" } });

export const IdleSession = mongoose.model("IdleSession", idleSessionSchema);
