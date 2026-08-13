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
