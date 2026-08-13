import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deviceToJSON, newDeviceId } from "../src/services/deviceBindingService.js";

describe("device upsert helpers", () => {
  it("newDeviceId returns a UUID string", () => {
    const id = newDeviceId();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("deviceToJSON includes metadata without requiring assignedUserId", () => {
    const json = deviceToJSON({
      _id: "mongo-id",
      deviceId: "device-uuid",
      hostname: "MacBook-Pro.local",
      os: "Darwin",
      appVersion: "1.0.0",
      assignedUserId: null,
      lastSeen: new Date("2026-01-01T00:00:00.000Z"),
      lastLoginAt: new Date("2026-01-01T00:00:00.000Z"),
      boundSessionId: "session-123",
    });
    assert.equal(json.deviceId, "device-uuid");
    assert.equal(json.hostname, "MacBook-Pro.local");
    assert.equal(json.assignedUserId, null);
    assert.equal(json.boundSessionId, "session-123");
  });

  it("deviceToJSON returns null for missing device", () => {
    assert.equal(deviceToJSON(null), null);
  });
});
