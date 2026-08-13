import assert from "node:assert/strict";
import test from "node:test";
import { evaluateSocketAuthState, adminRoomTransition } from "../src/services/socketAuthService.js";

test("an active admin with a live session is allowed and keeps the admin role", () => {
  const result = evaluateSocketAuthState({ sessionExists: true, user: { role: "admin", status: "active" } });
  assert.equal(result.allowed, true);
  assert.equal(result.role, "admin");
});

test("an active employee with a live session is allowed", () => {
  const result = evaluateSocketAuthState({ sessionExists: true, user: { role: "employee", status: "active" } });
  assert.equal(result.allowed, true);
  assert.equal(result.role, "employee");
});

test("a revoked/expired session is never allowed, even for an active admin", () => {
  const result = evaluateSocketAuthState({ sessionExists: false, user: { role: "admin", status: "active" } });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, "session-revoked");
});

test("a disabled account is not allowed even with a live session (was an admin)", () => {
  const result = evaluateSocketAuthState({ sessionExists: true, user: { role: "admin", status: "disabled" } });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, "account-unavailable");
});

test("a deleted user (no longer found) is not allowed", () => {
  const result = evaluateSocketAuthState({ sessionExists: true, user: null });
  assert.equal(result.allowed, false);
});

test("demotion from admin to employee leaves the admins room and does not rejoin it", () => {
  const { join, leave } = adminRoomTransition("admin", "employee");
  assert.equal(leave, true);
  assert.equal(join, false);
});

test("promotion from employee to admin joins the admins room", () => {
  const { join, leave } = adminRoomTransition("employee", "admin");
  assert.equal(join, true);
  assert.equal(leave, false);
});

test("no role change triggers no room transition either way", () => {
  assert.deepEqual(adminRoomTransition("admin", "admin"), { join: false, leave: false });
  assert.deepEqual(adminRoomTransition("employee", "employee"), { join: false, leave: false });
});
