import { ACTIVITY_STATES, POPUP_COPY, AGENT_HEARTBEAT_SECONDS } from "../utils/idleDefaults.js";
import { PRESENCE, presenceFor, latestAliveAt } from "../utils/presence.js";

// Wire format for the two axes the UI and the desktop agent both consume:
// presence (online/offline) and activity state (working ... on break). Kept free of
// data access so any layer can project a state document without import cycles.
export function buildActivityView({ state = {}, device = null, config, now = new Date() }) {
  const popup = state.popupExpiresAt
    ? {
        nonce: state.popupNonce,
        title: POPUP_COPY.title,
        message: POPUP_COPY.message,
        continueLabel: POPUP_COPY.continueLabel,
        breakLabel: POPUP_COPY.breakLabel,
        shownAt: state.popupShownAt,
        expiresAt: state.popupExpiresAt,
        countdownSeconds: config.popupCountdownSeconds,
        remainingSeconds: Math.max(
          0,
          Math.round((new Date(state.popupExpiresAt).getTime() - now.getTime()) / 1000)
        ),
      }
    : null;

  const inactiveSeconds = state.lastInputAt
    ? Math.max(0, Math.round((now.getTime() - new Date(state.lastInputAt).getTime()) / 1000))
    : null;

  const lastAlive = latestAliveAt(
    device?.lastSeen,
    state.lastSignalSource === "reaper" ? null : state.lastSignalAt
  );
  const windowMs = (Number(config?.offlineThresholdSeconds) || 300) * 1000;
  const presence = presenceFor(lastAlive, windowMs, now.getTime());

  // Stale ActivityState documents can still say confirmed_idle days after the Mac
  // went dark. That time is untracked — never Idle — once heartbeats have stopped.
  // Intentional breaks are the exception: they survive sleep/offline until Resume
  // Work or the break cap, so keep showing `break` while presence is offline.
  let activityState = state.state || ACTIVITY_STATES.WORKING;
  if (presence === PRESENCE.OFFLINE) {
    const onBreak =
      state.state === ACTIVITY_STATES.BREAK || Boolean(state.activeBreakSessionId);
    activityState = onBreak ? ACTIVITY_STATES.BREAK : ACTIVITY_STATES.OFFLINE;
  }

  return {
    hostname: state.hostname || device?.hostname || null,
    deviceId: state.deviceId || device?._id || null,
    userId: state.userId || null,
    presence,
    online: presence === PRESENCE.ONLINE,
    activityState,
    previousState: state.previousState || null,
    stateSince: state.stateSince || null,
    lastInputAt: state.lastInputAt || null,
    lastSignalAt: state.lastSignalAt || null,
    inactiveSeconds,
    foreground: {
      app: state.foregroundApp || null,
      title: state.foregroundTitle || null,
      url: state.foregroundUrl || null,
    },
    onBreak: activityState === ACTIVITY_STATES.BREAK,
    activeIdleSessionId: state.activeIdleSessionId || null,
    activeBreakSessionId: state.activeBreakSessionId || null,
    popup: presence === PRESENCE.ONLINE ? popup : null,
    lastSeen: device?.lastSeen || lastAlive || null,
    policy: {
      passiveThresholdSeconds: config.passiveThresholdSeconds,
      idleTimeoutSeconds: config.idleTimeoutSeconds,
      popupCountdownSeconds: config.popupCountdownSeconds,
      popupEnabled: config.popupEnabled,
      allowUserQuit: Boolean(config.allowUserQuit),
      heartbeatSeconds: AGENT_HEARTBEAT_SECONDS,
    },
  };
}
