import { Device } from "../models/Device.js";
import { User } from "../models/User.js";
import {
  buildMatch,
  getTopApps,
  getTopWebsites,
  getTimeline,
  getProductivity,
  getTotals,
  getRecentEvents,
} from "./activityService.js";
import { domainFromUrl } from "../utils/domain.js";
import { ONLINE_WINDOW_MS } from "../utils/presence.js";
import { getAttendance, getAttendanceForUsers, sumAttendance } from "./attendanceService.js";
import { resolveConfig } from "./configService.js";
import { buildActivityView } from "./activityViewService.js";
import * as activityStateRepository from "../repositories/activityStateRepository.js";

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

export async function attachUserNamesToEvents(events) {
  const userIds = [...new Set(events.map((event) => String(event.userId)).filter(Boolean))];
  if (!userIds.length) return events;

  const users = await User.find({ _id: { $in: userIds } }).select("name").lean();
  const usersById = new Map(users.map((user) => [String(user._id), user.name]));

  return events.map((event) => ({
    ...event,
    userName: event.userId ? usersById.get(String(event.userId)) || null : null,
  }));
}

// Project the persisted activity state of an employee's devices. The device that
// reported most recently is the primary one shown on the dashboard.
async function buildActivityForUser(userId) {
  const [states, config, devices] = await Promise.all([
    activityStateRepository.findByUserId(userId),
    resolveConfig(null),
    Device.find({ assignedUserId: userId }).select("hostname lastSeen").lean(),
  ]);

  const devicesByHostname = new Map(devices.map((device) => [device.hostname, device]));
  const views = states.map((state) =>
    buildActivityView({ state, device: devicesByHostname.get(state.hostname) || null, config })
  );

  return { current: views[0] || null, devices: views };
}

// Full employee dashboard payload for a single user + range.
export async function buildEmployeeDashboard({ userId, from, to, hostname, canViewFullUrls }) {
  const match = buildMatch({ userId, hostname, from, to });

  const [topApps, topWebsites, timeline, productivity, totals, attendance, activity] =
    await Promise.all([
      getTopApps(match, 8),
      getTopWebsites(match, 8),
      getTimeline(match),
      getProductivity(match),
      getTotals(match),
      getAttendance({ userId, from, to }),
      buildActivityForUser(userId),
    ]);

  const websites = canViewFullUrls
    ? topWebsites
    : topWebsites.map(({ ...w }) => w); // domains only; getTopWebsites never returns full URLs

  return {
    // Legacy keys: the raw active/AFK split from the AFK watcher, which is what
    // ActivityWatch itself reports. Raw AFK time is not work — see attendanceService.
    workingSeconds: attendance.activeSeconds + attendance.afkSeconds,
    activeSeconds: attendance.activeSeconds,
    idleSeconds: attendance.afkSeconds,
    // Enterprise attendance: credited work, minus confirmed idle and breaks.
    trackedSeconds: attendance.trackedSeconds,
    confirmedIdleSeconds: attendance.confirmedIdleSeconds,
    breakSeconds: attendance.breakSeconds,
    netWorkingSeconds: attendance.netWorkingSeconds,
    passiveSeconds: attendance.passiveSeconds,
    meetingSeconds: attendance.meetingSeconds,
    idleSessionCount: attendance.idleSessionCount,
    breakSessionCount: attendance.breakSessionCount,
    activity: activity.current,
    activityByDevice: activity.devices,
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

  const [employees, devices, topApps, topWebsites, productivity, liveEvents, config] =
    await Promise.all([
      User.find({ role: "employee" }).lean(),
      Device.find().lean(),
      getTopApps(match, 10),
      getTopWebsites(match, 10),
      getProductivity(match),
      getRecentEvents(match, 25),
      resolveConfig(null),
    ]);

  // Company figures are the sum of the employees' own attendance, so two people working
  // the same hour count as two hours.
  const attendanceByUser = await getAttendanceForUsers({
    userIds: employees.map((employee) => employee._id),
    from,
    to,
  });
  const attendance = sumAttendance([...attendanceByUser.values()]);

  // A user is "online" if any of their assigned devices reported in recently.
  const onlineUserIds = new Set(
    devices.filter((d) => d.assignedUserId && isOnline(d.lastSeen)).map((d) => String(d.assignedUserId))
  );
  const online = employees.filter((e) => onlineUserIds.has(String(e._id))).length;

  // Employees with any activity in range are "active users".
  const activeUserIds = new Set(liveEvents.map((e) => String(e.userId)).filter(Boolean));

  // Activity is the second axis: an online employee can legitimately be idle, and an
  // offline one is neither working nor idle.
  const states = await activityStateRepository.findByUserIds(employees.map((e) => e._id));
  const devicesById = new Map(devices.map((device) => [String(device._id), device]));
  const activityViews = states.map((state) =>
    buildActivityView({ state, device: devicesById.get(String(state.deviceId)) || null, config })
  );

  const liveEventsWithNames = await attachUserNamesToEvents(liveEvents);

  const activityBreakdown = {};
  for (const view of activityViews) {
    activityBreakdown[view.activityState] = (activityBreakdown[view.activityState] || 0) + 1;
  }

  return {
    totalEmployees: employees.length,
    employeesOnline: online,
    employeesOffline: employees.length - online,
    totalWorkHours: Math.round((attendance.trackedSeconds / 3600) * 10) / 10,
    netWorkHours: Math.round((attendance.netWorkingSeconds / 3600) * 10) / 10,
    trackedSeconds: attendance.trackedSeconds,
    confirmedIdleSeconds: attendance.confirmedIdleSeconds,
    breakSeconds: attendance.breakSeconds,
    netWorkingSeconds: attendance.netWorkingSeconds,
    passiveSeconds: attendance.passiveSeconds,
    meetingSeconds: attendance.meetingSeconds,
    activityBreakdown,
    activeUsers: activeUserIds.size,
    topApps,
    topWebsites,
    companyProductivity: productivity.score,
    liveFeed: sanitizeEvents(liveEventsWithNames, false),
    unassignedDevices: devices.filter((d) => !d.assignedUserId).length,
  };
}

// Employee roster enriched with presence + activity state, used by the admin
// employee list so both axes are visible at a glance.
export async function buildEmployeeRoster() {
  const [users, devices, config] = await Promise.all([
    User.find().sort({ createdAt: -1 }).lean(),
    Device.find().select("assignedUserId lastSeen hostname _id").lean(),
    resolveConfig(null),
  ]);

  const states = await activityStateRepository.findByUserIds(users.map((u) => u._id));
  const devicesById = new Map(devices.map((device) => [String(device._id), device]));

  const statesByUser = new Map();
  for (const state of states) {
    const key = String(state.userId || "");
    const view = buildActivityView({
      state,
      device: devicesById.get(String(state.deviceId)) || null,
      config,
    });
    const existing = statesByUser.get(key);
    // Prefer the device that signalled most recently.
    if (!existing || new Date(view.lastSignalAt || 0) > new Date(existing.lastSignalAt || 0)) {
      statesByUser.set(key, view);
    }
  }

  const devicesByUser = new Map();
  for (const device of devices) {
    if (!device.assignedUserId) continue;
    const key = String(device.assignedUserId);
    devicesByUser.set(key, [...(devicesByUser.get(key) || []), device]);
  }

  return users.map((user) => {
    const key = String(user._id);
    const owned = devicesByUser.get(key) || [];
    return {
      id: user._id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status,
      permissions: user.permissions,
      lastLoginAt: user.lastLoginAt,
      deviceCount: owned.length,
      online: owned.some((d) => isOnline(d.lastSeen)),
      activity: statesByUser.get(key) || null,
    };
  });
}
