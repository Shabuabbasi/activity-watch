import assert from "node:assert/strict";
import test from "node:test";
import {
  parseHhMm,
  normalizeWorkSchedule,
  isWithinWorkHours,
  workBoundsOnDay,
  scheduleLeaveAt,
  workWindowsInRange,
} from "../src/utils/workSchedule.js";

test("parseHhMm accepts 24-hour HH:mm", () => {
  assert.deepEqual(parseHhMm("09:00"), { hours: 9, minutes: 0 });
  assert.deepEqual(parseHhMm("18:30"), { hours: 18, minutes: 30 });
  assert.deepEqual(parseHhMm("09:00:00"), { hours: 9, minutes: 0 });
  assert.equal(parseHhMm("9:00"), null);
  assert.equal(parseHhMm("24:00"), null);
});

test("normalizeWorkSchedule treats empty as no schedule", () => {
  assert.equal(normalizeWorkSchedule(null, null), null);
  assert.equal(normalizeWorkSchedule("", ""), null);
});

test("normalizeWorkSchedule requires both times and end after start", () => {
  assert.throws(() => normalizeWorkSchedule("09:00", null), /both/);
  assert.throws(() => normalizeWorkSchedule("18:00", "09:00"), /after/);
  assert.throws(() => normalizeWorkSchedule("09:00", "09:00"), /after/);
  assert.deepEqual(normalizeWorkSchedule("09:00", "18:00"), {
    workStartTime: "09:00",
    workEndTime: "18:00",
  });
});

test("isWithinWorkHours is inclusive of start and exclusive of end", () => {
  const schedule = { workStartTime: "09:00", workEndTime: "18:00", timeZone: "UTC" };
  assert.equal(isWithinWorkHours(new Date("2026-03-02T09:00:00.000Z"), schedule), true);
  assert.equal(isWithinWorkHours(new Date("2026-03-02T17:59:59.000Z"), schedule), true);
  assert.equal(isWithinWorkHours(new Date("2026-03-02T18:00:00.000Z"), schedule), false);
  assert.equal(isWithinWorkHours(new Date("2026-03-02T08:59:00.000Z"), schedule), false);
});

test("unset schedule is always within hours", () => {
  assert.equal(isWithinWorkHours(new Date(), null), true);
  assert.equal(isWithinWorkHours(new Date(), {}), true);
});

test("scheduleLeaveAt uses work end when past it", () => {
  const schedule = { workStartTime: "09:00", workEndTime: "18:00", timeZone: "UTC" };
  const atEnd = scheduleLeaveAt(new Date("2026-03-02T19:00:00.000Z"), schedule);
  assert.equal(atEnd.toISOString(), "2026-03-02T18:00:00.000Z");

  const beforeStart = new Date("2026-03-02T08:00:00.000Z");
  assert.equal(scheduleLeaveAt(beforeStart, schedule).getTime(), beforeStart.getTime());
});

test("workBoundsOnDay is timezone-aware", () => {
  const instant = new Date("2026-03-02T12:00:00.000Z");
  const ny = workBoundsOnDay(instant, {
    workStartTime: "09:00",
    workEndTime: "18:00",
    timeZone: "America/New_York",
  });
  // 2026-03-02 is EST (UTC-5): local midnight is 05:00Z, 09:00 local is 14:00Z.
  assert.equal(ny.start.toISOString(), "2026-03-02T14:00:00.000Z");
  assert.equal(ny.end.toISOString(), "2026-03-02T23:00:00.000Z");
});

test("workWindowsInRange emits one window per local day", () => {
  const windows = workWindowsInRange({
    from: "2026-03-02T00:00:00.000Z",
    to: "2026-03-03T23:59:59.000Z",
    workStartTime: "09:00",
    workEndTime: "18:00",
    timeZone: "UTC",
  });
  assert.equal(windows.length, 2);
  assert.equal(new Date(windows[0].start).toISOString(), "2026-03-02T09:00:00.000Z");
  assert.equal(new Date(windows[1].end).toISOString(), "2026-03-03T18:00:00.000Z");
});
