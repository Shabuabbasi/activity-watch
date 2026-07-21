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

export interface EmployeeDashboard {
  workingSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  topApps: AppUsage[];
  topWebsites: WebsiteUsage[];
  timeline: Timeline;
  productivityScore: number;
  productivityBreakdown: { productive: number; neutral: number; distracting: number };
  totals: { events: number; totalDuration: number };
}

export interface AdminDashboard {
  totalEmployees: number;
  employeesOnline: number;
  employeesOffline: number;
  totalWorkHours: number;
  activeUsers: number;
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
  deviceCount: number;
  online: boolean;
}

export interface DeviceRow {
  hostname: string;
  clients: string[];
  events: number;
  totalDuration: number;
  firstSeen?: string;
  lastSeen?: string;
  online: boolean;
  assignedTo: { id: string; name: string; email: string } | null;
}

export type Period = "day" | "week" | "month";
