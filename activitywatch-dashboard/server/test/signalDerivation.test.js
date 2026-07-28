import test from "node:test";
import assert from "node:assert/strict";

import { lastInputFromAfkEvent, mergeLastInput } from "../src/services/idleService.js";

const AT = (iso) => new Date(iso);

test("not-afk events report input as of the end of the active period", () => {
  const lastInput = lastInputFromAfkEvent({
    data: { status: "not-afk" },
    eventTimestamp: AT("2026-01-01T09:00:00.000Z"),
    endTimestamp: AT("2026-01-01T09:05:00.000Z"),
  });

  assert.deepEqual(lastInput, AT("2026-01-01T09:05:00.000Z"));
});

test("not-afk events without an end fall back to their start", () => {
  const lastInput = lastInputFromAfkEvent({
    data: { status: "not-afk" },
    eventTimestamp: AT("2026-01-01T09:00:00.000Z"),
    endTimestamp: null,
  });

  assert.deepEqual(lastInput, AT("2026-01-01T09:00:00.000Z"));
});

test("afk events report input as of when the afk period began", () => {
  const lastInput = lastInputFromAfkEvent({
    data: { status: "afk" },
    eventTimestamp: AT("2026-01-01T09:00:00.000Z"),
    endTimestamp: AT("2026-01-01T09:30:00.000Z"),
  });

  assert.deepEqual(lastInput, AT("2026-01-01T09:00:00.000Z"));
});

test("a missing afk event derives no input signal", () => {
  assert.equal(lastInputFromAfkEvent(null), null);
});

test("merged input takes the most recent of stored and reported", () => {
  const now = AT("2026-01-01T10:00:00.000Z");

  assert.deepEqual(
    mergeLastInput(AT("2026-01-01T09:00:00.000Z"), AT("2026-01-01T09:30:00.000Z"), now),
    AT("2026-01-01T09:30:00.000Z")
  );
});

test("a late or replayed report never rewinds known input", () => {
  const now = AT("2026-01-01T10:00:00.000Z");

  assert.deepEqual(
    mergeLastInput(AT("2026-01-01T09:30:00.000Z"), AT("2026-01-01T09:00:00.000Z"), now),
    AT("2026-01-01T09:30:00.000Z")
  );
});

test("input reported in the future is clamped to now", () => {
  const now = AT("2026-01-01T10:00:00.000Z");

  assert.deepEqual(mergeLastInput(null, AT("2026-01-01T11:00:00.000Z"), now), now);
});

test("merged input is null when nothing is known", () => {
  assert.equal(mergeLastInput(null, null, AT("2026-01-01T10:00:00.000Z")), null);
});
