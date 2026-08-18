import mongoose from "mongoose";

export const ROLES = ["admin", "employee"];

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ROLES, default: "employee", index: true },
    status: { type: String, enum: ["active", "disabled"], default: "active" },

    // Fine-grained permission flags. Kept as a sub-object so more can be added
    // without a migration. Full browser URLs are hidden unless explicitly granted.
    permissions: {
      canViewFullUrls: { type: Boolean, default: false },
    },

    // Future-ready org hierarchy. Nullable now; wired for multi-tenant later.
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: "Department", default: null },
    teamId: { type: mongoose.Schema.Types.ObjectId, ref: "Team", default: null },
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", default: null },

    lastLoginAt: { type: Date },

    // Wall-clock work hours in the company report timezone (HH:mm). Both null
    // means no schedule: attendance tracks 24 hours, matching legacy behaviour.
    workStartTime: { type: String, default: null },
    workEndTime: { type: String, default: null },
  },
  { timestamps: true }
);

// Never leak the password hash to API responses.
userSchema.methods.toSafeJSON = function toSafeJSON() {
  const {
    _id,
    email,
    name,
    role,
    status,
    permissions,
    departmentId,
    teamId,
    organizationId,
    lastLoginAt,
    createdAt,
    workStartTime,
    workEndTime,
  } = this;
  return {
    id: _id,
    email,
    name,
    role,
    status,
    permissions,
    departmentId,
    teamId,
    organizationId,
    lastLoginAt,
    createdAt,
    workStartTime: workStartTime || null,
    workEndTime: workEndTime || null,
  };
};

export const User = mongoose.model("User", userSchema);
