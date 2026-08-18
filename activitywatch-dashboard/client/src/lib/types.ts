export type Role = "admin" | "employee";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "active" | "disabled";
  permissions: { canViewFullUrls: boolean };
  lastLoginAt?: string;
  createdAt?: string;
  workStartTime?: string | null;
  workEndTime?: string | null;
}

export interface AppUsage {
  app: string;
  seconds: number;
  events: number;
}

export interface WebsiteUsage {
  domain: string;
  seconds: number;
  events: number;
  title?: string;
  app?: string;
  url?: string;
}

export interface EventData {
  app?: string;
  title?: string;
  domain?: string;
  url?: string;
  status?: "afk" | "not-afk";
}

export interface ActivityEvent {
  _id: string;
  bucketId: string;
  client: string;
  hostname: string;
  userId?: string | null;
  userName?: string | null;
  eventType: string;
  eventTimestamp: string;
  endTimestamp?: string;
  duration: number;
  data: EventData;
}

export interface TimelinePoint {
  hour: number;
  seconds: number;
}

export interface Timeline {
  hours: TimelinePoint[];
  segments: Array<{ app?: string; title?: string; start: string; end: string; duration: number }>;
}

// Presence (is the device reporting?) and activity (what is the person doing?) are two
// independent axes: a device can be online and idle at the same time, and offline time
// is untracked rather than idle.
export type Presence = "online" | "offline";

export type ActivityState =
  | "working"
  | "passive_work"
  | "possible_idle"
  | "meeting"
  | "confirmed_idle"
  | "break"
  | "left"
  | "offline";

export interface ActivityForeground {
  app: string | null;
  title: string | null;
  url: string | null;
}

export interface ActivityPopup {
  nonce: string;
  title: string;
  message: string;
  continueLabel: string;
  breakLabel: string;
  shownAt: string;
  expiresAt: string;
  countdownSeconds: number;
  remainingSeconds: number;
}

export interface ActivityPolicy {
  passiveThresholdSeconds: number;
  idleTimeoutSeconds: number;
  popupCountdownSeconds: number;
  popupEnabled: boolean;
  heartbeatSeconds: number;
}

export interface ActivityView {
  hostname: string;
  deviceId: string;
  userId: string | null;
  presence: Presence;
  online: boolean;
  activityState: ActivityState;
  previousState: string | null;
  stateSince: string | null;
  lastInputAt: string | null;
  lastSignalAt: string | null;
  inactiveSeconds: number | null;
  foreground: ActivityForeground;
  onBreak: boolean;
  activeIdleSessionId: string | null;
  activeBreakSessionId: string | null;
  popup: ActivityPopup | null;
  lastSeen: string | null;
  policy: ActivityPolicy;
}

export type SessionStatus = "active" | "ended" | "closed_offline";

export interface IdleSession {
  _id: string;
  userId: string | null;
  deviceId: string;
  hostname: string;
  startTime: string;
  endTime: string | null;
  durationSeconds: number;
  status: SessionStatus;
  reason: "no_response" | "popup_disabled" | "manual" | "locked" | "sleep" | "offline_gap";
  endReason: "input_resumed" | "break_started" | "manual" | "offline_gap" | "admin" | "cap" | "schedule" | "logout" | null;
  createdAt: string;
  updatedAt: string;
}

export interface BreakSession {
  _id: string;
  userId: string | null;
  deviceId: string;
  hostname: string;
  startTime: string;
  endTime: string | null;
  durationSeconds: number;
  status: SessionStatus;
  reason: "popup_break" | "manual" | "lunch" | "meeting" | "other";
  endReason: "resumed" | "manual" | "offline_gap" | "admin" | "cap" | "schedule" | "logout" | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionPage<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BreakActionResult {
  ok: true;
  ignored: boolean;
  state: ActivityView;
}

export interface IdleConfig {
  organizationId: string | null;
  passiveThresholdSeconds: number;
  idleTimeoutSeconds: number;
  popupCountdownSeconds: number;
  popupEnabled: boolean;
  allowUserQuit: boolean;
  passiveWorkMaxSeconds: number;
  offlineThresholdSeconds: number;
  idleMaxSeconds: number;
  breakMaxSeconds: number;
  meetingApps: string[];
  meetingTitles: string[];
  readingApps: string[];
  readingTitles: string[];
  updatedAt: string | null;
  updatedBy: string | null;
  isDefault: boolean;
}

export interface IdleConfigResponse {
  config: IdleConfig;
  defaults: IdleConfig;
}

// Attendance figures shared by the employee dashboard and the admin employee view.
// `trackedSeconds` is credited work plus the idle and break time inside it, so
// `netWorkingSeconds` is always `trackedSeconds` minus the deductions. `workingSeconds`
// and `idleSeconds` are the raw AFK-watcher figures and are not attendance.
export interface AttendanceTotals {
  trackedSeconds: number;
  confirmedIdleSeconds: number;
  breakSeconds: number;
  netWorkingSeconds: number;
  passiveSeconds: number;
  meetingSeconds: number;
}

export interface EmployeeDashboard extends AttendanceTotals {
  workingSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  idleSessionCount: number;
  breakSessionCount: number;
  activity: ActivityView | null;
  activityByDevice: ActivityView[];
  topApps: AppUsage[];
  topWebsites: WebsiteUsage[];
  timeline: Timeline;
  productivityScore: number;
  productivityBreakdown: { productive: number; neutral: number; distracting: number };
  totals: { events: number; totalDuration: number };
}

export interface AdminDashboard extends AttendanceTotals {
  totalEmployees: number;
  employeesOnline: number;
  employeesOffline: number;
  totalWorkHours: number;
  netWorkHours: number;
  activeUsers: number;
  activityBreakdown: Record<string, number>;
  topApps: AppUsage[];
  topWebsites: WebsiteUsage[];
  companyProductivity: number;
  liveFeed: ActivityEvent[];
  unassignedDevices: number;
}

export interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "active" | "disabled";
  permissions: { canViewFullUrls: boolean };
  lastLoginAt?: string;
  workStartTime?: string | null;
  workEndTime?: string | null;
  deviceCount: number;
  online: boolean;
  activity: ActivityView | null;
}

export interface DeviceRow {
  deviceId?: string | null;
  hostname: string;
  os?: string | null;
  appVersion?: string | null;
  clients: string[];
  events: number;
  totalDuration: number;
  firstSeen?: string;
  lastSeen?: string;
  lastLoginAt?: string | null;
  online: boolean;
  activeUser?: { id: string; name: string; email: string } | null;
  activeSessionId?: string | null;
  employee?: { id: string; name: string; email: string } | null;
  /** @deprecated Use activeUser — kept during rollout */
  assignedTo: { id: string; name: string; email: string } | null;
}

export type Period = "day" | "week" | "month";
