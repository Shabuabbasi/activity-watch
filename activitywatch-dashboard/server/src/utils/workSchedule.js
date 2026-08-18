// Per-employee work hours as wall-clock HH:mm in the company report timezone.
// Unset start/end means there is no schedule: tracking is 24 hours, as before.
import { env } from "../config/env.js";
import { zonedStartOfDay } from "./time.js";

export const HHMM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

export function scheduleTimeZone(timeZone) {
  return timeZone || env.reportTimezone || "UTC";
}

export function parseHhMm(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(HHMM_PATTERN);
  if (!match) return null;
  return { hours: Number(match[1]), minutes: Number(match[2]) };
}

export function minutesOfDay(parsed) {
  return parsed.hours * 60 + parsed.minutes;
}

// Returns a normalised { workStartTime, workEndTime } or null when both are empty.
// Throws a plain Error with a user-facing message when the pair is invalid.
export function normalizeWorkSchedule(startTime, endTime) {
  const startRaw = typeof startTime === "string" ? startTime.trim() : startTime;
  const endRaw = typeof endTime === "string" ? endTime.trim() : endTime;
  const startEmpty = startRaw == null || startRaw === "";
  const endEmpty = endRaw == null || endRaw === "";

  if (startEmpty && endEmpty) return null;
  if (startEmpty || endEmpty) {
    throw new Error("Work start and end times must both be set, or both left empty");
  }

  const start = parseHhMm(startRaw);
  const end = parseHhMm(endRaw);
  if (!start || !end) {
    throw new Error("Work times must be HH:mm");
  }
  if (minutesOfDay(start) >= minutesOfDay(end)) {
    throw new Error("Work end time must be after work start time");
  }

  const pad = (n) => String(n).padStart(2, "0");
  return {
    workStartTime: `${pad(start.hours)}:${pad(start.minutes)}`,
    workEndTime: `${pad(end.hours)}:${pad(end.minutes)}`,
  };
}

export function scheduleFromUser(user, timeZone) {
  if (!user?.workStartTime || !user?.workEndTime) return null;
  return {
    workStartTime: user.workStartTime,
    workEndTime: user.workEndTime,
    timeZone: scheduleTimeZone(timeZone),
  };
}

export function workBoundsOnDay(instant, schedule) {
  const start = parseHhMm(schedule.workStartTime);
  const end = parseHhMm(schedule.workEndTime);
  if (!start || !end) return null;
  const zone = scheduleTimeZone(schedule.timeZone);
  const dayStart = zonedStartOfDay(instant, zone);
  return {
    start: new Date(dayStart.getTime() + minutesOfDay(start) * 60_000),
    end: new Date(dayStart.getTime() + minutesOfDay(end) * 60_000),
  };
}

// Inclusive of workStart, exclusive of workEnd. No schedule => always in hours.
export function isWithinWorkHours(now, schedule) {
  if (!schedule?.workStartTime || !schedule?.workEndTime) return true;
  const bounds = workBoundsOnDay(now, schedule);
  if (!bounds) return true;
  const t = now.getTime();
  return t >= bounds.start.getTime() && t < bounds.end.getTime();
}

// Instant at which a schedule-driven leave should be recorded: workEnd when the
// clock is at or past it, otherwise `now` (before work start).
export function scheduleLeaveAt(now, schedule) {
  if (!schedule?.workStartTime || !schedule?.workEndTime) return now;
  const bounds = workBoundsOnDay(now, schedule);
  if (!bounds) return now;
  if (now.getTime() >= bounds.end.getTime()) return bounds.end;
  return now;
}

export function workWindowsInRange({ from, to, workStartTime, workEndTime, timeZone }) {
  if (!workStartTime || !workEndTime) return [];
  const zone = scheduleTimeZone(timeZone);
  const startMs = from ? new Date(from).getTime() : 0;
  const endMs = to ? new Date(to).getTime() : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return [];

  const windows = [];
  let cursor = zonedStartOfDay(new Date(startMs), zone);
  const lastStart = zonedStartOfDay(new Date(endMs), zone);

  while (cursor.getTime() <= lastStart.getTime()) {
    const bounds = workBoundsOnDay(cursor, { workStartTime, workEndTime, timeZone: zone });
    if (bounds) windows.push({ start: bounds.start.getTime(), end: bounds.end.getTime() });
    const next = zonedStartOfDay(new Date(cursor.getTime() + 36 * 60 * 60 * 1000), zone);
    if (next.getTime() <= cursor.getTime()) break;
    cursor = next;
  }
  return windows;
}
