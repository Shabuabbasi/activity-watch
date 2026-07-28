import test from "node:test";
import assert from "node:assert/strict";
import { computeWorkingTime } from "../src/services/attendanceService.js";

test("working time deducts only confirmed idle and breaks", () => {
  const totals = computeWorkingTime({
    trackedSeconds: 8 * 3600,
    activeSeconds: 6 * 3600,
    afkSeconds: 2 * 3600,
    confirmedIdleSeconds: 1800,
    breakSeconds: 3600,
    meetingSeconds: 2700,
  });

  assert.equal(totals.trackedSeconds, 8 * 3600);
  assert.equal(totals.netWorkingSeconds, 8 * 3600 - 1800 - 3600);
  assert.equal(totals.confirmedIdleSeconds, 1800);
  assert.equal(totals.breakSeconds, 3600);
  assert.equal(totals.meetingSeconds, 2700);
});

test("inactivity that was not deducted counts as passive work", () => {
  const totals = computeWorkingTime({
    trackedSeconds: 3600,
    activeSeconds: 2400,
    afkSeconds: 1200,
    confirmedIdleSeconds: 300,
    breakSeconds: 0,
  });

  assert.equal(totals.passiveSeconds, 900);
  // Net working time is exactly active plus the passive remainder.
  assert.equal(totals.netWorkingSeconds, totals.activeSeconds + totals.passiveSeconds);
});

test("passive work and meetings are never deducted", () => {
  const totals = computeWorkingTime({
    trackedSeconds: 3600,
    activeSeconds: 600,
    afkSeconds: 3000,
    confirmedIdleSeconds: 0,
    breakSeconds: 0,
    meetingSeconds: 3000,
  });

  assert.equal(totals.netWorkingSeconds, 3600);
  assert.equal(totals.passiveSeconds, 3000);
});

test("an offline gap is untracked, so it neither adds nor deducts", () => {
  // Two hours of wall clock with only one hour of heartbeats: tracked time is one
  // hour and the gap is simply absent.
  const totals = computeWorkingTime({
    trackedSeconds: 3600,
    activeSeconds: 3600,
    afkSeconds: 0,
    confirmedIdleSeconds: 0,
    breakSeconds: 0,
  });

  assert.equal(totals.trackedSeconds, 3600);
  assert.equal(totals.netWorkingSeconds, 3600);
  assert.equal(totals.confirmedIdleSeconds, 0);
});

test("deductions can never exceed tracked time or go negative", () => {
  const totals = computeWorkingTime({
    trackedSeconds: 600,
    activeSeconds: 100,
    afkSeconds: 500,
    confirmedIdleSeconds: 900,
    breakSeconds: 900,
  });

  assert.equal(totals.netWorkingSeconds, 0);
  assert.equal(totals.passiveSeconds, 0);
  assert.equal(totals.deductedSeconds, 600);
});

test("an empty range yields zeroes rather than NaN", () => {
  const totals = computeWorkingTime({});
  assert.deepEqual(totals, {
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

test("fractional aggregation seconds are rounded", () => {
  const totals = computeWorkingTime({
    trackedSeconds: 100.6,
    activeSeconds: 60.4,
    afkSeconds: 40.2,
    confirmedIdleSeconds: 10.5,
  });

  assert.equal(totals.trackedSeconds, 101);
  assert.equal(totals.activeSeconds, 60);
  assert.equal(totals.netWorkingSeconds, 90);
});
