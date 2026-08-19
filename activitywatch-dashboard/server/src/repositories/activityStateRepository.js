import { ActivityState } from "../models/ActivityState.js";
import { ACTIVITY_STATES } from "../utils/idleDefaults.js";

// One document per device. Created on first signal (agent heartbeat or sweep) so no
// migration is needed when a new machine reports in. Deliberately insert-only: for an
// existing device this is a no-op, and applyTransition keeps userId current on every
// tick, so a device reassignment is picked up without an extra write here.
export async function ensureForDevice({ deviceId, hostname, userId = null }) {
  return ActivityState.findOneAndUpdate(
    { deviceId },
    {
      $setOnInsert: {
        hostname,
        userId: userId || null,
        state: ACTIVITY_STATES.WORKING,
        stateSince: new Date(),
      },
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  ).lean();
}

export async function findByDeviceId(deviceId) {
  return ActivityState.findOne({ deviceId }).lean();
}

export async function findByUserIds(userIds) {
  return ActivityState.find({ userId: { $in: userIds } }).lean();
}

export async function findByDeviceObjectIds(deviceObjectIds) {
  return ActivityState.find({ deviceId: { $in: deviceObjectIds } }).lean();
}

export async function findByUserId(userId) {
  return ActivityState.find({ userId }).sort({ lastSignalAt: -1 }).lean();
}

// Optimistic concurrency: the write only lands if nobody else transitioned the
// device since it was read. Callers re-read and retry on a miss.
export async function applyTransition({ deviceId, expectedRevision, set }) {
  return ActivityState.findOneAndUpdate(
    { deviceId, revision: expectedRevision },
    { $set: set, $inc: { revision: 1 } },
    { returnDocument: "after" }
  ).lean();
}

// Sweep candidates ordered oldest-lease-first so a bounded batch always makes
// progress across the whole fleet.
export async function listSweepCandidates({ limit, leaseCutoff }) {
  return ActivityState.find({
    $or: [{ sweepClaimedAt: null }, { sweepClaimedAt: { $lte: leaseCutoff } }],
  })
    .sort({ sweepClaimedAt: 1 })
    .limit(limit)
    .lean();
}

// Per-document lease. Returns null when another API instance already claimed it,
// which is how concurrent reapers stay off each other's devices.
export async function claimForSweep({ deviceId, leaseCutoff, now }) {
  return ActivityState.findOneAndUpdate(
    {
      deviceId,
      $or: [{ sweepClaimedAt: null }, { sweepClaimedAt: { $lte: leaseCutoff } }],
    },
    { $set: { sweepClaimedAt: now } },
    { returnDocument: "after" }
  ).lean();
}
