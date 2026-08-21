import assert from "node:assert/strict";
import test from "node:test";
import { buildActivityView } from "../src/services/activityViewService.js";
import { DEFAULT_IDLE_CONFIG } from "../src/utils/idleDefaults.js";

test("buildActivityView includes allowUserQuit in policy (default false)", () => {
  const view = buildActivityView({ config: { ...DEFAULT_IDLE_CONFIG } });
  assert.equal(view.policy.allowUserQuit, false);
});

test("buildActivityView reflects allowUserQuit when enabled in config", () => {
  const view = buildActivityView({
    config: { ...DEFAULT_IDLE_CONFIG, allowUserQuit: true },
  });
  assert.equal(view.policy.allowUserQuit, true);
});

test("stale confirmed idle with no recent heartbeat is shown as offline untracked", () => {
  const now = new Date("2026-08-19T10:00:00.000Z");
  const view = buildActivityView({
    config: DEFAULT_IDLE_CONFIG,
    now,
    state: {
      state: "confirmed_idle",
      lastSignalAt: new Date("2026-08-08T10:00:00.000Z"),
    },
    device: { lastSeen: new Date("2026-08-08T10:00:00.000Z") },
  });
  assert.equal(view.presence, "offline");
  assert.equal(view.activityState, "offline");
});

test("fresh confirmed idle stays idle while the device is online", () => {
  const now = new Date("2026-08-19T10:00:00.000Z");
  const view = buildActivityView({
    config: DEFAULT_IDLE_CONFIG,
    now,
    state: {
      state: "confirmed_idle",
      lastSignalAt: now,
      lastSignalSource: "agent",
    },
    device: { lastSeen: now },
  });
  assert.equal(view.presence, "online");
  assert.equal(view.activityState, "confirmed_idle");
});

test("a reaper timestamp does not keep a dead device idle", () => {
  const now = new Date("2026-08-19T10:00:00.000Z");
  const view = buildActivityView({
    config: DEFAULT_IDLE_CONFIG,
    now,
    state: {
      state: "confirmed_idle",
      lastSignalAt: now,
      lastSignalSource: "reaper",
    },
    device: { lastSeen: new Date("2026-08-08T10:00:00.000Z") },
  });
  assert.equal(view.presence, "offline");
  assert.equal(view.activityState, "offline");
});

test("an intentional break stays visible as break while the device is offline", () => {
  const now = new Date("2026-08-19T10:00:00.000Z");
  const view = buildActivityView({
    config: DEFAULT_IDLE_CONFIG,
    now,
    state: {
      state: "break",
      activeBreakSessionId: "break-1",
      lastSignalAt: new Date("2026-08-19T09:50:00.000Z"),
      lastSignalSource: "agent",
    },
    device: { lastSeen: new Date("2026-08-19T09:50:00.000Z") },
  });
  assert.equal(view.presence, "offline");
  assert.equal(view.activityState, "break");
  assert.equal(view.onBreak, true);
});

test("a recent agent heartbeat stays online even if lastSeen was rewound by a stale ingest event", () => {
  const now = new Date("2026-08-19T10:00:00.000Z");
  const view = buildActivityView({
    config: DEFAULT_IDLE_CONFIG,
    now,
    state: {
      state: "working",
      lastSignalAt: new Date("2026-08-19T09:59:50.000Z"),
      lastSignalSource: "agent",
    },
    device: { lastSeen: new Date("2026-08-19T09:00:00.000Z") },
  });
  assert.equal(view.presence, "online");
  assert.equal(view.online, true);
  assert.equal(view.activityState, "working");
});
