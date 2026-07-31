import mongoose from "mongoose";

// First-class record per device/machine reporting in. Devices are bound to an
// employee at agent login (deviceId is the stable key). Hostname remains unique for
// ActivityWatch bucket compatibility and legacy ingest attribution.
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

    // The employee this machine belongs to. Set automatically on agent login;
    // admin assign remains as an emergency override.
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
