import { ActivityEvent } from "../models/ActivityEvent.js";
import { Category } from "../models/Category.js";
import { domainFromUrl } from "../utils/domain.js";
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

export async function getActiveIdleSeconds(match) {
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
      data: 1,
    }
  )
    .sort({ eventTimestamp: 1 })
    .lean();

  const { from, to } = rangeBounds(match);
  const byStatus = new Map();

  for (const row of rows) {
    const status = row?.data?.status;
    if (status !== "afk" && status !== "not-afk") continue;
    const startMs = new Date(row.eventTimestamp).getTime();
    const endMsRaw = row.endTimestamp
      ? new Date(row.endTimestamp).getTime()
      : startMs + Number(row.duration || 0) * 1000;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMsRaw)) continue;

    const clippedStart = from ? Math.max(startMs, from.getTime()) : startMs;
    const clippedEnd = to ? Math.min(endMsRaw, to.getTime()) : endMsRaw;
    if (clippedEnd <= clippedStart) continue;

    const intervals = byStatus.get(status) || [];
    intervals.push([clippedStart, clippedEnd]);
    byStatus.set(status, intervals);
  }

  function unionSeconds(intervals) {
    if (!intervals || !intervals.length) return 0;
    intervals.sort((a, b) => a[0] - b[0]);
    let totalMs = 0;
    let [curStart, curEnd] = intervals[0];
    for (let i = 1; i < intervals.length; i += 1) {
      const [start, end] = intervals[i];
      if (start <= curEnd) {
        curEnd = Math.max(curEnd, end);
      } else {
        totalMs += curEnd - curStart;
        curStart = start;
        curEnd = end;
      }
    }
    totalMs += curEnd - curStart;
    return totalMs / 1000;
  }

  const active = unionSeconds(byStatus.get("not-afk"));
  const idle = unionSeconds(byStatus.get("afk"));
  return { activeSeconds: active, idleSeconds: idle, workingSeconds: active + idle };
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
          _id: { $hour: { date: "$eventTimestamp" } },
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
