import { buildMatch, getActiveIdleSeconds, getTopApps } from "./activityService.js";
import { isMeeting } from "./meetingDetectionService.js";
import { resolveConfig, resolveConfigForUser } from "./configService.js";
import * as idleSessionRepository from "../repositories/idleSessionRepository.js";
import * as breakSessionRepository from "../repositories/breakSessionRepository.js";

// Working time = tracked time - confirmed idle - break time.
//
//   trackedSeconds        wall time the watchers observed (active + AFK)
//   confirmedIdleSeconds  only CONFIRMED_IDLE sessions, clipped to the range
//   breakSeconds          intentional breaks, clipped to the range
//   passiveSeconds        AFK time that was *kept* as work (reading, reviewing, calls)
//
// Offline gaps never appear in trackedSeconds because no events exist for them, so
// they are neither added as work nor deducted as idle — they are simply untracked.
export function computeWorkingTime({
  trackedSeconds = 0,
  activeSeconds = 0,
  afkSeconds = 0,
  confirmedIdleSeconds = 0,
  breakSeconds = 0,
  meetingSeconds = 0,
}) {
  const tracked = Math.max(0, trackedSeconds);
  const deductible = Math.max(0, confirmedIdleSeconds) + Math.max(0, breakSeconds);
  // Deductions can only ever consume tracked time.
  const deducted = Math.min(deductible, tracked);

  return {
    trackedSeconds: Math.round(tracked),
    activeSeconds: Math.round(Math.max(0, activeSeconds)),
    afkSeconds: Math.round(Math.max(0, afkSeconds)),
    confirmedIdleSeconds: Math.round(Math.max(0, confirmedIdleSeconds)),
    breakSeconds: Math.round(Math.max(0, breakSeconds)),
    // Inactivity that survived the deductions is passive work, not idleness.
    passiveSeconds: Math.round(Math.max(0, afkSeconds - deducted)),
    meetingSeconds: Math.round(Math.max(0, meetingSeconds)),
    netWorkingSeconds: Math.round(Math.max(0, tracked - deducted)),
    deductedSeconds: Math.round(deducted),
  };
}

function sumRows(rows) {
  return rows.reduce((total, row) => total + (row.seconds || 0), 0);
}

function indexRowsByUser(rows) {
  const byUser = new Map();
  for (const row of rows) {
    byUser.set(String(row._id || ""), { seconds: row.seconds || 0, sessions: row.sessions || 0 });
  }
  return byUser;
}

// Meeting time is derived from foreground application time so a call counts as work
// even when nobody touches the keyboard for an hour.
export async function getMeetingSeconds(match, config) {
  const apps = await getTopApps(match, 500);
  let seconds = 0;
  for (const app of apps) {
    if (isMeeting({ app: app.app }, config)) seconds += app.seconds;
  }
  return seconds;
}

// Attendance for one employee over a range.
export async function getAttendance({ userId, from, to, now = new Date() }) {
  const match = buildMatch({ userId, from, to });
  const config = await resolveConfigForUser(userId);

  const [activeIdle, idleRows, breakRows, meetingSeconds] = await Promise.all([
    getActiveIdleSeconds(match),
    idleSessionRepository.sumClippedSeconds({ userIds: [userId], from, to, now }),
    breakSessionRepository.sumClippedSeconds({ userIds: [userId], from, to, now }),
    getMeetingSeconds(match, config),
  ]);

  const totals = computeWorkingTime({
    trackedSeconds: activeIdle.workingSeconds,
    activeSeconds: activeIdle.activeSeconds,
    afkSeconds: activeIdle.idleSeconds,
    confirmedIdleSeconds: sumRows(idleRows),
    breakSeconds: sumRows(breakRows),
    meetingSeconds,
  });

  return {
    ...totals,
    idleSessionCount: idleRows.reduce((total, row) => total + (row.sessions || 0), 0),
    breakSessionCount: breakRows.reduce((total, row) => total + (row.sessions || 0), 0),
  };
}

// Attendance for many employees in a fixed number of queries, for admin views and
// company reports.
export async function getAttendanceForUsers({ userIds, from, to, now = new Date() }) {
  if (!userIds.length) return new Map();

  const config = await resolveConfig(null);
  const [idleRows, breakRows] = await Promise.all([
    idleSessionRepository.sumClippedSeconds({ userIds, from, to, now }),
    breakSessionRepository.sumClippedSeconds({ userIds, from, to, now }),
  ]);

  const idleByUser = indexRowsByUser(idleRows);
  const breakByUser = indexRowsByUser(breakRows);

  const entries = await Promise.all(
    userIds.map(async (userId) => {
      const key = String(userId);
      const match = buildMatch({ userId, from, to });
      const [activeIdle, meetingSeconds] = await Promise.all([
        getActiveIdleSeconds(match),
        getMeetingSeconds(match, config),
      ]);

      const totals = computeWorkingTime({
        trackedSeconds: activeIdle.workingSeconds,
        activeSeconds: activeIdle.activeSeconds,
        afkSeconds: activeIdle.idleSeconds,
        confirmedIdleSeconds: idleByUser.get(key)?.seconds || 0,
        breakSeconds: breakByUser.get(key)?.seconds || 0,
        meetingSeconds,
      });

      return [
        key,
        {
          ...totals,
          idleSessionCount: idleByUser.get(key)?.sessions || 0,
          breakSessionCount: breakByUser.get(key)?.sessions || 0,
        },
      ];
    })
  );

  return new Map(entries);
}

// Company-wide attendance totals (no per-user breakdown needed).
export async function getCompanyAttendance({ from, to, now = new Date() }) {
  const match = buildMatch({ from, to });
  const config = await resolveConfig(null);

  const [activeIdle, idleRows, breakRows, meetingSeconds] = await Promise.all([
    getActiveIdleSeconds(match),
    idleSessionRepository.sumClippedSeconds({ from, to, now }),
    breakSessionRepository.sumClippedSeconds({ from, to, now }),
    getMeetingSeconds(match, config),
  ]);

  return computeWorkingTime({
    trackedSeconds: activeIdle.workingSeconds,
    activeSeconds: activeIdle.activeSeconds,
    afkSeconds: activeIdle.idleSeconds,
    confirmedIdleSeconds: sumRows(idleRows),
    breakSeconds: sumRows(breakRows),
    meetingSeconds,
  });
}
