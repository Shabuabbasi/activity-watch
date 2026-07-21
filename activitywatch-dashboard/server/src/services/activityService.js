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

function toId(value) {
  // Accept either an ObjectId or its string form.
  return typeof value === "string" ? new (ActivityEvent.base.Types.ObjectId)(value) : value;
}

export async function getActiveIdleSeconds(match) {
  const rows = await ActivityEvent.aggregate([
    { $match: { ...match, "data.status": { $exists: true } } },
    { $group: { _id: "$data.status", seconds: { $sum: "$duration" } } },
  ]);
  const active = rows.find((r) => r._id === "not-afk")?.seconds || 0;
  const idle = rows.find((r) => r._id === "afk")?.seconds || 0;
  return { activeSeconds: active, idleSeconds: idle, workingSeconds: active + idle };
}

export async function getTopApps(match, limit = 10) {
  return ActivityEvent.aggregate([
    { $match: { ...match, eventType: "currentwindow", "data.app": { $exists: true, $ne: null } } },
    { $group: { _id: "$data.app", seconds: { $sum: "$duration" }, events: { $sum: 1 } } },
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
    { $match: { ...match, "data.url": { $exists: true, $ne: null } } },
    {
      $group: {
        _id: "$data.url",
        seconds: { $sum: "$duration" },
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
      { $match: { ...match, eventType: "afkstatus", "data.status": "not-afk" } },
      {
        $group: {
          _id: { $hour: { date: "$eventTimestamp" } },
          seconds: { $sum: "$duration" },
        },
      },
      { $project: { _id: 0, hour: "$_id", seconds: 1 } },
      { $sort: { hour: 1 } },
    ]),
    ActivityEvent.aggregate([
      { $match: { ...match, eventType: "currentwindow" } },
      { $sort: { eventTimestamp: -1 } },
      { $limit: 50 },
      {
        $project: {
          _id: 0,
          app: "$data.app",
          title: "$data.title",
          start: "$eventTimestamp",
          end: "$endTimestamp",
          duration: "$duration",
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
    { $match: match },
    { $group: { _id: null, events: { $sum: 1 }, totalDuration: { $sum: "$duration" } } },
  ]);
  return { events: rows[0]?.events || 0, totalDuration: rows[0]?.totalDuration || 0 };
}

export async function getRecentEvents(match, limit = 50) {
  return ActivityEvent.find(match).sort({ eventTimestamp: -1 }).limit(limit).lean();
}
