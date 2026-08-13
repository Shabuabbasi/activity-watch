import assert from "node:assert/strict";
import test from "node:test";
import { User } from "../src/models/User.js";
import { assertNotLastActiveAdmin } from "../src/routes/admin.js";

// Verifies the guard added to PATCH /api/admin/users/:id that stops the last
// active admin from being demoted or disabled, by stubbing User's model
// methods so no live MongoDB is required.

function withMockedUser({ findByIdResult, countResult }, fn) {
  const originalFindById = User.findById;
  const originalCount = User.countDocuments;
  User.findById = () => ({ select: () => ({ lean: async () => findByIdResult }) });
  User.countDocuments = async () => countResult;
  return Promise.resolve(fn()).finally(() => {
    User.findById = originalFindById;
    User.countDocuments = originalCount;
  });
}

test("blocks demoting the last active admin to employee", async () => {
  await withMockedUser({ findByIdResult: { role: "admin", status: "active" }, countResult: 0 }, async () => {
    await assert.rejects(
      () => assertNotLastActiveAdmin("admin1", { role: "employee" }),
      /last remaining admin/
    );
  });
});

test("blocks disabling the last active admin", async () => {
  await withMockedUser({ findByIdResult: { role: "admin", status: "active" }, countResult: 0 }, async () => {
    await assert.rejects(
      () => assertNotLastActiveAdmin("admin1", { status: "disabled" }),
      /last remaining admin/
    );
  });
});

test("allows demoting an admin when other active admins remain", async () => {
  await withMockedUser({ findByIdResult: { role: "admin", status: "active" }, countResult: 2 }, async () => {
    await assert.doesNotReject(() => assertNotLastActiveAdmin("admin1", { role: "employee" }));
  });
});

test("allows disabling/demoting a non-admin (no admin coverage at risk)", async () => {
  await withMockedUser({ findByIdResult: { role: "employee", status: "active" }, countResult: 0 }, async () => {
    await assert.doesNotReject(() => assertNotLastActiveAdmin("emp1", { status: "disabled" }));
  });
});

test("allows unrelated updates (name change) to the last admin", async () => {
  await withMockedUser({ findByIdResult: { role: "admin", status: "active" }, countResult: 0 }, async () => {
    await assert.doesNotReject(() => assertNotLastActiveAdmin("admin1", { name: "New Name" }));
  });
});

test("is a no-op when the target user cannot be found (findByIdAndUpdate will 404 later)", async () => {
  await withMockedUser({ findByIdResult: null, countResult: 0 }, async () => {
    await assert.doesNotReject(() => assertNotLastActiveAdmin("missing", { role: "employee" }));
  });
});
