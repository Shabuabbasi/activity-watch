import test from "node:test";
import assert from "node:assert/strict";
import * as intervals from "../src/utils/intervals.js";

const at = (minute) => minute * 60_000;
const span = (from, to) => ({ start: at(from), end: at(to) });

test("union merges overlapping and touching intervals and drops empty ones", () => {
  assert.deepEqual(
    intervals.union([span(10, 20), span(15, 25), span(25, 30), span(40, 40), span(50, 45)]),
    [span(10, 30)]
  );
});

test("union tolerates unsorted input", () => {
  assert.deepEqual(intervals.union([span(30, 40), span(0, 10)]), [span(0, 10), span(30, 40)]);
});

test("intersect keeps only the shared time", () => {
  assert.deepEqual(
    intervals.intersect([span(0, 60)], [span(10, 20), span(30, 90)]),
    [span(10, 20), span(30, 60)]
  );
});

test("intersect of disjoint sets is empty", () => {
  assert.deepEqual(intervals.intersect([span(0, 10)], [span(10, 20)]), []);
});

test("subtract removes holes and splits intervals", () => {
  assert.deepEqual(
    intervals.subtract([span(0, 60)], [span(10, 20), span(50, 80)]),
    [span(0, 10), span(20, 50)]
  );
});

test("subtracting a superset leaves nothing", () => {
  assert.deepEqual(intervals.subtract([span(10, 20)], [span(0, 30)]), []);
});

test("clip restricts to the reporting range", () => {
  const clipped = intervals.clip(
    [span(0, 30), span(40, 120)],
    new Date(at(20)),
    new Date(at(60))
  );
  assert.deepEqual(clipped, [span(20, 30), span(40, 60)]);
});

test("clip works with an open-ended range", () => {
  assert.deepEqual(intervals.clip([span(0, 30)], null, null), [span(0, 30)]);
});

test("totalSeconds counts overlapping time once", () => {
  assert.equal(intervals.totalSeconds([span(0, 10), span(5, 20)]), 20 * 60);
});

test("takeSeconds returns the earliest slice of the budget", () => {
  assert.deepEqual(intervals.takeSeconds([span(0, 10), span(20, 40)], 15 * 60), [
    span(0, 10),
    span(20, 25),
  ]);
});

test("takeSeconds with no budget returns nothing", () => {
  assert.deepEqual(intervals.takeSeconds([span(0, 10)], 0), []);
});
