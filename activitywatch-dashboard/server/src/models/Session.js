import mongoose from "mongoose";

// Server-side record of an issued access token. Presence of the document means
// the token is valid; deleting it (logout) revokes the token immediately.
const sessionSchema = new mongoose.Schema(
  {
    _id: { type: String }, // the token's jti (uuid)
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    userAgent: { type: String },
    ip: { type: String },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, _id: false }
);

// TTL index: expired sessions are cleaned up automatically by MongoDB.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model("Session", sessionSchema);
