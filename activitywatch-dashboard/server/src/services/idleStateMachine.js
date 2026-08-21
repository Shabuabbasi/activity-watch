import { randomUUID } from "node:crypto";
import { ACTIVITY_STATES } from "../utils/idleDefaults.js";
import { PRESENCE } from "../utils/presence.js";
import { isWithinWorkHours, scheduleLeaveAt } from "../utils/workSchedule.js";

// Pure activity state machine.
//
//   transition({ state, signals, config, now }) -> { state, commands, changed }
//
// It performs no I/O: every effect (open/close a session, show/dismiss the popup) is
// returned as a command for idleService to execute. That keeps every transition —
// including the ones that are hard to reach in production, like a popup timing out on
// a locked screen — directly unit-testable.

export const COMMANDS = {
  OPEN_IDLE_SESSION: "open_idle_session",
  CLOSE_IDLE_SESSION: "close_idle_session",
  OPEN_BREAK_SESSION: "open_break_session",
  CLOSE_BREAK_SESSION: "close_break_session",
  SHOW_POPUP: "show_popup",
  DISMISS_POPUP: "dismiss_popup",
};

export const INTENTS = {
  CONTINUE: "continue",
  START_BREAK: "start_break",
  RESUME_WORK: "resume_work",
  CONFIRM_IDLE: "confirm_idle",
  LEAVE: "leave",
};

const NO_POPUP = { popupNonce: null, popupShownAt: null, popupExpiresAt: null };

// Closing Activity Check (or tapping it) resets macOS HIDIdleTime. The next
// heartbeat then looks like "input just happened" and would cancel idle. Treat
// lastInputAt inside this window after confirm as the dialog, not a return to work.
export const POPUP_DISMISS_GRACE_MS = 15_000;

// Agent-reported HID idle must drop this low before we treat it as a return to
// work. Heartbeats carry no idleSeconds and must never count as activity.
const RESUME_IDLE_SECONDS = 5;

function ms(value) {
  return value ? new Date(value).getTime() : 0;
}

function idleMaxSeconds(config) {
  const value = Number(config?.idleMaxSeconds);
  return Number.isFinite(value) && value > 0 ? value : 1800;
}

function breakMaxSeconds(config) {
  const value = Number(config?.breakMaxSeconds);
  return Number.isFinite(value) && value > 0 ? value : 3600;
}

// Confirmed idle is billed from the Activity Check timeout, not from last input
// and not from the late tick that notices the expiry.
function idleStartFrom(state, nowMs) {
  const expiry = ms(state?.popupExpiresAt);
  if (expiry) return new Date(Math.min(expiry, nowMs));
  if (state?.state === ACTIVITY_STATES.CONFIRMED_IDLE && state.stateSince) {
    return new Date(Math.min(ms(state.stateSince), nowMs));
  }
  return new Date(nowMs);
}

// Keyboard/mouse return. A heartbeat (no idleSeconds) is only proof the agent
// is alive. Dialog HID inside the grace window is not work. AFK last-input can
// stay stuck before idle started; HID idleSeconds is the real "I typed" signal.
function isPhysicalReturn({ stateSinceMs, idleSeconds, nowMs }) {
  if (!stateSinceMs) return false;
  if (nowMs - stateSinceMs <= POPUP_DISMISS_GRACE_MS) return false;
  if (!Number.isFinite(idleSeconds)) return false;
  return idleSeconds <= RESUME_IDLE_SECONDS;
}

export function transition({ state = {}, signals = {}, config, now = new Date(), makeNonce = randomUUID }) {
  const nowMs = now.getTime();
  const commands = [];

  const currentState = state.state || ACTIVITY_STATES.WORKING;
  const hasIdleSession = Boolean(state.activeIdleSessionId);
  const hasBreakSession = Boolean(state.activeBreakSessionId);
  const popupPending = Boolean(state.popupExpiresAt);
  const withinHours = isWithinWorkHours(now, signals.schedule);
  const reportedIdleSeconds = Number.isFinite(signals.idleSeconds) ? Number(signals.idleSeconds) : null;

  const next = {
    state: currentState,
    stateSince: state.stateSince || now,
    previousState: state.previousState || null,
    popupNonce: state.popupNonce || null,
    popupShownAt: state.popupShownAt || null,
    popupExpiresAt: state.popupExpiresAt || null,
    lastPopupAt: state.lastPopupAt || null,
    lastInputAt: signals.lastInputAt || state.lastInputAt || null,
  };

  const finish = (target) => {
    const changed = target !== currentState;
    if (changed) {
      next.previousState = currentState;
      next.state = target;
      next.stateSince = now;
    }
    return { state: next, commands, changed };
  };

  const enterConfirmedIdle = (started, reason = "no_response") => {
    const at = new Date(Math.min(ms(started) || nowMs, nowMs));
    if (!hasIdleSession) {
      commands.push({ type: COMMANDS.OPEN_IDLE_SESSION, at, reason });
    }
    if (popupPending) {
      commands.push({
        type: COMMANDS.DISMISS_POPUP,
        nonce: state.popupNonce,
        resolution: "timeout",
      });
    }
    Object.assign(next, NO_POPUP);
    if (state.lastInputAt) next.lastInputAt = state.lastInputAt;
    const result = finish(ACTIVITY_STATES.CONFIRMED_IDLE);
    next.stateSince = at;
    return result;
  };

  const leave = ({ at, idleEndReason, breakEndReason, popupResolution }) => {
    if (hasIdleSession) {
      commands.push({
        type: COMMANDS.CLOSE_IDLE_SESSION,
        at,
        endReason: idleEndReason,
        status: "ended",
      });
    }
    if (hasBreakSession) {
      commands.push({
        type: COMMANDS.CLOSE_BREAK_SESSION,
        at,
        endReason: breakEndReason,
        status: "ended",
      });
    }
    if (popupPending) {
      commands.push({
        type: COMMANDS.DISMISS_POPUP,
        nonce: state.popupNonce,
        resolution: popupResolution,
      });
    }
    Object.assign(next, NO_POPUP);
    return finish(ACTIVITY_STATES.LEFT);
  };

  // Sign-out is attendance-ending even while heartbeats could still arrive.
  if (signals.intent === INTENTS.LEAVE) {
    return leave({
      at: now,
      idleEndReason: "logout",
      breakEndReason: "logout",
      popupResolution: "logout",
    });
  }

  // --- Offline: halt the machine -------------------------------------------------
  // No heartbeats means sleep / lid close / network loss / agent killed.
  // Confirmed idle closes at the last heartbeat (that gap is untracked).
  // Intentional breaks stay open across sleep until Resume Work, breakMaxSeconds
  // cap, logout, or end of scheduled hours — otherwise lunch ends when Wi‑Fi drops.
  if (signals.presence === PRESENCE.OFFLINE) {
    const boundary = signals.lastSeenAt ? new Date(signals.lastSeenAt) : now;
    const sessionBegan = ms(state.stateSince) || ms(state.popupExpiresAt);
    const hasOpenSession = hasIdleSession || hasBreakSession;
    const staleConfirmGraceMs = (Number(config?.offlineThresholdSeconds) || 300) * 1000;
    // lastSeen from before (or at) the popup/confirm is not proof the Mac went dark.
    // Closing there produces a 0s "Closed at offline boundary" row. After the
    // offline threshold the employee is actually gone — do not stay Idle forever.
    const closeWouldBeEmpty = Boolean(sessionBegan) && boundary.getTime() <= sessionBegan;
    const recentlyConfirmed =
      hasOpenSession && closeWouldBeEmpty && nowMs - sessionBegan < staleConfirmGraceMs;
    if (recentlyConfirmed) {
      // Fall through and keep evaluating idle / break as if still online.
    } else if (hasBreakSession && !hasIdleSession) {
      // On break with no idle session: dismiss any stale popup, then fall through
      // so break persistence / cap still run while the laptop sleeps.
      if (popupPending) {
        commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "offline" });
      }
      Object.assign(next, NO_POPUP);
    } else {
      if (hasIdleSession) {
        commands.push({
          type: COMMANDS.CLOSE_IDLE_SESSION,
          at: new Date(Math.max(boundary.getTime(), sessionBegan || boundary.getTime())),
          endReason: "offline_gap",
          status: "closed_offline",
        });
      }
      if (popupPending) {
        commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "offline" });
      }
      Object.assign(next, NO_POPUP);
      // Break + idle open together is unusual; prefer keeping the intentional break.
      if (hasBreakSession) {
        // Fall through to break handling / cap after closing idle.
      } else {
        return finish(ACTIVITY_STATES.OFFLINE);
      }
    }
  }

  // --- Wake: heartbeats resumed --------------------------------------------------
  // Without an open break, restart from WORKING and reset the input baseline —
  // sleep duration says nothing about when the employee last touched the machine.
  // An open break survives sleep; wake restores BREAK so Resume Work still applies.
  // No popup on the wake tick. Outside scheduled hours, wake is LEFT.
  let suppressPopup = false;
  let effectiveState = currentState;
  if (currentState === ACTIVITY_STATES.OFFLINE) {
    if (popupPending) {
      commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "wake" });
    }
    Object.assign(next, NO_POPUP);
    if (!withinHours) {
      return leave({
        at: scheduleLeaveAt(now, signals.schedule),
        idleEndReason: "schedule",
        breakEndReason: "schedule",
        popupResolution: "schedule",
      });
    }
    next.lastInputAt = now;
    effectiveState = hasBreakSession ? ACTIVITY_STATES.BREAK : ACTIVITY_STATES.WORKING;
    suppressPopup = true;
  }

  // Offline + intentional break: treat as still on break for cap / resume paths.
  if (signals.presence === PRESENCE.OFFLINE && hasBreakSession) {
    effectiveState = ACTIVITY_STATES.BREAK;
  }

  // Scheduled hours: before start or at/after end, attendance is LEFT / untracked.
  // Close times use the work-end instant so a late reaper tick still bills exactly.
  if (!withinHours) {
    return leave({
      at: scheduleLeaveAt(now, signals.schedule),
      idleEndReason: "schedule",
      breakEndReason: "schedule",
      popupResolution: "schedule",
    });
  }

  // Activity Check is modal: dialog HID resets must not move the idle baseline
  // or the timeout would open a 0-second session and the next tick would look
  // like the employee came back.
  if (popupPending && state.lastInputAt) {
    next.lastInputAt = state.lastInputAt;
  }

  const lastInputMs = ms(next.lastInputAt) || nowMs;

  // --- Explicit user intents ------------------------------------------------------
  // Clicking a button is itself input, so the baseline moves to now.
  switch (signals.intent) {
    case INTENTS.RESUME_WORK: {
      if (effectiveState !== ACTIVITY_STATES.BREAK && !hasBreakSession) break;
      if (hasBreakSession) {
        commands.push({ type: COMMANDS.CLOSE_BREAK_SESSION, at: now, endReason: "resumed", status: "ended" });
      }
      Object.assign(next, NO_POPUP);
      next.lastInputAt = now;
      return finish(ACTIVITY_STATES.WORKING);
    }

    case INTENTS.CONTINUE: {
      // "Continue Working" never creates an IdleSession. If one is already open
      // (confirmed while the prompt was unanswered) it is closed as of now.
      if (hasIdleSession) {
        commands.push({ type: COMMANDS.CLOSE_IDLE_SESSION, at: now, endReason: "manual", status: "ended" });
      }
      if (popupPending) {
        commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "continue" });
      }
      Object.assign(next, NO_POPUP);
      next.lastInputAt = now;
      return finish(ACTIVITY_STATES.WORKING);
    }

    case INTENTS.START_BREAK: {
      if (hasIdleSession) {
        commands.push({
          type: COMMANDS.CLOSE_IDLE_SESSION,
          at: now,
          endReason: "break_started",
          status: "ended",
        });
      }
      if (popupPending) {
        commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "break" });
      }
      if (!hasBreakSession) {
        commands.push({
          type: COMMANDS.OPEN_BREAK_SESSION,
          at: now,
          reason: signals.breakReason || "popup_break",
        });
      }
      Object.assign(next, NO_POPUP);
      next.lastInputAt = now;
      return finish(ACTIVITY_STATES.BREAK);
    }

    case INTENTS.CONFIRM_IDLE: {
      // The popup timed out. The reaper reaches the same conclusion on its own, so
      // this path only makes the agent's report faster — and is idempotent.
      if (effectiveState === ACTIVITY_STATES.CONFIRMED_IDLE || hasIdleSession) {
        Object.assign(next, NO_POPUP);
        return finish(ACTIVITY_STATES.CONFIRMED_IDLE);
      }
      return enterConfirmedIdle(idleStartFrom(state, nowMs));
    }

    default:
      break;
  }

  // LEFT: heartbeats do not resume tracking. Keyboard/mouse inside work hours does.
  if (effectiveState === ACTIVITY_STATES.LEFT) {
    if (
      isPhysicalReturn({
        lastInputMs,
        stateSinceMs: ms(state.stateSince),
        idleSeconds: reportedIdleSeconds,
        nowMs,
      })
    ) {
      effectiveState = ACTIVITY_STATES.WORKING;
    } else {
      if (popupPending) {
        commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "left" });
      }
      Object.assign(next, NO_POPUP);
      return finish(ACTIVITY_STATES.LEFT);
    }
  }

  // --- Break persists until Resume, cap, sign-out, or end of work hours ----------
  // Input during a break must not end it; the employee decides when they are back.
  // Sleep / lid close / Wi‑Fi drop also must not end it — the break stays open
  // (and keeps accumulating) until Resume Work or breakMaxSeconds.
  // The confirmed-idle 30-minute cap does not apply here.
  if (effectiveState === ACTIVITY_STATES.BREAK) {
    const breakStartedMs = ms(state.stateSince) || nowMs;
    const capAt = breakStartedMs + breakMaxSeconds(config) * 1000;
    if (nowMs >= capAt) {
      return leave({
        at: new Date(capAt),
        idleEndReason: "cap",
        breakEndReason: "cap",
        popupResolution: "cap",
      });
    }
    if (!hasBreakSession) {
      commands.push({ type: COMMANDS.OPEN_BREAK_SESSION, at: next.stateSince || now, reason: "manual" });
    }
    return finish(ACTIVITY_STATES.BREAK);
  }

  const idleSeconds = Math.max(0, (nowMs - lastInputMs) / 1000);

  // --- Automatic return from confirmed idle ---------------------------------------
  // Keyboard/mouse ends the session at the input timestamp. Heartbeats do not.
  // The session is capped at idleMaxSeconds from the popup timeout.
  if (effectiveState === ACTIVITY_STATES.CONFIRMED_IDLE) {
    const idleStarted = idleStartFrom(state, nowMs);
    const startedMs = idleStarted.getTime();
    const capAt = startedMs + idleMaxSeconds(config) * 1000;

    if (nowMs >= capAt) {
      return leave({
        at: new Date(Math.min(capAt, nowMs)),
        idleEndReason: "cap",
        breakEndReason: "cap",
        popupResolution: "cap",
      });
    }

    if (
      isPhysicalReturn({
        lastInputMs,
        stateSinceMs: startedMs,
        idleSeconds: reportedIdleSeconds,
        nowMs,
      })
    ) {
      const hidMs = Number.isFinite(reportedIdleSeconds)
        ? nowMs - reportedIdleSeconds * 1000
        : 0;
      const returnedMs =
        lastInputMs && lastInputMs > startedMs + POPUP_DISMISS_GRACE_MS
          ? lastInputMs
          : hidMs || lastInputMs;
      const endedAt = new Date(Math.min(Math.max(returnedMs || startedMs, startedMs), capAt));
      if (hasIdleSession) {
        commands.push({
          type: COMMANDS.CLOSE_IDLE_SESSION,
          at: endedAt,
          endReason: "input_resumed",
          status: "ended",
        });
      }
      Object.assign(next, NO_POPUP);
      return finish(ACTIVITY_STATES.WORKING);
    }

    if (state.lastInputAt) next.lastInputAt = state.lastInputAt;
    if (!hasIdleSession) {
      commands.push({
        type: COMMANDS.OPEN_IDLE_SESSION,
        at: idleStarted,
        reason: "no_response",
      });
    }
    return finish(ACTIVITY_STATES.CONFIRMED_IDLE);
  }

  // --- Pending popup --------------------------------------------------------------
  // Activity Check is modal: only Continue / Break / countdown timeout resolve it.
  // Interacting with the dialog resets OS AFK/HID idle timers, which would otherwise
  // look like "input resumed" and cancel the prompt immediately.
  if (popupPending) {
    if (nowMs >= ms(state.popupExpiresAt)) {
      // Server-authoritative confirmation: a popup that was never seen (screen off,
      // display asleep, machine locked) still resolves to confirmed idle.
      return enterConfirmedIdle(idleStartFrom(state, nowMs));
    }
    return finish(ACTIVITY_STATES.POSSIBLE_IDLE);
  }

  // --- Threshold evaluation -------------------------------------------------------
  const meeting = Boolean(signals.classification?.meeting);
  const reading = Boolean(signals.classification?.reading);

  if (idleSeconds < config.passiveThresholdSeconds) {
    return finish(ACTIVITY_STATES.WORKING);
  }

  if (idleSeconds < config.idleTimeoutSeconds) {
    return finish(meeting ? ACTIVITY_STATES.MEETING : ACTIVITY_STATES.PASSIVE_WORK);
  }

  // Inactivity reached the idle timeout: decide whether the employee is actually away.
  if (meeting) return finish(ACTIVITY_STATES.MEETING);
  if (reading) return finish(ACTIVITY_STATES.PASSIVE_WORK);

  if (!config.popupEnabled) {
    return enterConfirmedIdle(new Date(nowMs), "popup_disabled");
  }

  // Anti-spam: do not show a second prompt immediately. An unanswered first prompt
  // whose countdown has elapsed still confirms idle — it must not sit in
  // possible_idle without a session.
  const promptedRecently =
    next.lastPopupAt && nowMs - ms(next.lastPopupAt) < config.idleTimeoutSeconds * 1000;
  if (promptedRecently && !suppressPopup) {
    const expectedExpiry = ms(next.lastPopupAt) + config.popupCountdownSeconds * 1000;
    if (nowMs >= expectedExpiry) {
      return enterConfirmedIdle(new Date(Math.min(expectedExpiry, nowMs)));
    }
    return finish(ACTIVITY_STATES.POSSIBLE_IDLE);
  }
  if (suppressPopup || promptedRecently) {
    return finish(ACTIVITY_STATES.POSSIBLE_IDLE);
  }

  const nonce = makeNonce();
  const expiresAt = new Date(nowMs + config.popupCountdownSeconds * 1000);
  commands.push({
    type: COMMANDS.SHOW_POPUP,
    nonce,
    shownAt: now,
    expiresAt,
    countdownSeconds: config.popupCountdownSeconds,
  });
  next.popupNonce = nonce;
  next.popupShownAt = now;
  next.popupExpiresAt = expiresAt;
  next.lastPopupAt = now;
  return finish(ACTIVITY_STATES.POSSIBLE_IDLE);
}
