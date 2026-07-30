import assert from "node:assert/strict";
import test from "node:test";
import { creditWork } from "../src/services/workTimeService.js";

// Smoke: existing working-time policy still imports cleanly after auth changes.
test("creditWork still credits active input", () => {
  const result = creditWork({
    active: [{ start: 0, end: 10_000 }],
    afk: [],
    meeting: [],
    reading: [],
    graceSeconds: 300,
    readingCapSeconds: 1800,
  });
  assert.equal(result.credited.length, 1);
  assert.equal(result.credited[0].end - result.credited[0].start, 10_000);
});
