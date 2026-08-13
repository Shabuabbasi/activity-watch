import mongoose from "mongoose";

// First-class record per device/machine reporting in. deviceId is the stable key;
// hostname remains unique for ActivityWatch bucket compatibility. The current
// employee on a machine is determined by an active agent Session, not by this row.
const deviceSchema = new mongoose.Schema(
  {
    // Persistent client-generated UUID. Sparse so legacy rows can be backfilled.
    deviceId: { type: String, unique: true, sparse: true, index: true },

    hostname: { type: String, required: true, unique: true },
    clients: { type: [String], default: [] },
    eventCount: { type: Number, default: 0 },
    totalDuration: { type: Number, default: 0 },
    firstSeen: { type: Date },
    // Indexed for admin Devices sort and idle-sweeper "recently seen" queries.
    lastSeen: { type: Date, index: true },

    os: { type: String, default: null },
    appVersion: { type: String, default: null },
    lastLoginAt: { type: Date, default: null },
    boundSessionId: { type: String, default: null },

    // Legacy field: no longer used for auth or tracking. Admin assign may still
    // update it for historical event re-attribution only.
    assignedUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

export const Device = mongoose.model("Device", deviceSchema);
