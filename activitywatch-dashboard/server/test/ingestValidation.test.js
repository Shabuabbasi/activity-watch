import assert from "node:assert/strict";
import test from "node:test";
import { ingestEventSchema } from "../src/validation/ingestSchema.js";

function baseBody(overrides = {}) {
  return {
    source: "activitywatch",
    bucket_id: "aw-watcher-window_test-host",
    event: {
      timestamp: "2026-07-22T10:00:00.000Z",
      duration: 5,
      data: { app: "Terminal", title: "zsh" },
    },
    ...overrides,
  };
}

test("a legitimate window event passes and is preserved", () => {
  const result = ingestEventSchema.safeParse(baseBody());
  assert.equal(result.success, true);
  assert.equal(result.data.event.data.app, "Terminal");
  assert.equal(result.data.event.duration, 5);
});

test("a legitimate afk event passes with its status field", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({
      bucket_id: "aw-watcher-afk_test-host",
      event: { timestamp: "2026-07-22T10:00:00.000Z", duration: 60, data: { status: "afk" } },
    })
  );
  assert.equal(result.success, true);
  assert.equal(result.data.event.data.status, "afk");
});

test("a legitimate web tab event with extra watcher-specific fields passes", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({
      bucket_id: "aw-watcher-web-chrome_test-host",
      event: {
        timestamp: "2026-07-22T10:00:00.000Z",
        duration: 12,
        data: { url: "https://example.com", title: "Example", audible: false, incognito: true },
      },
    })
  );
  assert.equal(result.success, true);
  assert.equal(result.data.event.data.audible, false);
});

test("a Python isoformat timestamp with a numeric UTC offset is accepted", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.123456+00:00", duration: 1, data: {} } })
  );
  assert.equal(result.success, true);
});

test("missing source is rejected", () => {
  const body = baseBody();
  delete body.source;
  const result = ingestEventSchema.safeParse(body);
  assert.equal(result.success, false);
});

test("missing bucket_id is rejected", () => {
  const body = baseBody();
  delete body.bucket_id;
  const result = ingestEventSchema.safeParse(body);
  assert.equal(result.success, false);
});

test("missing event.timestamp is rejected", () => {
  const result = ingestEventSchema.safeParse(baseBody({ event: { duration: 1, data: {} } }));
  assert.equal(result.success, false);
});

test("an unparsable event.timestamp is rejected instead of becoming an Invalid Date", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "not-a-real-date", duration: 1, data: {} } })
  );
  assert.equal(result.success, false);
});

test("a non-string event.data.app is rejected", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: 1, data: { app: 12345 } } })
  );
  assert.equal(result.success, false);
});

test("an invalid event.data.status enum value is rejected", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: 1, data: { status: "AFK" } } })
  );
  assert.equal(result.success, false);
});

test("a nested object as an event.data value is rejected (not a flat primitive)", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({
      event: {
        timestamp: "2026-07-22T10:00:00.000Z",
        duration: 1,
        data: { app: "X", nested: { a: 1 } },
      },
    })
  );
  assert.equal(result.success, false);
});

test("event.data with an unreasonable number of keys is rejected", () => {
  const data = {};
  for (let i = 0; i < 100; i += 1) data[`k${i}`] = "v";
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: 1, data } })
  );
  assert.equal(result.success, false);
});

test("a garbage/negative duration is clamped to 0 instead of rejecting the event", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: "not-a-number", data: {} } })
  );
  assert.equal(result.success, true);
  assert.equal(result.data.event.duration, 0);

  const negative = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: -50, data: {} } })
  );
  assert.equal(negative.success, true);
  assert.equal(negative.data.event.duration, 0);
});

test("an unreasonably large duration is clamped rather than trusted verbatim", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: 999_999_999, data: {} } })
  );
  assert.equal(result.success, true);
  assert.ok(result.data.event.duration <= 7 * 24 * 60 * 60);
});

test("a missing event.data defaults to an empty object", () => {
  const result = ingestEventSchema.safeParse(
    baseBody({ event: { timestamp: "2026-07-22T10:00:00.000Z", duration: 1 } })
  );
  assert.equal(result.success, true);
  assert.deepEqual(result.data.event.data, {});
});

test("deviceId/sessionId are trimmed and blank ones are dropped", () => {
  const result = ingestEventSchema.safeParse(baseBody({ deviceId: "  abc123  ", sessionId: "   " }));
  assert.equal(result.success, true);
  assert.equal(result.data.deviceId, "abc123");
  assert.equal(result.data.sessionId, undefined);
});
