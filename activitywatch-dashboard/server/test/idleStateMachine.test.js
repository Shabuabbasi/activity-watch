import test from "node:test";
import assert from "node:assert/strict";
import { transition, COMMANDS, INTENTS } from "../src/services/idleStateMachine.js";
import { ACTIVITY_STATES, DEFAULT_IDLE_CONFIG } from "../src/utils/idleDefaults.js";
import { PRESENCE } from "../src/utils/presence.js";

const CONFIG = { ...DEFAULT_IDLE_CONFIG };
const NOW = new Date("2026-03-02T10:00:00.000Z");

function agoSeconds(seconds, now = NOW) {
  return new Date(now.getTime() - seconds * 1000);
}

function run({ state = {}, signals = {}, config = CONFIG, now = NOW }) {
  return transition({
    state: { state: ACTIVITY_STATES.WORKING, stateSince: agoSeconds(600, now), ...state },
    signals: { presence: PRESENCE.ONLINE, lastSeenAt: now, ...signals },
    config,
    now,
    makeNonce: () => "nonce-1",
  });
}

function typesOf(result) {
  return result.commands.map((command) => command.type);
}

function commandOf(result, type) {
  return result.commands.find((command) => command.type === type);
}

test("recent input keeps the employee working", () => {
  const result = run({ signals: { lastInputAt: agoSeconds(5) } });
  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  assert.deepEqual(result.commands, []);
});

test("inactivity past the passive threshold becomes passive work", () => {
  const result = run({ signals: { lastInputAt: agoSeconds(200) } });
  assert.equal(result.state.state, ACTIVITY_STATES.PASSIVE_WORK);
  assert.deepEqual(result.commands, []);
});

test("input during passive work returns to working", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.PASSIVE_WORK, stateSince: agoSeconds(20) },
    signals: { lastInputAt: agoSeconds(2) },
  });
  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  assert.equal(result.changed, true);
});

test("reaching the idle timeout shows the popup and never opens a session yet", () => {
  const result = run({ signals: { lastInputAt: agoSeconds(305) } });
  assert.equal(result.state.state, ACTIVITY_STATES.POSSIBLE_IDLE);
  assert.deepEqual(typesOf(result), [COMMANDS.SHOW_POPUP]);

  const popup = commandOf(result, COMMANDS.SHOW_POPUP);
  assert.equal(popup.countdownSeconds, CONFIG.popupCountdownSeconds);
  assert.equal(
    popup.expiresAt.getTime(),
    NOW.getTime() + CONFIG.popupCountdownSeconds * 1000
  );
  assert.equal(result.state.popupNonce, "nonce-1");
});

test("a meeting suppresses the popup and counts as work", () => {
  const result = run({
    signals: { lastInputAt: agoSeconds(900), classification: { meeting: true, reading: false } },
  });
  assert.equal(result.state.state, ACTIVITY_STATES.MEETING);
  assert.deepEqual(result.commands, []);
  assert.equal(result.state.popupExpiresAt, null);
});

test("a meeting is reported before the idle timeout too", () => {
  const result = run({
    signals: { lastInputAt: agoSeconds(200), classification: { meeting: true, reading: false } },
  });
  assert.equal(result.state.state, ACTIVITY_STATES.MEETING);
});

test("a known reading app keeps the employee in passive work with no popup", () => {
  const result = run({
    signals: { lastInputAt: agoSeconds(1200), classification: { meeting: false, reading: true } },
  });
  assert.equal(result.state.state, ACTIVITY_STATES.PASSIVE_WORK);
  assert.deepEqual(result.commands, []);
});

test("an unanswered popup confirms idle when the countdown expires", () => {
  const lastInputAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(100),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(100),
      popupExpiresAt: agoSeconds(40),
      lastPopupAt: agoSeconds(100),
    },
    signals: { lastInputAt },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_IDLE_SESSION, COMMANDS.DISMISS_POPUP]);

  const opened = commandOf(result, COMMANDS.OPEN_IDLE_SESSION);
  assert.equal(opened.reason, "no_response");
  // Idle starts when the popup timed out, not when input stopped.
  assert.equal(opened.at.getTime(), agoSeconds(40).getTime());
  assert.equal(result.state.stateSince.getTime(), agoSeconds(40).getTime());
  assert.equal(result.state.popupExpiresAt, null);
});

test("input while the popup is up does not cancel Activity Check", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(30),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(30),
      popupExpiresAt: agoSeconds(-30),
      lastPopupAt: agoSeconds(30),
    },
    // Dialog interaction resets OS idle timers; that must not dismiss the prompt.
    signals: { lastInputAt: agoSeconds(1) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.POSSIBLE_IDLE);
  assert.deepEqual(result.commands, []);
  assert.equal(result.state.popupNonce, "nonce-1");
});

test("Continue Working closes the prompt and creates no idle session", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(30),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(30),
      popupExpiresAt: agoSeconds(-30),
    },
    signals: { lastInputAt: agoSeconds(400), intent: INTENTS.CONTINUE },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  assert.deepEqual(typesOf(result), [COMMANDS.DISMISS_POPUP]);
  assert.equal(result.state.lastInputAt.getTime(), NOW.getTime());
});

test("Start Break from the popup opens a break session", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(30),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(30),
      popupExpiresAt: agoSeconds(-30),
    },
    signals: { lastInputAt: agoSeconds(400), intent: INTENTS.START_BREAK },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(typesOf(result), [COMMANDS.DISMISS_POPUP, COMMANDS.OPEN_BREAK_SESSION]);
  assert.equal(commandOf(result, COMMANDS.OPEN_BREAK_SESSION).reason, "popup_break");
});

test("Start Break while already confirmed idle closes the idle session", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(120),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(500), intent: INTENTS.START_BREAK },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(typesOf(result), [COMMANDS.CLOSE_IDLE_SESSION, COMMANDS.OPEN_BREAK_SESSION]);
  assert.equal(commandOf(result, COMMANDS.CLOSE_IDLE_SESSION).endReason, "break_started");
});

test("popup timeout still confirms idle when HID reset looks like fresh input", () => {
  const lastInputAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(60),
      lastInputAt,
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(60),
      popupExpiresAt: agoSeconds(1),
      lastPopupAt: agoSeconds(60),
    },
    signals: { lastInputAt: agoSeconds(0) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_IDLE_SESSION, COMMANDS.DISMISS_POPUP]);
  assert.equal(
    commandOf(result, COMMANDS.OPEN_IDLE_SESSION).at.getTime(),
    agoSeconds(1).getTime()
  );
  assert.equal(new Date(result.state.lastInputAt).getTime(), lastInputAt.getTime());
});

test("HID reset in the seconds after confirm does not end idle", () => {
  const lastInputAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(2),
      lastInputAt,
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(0) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(result.commands, []);
  assert.equal(new Date(result.state.lastInputAt).getTime(), lastInputAt.getTime());
});

test("popup click with HID idle 0 within 15s does not fake a return to work", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(8),
      lastInputAt: agoSeconds(400),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(0), idleSeconds: 0 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(result.commands, []);
});

test("any input ends confirmed idle automatically, with no second popup", () => {
  const returnedAt = agoSeconds(3);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(600),
      activeIdleSessionId: "idle-1",
      lastPopupAt: agoSeconds(660),
    },
    signals: { lastInputAt: returnedAt, idleSeconds: 0 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  assert.deepEqual(typesOf(result), [COMMANDS.CLOSE_IDLE_SESSION]);

  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.endReason, "input_resumed");
  assert.equal(closed.at.getTime(), returnedAt.getTime());
  assert.equal(result.state.popupExpiresAt, null);
});

test("confirmed idle persists while there is still no input", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(600),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(1200) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(result.commands, []);
});

test("a heartbeat during confirmed idle is not treated as work", () => {
  const lastInputAt = agoSeconds(1200);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(600),
      lastInputAt,
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(0) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(result.commands, []);
  assert.equal(new Date(result.state.lastInputAt).getTime(), lastInputAt.getTime());
});

test("keyboard or mouse within 30 minutes ends confirmed idle at that moment", () => {
  const returnedAt = agoSeconds(12 * 60);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(20 * 60),
      lastInputAt: agoSeconds(26 * 60),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: returnedAt, idleSeconds: 0 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.endReason, "input_resumed");
  assert.equal(closed.at.getTime(), returnedAt.getTime());
});

test("HID idle of 0 ends confirmed idle even when AFK last-input is still before idle started", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(20 * 60),
      lastInputAt: agoSeconds(26 * 60),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(26 * 60), idleSeconds: 0 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.endReason, "input_resumed");
  assert.ok(closed.at.getTime() >= agoSeconds(1).getTime());
});

test("a late tick never bills more than idleMax seconds of confirmed idle", () => {
  const started = agoSeconds(CONFIG.idleMaxSeconds + 90);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: started,
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: started, idleSeconds: CONFIG.idleMaxSeconds + 90 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.at.getTime(), started.getTime() + CONFIG.idleMaxSeconds * 1000);
  assert.ok(closed.at.getTime() - started.getTime() === CONFIG.idleMaxSeconds * 1000);
});

test("the idle cap does not apply to an open break", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(CONFIG.idleMaxSeconds + 60),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(1), idleSeconds: 0 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(result.commands, []);
});

test("confirmed idle without a session repairs the missing session", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.CONFIRMED_IDLE, stateSince: agoSeconds(600) },
    signals: { lastInputAt: agoSeconds(1200) },
  });
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_IDLE_SESSION]);
});

test("input during a break does not end the break", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(300),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(1) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(result.commands, []);
});

test("a long break never turns into idle; past the cap it becomes left", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(5400),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(5400) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.notEqual(result.state.state, ACTIVITY_STATES.OFFLINE);
  assert.deepEqual(typesOf(result), [COMMANDS.CLOSE_BREAK_SESSION]);
  assert.equal(commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).endReason, "cap");
  assert.equal(
    commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).at.getTime(),
    agoSeconds(5400).getTime() + CONFIG.breakMaxSeconds * 1000
  );
});

test("Resume Work ends the break and returns to working", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(1800),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(1800), intent: INTENTS.RESUME_WORK },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  assert.deepEqual(typesOf(result), [COMMANDS.CLOSE_BREAK_SESSION]);
  assert.equal(commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).endReason, "resumed");
  assert.equal(result.state.lastInputAt.getTime(), NOW.getTime());
});

test("going offline closes an open idle session at the last heartbeat", () => {
  const lastSeenAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(900),
      activeIdleSessionId: "idle-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt, lastInputAt: agoSeconds(1500) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.OFFLINE);
  assert.deepEqual(typesOf(result), [COMMANDS.CLOSE_IDLE_SESSION]);

  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.at.getTime(), lastSeenAt.getTime());
  assert.equal(closed.status, "closed_offline");
  assert.equal(closed.endReason, "offline_gap");
});

test("a stale lastSeen from before confirm does not wipe idle to 0s", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(10),
      lastInputAt: agoSeconds(400),
      activeIdleSessionId: "idle-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt: agoSeconds(40), lastInputAt: agoSeconds(400) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.ok(!typesOf(result).includes(COMMANDS.CLOSE_IDLE_SESSION));
});

test("a lastSeen equal to confirm time does not create a 0s offline close", () => {
  const confirmedAt = agoSeconds(8);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: confirmedAt,
      lastInputAt: agoSeconds(400),
      activeIdleSessionId: "idle-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt: confirmedAt, lastInputAt: agoSeconds(400) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.ok(!typesOf(result).includes(COMMANDS.CLOSE_IDLE_SESSION));
});

test("confirmed idle from days ago with no heartbeats becomes offline untracked", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(11 * 24 * 3600),
      lastInputAt: agoSeconds(11 * 24 * 3600),
      activeIdleSessionId: "idle-1",
    },
    signals: {
      presence: PRESENCE.OFFLINE,
      lastSeenAt: agoSeconds(11 * 24 * 3600 + 40),
      lastInputAt: agoSeconds(11 * 24 * 3600),
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.OFFLINE);
  assert.equal(commandOf(result, COMMANDS.CLOSE_IDLE_SESSION).status, "closed_offline");
});

test("going offline keeps an open break and stays on break", () => {
  const lastSeenAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(900),
      activeBreakSessionId: "break-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.ok(!typesOf(result).includes(COMMANDS.CLOSE_BREAK_SESSION));
  assert.deepEqual(result.commands, []);
});

test("an offline gap never opens an idle session", () => {
  const result = run({
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt: agoSeconds(3600), lastInputAt: agoSeconds(4000) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.OFFLINE);
  assert.deepEqual(result.commands, []);
});

test("going offline dismisses a pending popup", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(30),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(30),
      popupExpiresAt: agoSeconds(-30),
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt: agoSeconds(310) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.OFFLINE);
  assert.deepEqual(typesOf(result), [COMMANDS.DISMISS_POPUP]);
});

test("waking up returns to working, resets the input baseline and shows no popup", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.OFFLINE, stateSince: agoSeconds(7200) },
    signals: { lastInputAt: agoSeconds(7300) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
  assert.deepEqual(result.commands, []);
  assert.equal(result.state.lastInputAt.getTime(), NOW.getTime());
});

test("waking up still honours an explicit Start Break", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.OFFLINE, stateSince: agoSeconds(7200) },
    signals: { lastInputAt: agoSeconds(7300), intent: INTENTS.START_BREAK },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_BREAK_SESSION]);
});

test("with the popup disabled the idle timeout confirms idle directly", () => {
  const result = run({
    signals: { lastInputAt: agoSeconds(400) },
    config: { ...CONFIG, popupEnabled: false },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_IDLE_SESSION]);
  assert.equal(commandOf(result, COMMANDS.OPEN_IDLE_SESSION).reason, "popup_disabled");
});

test("an unanswered prompt whose countdown has elapsed confirms idle instead of waiting to re-prompt", () => {
  const lastPopupAt = agoSeconds(90);
  const result = run({
    state: { state: ACTIVITY_STATES.POSSIBLE_IDLE, stateSince: agoSeconds(90), lastPopupAt },
    signals: { lastInputAt: agoSeconds(400) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_IDLE_SESSION]);
  assert.equal(
    commandOf(result, COMMANDS.OPEN_IDLE_SESSION).at.getTime(),
    lastPopupAt.getTime() + CONFIG.popupCountdownSeconds * 1000
  );
});

test("the popup is not re-shown while its countdown is still running", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(20),
      lastPopupAt: agoSeconds(20),
    },
    signals: { lastInputAt: agoSeconds(400) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.POSSIBLE_IDLE);
  assert.deepEqual(result.commands, []);
});

test("confirm_idle is idempotent once the session exists", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(60),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(500), intent: INTENTS.CONFIRM_IDLE },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(result.commands, []);
});

test("confirm_idle from the agent opens the session the reaper would have opened", () => {
  const lastInputAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(60),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(60),
      popupExpiresAt: agoSeconds(1),
    },
    signals: { lastInputAt, intent: INTENTS.CONFIRM_IDLE },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.deepEqual(typesOf(result), [COMMANDS.OPEN_IDLE_SESSION, COMMANDS.DISMISS_POPUP]);
  assert.equal(commandOf(result, COMMANDS.OPEN_IDLE_SESSION).at.getTime(), agoSeconds(1).getTime());
});

test("idle never starts in the future when input is very recent", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      stateSince: agoSeconds(60),
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(60),
      popupExpiresAt: agoSeconds(1),
    },
    signals: { lastInputAt: agoSeconds(10), intent: INTENTS.CONFIRM_IDLE },
  });

  assert.ok(commandOf(result, COMMANDS.OPEN_IDLE_SESSION).at.getTime() <= NOW.getTime());
});

test("stateSince only moves when the state actually changes", () => {
  const stateSince = agoSeconds(90);
  const result = run({
    state: { state: ACTIVITY_STATES.PASSIVE_WORK, stateSince },
    signals: { lastInputAt: agoSeconds(200) },
  });

  assert.equal(result.changed, false);
  assert.equal(result.state.stateSince.getTime(), stateSince.getTime());
});

const WORKDAY = {
  workStartTime: "09:00",
  workEndTime: "18:00",
  timeZone: "UTC",
};

test("confirmed idle starts at the popup timeout", () => {
  const lastInputAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.POSSIBLE_IDLE,
      popupNonce: "nonce-1",
      popupShownAt: agoSeconds(60),
      popupExpiresAt: agoSeconds(40),
    },
    signals: { lastInputAt },
  });
  assert.equal(result.state.state, ACTIVITY_STATES.CONFIRMED_IDLE);
  assert.equal(commandOf(result, COMMANDS.OPEN_IDLE_SESSION).at.getTime(), agoSeconds(40).getTime());
});

test("idle cap closes the session at exactly popup-timeout + idleMax and goes LEFT", () => {
  const lastInputAt = agoSeconds(CONFIG.idleTimeoutSeconds + CONFIG.idleMaxSeconds + 30);
  const expectedCap = agoSeconds(20);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(CONFIG.idleMaxSeconds + 20),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.notEqual(result.state.state, ACTIVITY_STATES.OFFLINE);
  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.endReason, "cap");
  assert.equal(closed.at.getTime(), expectedCap.getTime());
});

test("a heartbeat after LEFT does not resume working", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.LEFT,
      stateSince: agoSeconds(120),
      lastInputAt: agoSeconds(600),
    },
    signals: { lastInputAt: agoSeconds(600) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.deepEqual(result.commands, []);
});

test("fresh input after LEFT inside work hours resumes working", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.LEFT,
      stateSince: agoSeconds(120),
    },
    signals: { lastInputAt: agoSeconds(2), idleSeconds: 0, schedule: WORKDAY },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.WORKING);
});

test("fresh input after LEFT outside work hours stays LEFT", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.LEFT,
      stateSince: agoSeconds(120),
    },
    signals: {
      lastInputAt: agoSeconds(1),
      schedule: { workStartTime: "09:00", workEndTime: "09:30", timeZone: "UTC" },
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
});

test("before work start the employee is LEFT and no idle session opens", () => {
  const result = run({
    signals: {
      lastInputAt: agoSeconds(10),
      schedule: { workStartTime: "11:00", workEndTime: "18:00", timeZone: "UTC" },
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.ok(!typesOf(result).includes(COMMANDS.OPEN_IDLE_SESSION));
});

test("workday end closes idle at the work-end instant and goes LEFT not OFFLINE", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(120),
      activeIdleSessionId: "idle-1",
    },
    signals: {
      lastInputAt: agoSeconds(900),
      schedule: { workStartTime: "08:00", workEndTime: "09:30", timeZone: "UTC" },
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.notEqual(result.state.state, ACTIVITY_STATES.OFFLINE);
  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.endReason, "schedule");
  assert.equal(closed.at.toISOString(), "2026-03-02T09:30:00.000Z");
});

test("workday end closes an active break", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(600),
      activeBreakSessionId: "break-1",
    },
    signals: {
      schedule: { workStartTime: "08:00", workEndTime: "09:30", timeZone: "UTC" },
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.equal(commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).endReason, "schedule");
});

test("workday end stops working without opening idle or break", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.WORKING, stateSince: agoSeconds(3600) },
    signals: {
      lastInputAt: agoSeconds(5),
      schedule: { workStartTime: "08:00", workEndTime: "09:30", timeZone: "UTC" },
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.deepEqual(result.commands, []);
});

test("sign-out closes idle immediately as LEFT", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(60),
      activeIdleSessionId: "idle-1",
    },
    signals: { lastInputAt: agoSeconds(400), intent: INTENTS.LEAVE },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.equal(commandOf(result, COMMANDS.CLOSE_IDLE_SESSION).endReason, "logout");
  assert.equal(commandOf(result, COMMANDS.CLOSE_IDLE_SESSION).at.getTime(), NOW.getTime());
});

test("sign-out closes break immediately as LEFT", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(60),
      activeBreakSessionId: "break-1",
    },
    signals: { intent: INTENTS.LEAVE },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.equal(commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).endReason, "logout");
});

test("break continues while heartbeats keep arriving (screen lock / display off)", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(1800),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(1800) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(result.commands, []);
});

test("true offline during break keeps the break open until resume or cap", () => {
  const lastSeenAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(900),
      activeBreakSessionId: "break-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.ok(!typesOf(result).includes(COMMANDS.CLOSE_BREAK_SESSION));
});

test("break cap still applies while the device is offline (asleep)", () => {
  const started = agoSeconds(CONFIG.breakMaxSeconds + 30);
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: started,
      activeBreakSessionId: "break-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt: agoSeconds(400), lastInputAt: started },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.equal(commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).endReason, "cap");
  assert.equal(
    commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).at.getTime(),
    started.getTime() + CONFIG.breakMaxSeconds * 1000
  );
});

test("waking with an open break restores BREAK not WORKING", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.OFFLINE,
      stateSince: agoSeconds(600),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(700) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.ok(!typesOf(result).includes(COMMANDS.CLOSE_BREAK_SESSION));
});

test("waking after work hours becomes LEFT not WORKING", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.OFFLINE, stateSince: agoSeconds(7200) },
    signals: {
      lastInputAt: agoSeconds(7300),
      schedule: { workStartTime: "08:00", workEndTime: "09:30", timeZone: "UTC" },
    },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.notEqual(result.state.lastInputAt?.getTime?.() || 0, NOW.getTime());
});

test("break cap closes exactly at stateSince + breakMaxSeconds", () => {
  const started = agoSeconds(CONFIG.breakMaxSeconds + 15);
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: started,
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: started },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.LEFT);
  assert.equal(
    commandOf(result, COMMANDS.CLOSE_BREAK_SESSION).at.getTime(),
    started.getTime() + CONFIG.breakMaxSeconds * 1000
  );
});

test("keyboard or mouse during a break does not end the break", () => {
  const result = run({
    state: {
      state: ACTIVITY_STATES.BREAK,
      stateSince: agoSeconds(120),
      activeBreakSessionId: "break-1",
    },
    signals: { lastInputAt: agoSeconds(0), idleSeconds: 0 },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.BREAK);
  assert.deepEqual(result.commands, []);
});

test("lid close / offline while working opens no idle session", () => {
  const result = run({
    state: { state: ACTIVITY_STATES.WORKING, stateSince: agoSeconds(60), lastInputAt: agoSeconds(10) },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt: agoSeconds(400) },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.OFFLINE);
  assert.ok(!typesOf(result).includes(COMMANDS.OPEN_IDLE_SESSION));
});

test("offline after confirmed idle closes at lastSeen, not after it", () => {
  const lastSeenAt = agoSeconds(400);
  const result = run({
    state: {
      state: ACTIVITY_STATES.CONFIRMED_IDLE,
      stateSince: agoSeconds(900),
      activeIdleSessionId: "idle-1",
    },
    signals: { presence: PRESENCE.OFFLINE, lastSeenAt },
  });

  assert.equal(result.state.state, ACTIVITY_STATES.OFFLINE);
  const closed = commandOf(result, COMMANDS.CLOSE_IDLE_SESSION);
  assert.equal(closed.at.getTime(), lastSeenAt.getTime());
  assert.ok(closed.at.getTime() < NOW.getTime());
});
