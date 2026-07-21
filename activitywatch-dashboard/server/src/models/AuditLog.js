import mongoose from "mongoose";

// Append-only trail of security-relevant actions (logins, user management, ...).
const auditLogSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    action: { type: String, required: true, index: true },
    ip: { type: String },
    userAgent: { type: String },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const AuditLog = mongoose.model("AuditLog", auditLogSchema);

// Fire-and-forget audit writer; never let logging break a request.
export function recordAudit({ userId = null, action, req, meta = {} }) {
  AuditLog.create({
    userId,
    action,
    ip: req?.ip,
    userAgent: req?.headers?.["user-agent"],
    meta,
  }).catch((error) => {
    // eslint-disable-next-line no-console
    console.error("Failed to write audit log:", error.message);
  });
}
