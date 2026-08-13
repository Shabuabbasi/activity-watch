import mongoose from "mongoose";

// Server-side record of an issued access token. Presence of the document means
// the token is valid; deleting it (logout) revokes the token immediately.
// Agent sessions additionally store a hashed refresh token for silent renewal.
const sessionSchema = new mongoose.Schema(
  {
    _id: { type: String }, // the access token's jti (uuid)
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    userAgent: { type: String },
    ip: { type: String },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: Date.now },

    kind: { type: String, enum: ["web", "agent"], default: "web", index: true },
    deviceId: { type: String, default: null, index: true },
    refreshTokenHash: { type: String, default: null, select: false },
    refreshExpiresAt: { type: Date, default: null },
  },
  { timestamps: true, _id: false }
);

// TTL index: expired access sessions are cleaned up automatically by MongoDB.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ kind: 1, userId: 1 });
sessionSchema.index({ kind: 1, deviceId: 1 });

export const Session = mongoose.model("Session", sessionSchema);
