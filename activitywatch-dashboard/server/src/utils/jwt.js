import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

// Each access token carries a `jti` (session id) so it can be revoked by
// deleting the matching Session document on logout.
export function signAccessToken({ userId, role, sessionId }) {
  return jwt.sign({ role }, env.jwt.secret, {
    subject: String(userId),
    jwtid: String(sessionId),
    expiresIn: env.jwt.accessTtl,
  });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.jwt.secret);
}

export function newSessionId() {
  return crypto.randomUUID();
}

export function newRefreshToken() {
  return crypto.randomBytes(48).toString("base64url");
}

export function hashRefreshToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

export function refreshExpiresAt(from = new Date()) {
  const ms = parseDurationMs(env.jwt.refreshTtl);
  return new Date(from.getTime() + ms);
}

// Supports the same shorthand JWT uses (e.g. 12h, 30d, 3600s). Falls back to 30d.
function parseDurationMs(value) {
  const text = String(value || "30d").trim();
  const match = /^(\d+)([smhd])$/i.exec(text);
  if (!match) {
    const asNumber = Number(text);
    if (Number.isFinite(asNumber) && asNumber > 0) return asNumber * 1000;
    return 30 * 24 * 60 * 60 * 1000;
  }
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return amount * multipliers[unit];
}
