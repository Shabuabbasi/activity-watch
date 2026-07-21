import { Device } from "../models/Device.js";
import { User } from "../models/User.js";
import {
  buildMatch,
  getActiveIdleSeconds,
  getTopApps,
  getTopWebsites,
  getTimeline,
  getProductivity,
  getTotals,
  getRecentEvents,
} from "./activityService.js";
import { domainFromUrl } from "../utils/domain.js";

const ONLINE_WINDOW_MS = 5 * 60 * 1000;

export function isOnline(lastSeen) {
  return Boolean(lastSeen) && Date.now() - new Date(lastSeen).getTime() < ONLINE_WINDOW_MS;
}

// Strip full URLs from events unless the viewer is permitted to see them.
// Always expose a derived domain so the UI can render a clickable host.
export function sanitizeEvents(events, canViewFullUrls) {
  return events.map((event) => {
    const data = { ...(event.data || {}) };
    if (data.url) {
      data.domain = domainFromUrl(data.url);
      if (!canViewFullUrls) delete data.url;
    }
    return { ...event, data };
  });
}

// Full employee dashboard payload for a single user + range.
export async function buildEmployeeDashboard({ userId, from, to, canViewFullUrls }) {
  const match = buildMatch({ userId, from, to });

  const [activeIdle, topApps, topWebsites, timeline, productivity, totals] = await Promise.all([
    getActiveIdleSeconds(match),
    getTopApps(match, 8),
    getTopWebsites(match, 8),
    getTimeline(match),
    getProductivity(match),
    getTotals(match),
  ]);

  const websites = canViewFullUrls
    ? topWebsites
    : topWebsites.map(({ ...w }) => w); // domains only; getTopWebsites never returns full URLs

  return {
    workingSeconds: activeIdle.workingSeconds,
    activeSeconds: activeIdle.activeSeconds,
    idleSeconds: activeIdle.idleSeconds,
    topApps,
    topWebsites: websites,
    timeline,
    productivityScore: productivity.score,
    productivityBreakdown: productivity.breakdown,
    totals,
  };
}

// Company-wide dashboard for admins.
export async function buildAdminDashboard({ from, to }) {
  const match = buildMatch({ from, to });

  const [
    employees,
    devices,
    activeIdle,
    topApps,
    topWebsites,
    productivity,
    liveEvents,
  ] = await Promise.all([
    User.find({ role: "employee" }).lean(),
    Device.find().lean(),
    getActiveIdleSeconds(match),
    getTopApps(match, 10),
    getTopWebsites(match, 10),
    getProductivity(match),
    getRecentEvents(match, 25),
  ]);

  // A user is "online" if any of their assigned devices reported in recently.
  const onlineUserIds = new Set(
    devices.filter((d) => d.assignedUserId && isOnline(d.lastSeen)).map((d) => String(d.assignedUserId))
  );
  const online = employees.filter((e) => onlineUserIds.has(String(e._id))).length;

  // Employees with any activity in range are "active users".
  const activeUserIds = new Set(liveEvents.map((e) => String(e.userId)).filter(Boolean));

  return {
    totalEmployees: employees.length,
    employeesOnline: online,
    employeesOffline: employees.length - online,
    totalWorkHours: Math.round((activeIdle.workingSeconds / 3600) * 10) / 10,
    activeUsers: activeUserIds.size,
    topApps,
    topWebsites,
    companyProductivity: productivity.score,
    liveFeed: sanitizeEvents(liveEvents, false),
    unassignedDevices: devices.filter((d) => !d.assignedUserId).length,
  };
}
