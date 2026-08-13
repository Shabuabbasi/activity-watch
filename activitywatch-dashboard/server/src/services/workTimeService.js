import {
  getAfkIntervals,
  getForegroundIntervals,
  getAfkIntervalsForUsers,
  getForegroundIntervalsForUsers,
} from "./activityService.js";
import { isMeeting } from "./meetingDetectionService.js";
import { isReading } from "./readingDetectionService.js";
import * as intervals from "../utils/intervals.js";

// Which periods of a day are creditable as work.
//
// Input is self-evident, but silence is not: an AFK period means "no keyboard or mouse
// for a while", and that is equally true of someone reading a spec, someone in a call,
// someone who went home, and a laptop that woke itself at 4am. Crediting all of it (as
// a plain active + AFK total does) turns an idle machine into a full working day, so
// inactivity has to earn its credit:
//
//   grace    inactivity that continues a stretch of real input, up to the idle timeout
//   meeting  inactivity spent with a meeting app or call URL in the foreground
//   reading  inactivity spent in a document/review context, bounded per period
//
// Anything else — inactivity with no input before it and nothing explaining it — is
// not work. In particular an AFK period written after the machine woke up on its own
// has no input adjacent to it and earns nothing.

// An AFK period starts a millisecond after the input that preceded it, so a small
// tolerance is all that is needed to recognise "the user stopped typing".
export const ADJACENCY_TOLERANCE_MS = 2000;

// Pure: the credit decision, given the periods involved. Every branch of the policy is
// reachable from here without a database.
export function creditWork({
  active = [],
  afk = [],
  meeting = [],
  reading = [],
  graceSeconds = 0,
  readingCapSeconds = 0,
}) {
  const activePeriods = intervals.union(active);
  const afkPeriods = intervals.union(afk);
  const meetingPeriods = intervals.union(meeting);
  const readingPeriods = intervals.union(reading);

  const grace = [];
  const meetingCredit = [];
  const readingCredit = [];

  for (const period of afkPeriods) {
    const continuesInput = activePeriods.some(
      (input) => Math.abs(period.start - input.end) <= ADJACENCY_TOLERANCE_MS
    );

    // Stepping away for a moment is still working; the grace window is the same one the
    // idle state machine uses, so confirmed idle time begins exactly where it ends.
    const graceEnd = continuesInput
      ? Math.min(period.start + graceSeconds * 1000, period.end)
      : period.start;
    if (graceEnd > period.start) grace.push({ start: period.start, end: graceEnd });

    // Past the grace window, silence counts only where the foreground explains it.
    const unexplained = [{ start: graceEnd, end: period.end }];
    const inMeeting = intervals.intersect(unexplained, meetingPeriods);
    meetingCredit.push(...inMeeting);
    readingCredit.push(
      ...intervals.takeSeconds(
        intervals.intersect(intervals.subtract(unexplained, inMeeting), readingPeriods),
        readingCapSeconds
      )
    );
  }

  const passive = intervals.union([...grace, ...readingCredit]);
  const meetings = intervals.union(meetingCredit);

  return {
    active: activePeriods,
    afk: afkPeriods,
    passive,
    meetings,
    credited: intervals.union([...activePeriods, ...passive, ...meetings]),
  };
}

export async function getWorkCredit(match, config) {
  const [{ active, afk }, foreground] = await Promise.all([
    getAfkIntervals(match),
    getForegroundIntervals(match),
  ]);

  const meeting = [];
  const reading = [];
  for (const window of foreground) {
    if (isMeeting(window, config)) meeting.push(window);
    else if (isReading(window, config)) reading.push(window);
  }

  return creditWork({
    active,
    afk,
    meeting,
    reading,
    graceSeconds: config.idleTimeoutSeconds,
    readingCapSeconds: config.passiveWorkMaxSeconds,
  });
}

// Batched getWorkCredit for company-wide attendance: two queries (AFK status +
// foreground windows, each grouped by userId) for the whole employee list
// instead of two queries per employee. creditWork itself is untouched — same
// policy, same math, just fed pre-grouped data instead of running once per
// employee behind an await inside a loop.
export async function getWorkCreditForUsers(userIds, { from, to } = {}, config) {
  const result = new Map();
  if (!userIds.length) return result;

  const [afkByUser, foregroundByUser] = await Promise.all([
    getAfkIntervalsForUsers(userIds, { from, to }),
    getForegroundIntervalsForUsers(userIds, { from, to }),
  ]);

  for (const userId of userIds) {
    const key = String(userId);
    const { active = [], afk = [] } = afkByUser.get(key) || {};
    const foreground = foregroundByUser.get(key) || [];

    const meeting = [];
    const reading = [];
    for (const window of foreground) {
      if (isMeeting(window, config)) meeting.push(window);
      else if (isReading(window, config)) reading.push(window);
    }

    result.set(
      key,
      creditWork({
        active,
        afk,
        meeting,
        reading,
        graceSeconds: config.idleTimeoutSeconds,
        readingCapSeconds: config.passiveWorkMaxSeconds,
      })
    );
  }
  return result;
}
