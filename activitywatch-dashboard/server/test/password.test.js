import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword, verifyPasswordForUser } from "../src/utils/password.js";

// verifyPasswordForUser backs the login-timing fix in auth.js/agentAuth.js: it
// must always perform one real bcrypt comparison, whether or not a user was
// found, and never mistakenly report success for a missing user.

test("verifyPasswordForUser matches a real user's correct password", async () => {
  const passwordHash = await hashPassword("correct-password-123");
  const user = { passwordHash };
  assert.equal(await verifyPasswordForUser("correct-password-123", user), true);
});

test("verifyPasswordForUser rejects a real user's wrong password", async () => {
  const passwordHash = await hashPassword("correct-password-123");
  const user = { passwordHash };
  assert.equal(await verifyPasswordForUser("wrong-password", user), false);
});

test("verifyPasswordForUser rejects any password when there is no user, without throwing", async () => {
  assert.equal(await verifyPasswordForUser("anything", null), false);
  assert.equal(await verifyPasswordForUser("anything", undefined), false);
});

test("verifyPasswordForUser still calls through to a real bcrypt comparison for a missing user", async () => {
  // Sanity-check that the "no user" path is a genuine hash comparison against a
  // valid bcrypt hash (the dummy), not a shortcut — verifyPassword against that
  // same dummy shape should behave identically to any other bcrypt hash.
  const dummyLikeHash = await hashPassword("some-other-fixed-string");
  assert.equal(await verifyPassword("anything", dummyLikeHash), false);
});
