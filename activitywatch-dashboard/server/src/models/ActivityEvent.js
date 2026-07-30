import mongoose from "mongoose";

// Typed payload. strict:false keeps watcher-specific extras (audible, incognito, ...).
const dataSchema = new mongoose.Schema(
  {
    app: { type: String },
    title: { type: String },
    url: { type: String },
    status: { type: String, enum: ["afk", "not-afk"] },
  },
  { _id: false, strict: false }
);

const eventSchema = new mongoose.Schema(
  {
    source: { type: String, required: true, default: "activitywatch" },
    bucketId: { type: String, required: true },
    client: { type: String, required: true },
    hostname: { type: String, required: true },

    // Employee attribution, resolved at ingest from Bearer token or device binding.
    // Denormalised so per-user queries stay a single indexed lookup.
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    // Optional identity fields from auth-aware forwarders (employee login flow).
    deviceId: { type: String, default: null, index: true },
    sessionId: { type: String, default: null },

    eventType: {
      type: String,
      enum: ["currentwindow", "afkstatus", "web.tab.current", "unknown"],
      default: "unknown",
    },
    eventTimestamp: { type: Date, required: true },
    endTimestamp: { type: Date },
    duration: { type: Number, default: 0, min: 0 },
    data: { type: dataSchema, default: {} },
  },
  { timestamps: true }
);

// De-dup / upsert key: one event per (bucket, timestamp).
eventSchema.index({ bucketId: 1, eventTimestamp: 1 }, { unique: true });
// Query patterns.
eventSchema.index({ hostname: 1, eventTimestamp: -1 });
eventSchema.index({ userId: 1, eventTimestamp: -1 });
eventSchema.index({ userId: 1, eventType: 1, eventTimestamp: -1 });
eventSchema.index({ hostname: 1, "data.app": 1 });
// Latest AFK / window fact per device, used to drive the idle state machine.
eventSchema.index({ hostname: 1, eventType: 1, eventTimestamp: -1 });

export const ActivityEvent = mongoose.model("ActivityEvent", eventSchema);
