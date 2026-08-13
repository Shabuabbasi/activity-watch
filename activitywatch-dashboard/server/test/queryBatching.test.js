import assert from "node:assert/strict";
import test from "node:test";
import { ActivityEvent } from "../src/models/ActivityEvent.js";
import { Category } from "../src/models/Category.js";
import {
  getAfkIntervals,
  getAfkIntervalsForUsers,
  getForegroundIntervals,
  getForegroundIntervalsForUsers,
  getProductivity,
  getProductivityForUsers,
  buildMatch,
} from "../src/services/activityService.js";
import { getWorkCredit, getWorkCreditForUsers } from "../src/services/workTimeService.js";

// These tests prove the batched (one query for many employees) functions added
// to fix the company-wide N+1 query pattern return output identical to the
// original per-employee functions they replace — without needing a live
// MongoDB, by stubbing the Mongoose model's find()/aggregate() with canned
// per-user rows and asserting the grouped-by-user output matches what calling
// the original per-user function once per employee, on their own rows, would
// have produced.

function fakeFindResult(rows) {
  return { sort: () => ({ lean: async () => rows }) };
}

function withMockedFind(rows, fn) {
  const original = ActivityEvent.find;
  ActivityEvent.find = () => fakeFindResult(rows);
  return Promise.resolve(fn()).finally(() => {
    ActivityEvent.find = original;
  });
}

function withMockedAggregate(rows, fn) {
  const original = ActivityEvent.aggregate;
  ActivityEvent.aggregate = () => Promise.resolve(rows);
  return Promise.resolve(fn()).finally(() => {
    ActivityEvent.aggregate = original;
  });
}

const userA = "111111111111111111111111";
const userB = "222222222222222222222222";

function afkRow(userId, status, startIso, seconds) {
  return {
    userId,
    eventTimestamp: new Date(startIso),
    duration: seconds,
    data: { status },
  };
}

function windowRow(userId, startIso, seconds, app, title) {
  return {
    userId,
    eventTimestamp: new Date(startIso),
    duration: seconds,
    data: { app, title },
  };
}

test("getAfkIntervalsForUsers groups rows per user identically to calling getAfkIntervals per user", async () => {
  const rows = [
    afkRow(userA, "not-afk", "2026-01-01T09:00:00Z", 600),
    afkRow(userA, "afk", "2026-01-01T09:10:00Z", 300),
    afkRow(userB, "not-afk", "2026-01-01T10:00:00Z", 900),
  ];

  const batched = await withMockedFind(rows, () =>
    getAfkIntervalsForUsers([userA, userB], { from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" })
  );

  const expectedA = await withMockedFind(
    rows.filter((r) => r.userId === userA),
    () => getAfkIntervals(buildMatch({ userId: userA, from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" }))
  );
  const expectedB = await withMockedFind(
    rows.filter((r) => r.userId === userB),
    () => getAfkIntervals(buildMatch({ userId: userB, from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" }))
  );

  assert.deepEqual(batched.get(userA), expectedA);
  assert.deepEqual(batched.get(userB), expectedB);
});

test("getAfkIntervalsForUsers returns an empty active/afk shape for a user with no rows", async () => {
  const rows = [afkRow(userA, "not-afk", "2026-01-01T09:00:00Z", 600)];
  const batched = await withMockedFind(rows, () => getAfkIntervalsForUsers([userA, userB], {}));
  // userB has no matching rows at all, so it is legitimately absent from the map;
  // callers (getWorkCreditForUsers) must default it the same way getAfkIntervals
  // would (empty active/afk), which is asserted in the getWorkCreditForUsers test below.
  assert.equal(batched.has(userB), false);
  assert.ok(batched.get(userA).active.length >= 1);
});

test("getForegroundIntervalsForUsers groups rows per user identically to getForegroundIntervals per user", async () => {
  const rows = [
    windowRow(userA, "2026-01-01T09:00:00Z", 300, "Code", "index.js"),
    windowRow(userA, "2026-01-01T09:05:00Z", 120, "Slack", "general"),
    windowRow(userB, "2026-01-01T09:00:00Z", 600, "Terminal", "zsh"),
  ];

  const batched = await withMockedFind(rows, () =>
    getForegroundIntervalsForUsers([userA, userB], { from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" })
  );

  const expectedA = await withMockedFind(
    rows.filter((r) => r.userId === userA),
    () => getForegroundIntervals(buildMatch({ userId: userA, from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" }))
  );

  assert.deepEqual(batched.get(userA), expectedA);
  assert.equal(batched.get(userB).length, 1);
});

test("getWorkCreditForUsers matches getWorkCredit run per user on the same underlying rows", async () => {
  const afkRows = [
    afkRow(userA, "not-afk", "2026-01-01T09:00:00Z", 600),
    afkRow(userA, "afk", "2026-01-01T09:10:00Z", 1800), // unexplained AFK — should earn no credit
    afkRow(userB, "not-afk", "2026-01-01T09:00:00Z", 3600),
  ];
  const windowRows = [
    windowRow(userA, "2026-01-01T09:00:00Z", 600, "Code", "index.js"),
    windowRow(userB, "2026-01-01T09:00:00Z", 3600, "Zoom", "Standup"),
  ];
  const config = { idleTimeoutSeconds: 120, passiveWorkMaxSeconds: 600 };

  // Batched: one mocked find() call returns whichever rows match the call's
  // position; since getWorkCreditForUsers issues the AFK query then the
  // foreground query, a single find stub keyed by an internal counter mimics both.
  const originalFind = ActivityEvent.find;
  let call = 0;
  ActivityEvent.find = () => fakeFindResult(call++ === 0 ? afkRows : windowRows);
  let batched;
  try {
    batched = await getWorkCreditForUsers([userA, userB], {}, config);
  } finally {
    ActivityEvent.find = originalFind;
  }

  // getWorkCredit issues its AFK and foreground queries together via
  // Promise.all, so a call-order-based stub (like the one above) sequences
  // them correctly for a single user too.
  const singleA = await (async () => {
    let c = 0;
    const orig = ActivityEvent.find;
    ActivityEvent.find = () =>
      fakeFindResult(c++ === 0 ? afkRows.filter((r) => r.userId === userA) : windowRows.filter((r) => r.userId === userA));
    try {
      return await getWorkCredit(buildMatch({ userId: userA }), config);
    } finally {
      ActivityEvent.find = orig;
    }
  })();

  const singleB = await (async () => {
    let c = 0;
    const orig = ActivityEvent.find;
    ActivityEvent.find = () =>
      fakeFindResult(c++ === 0 ? afkRows.filter((r) => r.userId === userB) : windowRows.filter((r) => r.userId === userB));
    try {
      return await getWorkCredit(buildMatch({ userId: userB }), config);
    } finally {
      ActivityEvent.find = orig;
    }
  })();

  assert.deepEqual(batched.get(userA), singleA);
  assert.deepEqual(batched.get(userB), singleB);
  // Sanity: the unexplained 30-minute AFK gap for user A earned no credit.
  assert.equal(batched.get(userA).credited.length, 1);
});

test("getWorkCreditForUsers defaults a user with zero events to the same empty credit getWorkCredit would return", async () => {
  const config = { idleTimeoutSeconds: 120, passiveWorkMaxSeconds: 600 };
  const batched = await withMockedFind([], () => getWorkCreditForUsers([userA], {}, config));
  const single = await withMockedFind([], () => getWorkCredit(buildMatch({ userId: userA }), config));
  assert.deepEqual(batched.get(userA), single);
});

test("getProductivityForUsers matches getProductivity run per user on the same app-seconds", async () => {
  const categoryOverrides = [];
  const aggregateRows = [
    { _id: { userId: userA, app: "Code" }, seconds: 600 },
    { _id: { userId: userA, app: "YouTube" }, seconds: 200 },
    { _id: { userId: userB, app: "Terminal" }, seconds: 900 },
  ];
  const originalCategoryFind = Category.find;
  Category.find = () => ({ lean: async () => categoryOverrides });

  let batched;
  try {
    batched = await withMockedAggregate(aggregateRows, () => getProductivityForUsers([userA, userB], {}));
  } finally {
    Category.find = originalCategoryFind;
  }

  Category.find = () => ({ lean: async () => categoryOverrides });
  let expectedA;
  try {
    // getTopApps' pipeline projects _id -> app; since aggregate() is mocked to
    // return the final rows directly, feed it the post-$project shape.
    expectedA = await withMockedAggregate(
      aggregateRows
        .filter((r) => r._id.userId === userA)
        .map((r) => ({ app: r._id.app, seconds: r.seconds, events: 1 })),
      () => getProductivity(buildMatch({ userId: userA }))
    );
  } finally {
    Category.find = originalCategoryFind;
  }

  assert.deepEqual(batched.get(userA), expectedA);
  assert.equal(batched.get(userB).score, 100); // Terminal is "productive" by default
});
