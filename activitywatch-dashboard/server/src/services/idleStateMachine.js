import { randomUUID } from "node:crypto";
import { ACTIVITY_STATES } from "../utils/idleDefaults.js";
import { PRESENCE } from "../utils/presence.js";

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
};

const NO_POPUP = { popupNonce: null, popupShownAt: null, popupExpiresAt: null };

function ms(value) {
  return value ? new Date(value).getTime() : 0;
}

// Confirmed idle starts where the grace period ends, not where input stopped: the
// first `idleTimeoutSeconds` of inactivity is treated as passive work, and the popup
// countdown that follows is time the employee was already away.
function idleStartFrom(lastInputMs, config, nowMs) {
  const candidate = lastInputMs ? lastInputMs + config.idleTimeoutSeconds * 1000 : nowMs;
  return new Date(Math.min(candidate, nowMs));
}

export function transition({ state = {}, signals = {}, config, now = new Date(), makeNonce = randomUUID }) {
  const nowMs = now.getTime();
  const commands = [];

  const currentState = state.state || ACTIVITY_STATES.WORKING;
  const hasIdleSession = Boolean(state.activeIdleSessionId);
  const hasBreakSession = Boolean(state.activeBreakSessionId);
  const popupPending = Boolean(state.popupExpiresAt);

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

  // --- Offline: halt the machine -------------------------------------------------
  // No heartbeats means sleep / lid close / network loss / agent killed. That gap is
  // untracked time, so nothing is opened and everything open is closed at the last
  // heartbeat instead of accumulating across the gap.
  if (signals.presence === PRESENCE.OFFLINE) {
    const boundary = signals.lastSeenAt ? new Date(signals.lastSeenAt) : now;
    if (hasIdleSession) {
      commands.push({
        type: COMMANDS.CLOSE_IDLE_SESSION,
        at: boundary,
        endReason: "offline_gap",
        status: "closed_offline",
      });
    }
    if (hasBreakSession) {
      commands.push({
        type: COMMANDS.CLOSE_BREAK_SESSION,
        at: boundary,
        endReason: "offline_gap",
        status: "closed_offline",
      });
    }
    if (popupPending) {
      commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "offline" });
    }
    Object.assign(next, NO_POPUP);
    return finish(ACTIVITY_STATES.OFFLINE);
  }

  // --- Wake: heartbeats resumed --------------------------------------------------
  // The machine restarts from WORKING and the input baseline is reset, because how
  // long the machine slept says nothing about when the employee last touched it.
  // No popup is shown on the wake tick.
  let suppressPopup = false;
  let effectiveState = currentState;
  if (currentState === ACTIVITY_STATES.OFFLINE) {
    if (popupPending) {
      commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "wake" });
    }
    Object.assign(next, NO_POPUP);
    next.lastInputAt = now;
    effectiveState = ACTIVITY_STATES.WORKING;
    suppressPopup = true;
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
      commands.push({
        type: COMMANDS.OPEN_IDLE_SESSION,
        at: idleStartFrom(lastInputMs, config, nowMs),
        reason: "no_response",
      });
      if (popupPending) {
        commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "timeout" });
      }
      Object.assign(next, NO_POPUP);
      return finish(ACTIVITY_STATES.CONFIRMED_IDLE);
    }

    default:
      break;
  }

  // --- Break persists until "Resume Work" ----------------------------------------
  // Input during a break must not end it; the employee decides when they are back.
  if (effectiveState === ACTIVITY_STATES.BREAK) {
    if (!hasBreakSession) {
      commands.push({ type: COMMANDS.OPEN_BREAK_SESSION, at: next.stateSince || now, reason: "manual" });
    }
    return finish(ACTIVITY_STATES.BREAK);
  }

  const idleSeconds = Math.max(0, (nowMs - lastInputMs) / 1000);

  // --- Automatic return from confirmed idle ---------------------------------------
  // Any input ends the idle session immediately, with no second popup and no
  // interaction required.
  if (effectiveState === ACTIVITY_STATES.CONFIRMED_IDLE) {
    if (lastInputMs > ms(state.stateSince)) {
      if (hasIdleSession) {
        commands.push({
          type: COMMANDS.CLOSE_IDLE_SESSION,
          at: new Date(lastInputMs),
          endReason: "input_resumed",
          status: "ended",
        });
      }
      Object.assign(next, NO_POPUP);
      return finish(ACTIVITY_STATES.WORKING);
    }
    if (!hasIdleSession) {
      commands.push({
        type: COMMANDS.OPEN_IDLE_SESSION,
        at: idleStartFrom(lastInputMs, config, nowMs),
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
      commands.push({
        type: COMMANDS.OPEN_IDLE_SESSION,
        at: idleStartFrom(lastInputMs, config, nowMs),
        reason: "no_response",
      });
      commands.push({ type: COMMANDS.DISMISS_POPUP, nonce: state.popupNonce, resolution: "timeout" });
      Object.assign(next, NO_POPUP);
      return finish(ACTIVITY_STATES.CONFIRMED_IDLE);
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
    commands.push({
      type: COMMANDS.OPEN_IDLE_SESSION,
      at: idleStartFrom(lastInputMs, config, nowMs),
      reason: "popup_disabled",
    });
    return finish(ACTIVITY_STATES.CONFIRMED_IDLE);
  }

  // Anti-spam guard: never re-prompt within one idle timeout of the previous prompt.
  const promptedRecently =
    next.lastPopupAt && nowMs - ms(next.lastPopupAt) < config.idleTimeoutSeconds * 1000;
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
