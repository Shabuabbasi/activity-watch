import assert from "node:assert/strict";
import test from "node:test";
import {
  hashRefreshToken,
  newRefreshToken,
  newSessionId,
  refreshExpiresAt,
  signAccessToken,
  verifyAccessToken,
} from "../src/utils/jwt.js";

test("access tokens round-trip with session id", () => {
  const sessionId = newSessionId();
  const token = signAccessToken({ userId: "507f1f77bcf86cd799439011", role: "employee", sessionId });
  const payload = verifyAccessToken(token);
  assert.equal(payload.sub, "507f1f77bcf86cd799439011");
  assert.equal(payload.jti, sessionId);
  assert.equal(payload.role, "employee");
});

test("refresh tokens are opaque and hash stably", () => {
  const token = newRefreshToken();
  assert.ok(token.length >= 40);
  assert.equal(hashRefreshToken(token), hashRefreshToken(token));
  assert.notEqual(hashRefreshToken(token), hashRefreshToken(token + "x"));
});

test("refresh expiry is in the future", () => {
  const when = refreshExpiresAt(new Date("2026-01-01T00:00:00.000Z"));
  assert.ok(when.getTime() > Date.parse("2026-01-01T00:00:00.000Z"));
});
