import { Device } from "../models/Device.js";
import { Session } from "../models/Session.js";
import { ActivityState } from "../models/ActivityState.js";
import { PRESENCE, presenceFor, latestAliveAt } from "../utils/presence.js";
import { ACTIVITY_STATES } from "../utils/idleDefaults.js";
import { resolveConfig } from "./configService.js";
import { applySignals, deriveSignalsFromEvents, resolveUserIdForDevice } from "./idleService.js";
import * as activityStateRepository from "../repositories/activityStateRepository.js";

// Bounded periodic sweeper. There is deliberately no per-user timer in the API
// process: every device is re-evaluated by this job, in batches, with a per-document
// lease so several API instances can run it side by side without doubling work.
//
// It owns the two guarantees the desktop popup cannot provide on its own:
//   1. Server-side countdown enforcement — an unanswered prompt (screen off, display
//      asleep, locked machine, agent not installed) still becomes CONFIRMED_IDLE.
//   2. Offline session closing — open idle/break sessions are closed at the device's
//      last heartbeat so nothing accumulates across a sleep/suspend gap.

const DEFAULTS = {
  intervalMs: 15_000,
  batchSize: 400,
  bootstrapBatchSize: 200,
  concurrency: 16,
};

let timer = null;
let sweeping = false;
let options = { ...DEFAULTS };

export function configureIdleReaper(overrides = {}) {
  options = { ...DEFAULTS, ...overrides };
  return options;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

// Create state documents for machines with an active agent session but no state yet.
async function bootstrapMissingStates(now) {
  const config = await resolveConfig(null);
  const cutoff = new Date(now.getTime() - config.offlineThresholdSeconds * 1000);

  const sessions = await Session.find({
    kind: "agent",
    refreshExpiresAt: { $gt: now },
  })
    .select("deviceId userId")
    .limit(options.bootstrapBatchSize)
    .lean();

  let bootstrapped = 0;
  for (const session of sessions) {
    if (!session.deviceId) continue;

    const device = await Device.findOne({
      deviceId: session.deviceId,
      lastSeen: { $gte: cutoff },
    }).lean();
    if (!device) continue;

    const existing = await ActivityState.findOne({ deviceId: device._id }).lean();
    if (existing) continue;

    await activityStateRepository.ensureForDevice({
      deviceId: device._id,
      hostname: device.hostname,
      userId: session.userId,
    });
    bootstrapped += 1;
  }

  return bootstrapped;
}

async function evaluate({ state, now }) {
  const device = await Device.findById(state.deviceId).lean();
  if (!device) return { skipped: true };

  const userId = await resolveUserIdForDevice(device);
  const config = await resolveConfig(null);
  const lastAlive = latestAliveAt(device.lastSeen, state.lastSignalAt);
  const presence = presenceFor(lastAlive, config.offlineThresholdSeconds * 1000, now.getTime());

  // Offline devices are halted without touching the events collection: their time is
  // untracked, and re-reading stale events would only invent input that never happened.
  // Confirmed idle and a pending Activity Check must not treat watcher heartbeats as
  // keyboard/mouse activity; the agent reports real HID, and this sweep only enforces
  // the popup timeout and the idle cap.
  const freezeInput =
    presence === PRESENCE.OFFLINE ||
    Boolean(state.popupExpiresAt) ||
    state.state === ACTIVITY_STATES.CONFIRMED_IDLE ||
    state.state === ACTIVITY_STATES.BREAK;
  const signals = freezeInput
    ? { presence }
    : { presence, ...(await deriveSignalsFromEvents(device.hostname)) };

  await applySignals({ device, userId, signals, now, source: "reaper" });
  return { skipped: false };
}

async function processClaimed(candidates, now, leaseCutoff) {
  let processed = 0;

  await mapWithConcurrency(candidates, options.concurrency, async (candidate) => {
    const claimed = await activityStateRepository.claimForSweep({
      deviceId: candidate.deviceId,
      leaseCutoff,
      now,
    });
    // Another instance owns this device for the current interval.
    if (!claimed) return;
    await evaluate({ state: claimed, now });
    processed += 1;
  });

  return processed;
}

// One sweep: expiring popups first (they are time-critical), then round-robin over
// the rest of the fleet ordered by oldest lease.
export async function sweepOnce(now = new Date()) {
  const leaseCutoff = new Date(now.getTime() - options.intervalMs);

  const duePopups = await ActivityState.find({ popupExpiresAt: { $ne: null, $lte: now } })
    .sort({ popupExpiresAt: 1 })
    .limit(options.batchSize)
    .lean();

  const dueDeviceIds = new Set(duePopups.map((s) => String(s.deviceId)));

  const remaining = Math.max(0, options.batchSize - duePopups.length);
  const rotation = remaining
    ? (await activityStateRepository.listSweepCandidates({ limit: remaining, leaseCutoff })).filter(
        (s) => !dueDeviceIds.has(String(s.deviceId))
      )
    : [];

  const bootstrapped = await bootstrapMissingStates(now);

  // Expiring popups get a shorter lease so confirmation is not postponed by a full
  // interval just because the device happened to be swept a moment ago. The
  // transition itself is idempotent, so an overlapping instance is harmless.
  const popupLeaseCutoff = new Date(now.getTime() - Math.min(options.intervalMs, 5000));
  const [confirmed, processed] = await Promise.all([
    processClaimed(duePopups, now, popupLeaseCutoff),
    processClaimed(rotation, now, leaseCutoff),
  ]);

  return {
    processed: processed + confirmed,
    bootstrapped,
    duePopups: duePopups.length,
    candidates: rotation.length,
  };
}

export function startIdleReaper(overrides = {}) {
  configureIdleReaper(overrides);
  if (timer) return timer;

  const tick = async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      await sweepOnce();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Idle sweep failed:", error.message);
    } finally {
      sweeping = false;
    }
  };

  timer = setInterval(tick, options.intervalMs);
  timer.unref?.();
  // Run once at boot so a restart immediately reconciles anything left open.
  tick();
  return timer;
}

export function stopIdleReaper() {
  if (timer) clearInterval(timer);
  timer = null;
}
