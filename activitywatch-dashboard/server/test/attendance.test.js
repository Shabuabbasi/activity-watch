import test from "node:test";
import assert from "node:assert/strict";
import { computeAttendance, sumAttendance, clipCreditToWindows } from "../src/services/attendanceService.js";
import { creditWork } from "../src/services/workTimeService.js";
import * as intervals from "../src/utils/intervals.js";

const GRACE_SECONDS = 300;
const READING_CAP_SECONDS = 1800;

const at = (clock) => Date.parse(`2026-07-29T${clock}:00.000Z`);
const span = (from, to) => ({ start: at(from), end: at(to) });
const minutes = (count) => count * 60;

function credit({ active = [], afk = [], meeting = [], reading = [] }) {
  return creditWork({
    active,
    afk,
    meeting,
    reading,
    graceSeconds: GRACE_SECONDS,
    readingCapSeconds: READING_CAP_SECONDS,
  });
}

function attendance(parts, { idle = [], breaks = [], from = null, to = null } = {}) {
  return computeAttendance({ credit: credit(parts), idle, breaks, from, to });
}

test("input counts as work, and so does a short pause that follows it", () => {
  const totals = attendance({
    active: [span("09:00", "10:00")],
    afk: [span("10:00", "10:03")],
  });

  assert.equal(totals.activeSeconds, minutes(60));
  assert.equal(totals.passiveSeconds, minutes(3));
  assert.equal(totals.netWorkingSeconds, minutes(63));
});

test("a pause stops earning once the grace window is over", () => {
  const totals = attendance({
    active: [span("09:00", "10:00")],
    afk: [span("10:00", "11:00")],
  });

  // Five minutes of grace, not the full hour of silence.
  assert.equal(totals.passiveSeconds, GRACE_SECONDS);
  assert.equal(totals.netWorkingSeconds, minutes(65));
  // The raw AFK figure is still reported; it is just not treated as work.
  assert.equal(totals.afkSeconds, minutes(60));
});

test("inactivity with no input before it is not work", () => {
  // A sleeping laptop that wakes on its own writes an AFK period covering the whole
  // time it was away. There is no input adjacent to it, so it earns nothing.
  const totals = attendance({
    active: [],
    afk: [span("04:00", "04:15"), span("06:05", "06:20")],
  });

  assert.equal(totals.afkSeconds, minutes(30));
  assert.equal(totals.trackedSeconds, 0);
  assert.equal(totals.netWorkingSeconds, 0);
  assert.equal(totals.passiveSeconds, 0);
});

test("a day of sleep/wake noise around one real working stretch counts the stretch", () => {
  // Salahudin's shape: eight AFK blocks written while the machine woke by itself, one
  // genuine twenty-minute stretch of input, then a short pause after it.
  const overnight = [
    span("04:00", "04:15"),
    span("05:03", "05:16"),
    span("06:35", "06:49"),
    span("07:59", "08:14"),
    span("09:05", "09:20"),
    span("10:17", "10:33"),
    span("11:17", "11:33"),
    span("12:05", "12:20"),
  ];
  const totals = attendance({
    active: [span("12:33", "12:52")],
    afk: [...overnight, span("12:52", "12:56")],
  });

  assert.equal(totals.netWorkingSeconds, minutes(19) + minutes(4));
  // Before the fix this was active + every AFK block, i.e. most of the night.
  assert.notEqual(totals.netWorkingSeconds, totals.activeSeconds + totals.afkSeconds);
});

test("a meeting is work even though nobody touches the keyboard", () => {
  const totals = attendance({
    active: [span("09:00", "09:30")],
    afk: [span("09:30", "10:30")],
    meeting: [span("09:30", "10:30")],
  });

  assert.equal(totals.meetingSeconds, minutes(55));
  assert.equal(totals.passiveSeconds, GRACE_SECONDS);
  assert.equal(totals.netWorkingSeconds, minutes(90));
});

test("reading is credited but bounded, so an abandoned document cannot earn a day", () => {
  const totals = attendance({
    active: [span("09:00", "09:30")],
    afk: [span("09:30", "17:00")],
    reading: [span("09:30", "17:00")],
  });

  assert.equal(totals.passiveSeconds, GRACE_SECONDS + READING_CAP_SECONDS);
  assert.equal(totals.netWorkingSeconds, minutes(30) + GRACE_SECONDS + READING_CAP_SECONDS);
});

test("confirmed idle and breaks are deducted", () => {
  const totals = attendance(
    {
      active: [span("09:00", "12:00")],
      afk: [span("12:00", "12:10")],
    },
    { idle: [span("11:00", "11:30")], breaks: [span("09:30", "10:00")] }
  );

  assert.equal(totals.confirmedIdleSeconds, minutes(30));
  assert.equal(totals.breakSeconds, minutes(30));
  // Three hours of input plus the five minutes of grace the pause earned, less an hour.
  assert.equal(totals.netWorkingSeconds, minutes(185) - minutes(60));
  assert.equal(totals.trackedSeconds - totals.deductedSeconds, totals.netWorkingSeconds);
});

test("idle time that was never credited is not deducted twice", () => {
  // The idle session starts exactly where the grace window ends, which is how the idle
  // state machine opens it. Net working time must not drop below the work that happened.
  const totals = attendance(
    {
      active: [span("09:00", "10:00")],
      afk: [span("10:00", "11:00")],
    },
    { idle: [span("10:05", "11:00")] }
  );

  assert.equal(totals.netWorkingSeconds, minutes(65));
  assert.equal(totals.trackedSeconds, minutes(120));
  assert.equal(totals.trackedSeconds - totals.deductedSeconds, totals.netWorkingSeconds);
});

test("an overlapping break and idle session are deducted once", () => {
  const totals = attendance(
    { active: [span("09:00", "12:00")] },
    { idle: [span("10:00", "11:00")], breaks: [span("10:30", "11:30")] }
  );

  assert.equal(totals.deductedSeconds, minutes(90));
  assert.equal(totals.netWorkingSeconds, minutes(90));
});

test("figures are clipped to the reporting range", () => {
  const totals = attendance(
    { active: [span("08:00", "12:00")] },
    { from: at("09:00"), to: at("10:00") }
  );

  assert.equal(totals.activeSeconds, minutes(60));
  assert.equal(totals.netWorkingSeconds, minutes(60));
});

test("an open idle session already in progress still counts", () => {
  const totals = attendance(
    { active: [span("09:00", "10:00")], afk: [span("10:00", "11:00")], reading: [span("10:00", "11:00")] },
    { idle: [span("10:30", "11:00")] }
  );

  assert.equal(totals.confirmedIdleSeconds, minutes(30));
  assert.equal(totals.netWorkingSeconds, minutes(90));
});

test("an empty range yields zeroes rather than NaN", () => {
  assert.deepEqual(attendance({}), {
    trackedSeconds: 0,
    activeSeconds: 0,
    afkSeconds: 0,
    confirmedIdleSeconds: 0,
    breakSeconds: 0,
    passiveSeconds: 0,
    meetingSeconds: 0,
    netWorkingSeconds: 0,
    deductedSeconds: 0,
  });
});

test("fractional seconds are rounded", () => {
  const totals = computeAttendance({
    credit: credit({ active: [{ start: 0, end: 60_400 }] }),
  });

  assert.equal(totals.activeSeconds, 60);
  assert.equal(totals.netWorkingSeconds, 60);
});

test("company totals are the sum of the employees, not a union of their hours", () => {
  const alice = attendance({ active: [span("09:00", "10:00")] });
  const bob = attendance({ active: [span("09:00", "10:00")] });

  assert.equal(sumAttendance([alice, bob]).netWorkingSeconds, minutes(120));
});

test("inactivity adjacent to input is recognised across the watcher's millisecond gap", () => {
  const parts = credit({
    active: [{ start: at("09:00"), end: at("10:00") }],
    afk: [{ start: at("10:00") + 1, end: at("10:02") }],
  });

  assert.equal(parts.passive.length, 1);
});

test("raw AFK seconds are never counted as confirmed idle", () => {
  const totals = attendance({
    active: [span("09:00", "10:00")],
    afk: [span("10:00", "11:00")],
  });

  assert.equal(totals.confirmedIdleSeconds, 0);
  assert.ok(totals.afkSeconds > 0);
});

test("schedule windows clip work after hours out of attendance", () => {
  const windows = [{ start: at("09:00"), end: at("18:00") }];
  const creditAllDay = credit({ active: [span("08:00", "20:00")] });
  const clipped = clipCreditToWindows(creditAllDay, windows);
  const totals = computeAttendance({ credit: clipped, from: at("08:00"), to: at("20:00") });

  assert.equal(totals.netWorkingSeconds, minutes(9 * 60));
});

test("schedule windows clip idle and break the same way", () => {
  const windows = [{ start: at("09:00"), end: at("18:00") }];
  const idle = intervals.intersect([span("17:50", "18:40")], windows);
  const breaks = intervals.intersect([span("12:00", "13:30")], windows);
  const totals = computeAttendance({
    credit: credit({ active: [span("09:00", "18:00")] }),
    idle,
    breaks,
  });

  assert.equal(totals.confirmedIdleSeconds, minutes(10));
  assert.equal(totals.breakSeconds, minutes(90));
});

test("a 0-second idle interval does not increase confirmed idle or session deductions", () => {
  const instant = at("11:00");
  const totals = computeAttendance({
    credit: credit({ active: [span("09:00", "12:00")] }),
    idle: [{ start: instant, end: instant }],
  });

  assert.equal(totals.confirmedIdleSeconds, 0);
  assert.equal(totals.netWorkingSeconds, minutes(180));
});
