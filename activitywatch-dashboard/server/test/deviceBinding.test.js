import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isAssignedToOther, DEVICE_OWNED_MESSAGE } from "../src/services/deviceBindingService.js";

describe("strict device ownership helpers", () => {
  it("treats unbound devices as available", () => {
    assert.equal(isAssignedToOther({ assignedUserId: null }, "user-a"), false);
    assert.equal(isAssignedToOther({}, "user-a"), false);
    assert.equal(isAssignedToOther(null, "user-a"), false);
  });

  it("allows the current owner", () => {
    assert.equal(isAssignedToOther({ assignedUserId: "user-a" }, "user-a"), false);
  });

  it("blocks a different employee", () => {
    assert.equal(isAssignedToOther({ assignedUserId: "user-a" }, "user-b"), true);
  });

  it("blocks any assignee when no candidate user is provided", () => {
    assert.equal(isAssignedToOther({ assignedUserId: "user-a" }, null), true);
  });

  it("exports a clear ownership message", () => {
    assert.match(DEVICE_OWNED_MESSAGE, /already assigned to another employee/i);
    assert.match(DEVICE_OWNED_MESSAGE, /administrator/i);
  });
});
