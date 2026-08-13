// Helpers for building the date ranges used across dashboards and reports.
//
// By default "day/week/month" boundaries are computed in the API server's own
// local timezone (whatever the Node process's TZ happens to be), which is
// misleading for a distributed team: two admins in different offices see
// different "today"s. REPORT_TIMEZONE (an IANA zone name, e.g. "Europe/London")
// makes this explicit and company-wide instead of an accident of server
// deployment. Unset, behavior is byte-for-byte identical to before.
import { env } from "../config/env.js";

export function startOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

// Minutes to add to a UTC timestamp to get local wall-clock time in `timeZone`,
// evaluated at `instant` so DST is handled correctly for that specific date.
function zonedOffsetMinutes(instant, timeZone) {
  const parts = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  const hour = parts.hour === "24" ? 0 : Number(parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second)
  );
  return Math.round((asUtc - instant.getTime()) / 60000);
}

// Midnight (00:00:00.000) of `instant`'s calendar day as observed in `timeZone`,
// returned as the equivalent absolute UTC Date.
export function zonedStartOfDay(instant, timeZone) {
  const parts = {};
  for (const part of new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  const utcGuess = new Date(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))
  );
  const offset = zonedOffsetMinutes(utcGuess, timeZone);
  return new Date(utcGuess.getTime() - offset * 60000);
}

export function zonedEndOfDay(instant, timeZone) {
  return new Date(zonedStartOfDay(instant, timeZone).getTime() + 24 * 60 * 60 * 1000 - 1);
}

function dayStart(date) {
  return env.reportTimezone ? zonedStartOfDay(date, env.reportTimezone) : startOfDay(date);
}

function dayEnd(date) {
  return env.reportTimezone ? zonedEndOfDay(date, env.reportTimezone) : endOfDay(date);
}

// Resolve a named period ("day" | "week" | "month") or explicit from/to strings
// into a concrete [from, to] range.
export function resolveRange({ period, from, to } = {}) {
  if (from || to) {
    return {
      from: from ? new Date(from) : new Date(0),
      to: to ? new Date(to) : dayEnd(new Date()),
    };
  }

  const now = new Date();
  switch (period) {
    case "week": {
      const start = dayStart(now);
      start.setDate(start.getDate() - 6);
      return { from: start, to: dayEnd(now) };
    }
    case "month": {
      const start = dayStart(now);
      start.setDate(start.getDate() - 29);
      return { from: start, to: dayEnd(now) };
    }
    case "day":
    default:
      return { from: dayStart(now), to: dayEnd(now) };
  }
}

export function formatDuration(seconds = 0) {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${total}s`;
}
