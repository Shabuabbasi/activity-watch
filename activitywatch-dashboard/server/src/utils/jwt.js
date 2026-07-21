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
