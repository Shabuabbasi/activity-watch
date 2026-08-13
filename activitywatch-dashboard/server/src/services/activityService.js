import { ActivityEvent } from "../models/ActivityEvent.js";
import { Category } from "../models/Category.js";
import { env } from "../config/env.js";
import { domainFromUrl } from "../utils/domain.js";
import * as intervals from "../utils/intervals.js";
import {
  buildCategoryLookup,
  categoryForApp,
  scoreFromBuckets,
} from "../utils/productivity.js";

// Build a Mongo match stage from a normalised scope + range.
// `scope` is one of { userId } | { hostname } | {} (company-wide).
export function buildMatch({ userId, hostname, from, to, eventType } = {}) {
  const match = {};
  if (userId) match.userId = toId(userId);
  if (hostname) match.hostname = hostname;
  if (eventType) match.eventType = eventType;
  if (from || to) {
    match.eventTimestamp = {};
    if (from) match.eventTimestamp.$gte = new Date(from);
    if (to) match.eventTimestamp.$lte = new Date(to);
  }
  return match;
}

function rangeBounds(match) {
  const window = match?.eventTimestamp;
  if (!window) return { from: null, to: null };
  return {
    from: window.$gte instanceof Date ? window.$gte : null,
    to: window.$lte instanceof Date ? window.$lte : null,
  };
}

function eventEndExpr() {
  return {
    $ifNull: [
      "$endTimestamp",
      {
        $add: [
          "$eventTimestamp",
          { $multiply: [{ $ifNull: ["$duration", 0] }, 1000] },
        ],
      },
    ],
  };
}

function matchWithRangeOverlap(match) {
  const { from, to } = rangeBounds(match);
  const base = { ...match };
  delete base.eventTimestamp;

  if (!from && !to) return base;

  const constraints = [];
  if (to) constraints.push({ $lte: ["$eventTimestamp", to] });
  if (from) constraints.push({ $gte: [eventEndExpr(), from] });

  return { ...base, $expr: { $and: constraints } };
}

function clippedSecondsExpr(match) {
  const { from, to } = rangeBounds(match);
  if (!from && !to) return { $ifNull: ["$duration", 0] };

  const startMs = { $toLong: "$eventTimestamp" };
  const endMs = { $toLong: eventEndExpr() };
  const clipStart = from ? { $max: [startMs, from.getTime()] } : startMs;
  const clipEnd = to ? { $min: [endMs, to.getTime()] } : endMs;

  return {
    $divide: [{ $max: [0, { $subtract: [clipEnd, clipStart] }] }, 1000],
  };
}

function toId(value) {
  // Accept either an ObjectId or its string form.
  return typeof value === "string" ? new (ActivityEvent.base.Types.ObjectId)(value) : value;
}

function eventInterval(row) {
  const start = new Date(row.eventTimestamp).getTime();
  const end = row.endTimestamp
    ? new Date(row.endTimestamp).getTime()
    : start + Number(row.duration || 0) * 1000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

// The AFK watcher's periods, as intervals and at their full extent.
//
// They are deliberately *not* clipped to the reporting range here: whether an
// inactivity period continues a stretch of real input or appeared out of nowhere (a
// machine that woke up on its own writes an AFK period covering the whole time it
// slept) can only be decided from the untruncated boundaries. Clipping happens where
// the intervals are measured.
export async function getAfkIntervals(match) {
  const rows = await ActivityEvent.find(
    {
      ...matchWithRangeOverlap(match),
      eventType: "afkstatus",
      "data.status": { $in: ["afk", "not-afk"] },
    },
    {
      eventTimestamp: 1,
      endTimestamp: 1,
      duration: 1,
      "data.status": 1,
    }
  )
    .sort({ eventTimestamp: 1 })
    .lean();

  const active = [];
  const afk = [];
  for (const row of rows) {
    const interval = eventInterval(row);
    if (!interval) continue;
    if (row.data?.status === "afk") afk.push(interval);
    else if (row.data?.status === "not-afk") active.push(interval);
  }

  return { active: intervals.union(active), afk: intervals.union(afk) };
}

// Same as getAfkIntervals, but for many employees at once: one query with
// userId $in [...] (indexed via { userId: 1, eventType: 1, eventTimestamp: -1 })
// instead of one query per employee, then grouped in JS. Used by company-wide
// attendance so it does not issue an unbounded number of queries per employee.
export async function getAfkIntervalsForUsers(userIds, { from, to } = {}) {
  const byUser = new Map();
  if (!userIds.length) return byUser;

  const base = buildMatch({ from, to });
  const rows = await ActivityEvent.find(
    {
      ...matchWithRangeOverlap(base),
      userId: { $in: userIds.map(toId) },
      eventType: "afkstatus",
      "data.status": { $in: ["afk", "not-afk"] },
    },
    {
      userId: 1,
      eventTimestamp: 1,
      endTimestamp: 1,
      duration: 1,
      "data.status": 1,
    }
  )
    .sort({ eventTimestamp: 1 })
    .lean();

  const raw = new Map();
  for (const row of rows) {
    const key = String(row.userId || "");
    if (!raw.has(key)) raw.set(key, { active: [], afk: [] });
    const interval = eventInterval(row);
    if (!interval) continue;
    if (row.data?.status === "afk") raw.get(key).afk.push(interval);
    else if (row.data?.status === "not-afk") raw.get(key).active.push(interval);
  }
  for (const [key, value] of raw) {
    byUser.set(key, { active: intervals.union(value.active), afk: intervals.union(value.afk) });
  }
  return byUser;
}

// Foreground windows and browser tabs as intervals. Inactivity on its own says nothing
// about whether a person is there; what was in front of them during it does, so these
// are what evidence-based credit (a call, a document) is intersected with.
export async function getForegroundIntervals(match) {
  const rows = await ActivityEvent.find(
    {
      ...matchWithRangeOverlap(match),
      eventType: { $in: ["currentwindow", "web.tab.current"] },
    },
    {
      eventTimestamp: 1,
      endTimestamp: 1,
      duration: 1,
      data: 1,
    }
  )
    .sort({ eventTimestamp: 1 })
    .lean();

  const windows = [];
  for (const row of rows) {
    const interval = eventInterval(row);
    if (!interval) continue;
    windows.push({
      ...interval,
      app: row.data?.app || null,
      title: row.data?.title || null,
      url: row.data?.url || null,
    });
  }
  return windows;
}

// Batched getForegroundIntervals: one query for many employees instead of one
// query per employee.
export async function getForegroundIntervalsForUsers(userIds, { from, to } = {}) {
  const byUser = new Map();
  if (!userIds.length) return byUser;

  const base = buildMatch({ from, to });
  const rows = await ActivityEvent.find(
    {
      ...matchWithRangeOverlap(base),
      userId: { $in: userIds.map(toId) },
      eventType: { $in: ["currentwindow", "web.tab.current"] },
    },
    {
      userId: 1,
      eventTimestamp: 1,
      endTimestamp: 1,
      duration: 1,
      data: 1,
    }
  )
    .sort({ eventTimestamp: 1 })
    .lean();

  for (const row of rows) {
    const interval = eventInterval(row);
    if (!interval) continue;
    const key = String(row.userId || "");
    if (!byUser.has(key)) byUser.set(key, []);
    byUser.get(key).push({
      ...interval,
      app: row.data?.app || null,
      title: row.data?.title || null,
      url: row.data?.url || null,
    });
  }
  return byUser;
}

export async function getTopApps(match, limit = 10) {
  return ActivityEvent.aggregate([
    {
      $match: {
        ...matchWithRangeOverlap(match),
        eventType: "currentwindow",
        "data.app": { $exists: true, $ne: null },
      },
    },
    {
      $group: {
        _id: "$data.app",
        seconds: { $sum: clippedSecondsExpr(match) },
        events: { $sum: 1 },
      },
    },
    { $project: { _id: 0, app: "$_id", seconds: 1, events: 1 } },
    { $sort: { seconds: -1 } },
    { $limit: limit },
  ]);
}

// Websites come from browser watcher events that carry a URL. We aggregate by
// raw URL then fold into domains in JS (domain parsing is not available in the
// aggregation pipeline). Full URLs never leave this function.
export async function getTopWebsites(match, limit = 10) {
  const rows = await ActivityEvent.aggregate([
    { $match: { ...matchWithRangeOverlap(match), "data.url": { $exists: true, $ne: null } } },
    {
      $group: {
        _id: "$data.url",
        seconds: { $sum: clippedSecondsExpr(match) },
        events: { $sum: 1 },
        title: { $last: "$data.title" },
        app: { $last: "$data.app" },
      },
    },
  ]);

  const byDomain = new Map();
  for (const row of rows) {
    const domain = domainFromUrl(row._id) || "unknown";
    const existing = byDomain.get(domain) || {
      domain,
      seconds: 0,
      events: 0,
      title: row.title,
      app: row.app || "Browser",
    };
    existing.seconds += row.seconds;
    existing.events += row.events;
    if (row.title) existing.title = row.title;
    byDomain.set(domain, existing);
  }

  return [...byDomain.values()].sort((a, b) => b.seconds - a.seconds).slice(0, limit);
}

// Hourly active-seconds buckets for the timeline chart, plus recent window segments.
export async function getTimeline(match) {
  const [buckets, segments] = await Promise.all([
    ActivityEvent.aggregate([
      {
        $match: {
          ...matchWithRangeOverlap(match),
          eventType: "afkstatus",
          "data.status": "not-afk",
        },
      },
      {
        $group: {
          // Bucketed by hour-of-day in the configured report timezone (defaults
          // to UTC, Mongo's own default, so this is a no-op unless REPORT_TIMEZONE
          // is set — see utils/time.js).
          _id: { $hour: { date: "$eventTimestamp", timezone: env.reportTimezone || "UTC" } },
          seconds: { $sum: clippedSecondsExpr(match) },
        },
      },
      { $project: { _id: 0, hour: "$_id", seconds: 1 } },
      { $sort: { hour: 1 } },
    ]),
    ActivityEvent.aggregate([
      { $match: { ...matchWithRangeOverlap(match), eventType: "currentwindow" } },
      { $sort: { eventTimestamp: -1 } },
      { $limit: 50 },
      {
        $project: {
          _id: 0,
          app: "$data.app",
          title: "$data.title",
          start: "$eventTimestamp",
          end: "$endTimestamp",
          duration: clippedSecondsExpr(match),
        },
      },
    ]),
  ]);

  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    seconds: buckets.find((b) => b.hour === hour)?.seconds || 0,
  }));
  return { hours, segments };
}

async function getCategoryLookup() {
  const overrides = await Category.find().lean();
  return buildCategoryLookup(overrides);
}

// Productivity is computed from application (window) time to avoid double-counting
// browser windows against their tabs. Returns a 0-100 score plus the breakdown.
export async function getProductivity(match) {
  const [apps, lookup] = await Promise.all([getTopApps(match, 1000), getCategoryLookup()]);
  const buckets = { productive: 0, neutral: 0, distracting: 0 };
  for (const app of apps) {
    buckets[categoryForApp(lookup, app.app)] += app.seconds;
  }
  return { score: scoreFromBuckets(buckets), breakdown: buckets };
}

// Per-app seconds for many employees in one aggregation (grouped by userId+app)
// instead of one getTopApps aggregate per employee.
async function getAppSecondsByUser(userIds, { from, to } = {}) {
  const byUser = new Map();
  if (!userIds.length) return byUser;

  const base = buildMatch({ from, to });
  const rows = await ActivityEvent.aggregate([
    {
      $match: {
        ...matchWithRangeOverlap(base),
        userId: { $in: userIds.map(toId) },
        eventType: "currentwindow",
        "data.app": { $exists: true, $ne: null },
      },
    },
    {
      $group: {
        _id: { userId: "$userId", app: "$data.app" },
        seconds: { $sum: clippedSecondsExpr(base) },
      },
    },
  ]);

  for (const row of rows) {
    const key = String(row._id.userId || "");
    if (!byUser.has(key)) byUser.set(key, []);
    byUser.get(key).push({ app: row._id.app, seconds: row.seconds });
  }
  return byUser;
}

// Batched getProductivity: same score/breakdown math, computed for many
// employees from one aggregation + one category lookup instead of 2N queries
// (company reports previously ran getProductivity, and therefore getTopApps +
// Category.find(), once per employee).
export async function getProductivityForUsers(userIds, { from, to } = {}) {
  const result = new Map();
  if (!userIds.length) return result;

  const [appsByUser, lookup] = await Promise.all([
    getAppSecondsByUser(userIds, { from, to }),
    getCategoryLookup(),
  ]);

  for (const userId of userIds) {
    const key = String(userId);
    const apps = appsByUser.get(key) || [];
    const buckets = { productive: 0, neutral: 0, distracting: 0 };
    for (const app of apps) {
      buckets[categoryForApp(lookup, app.app)] += app.seconds;
    }
    result.set(key, { score: scoreFromBuckets(buckets), breakdown: buckets });
  }
  return result;
}

export async function getTotals(match) {
  const rows = await ActivityEvent.aggregate([
    { $match: matchWithRangeOverlap(match) },
    { $group: { _id: null, events: { $sum: 1 }, totalDuration: { $sum: clippedSecondsExpr(match) } } },
  ]);
  return { events: rows[0]?.events || 0, totalDuration: rows[0]?.totalDuration || 0 };
}

export async function getRecentEvents(match, limit = 50) {
  return ActivityEvent.find(match).sort({ eventTimestamp: -1 }).limit(limit).lean();
}
