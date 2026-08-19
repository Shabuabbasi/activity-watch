import { Device } from "../models/Device.js";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { User } from "../models/User.js";
import { ApiError } from "../middleware/error.js";
import { presenceFor, latestAliveAt } from "../utils/presence.js";
import { scheduleFromUser } from "../utils/workSchedule.js";
import { ACTIVITY_STATES } from "../utils/idleDefaults.js";
import { transition, COMMANDS, INTENTS } from "./idleStateMachine.js";
import { isMeeting } from "./meetingDetectionService.js";
import { isReading } from "./readingDetectionService.js";
import { resolveConfigForUser } from "./configService.js";
import { buildActivityView } from "./activityViewService.js";
import { findActiveAgentSession } from "./agentSessionService.js";
import * as activityStateRepository from "../repositories/activityStateRepository.js";
import * as idleSessionRepository from "../repositories/idleSessionRepository.js";
import * as breakSessionRepository from "../repositories/breakSessionRepository.js";
import { emitActivityState } from "../sockets/index.js";

const CAS_ATTEMPTS = 4;
// Browser tab events are only trusted as URL context while they are roughly current.
const TAB_CONTEXT_WINDOW_MS = 5 * 60 * 1000;

export async function findDeviceByHostname(hostname) {
  const device = await Device.findOne({ hostname }).lean();
  if (!device) throw new ApiError(404, "Unknown device hostname");
  return device;
}

// Resolve the employee currently tracked on a device from an active agent session.
export async function resolveUserIdForDevice(device) {
  if (device?.deviceId) {
    const session = await findActiveAgentSession({ deviceId: device.deviceId });
    if (session) return session.userId;
  }
  const state = device?._id ? await activityStateRepository.findByDeviceId(device._id) : null;
  if (state?.userId) return state.userId;
  return null;
}

// The machine an employee is considered to be working on: their active agent session.
export async function findPrimaryDeviceForUser(userId) {
  const session = await findActiveAgentSession({ userId });
  if (session?.deviceId) {
    const device = await Device.findOne({ deviceId: session.deviceId }).lean();
    if (device) return device;
  }

  const event = await ActivityEvent.findOne({ userId })
    .sort({ eventTimestamp: -1 })
    .select("hostname deviceId")
    .lean();
  if (event?.hostname) {
    const device = await Device.findOne({ hostname: event.hostname }).lean();
    if (device) return device;
  }

  throw new ApiError(404, "No active device session for this user");
}

// Employee-initiated actions (Start Break / Resume Work from the dashboard) do not
// carry a hostname, so fall back to the machine with an active agent session.
export async function resolveDeviceForUser(userId, hostname) {
  if (hostname) {
    const device = await findDeviceByHostname(hostname);
    const session = device.deviceId
      ? await findActiveAgentSession({ deviceId: device.deviceId })
      : null;
    if (!session || String(session.userId) !== String(userId)) {
      throw new ApiError(403, "No active session on this device for this user");
    }
    return device;
  }
  return findPrimaryDeviceForUser(userId);
}

// A "not-afk" event spans the active period, so input is current as of its end. An
// "afk" event starts exactly when input stopped, so its start *is* the last input.
export function lastInputFromAfkEvent(afk) {
  if (!afk) return null;
  if (afk.data?.status === "afk") return afk.eventTimestamp;
  return afk.endTimestamp || afk.eventTimestamp;
}

// lastInputAt only ever moves forward, and never past `now`: a queued agent report or
// a late event must not rewind what the server already knows.
export function mergeLastInput(current, incoming, now) {
  const times = [current, incoming]
    .filter(Boolean)
    .map((value) => Math.min(new Date(value).getTime(), now.getTime()));
  if (!times.length) return null;
  return new Date(Math.max(...times));
}

// Latest AFK / window / tab facts for a device, straight from the events the existing
// ingest pipeline already stores. This is what lets the sweeper drive the machine for
// machines that do not run the desktop agent.
export async function deriveSignalsFromEvents(hostname) {
  const [afk, windowEvent, tab] = await Promise.all([
    ActivityEvent.findOne({ hostname, eventType: "afkstatus" })
      .sort({ eventTimestamp: -1 })
      .select("eventTimestamp endTimestamp data.status")
      .lean(),
    ActivityEvent.findOne({ hostname, eventType: "currentwindow" })
      .sort({ eventTimestamp: -1 })
      .select("eventTimestamp data.app data.title")
      .lean(),
    ActivityEvent.findOne({ hostname, eventType: "web.tab.current" })
      .sort({ eventTimestamp: -1 })
      .select("eventTimestamp data.url data.title")
      .lean(),
  ]);

  const lastInputAt = lastInputFromAfkEvent(afk);

  const tabIsCurrent =
    tab && Date.now() - new Date(tab.eventTimestamp).getTime() < TAB_CONTEXT_WINDOW_MS;

  return {
    lastInputAt,
    foreground: {
      app: windowEvent?.data?.app || null,
      title: windowEvent?.data?.title || (tabIsCurrent ? tab.data?.title : null) || null,
      url: tabIsCurrent ? tab.data?.url || null : null,
    },
  };
}

function classify(foreground, config) {
  return {
    meeting: isMeeting(foreground, config),
    reading: isReading(foreground, config),
  };
}

async function executeCommands({ commands, device, userId }) {
  const patch = {};
  const effects = [];

  for (const command of commands) {
    switch (command.type) {
      case COMMANDS.CLOSE_IDLE_SESSION: {
        const closed = await idleSessionRepository.closeSession({
          deviceId: device._id,
          endTime: command.at,
          endReason: command.endReason,
          status: command.status,
        });
        patch.activeIdleSessionId = null;
        if (closed) effects.push({ type: command.type, sessionId: closed._id, seconds: closed.durationSeconds });
        break;
      }
      case COMMANDS.OPEN_IDLE_SESSION: {
        const opened = await idleSessionRepository.openSession({
          deviceId: device._id,
          hostname: device.hostname,
          userId,
          startTime: command.at,
          reason: command.reason,
        });
        patch.activeIdleSessionId = opened._id;
        effects.push({ type: command.type, sessionId: opened._id, reason: command.reason });
        break;
      }
      case COMMANDS.CLOSE_BREAK_SESSION: {
        const closed = await breakSessionRepository.closeSession({
          deviceId: device._id,
          endTime: command.at,
          endReason: command.endReason,
          status: command.status,
        });
        patch.activeBreakSessionId = null;
        if (closed) effects.push({ type: command.type, sessionId: closed._id, seconds: closed.durationSeconds });
        break;
      }
      case COMMANDS.OPEN_BREAK_SESSION: {
        const opened = await breakSessionRepository.openSession({
          deviceId: device._id,
          hostname: device.hostname,
          userId,
          startTime: command.at,
          reason: command.reason,
        });
        patch.activeBreakSessionId = opened._id;
        effects.push({ type: command.type, sessionId: opened._id, reason: command.reason });
        break;
      }
      case COMMANDS.SHOW_POPUP:
      case COMMANDS.DISMISS_POPUP:
        // Popup lifecycle is carried by the state document itself (nonce + expiry);
        // delivery to the desktop agent happens on its next heartbeat.
        effects.push({ type: command.type, nonce: command.nonce, resolution: command.resolution });
        break;
      default:
        break;
    }
  }

  return { patch, effects };
}

// Records the session ids produced by the commands. Retried on a revision conflict;
// if it still loses, the machine's invariant repair fixes it on the next tick.
async function recordSessionIds(deviceId, patch) {
  for (let attempt = 0; attempt < CAS_ATTEMPTS; attempt += 1) {
    const current = await activityStateRepository.findByDeviceId(deviceId);
    if (!current) return null;
    const updated = await activityStateRepository.applyTransition({
      deviceId,
      expectedRevision: current.revision,
      set: patch,
    });
    if (updated) return updated;
  }
  return activityStateRepository.findByDeviceId(deviceId);
}

// Single entry point for every signal source (desktop agent, sweeper, dashboard
// action). The state document is claimed with an optimistic revision check *before*
// side effects run; session writes are idempotent, and the machine repairs any
// half-applied transition on the following tick.
export async function applySignals({ device, userId = null, signals = {}, now = new Date(), source = "api" }) {
  const resolvedUserId = userId || (await resolveUserIdForDevice(device));
  const config = await resolveConfigForUser(resolvedUserId);
  const user = resolvedUserId
    ? await User.findById(resolvedUserId).select("workStartTime workEndTime").lean()
    : null;
  const schedule = signals.schedule !== undefined ? signals.schedule : scheduleFromUser(user);
  let state = await activityStateRepository.ensureForDevice({
    deviceId: device._id,
    hostname: device.hostname,
    userId: resolvedUserId,
  });

  if (source === "agent" || source === "api") {
    // Popup Continue / timeout / Break POSTs are as much a heartbeat as /idle/state.
    // Without this, lastSeen goes stale during Activity Check and the reaper closes
    // the new idle session at the previous heartbeat (often 0 seconds).
    await Device.updateOne({ _id: device._id }, { $set: { lastSeen: now } });
    device.lastSeen = now;
  }

  const lastAlive =
    source === "reaper"
      ? latestAliveAt(device.lastSeen)
      : latestAliveAt(device.lastSeen, state.lastSignalAt);
  const presence = presenceFor(lastAlive, config.offlineThresholdSeconds * 1000, now.getTime());

  const foreground = {
    app: signals.foreground?.app ?? state.foregroundApp,
    title: signals.foreground?.title ?? state.foregroundTitle,
    url: signals.foreground?.url ?? state.foregroundUrl,
  };

  let result = null;
  for (let attempt = 0; attempt < CAS_ATTEMPTS && state; attempt += 1) {
    const machineSignals = {
      presence,
      lastSeenAt: lastAlive || device.lastSeen,
      lastInputAt: mergeLastInput(state.lastInputAt, signals.lastInputAt, now),
      idleSeconds: Number.isFinite(signals.idleSeconds) ? signals.idleSeconds : null,
      foreground,
      classification: classify(foreground, config),
      intent: signals.intent || null,
      breakReason: signals.breakReason,
      schedule,
    };

    result = transition({ state, signals: machineSignals, config, now });

    const updated = await activityStateRepository.applyTransition({
      deviceId: device._id,
      expectedRevision: state.revision,
      set: {
        ...result.state,
        presence,
        userId: resolvedUserId || null,
        foregroundApp: foreground.app || null,
        foregroundTitle: foreground.title || null,
        foregroundUrl: foreground.url || null,
        lastSignalAt: source === "reaper" ? state.lastSignalAt || null : now,
        lastSignalSource: source === "reaper" ? state.lastSignalSource || "reaper" : source,
        ...(signals.agentVersion ? { agentVersion: signals.agentVersion } : {}),
      },
    });

    if (updated) {
      state = updated;
      break;
    }
    // Another instance transitioned this device first: re-read and re-evaluate.
    state = await activityStateRepository.findByDeviceId(device._id);
    result = null;
  }

  // Losing the race four times in a row means another instance is driving this device
  // right now; its transition is authoritative and this signal is simply reported.
  if (!result) {
    const current = state || (await activityStateRepository.findByDeviceId(device._id));
    return {
      state: current,
      config,
      view: buildActivityView({ state: current || {}, device, config }),
      changed: false,
      effects: [],
    };
  }

  const { patch, effects } = await executeCommands({ commands: result.commands, device, userId: resolvedUserId });
  if (Object.keys(patch).length) {
    state = (await recordSessionIds(device._id, patch)) || state;
  }

  const view = buildActivityView({ state, device, config });
  if (result.changed) emitActivityState(view);

  return { state, config, view, changed: result.changed, effects };
}

// --- Public operations --------------------------------------------------------

// Desktop agent heartbeat: local input recency + foreground window, in exchange for
// the authoritative state and any popup the agent should be showing.
export async function reportAgentState({
  hostname,
  userId,
  lastInputAt,
  idleSeconds,
  foreground,
  agentVersion,
}) {
  const device = await findDeviceByHostname(hostname);
  const now = new Date();

  // The agent itself is the presence signal. Without this, devices flap offline whenever
  // ActivityWatch event ingest pauses, which resets idle and cancels Activity Check.
  await Device.updateOne({ _id: device._id }, { $set: { lastSeen: now } });
  device.lastSeen = now;

  // Accept either an absolute timestamp or a relative idle measurement.
  let reportedInput = lastInputAt ? new Date(lastInputAt) : null;
  if (!reportedInput && Number.isFinite(idleSeconds)) {
    reportedInput = new Date(now.getTime() - Math.max(0, idleSeconds) * 1000);
  }

  const derived = await deriveSignalsFromEvents(hostname);
  // Prefer the agent's HID measurement. Merging a growing not-afk event (or a
  // dialog-reset AFK flip) would treat a heartbeat as keyboard/mouse activity.
  const agentOrDerivedInput = reportedInput || derived.lastInputAt;
  const { view } = await applySignals({
    device,
    userId,
    source: "agent",
    now,
    signals: {
      lastInputAt: agentOrDerivedInput,
      idleSeconds: Number.isFinite(idleSeconds) ? idleSeconds : null,
      foreground: {
        app: foreground?.app ?? derived.foreground.app,
        title: foreground?.title ?? derived.foreground.title,
        url: foreground?.url ?? derived.foreground.url,
      },
      agentVersion,
    },
  });

  return view;
}

async function applyIntent({ device, userId = null, intent, nonce, breakReason }) {
  const state = await activityStateRepository.findByDeviceId(device._id);
  const resolvedUserId = userId || state?.userId || (await resolveUserIdForDevice(device));

  // Replies carrying a stale (or already-resolved) popup nonce are ignored instead of
  // resurrecting a dismissed prompt. An unanswered-timeout confirm is the exception:
  // if the prompt is still possible_idle, the agent and reaper must converge on
  // CONFIRMED_IDLE even after the nonce was cleared.
  if (nonce && nonce !== state?.popupNonce) {
    const unansweredTimeout =
      intent === INTENTS.CONFIRM_IDLE && state?.state === ACTIVITY_STATES.POSSIBLE_IDLE;
    const newerPromptOpen =
      Boolean(state?.popupNonce) &&
      (!state.popupExpiresAt || new Date(state.popupExpiresAt).getTime() > Date.now());
    if (!unansweredTimeout || newerPromptOpen) {
      const config = await resolveConfigForUser(resolvedUserId);
      return { ignored: true, view: buildActivityView({ state: state || {}, device, config }) };
    }
  }

  const { view } = await applySignals({
    device,
    userId: resolvedUserId,
    source: "api",
    signals: { intent, breakReason },
  });
  return { ignored: false, view };
}

export async function continueWorking({ hostname, userId = null, nonce }) {
  const device = await findDeviceByHostname(hostname);
  return applyIntent({ device, userId, intent: INTENTS.CONTINUE, nonce });
}

export async function confirmIdle({ hostname, userId = null, nonce }) {
  const device = await findDeviceByHostname(hostname);
  return applyIntent({ device, userId, intent: INTENTS.CONFIRM_IDLE, nonce });
}

export async function startBreak({ device, userId = null, nonce, reason }) {
  return applyIntent({ device, userId, intent: INTENTS.START_BREAK, nonce, breakReason: reason });
}

export async function resumeWork({ device, userId = null }) {
  return applyIntent({ device, userId, intent: INTENTS.RESUME_WORK });
}

// Sign-out: close idle/break immediately and move to LEFT without waiting for
// the heartbeat timeout. No-ops when the device has no activity state yet.
export async function leaveForLogout({ userId, deviceId }) {
  let device = null;
  if (deviceId) {
    device = await Device.findOne({ deviceId }).lean();
  }
  if (!device && userId) {
    try {
      device = await findPrimaryDeviceForUser(userId);
    } catch {
      device = null;
    }
  }
  if (!device) return null;
  return applySignals({
    device,
    userId,
    source: "api",
    signals: { intent: INTENTS.LEAVE },
  });
}

// Read-only current state. Signals are not applied here so a dashboard poll can never
// move the machine; the popup countdown is still reported live.
export async function getCurrentState({ device, userId = null }) {
  const resolvedUserId = userId || (await resolveUserIdForDevice(device));
  const config = await resolveConfigForUser(resolvedUserId);
  const state = await activityStateRepository.ensureForDevice({
    deviceId: device._id,
    hostname: device.hostname,
    userId: resolvedUserId,
  });
  return buildActivityView({ state, device, config });
}
