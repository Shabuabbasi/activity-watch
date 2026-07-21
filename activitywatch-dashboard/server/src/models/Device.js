import mongoose from "mongoose";

// First-class record per device/machine reporting in. Devices are assigned to a
// user so ingested events can be attributed to an employee.
const deviceSchema = new mongoose.Schema(
  {
    hostname: { type: String, required: true, unique: true },
    clients: { type: [String], default: [] },
    eventCount: { type: Number, default: 0 },
    totalDuration: { type: Number, default: 0 },
    firstSeen: { type: Date },
    lastSeen: { type: Date },

    // The employee this machine belongs to. Null until an admin assigns it.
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
