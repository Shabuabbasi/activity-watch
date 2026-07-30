import { ActivityEvent } from "../models/ActivityEvent.js";
import { Device } from "../models/Device.js";
import crypto from "node:crypto";

// Idempotent startup migrations that bring pre-existing events up to the current
// schema and keep the Device collection consistent. Safe to run on every boot.
export async function runMigrations() {
  // Backfill client/hostname/eventType/endTimestamp on legacy events.
  await ActivityEvent.updateMany(
    {
      $or: [
        { hostname: { $exists: false } },
        { hostname: null },
        { eventType: { $exists: false } },
        { endTimestamp: { $exists: false } },
      ],
    },
    [
      {
        $set: {
          client: {
            $let: {
              vars: { idx: { $indexOfBytes: ["$bucketId", "_"] } },
              in: {
                $cond: [
                  { $eq: ["$$idx", -1] },
                  "$bucketId",
                  { $substrBytes: ["$bucketId", 0, "$$idx"] },
                ],
              },
            },
          },
          hostname: {
            $let: {
              vars: { idx: { $indexOfBytes: ["$bucketId", "_"] } },
              in: {
                $cond: [
                  { $eq: ["$$idx", -1] },
                  "unknown",
                  { $substrBytes: ["$bucketId", { $add: ["$$idx", 1] }, { $strLenBytes: "$bucketId" }] },
                ],
              },
            },
          },
        },
      },
      {
        $set: {
          eventType: {
            $switch: {
              branches: [
                { case: { $regexMatch: { input: "$client", regex: "window" } }, then: "currentwindow" },
                { case: { $regexMatch: { input: "$client", regex: "afk" } }, then: "afkstatus" },
                { case: { $regexMatch: { input: "$client", regex: "web" } }, then: "web.tab.current" },
              ],
              default: "unknown",
            },
          },
          endTimestamp: {
            $add: ["$eventTimestamp", { $multiply: [{ $ifNull: ["$duration", 0] }, 1000] }],
          },
        },
      },
    ],
    { updatePipeline: true }
  );

  // Rebuild Device counters from events. $merge needs the unique index to exist.
  await Device.init();
  await ActivityEvent.aggregate([
    {
      $group: {
        _id: "$hostname",
        clients: { $addToSet: "$client" },
        eventCount: { $sum: 1 },
        totalDuration: { $sum: "$duration" },
        firstSeen: { $min: "$eventTimestamp" },
        lastSeen: { $max: "$eventTimestamp" },
      },
    },
    {
      $project: {
        _id: 0,
        hostname: "$_id",
        clients: 1,
        eventCount: 1,
        totalDuration: 1,
        firstSeen: 1,
        lastSeen: 1,
      },
    },
    // whenMatched:merge preserves fields we own (e.g. assignedUserId, deviceId).
    { $merge: { into: "devices", on: "hostname", whenMatched: "merge", whenNotMatched: "insert" } },
  ]);

  // Backfill persistent deviceId for legacy rows created before agent login.
  const missingIds = await Device.find({
    $or: [{ deviceId: { $exists: false } }, { deviceId: null }],
  }).select("_id");
  for (const row of missingIds) {
    await Device.updateOne(
      { _id: row._id, $or: [{ deviceId: { $exists: false } }, { deviceId: null }] },
      { $set: { deviceId: crypto.randomUUID() } }
    );
  }

  // Re-attribute events for any device that already has an assigned user but has
  // events missing userId (e.g. events ingested before assignment / this upgrade).
  const assigned = await Device.find({ assignedUserId: { $ne: null } })
    .select("hostname assignedUserId deviceId")
    .lean();
  for (const device of assigned) {
    await ActivityEvent.updateMany(
      { hostname: device.hostname, userId: null },
      { userId: device.assignedUserId, ...(device.deviceId ? { deviceId: device.deviceId } : {}) }
    );
  }
}
