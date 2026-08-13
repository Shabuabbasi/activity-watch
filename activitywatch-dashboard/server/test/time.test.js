import assert from "node:assert/strict";
import test from "node:test";
import { zonedStartOfDay, zonedEndOfDay, resolveRange } from "../src/utils/time.js";

// zonedStartOfDay/zonedEndOfDay back the REPORT_TIMEZONE-aware branch of
// resolveRange (utils/time.js). These are pure and exported directly so the
// date math can be verified without depending on env.js / REPORT_TIMEZONE
// actually being set in this process.

test("zonedStartOfDay returns local midnight in the target zone, not UTC midnight", () => {
  // 2024-03-15T10:00:00Z is 06:00 in New York (UTC-4, EDT already in effect)
  // and 19:00 in Tokyo (UTC+9) the same UTC day.
  const instant = new Date("2024-03-15T10:00:00.000Z");

  const nyStart = zonedStartOfDay(instant, "America/New_York");
  // Midnight EDT (UTC-4) on 2024-03-15 is 2024-03-15T04:00:00Z.
  assert.equal(nyStart.toISOString(), "2024-03-15T04:00:00.000Z");

  const tokyoStart = zonedStartOfDay(instant, "Asia/Tokyo");
  // Midnight JST (UTC+9) on 2024-03-15 is 2024-03-14T15:00:00Z.
  assert.equal(tokyoStart.toISOString(), "2024-03-14T15:00:00.000Z");
});

test("zonedEndOfDay is exactly one millisecond before the next zoned midnight", () => {
  const instant = new Date("2024-06-01T12:00:00.000Z");
  const start = zonedStartOfDay(instant, "Europe/London");
  const end = zonedEndOfDay(instant, "Europe/London");
  assert.equal(end.getTime() - start.getTime(), 24 * 60 * 60 * 1000 - 1);
});

test("zonedStartOfDay is DST-safe across a spring-forward transition", () => {
  // US DST began 2024-03-10 at 02:00 local (clocks jump to 03:00); a naive
  // fixed UTC-offset calculation would misplace the boundary by an hour.
  const beforeDst = new Date("2024-03-09T18:00:00.000Z"); // 2024-03-09, EST (UTC-5)
  const afterDst = new Date("2024-03-11T18:00:00.000Z"); // 2024-03-11, EDT (UTC-4)

  assert.equal(zonedStartOfDay(beforeDst, "America/New_York").toISOString(), "2024-03-09T05:00:00.000Z");
  assert.equal(zonedStartOfDay(afterDst, "America/New_York").toISOString(), "2024-03-11T04:00:00.000Z");
});

test("resolveRange with explicit from/to is unaffected by timezone helpers", () => {
  const range = resolveRange({ from: "2024-01-01T00:00:00.000Z", to: "2024-01-02T00:00:00.000Z" });
  assert.equal(range.from.toISOString(), "2024-01-01T00:00:00.000Z");
  assert.equal(range.to.toISOString(), "2024-01-02T00:00:00.000Z");
});

test("resolveRange('week') spans exactly 7 calendar days ending today, regardless of timezone mode", () => {
  const range = resolveRange({ period: "week" });
  const spanDays = Math.round((range.to.getTime() - range.from.getTime()) / (24 * 60 * 60 * 1000));
  // 6 full days back to the start of that day, plus the remainder of today.
  assert.ok(spanDays === 6 || spanDays === 7, `expected a ~7 day span, got ${spanDays}`);
});
