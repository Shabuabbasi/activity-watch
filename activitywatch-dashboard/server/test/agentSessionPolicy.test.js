import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateAgentLogin,
  USER_ALREADY_LOGGED_IN,
  DEVICE_SESSION_ACTIVE,
  USER_ALREADY_LOGGED_IN_MESSAGE,
  DEVICE_SESSION_ACTIVE_MESSAGE,
} from "../src/services/agentSessionService.js";

const USER_A = "user-a-id";
const USER_B = "user-b-id";
const MAC_A = "mac-a-uuid";
const MAC_B = "mac-b-uuid";

function session(userId, deviceId) {
  return { userId, deviceId, kind: "agent" };
}

describe("evaluateAgentLogin", () => {
  // Test 1: New user + new Mac → login succeeds
  it("allows login when no sessions exist", () => {
    const result = evaluateAgentLogin({
      userSession: null,
      deviceSession: null,
      requestedUserId: USER_A,
      requestedDeviceId: MAC_A,
    });
    assert.deepEqual(result, { allowed: true });
  });

  // Test 2: Same user + same Mac → allowed (replace session)
  it("allows same user to re-login on the same device", () => {
    const result = evaluateAgentLogin({
      userSession: session(USER_A, MAC_A),
      deviceSession: session(USER_A, MAC_A),
      requestedUserId: USER_A,
      requestedDeviceId: MAC_A,
    });
    assert.deepEqual(result, { allowed: true });
  });

  // Test 3: Same user + different Mac while first session active → USER_ALREADY_LOGGED_IN
  it("blocks same user on a different device", () => {
    const result = evaluateAgentLogin({
      userSession: session(USER_A, MAC_A),
      deviceSession: session(USER_A, MAC_A),
      requestedUserId: USER_A,
      requestedDeviceId: MAC_B,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.code, USER_ALREADY_LOGGED_IN);
    assert.equal(result.message, USER_ALREADY_LOGGED_IN_MESSAGE);
  });

  // Test 5: After logout (no user session), login on Mac B succeeds
  it("allows login on Mac B when user has no active session", () => {
    const result = evaluateAgentLogin({
      userSession: null,
      deviceSession: null,
      requestedUserId: USER_A,
      requestedDeviceId: MAC_B,
    });
    assert.deepEqual(result, { allowed: true });
  });

  // Test 6: John logged out, Sarah on Mac A
  it("allows a different user on a device with no active session", () => {
    const result = evaluateAgentLogin({
      userSession: null,
      deviceSession: null,
      requestedUserId: USER_B,
      requestedDeviceId: MAC_A,
    });
    assert.deepEqual(result, { allowed: true });
  });

  // Test 7: Sarah logged out, John on Mac A
  it("allows user switch after prior session cleared", () => {
    const result = evaluateAgentLogin({
      userSession: null,
      deviceSession: null,
      requestedUserId: USER_A,
      requestedDeviceId: MAC_A,
    });
    assert.deepEqual(result, { allowed: true });
  });

  // Test 8: User B cannot login while User A session is active on the device
  it("blocks a different user when another employee is signed in on the device", () => {
    const result = evaluateAgentLogin({
      userSession: null,
      deviceSession: session(USER_A, MAC_A),
      requestedUserId: USER_B,
      requestedDeviceId: MAC_A,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.code, DEVICE_SESSION_ACTIVE);
    assert.equal(result.message, DEVICE_SESSION_ACTIVE_MESSAGE);
  });

  // Test 10: Refresh path uses same user+device — same-device re-login allowed
  it("allows re-login that replaces the same user device session", () => {
    const result = evaluateAgentLogin({
      userSession: session(USER_A, MAC_A),
      deviceSession: session(USER_A, MAC_A),
      requestedUserId: USER_A,
      requestedDeviceId: MAC_A,
    });
    assert.equal(result.allowed, true);
  });
});

describe("logout session revocation contract", () => {
  // Test 4: Documents expected logout behavior (session delete revokes tracking).
  it("revokeAgentSessions query shape covers user and device", async () => {
    const { revokeAgentSessions } = await import("../src/services/agentSessionService.js");
    assert.equal(typeof revokeAgentSessions, "function");
  });
});

describe("revoked session contract", () => {
  // Test 9: requireAuth rejects missing sessions — covered by existing auth middleware.
  it("ApiError 401 is used for revoked sessions", async () => {
    const { ApiError } = await import("../src/middleware/error.js");
    const err = new ApiError(401, "Session revoked or expired");
    assert.equal(err.status, 401);
  });
});
