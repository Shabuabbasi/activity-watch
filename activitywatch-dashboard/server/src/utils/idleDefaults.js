import { ONLINE_WINDOW_MS } from "./presence.js";

// Activity states. Presence (online/offline) is a separate axis — see utils/presence.js.
// OFFLINE is the halted state: the machine stops while no heartbeats arrive, and that
// time is untracked rather than idle.
export const ACTIVITY_STATES = {
  WORKING: "working",
  PASSIVE_WORK: "passive_work",
  POSSIBLE_IDLE: "possible_idle",
  MEETING: "meeting",
  CONFIRMED_IDLE: "confirmed_idle",
  BREAK: "break",
  // Signed out, past work hours, or an idle/break cap — the agent may still
  // heartbeat. Distinct from OFFLINE, which means heartbeats have stopped.
  LEFT: "left",
  OFFLINE: "offline",
};

export const ACTIVITY_STATE_VALUES = Object.values(ACTIVITY_STATES);

export const IDLE_SESSION_STATUSES = ["active", "ended", "closed_offline"];
export const BREAK_SESSION_STATUSES = ["active", "ended", "closed_offline"];

// Why a session was opened. Extensible so future versions can distinguish
// LOCKED / SLEEP / policy-driven idle without a schema migration.
export const IDLE_REASONS = ["no_response", "popup_disabled", "manual", "locked", "sleep", "offline_gap"];
export const IDLE_END_REASONS = [
  "input_resumed",
  "break_started",
  "manual",
  "offline_gap",
  "admin",
  "cap",
  "schedule",
  "logout",
];
export const BREAK_REASONS = ["popup_break", "manual", "lunch", "meeting", "other"];
export const BREAK_END_REASONS = ["resumed", "manual", "offline_gap", "admin", "cap", "schedule", "logout"];

// Apps whose foreground presence means "in a meeting" — no popup, counts as work.
// Matched case-insensitively as a substring of the reported application name.
export const DEFAULT_MEETING_APPS = [
  "zoom",
  "zoom.us",
  "microsoft teams",
  "ms-teams",
  "teams",
  "webex",
  "cisco webex",
  "skype",
  "slack",
  "discord",
  "google meet",
  "gotomeeting",
  "bluejeans",
  "whereby",
  "facetime",
];

// Meeting detection for browser-based calls, matched against the window title or URL.
export const DEFAULT_MEETING_TITLES = [
  "meet.google.com",
  "google meet",
  "zoom.us/j/",
  "teams.microsoft.com",
  "teams.live.com",
  "webex.com/meet",
  "whereby.com",
  "huddle",
  "gather.town",
];

// Apps where a human can be productive without touching the keyboard.
// Reaching the idle timeout inside one of these keeps the user in PASSIVE_WORK.
export const DEFAULT_READING_APPS = [
  "preview",
  "adobe acrobat",
  "acrobat reader",
  "skim",
  "pdf expert",
  "kindle",
  "books",
  "notion",
  "confluence",
  "obsidian",
  "microsoft word",
  "pages",
  "microsoft powerpoint",
  "keynote",
  "quicktime player",
  "vlc",
  "iina",
  "figma",
];

// Reading detection for browser tabs, matched against the window title or URL.
export const DEFAULT_READING_TITLES = [
  "docs.google.com",
  "notion.so",
  "atlassian.net/wiki",
  "confluence",
  "readthedocs.io",
  "developer.mozilla.org",
  "stackoverflow.com",
  "github.com/pull",
  "gitlab.com/-/merge_requests",
  ".pdf",
  "youtube.com/watch",
  "udemy.com",
  "coursera.org",
  "pluralsight.com",
  "linkedin.com/learning",
];

// Shipping defaults for the org idle policy. Used as the schema defaults and as the
// synthetic config returned when no organisation document exists yet.
export const DEFAULT_IDLE_CONFIG = {
  passiveThresholdSeconds: 180,
  idleTimeoutSeconds: 300,
  popupCountdownSeconds: 60,
  popupEnabled: true,
  // When false (default), the SW menu bar item hides "Quit Sterlings Agent".
  allowUserQuit: false,
  // Ceiling on work credited to a single stretch of inactivity purely because a
  // document or review context was in the foreground. Reading is real work, but with no
  // input at all it is indistinguishable from a machine left open on a document, so the
  // credit is bounded. Meetings are not capped: a call is positive evidence of presence.
  passiveWorkMaxSeconds: 1800,
  // Aligned with the presence window so a device can never be "idle" and "offline"
  // at the same time.
  offlineThresholdSeconds: ONLINE_WINDOW_MS / 1000,
  // Confirmed idle sessions close after this long from the popup timeout; remaining time is LEFT, not idle.
  idleMaxSeconds: 1800,
  // Break sessions close after this long; remaining time is LEFT, not break.
  breakMaxSeconds: 3600,
  meetingApps: DEFAULT_MEETING_APPS,
  meetingTitles: DEFAULT_MEETING_TITLES,
  readingApps: DEFAULT_READING_APPS,
  readingTitles: DEFAULT_READING_TITLES,
};

// How often the desktop agent should heartbeat. Short enough that a popup appears
// promptly, long enough that thousands of agents stay cheap.
export const AGENT_HEARTBEAT_SECONDS = 10;

export const POPUP_COPY = {
  title: "Activity Check",
  message: "You have been inactive for a while.\nAre you still working?",
  continueLabel: "Continue Working",
  breakLabel: "Start Break",
};
