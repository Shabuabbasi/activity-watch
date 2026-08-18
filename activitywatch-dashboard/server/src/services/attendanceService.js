import { buildMatch } from "./activityService.js";
import { getWorkCredit, getWorkCreditForUsers } from "./workTimeService.js";
import { resolveConfig, resolveConfigForUser } from "./configService.js";
import * as intervals from "../utils/intervals.js";
import * as idleSessionRepository from "../repositories/idleSessionRepository.js";
import * as breakSessionRepository from "../repositories/breakSessionRepository.js";
import { User } from "../models/User.js";
import { workWindowsInRange, scheduleTimeZone } from "../utils/workSchedule.js";

// Working time = credited time - confirmed idle - breaks.
//
//   credited              input, plus the inactivity that earned credit (see
//                         workTimeService: grace after input, meetings, bounded reading)
//   trackedSeconds        credited time together with the idle and break time inside it
//   confirmedIdleSeconds  CONFIRMED_IDLE sessions, clipped to the range
//   breakSeconds          intentional breaks, clipped to the range
//   netWorkingSeconds     credited time with idle and breaks removed
//
// Offline gaps carry no events, so they are never credited and never deducted — they are
// simply untracked. Inactivity that nothing explains is treated the same way: it is left
// out of tracked time instead of being credited and then hopefully deducted later.
//
// The subtraction is done on intervals, which is what keeps the figures coherent: a
// confirmed idle session that overlaps time which was never credited cannot push net
// working time below the work that actually happened.
export function clipCreditToWindows(credit = {}, windows = []) {
  const src = {
    active: credit.active || [],
    afk: credit.afk || [],
    passive: credit.passive || [],
    meetings: credit.meetings || [],
    credited: credit.credited || [],
  };
  if (!windows.length) return src;
  return {
    active: intervals.intersect(src.active, windows),
    afk: intervals.intersect(src.afk, windows),
    passive: intervals.intersect(src.passive, windows),
    meetings: intervals.intersect(src.meetings, windows),
    credited: intervals.intersect(src.credited, windows),
  };
}

function clipIntervalsToWindows(list, windows) {
  if (!windows.length) return list;
  return intervals.intersect(list, windows);
}

function windowsForUser(user, from, to) {
  if (!user?.workStartTime || !user?.workEndTime) return [];
  return workWindowsInRange({
    from,
    to,
    workStartTime: user.workStartTime,
    workEndTime: user.workEndTime,
    timeZone: scheduleTimeZone(),
  });
}

export function computeAttendance({ credit, idle = [], breaks = [], from = null, to = null }) {
  const inRange = (list) => intervals.clip(list, from, to);

  const active = inRange(credit.active);
  const afk = inRange(credit.afk);
  const credited = inRange(credit.credited);
  const confirmedIdle = inRange(idle);
  const onBreak = inRange(breaks);

  const deductions = intervals.union([...confirmedIdle, ...onBreak]);
  // Idle and break periods are online time by construction (the machine was reporting
  // when they opened, and they are closed at the last heartbeat when it stops), so they
  // belong to tracked time even where they were not credited as work.
  const tracked = intervals.union([...credited, ...deductions]);

  return {
    trackedSeconds: round(intervals.totalSeconds(tracked)),
    activeSeconds: round(intervals.totalSeconds(active)),
    afkSeconds: round(intervals.totalSeconds(afk)),
    confirmedIdleSeconds: round(intervals.totalSeconds(confirmedIdle)),
    breakSeconds: round(intervals.totalSeconds(onBreak)),
    passiveSeconds: round(
      intervals.totalSeconds(intervals.subtract(inRange(credit.passive), deductions))
    ),
    meetingSeconds: round(
      intervals.totalSeconds(intervals.subtract(inRange(credit.meetings), deductions))
    ),
    netWorkingSeconds: round(intervals.totalSeconds(intervals.subtract(credited, deductions))),
    deductedSeconds: round(intervals.totalSeconds(deductions)),
  };
}

function round(seconds) {
  return Math.round(Math.max(0, seconds));
}

// Open sessions are measured up to `now` so in-progress idle and break time shows up in
// today's figures.
function sessionIntervals(sessions, now) {
  return sessions.map((session) => ({
    start: new Date(session.startTime).getTime(),
    end: new Date(session.endTime || now).getTime(),
  }));
}

function groupByUser(sessions) {
  const byUser = new Map();
  for (const session of sessions) {
    const key = String(session.userId || "");
    byUser.set(key, [...(byUser.get(key) || []), session]);
  }
  return byUser;
}

// Attendance for one employee over a range.
export async function getAttendance({ userId, from, to, now = new Date() }) {
  const match = buildMatch({ userId, from, to });
  const config = await resolveConfigForUser(userId);

  const [credit, idleSessions, breakSessions, user] = await Promise.all([
    getWorkCredit(match, config),
    idleSessionRepository.findOverlapping({ userIds: [userId], from, to }),
    breakSessionRepository.findOverlapping({ userIds: [userId], from, to }),
    User.findById(userId).select("workStartTime workEndTime").lean(),
  ]);

  const windows = windowsForUser(user, from, to);
  const totals = computeAttendance({
    credit: clipCreditToWindows(credit, windows),
    idle: clipIntervalsToWindows(sessionIntervals(idleSessions, now), windows),
    breaks: clipIntervalsToWindows(sessionIntervals(breakSessions, now), windows),
    from,
    to,
  });

  return {
    ...totals,
    idleSessionCount: idleSessions.length,
    breakSessionCount: breakSessions.length,
  };
}

// Attendance for many employees, for admin views and company reports.
//
// Previously this ran getWorkCredit (two ActivityEvent queries) once per
// employee inside the map below — an N+1 query pattern that scaled linearly
// with headcount on every company dashboard/report load. getWorkCreditForUsers
// now runs those two queries once for the whole batch (grouped by userId via
// the existing { userId: 1, eventType: 1, eventTimestamp: -1 } index), so this
// function issues a fixed number of queries regardless of employee count.
// computeAttendance's math is untouched — same inputs, same policy, just
// fetched together instead of one employee at a time.
export async function getAttendanceForUsers({ userIds, from, to, now = new Date() }) {
  if (!userIds.length) return new Map();

  const config = await resolveConfig(null);
  const [creditByUser, idleSessions, breakSessions, users] = await Promise.all([
    getWorkCreditForUsers(userIds, { from, to }, config),
    idleSessionRepository.findOverlapping({ userIds, from, to }),
    breakSessionRepository.findOverlapping({ userIds, from, to }),
    User.find({ _id: { $in: userIds } }).select("workStartTime workEndTime").lean(),
  ]);

  const usersById = new Map(users.map((user) => [String(user._id), user]));
  const idleByUser = groupByUser(idleSessions);
  const breakByUser = groupByUser(breakSessions);

  const entries = userIds.map((userId) => {
    const key = String(userId);
    const credit = creditByUser.get(key);
    const idle = idleByUser.get(key) || [];
    const breaks = breakByUser.get(key) || [];
    const windows = windowsForUser(usersById.get(key), from, to);

    const totals = computeAttendance({
      credit: clipCreditToWindows(credit || {}, windows),
      idle: clipIntervalsToWindows(sessionIntervals(idle, now), windows),
      breaks: clipIntervalsToWindows(sessionIntervals(breaks, now), windows),
      from,
      to,
    });

    return [key, { ...totals, idleSessionCount: idle.length, breakSessionCount: breaks.length }];
  });

  return new Map(entries);
}

const SUMMABLE_FIELDS = [
  "trackedSeconds",
  "activeSeconds",
  "afkSeconds",
  "confirmedIdleSeconds",
  "breakSeconds",
  "passiveSeconds",
  "meetingSeconds",
  "netWorkingSeconds",
  "deductedSeconds",
  "idleSessionCount",
  "breakSessionCount",
];

// Company totals are the sum of the employees', never a union of everyone's events:
// two people working the same hour are two worked hours.
export function sumAttendance(totals) {
  const summed = Object.fromEntries(SUMMABLE_FIELDS.map((field) => [field, 0]));
  for (const entry of totals) {
    for (const field of SUMMABLE_FIELDS) summed[field] += entry?.[field] || 0;
  }
  return summed;
}
