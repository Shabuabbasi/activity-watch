import mongoose from "mongoose";
import { ACTIVITY_STATES, ACTIVITY_STATE_VALUES } from "../utils/idleDefaults.js";
import { PRESENCE } from "../utils/presence.js";

// Durable runtime state of the idle machine, one document per device. Persisting it
// means the machine survives restarts and can be driven by any API instance; all
// writes go through activityStateRepository with an optimistic `revision` guard.
const activityStateSchema = new mongoose.Schema(
  {
    deviceId: { type: mongoose.Schema.Types.ObjectId, ref: "Device", required: true, unique: true },
    hostname: { type: String, required: true, unique: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },

    state: { type: String, enum: ACTIVITY_STATE_VALUES, default: ACTIVITY_STATES.WORKING, index: true },
    previousState: { type: String, enum: ACTIVITY_STATE_VALUES, default: null },
    stateSince: { type: Date, default: Date.now },

    presence: { type: String, enum: Object.values(PRESENCE), default: PRESENCE.OFFLINE },

    // Newest known keyboard/mouse activity, monotonically advanced from either the
    // desktop agent or the AFK events already stored by the ingest pipeline.
    lastInputAt: { type: Date, default: null },
    lastSignalAt: { type: Date, default: null },
    lastSignalSource: { type: String, enum: ["agent", "reaper", "api"], default: null },

    foregroundApp: { type: String, default: null },
    foregroundTitle: { type: String, default: null },
    foregroundUrl: { type: String, default: null },

    // Pending popup. The nonce makes agent replies idempotent: a reply carrying a
    // stale nonce is ignored instead of resurrecting a dismissed prompt.
    popupNonce: { type: String, default: null },
    popupShownAt: { type: Date, default: null },
    popupExpiresAt: { type: Date, default: null },
    lastPopupAt: { type: Date, default: null },

    activeIdleSessionId: { type: mongoose.Schema.Types.ObjectId, ref: "IdleSession", default: null },
    activeBreakSessionId: { type: mongoose.Schema.Types.ObjectId, ref: "BreakSession", default: null },

    // Per-document lease so concurrent reaper instances do not process the same
    // device in the same sweep.
    sweepClaimedAt: { type: Date, default: null },

    agentVersion: { type: String, default: null },
    revision: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// Reaper scan orders: due popups first, then stale states.
activityStateSchema.index({ popupExpiresAt: 1 }, { sparse: true });
activityStateSchema.index({ state: 1, sweepClaimedAt: 1 });
activityStateSchema.index({ userId: 1, state: 1 });

export const ActivityState = mongoose.model("ActivityState", activityStateSchema);
