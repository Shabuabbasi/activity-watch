import mongoose from "mongoose";

const MAX_PAGE_SIZE = 200;

function secondsBetween(start, end) {
  return Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000));
}

// Aggregation pipelines do not cast values against the schema, so ids arriving as
// strings from the API layer have to be converted explicitly.
function toObjectIds(values) {
  return values.map((value) =>
    typeof value === "string" ? new mongoose.Types.ObjectId(value) : value
  );
}

// Idle and break sessions are the same shape of interval record with different
// domain rules, so the Mongoose access is implemented once here and specialised by
// the two repositories that own each collection.
export function createSessionStore(Model) {
  // Upsert on (deviceId, status: "active"): a retried open command converges on the
  // single session that is already running instead of creating a duplicate.
  async function openSession({ deviceId, hostname, userId, startTime, reason, metadata = {} }) {
    return Model.findOneAndUpdate(
      { deviceId, status: "active" },
      {
        $setOnInsert: {
          deviceId,
          hostname,
          userId: userId || null,
          startTime,
          reason,
          status: "active",
          durationSeconds: 0,
          metadata,
        },
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    ).lean();
  }

  // Guarded on status:"active" so two concurrent closers converge on one outcome.
  async function closeSession({ deviceId, endTime, endReason, status = "ended" }) {
    const open = await Model.findOne({ deviceId, status: "active" }).lean();
    if (!open) return null;

    // Clock skew or an offline boundary before the start must not yield negative time.
    const boundedEnd = new Date(Math.max(new Date(endTime).getTime(), new Date(open.startTime).getTime()));
    const durationSeconds = secondsBetween(open.startTime, boundedEnd);

    // A 0s session is not idle (or break): confirm and close landed on the same
    // second. Drop the row so attendance counts and reports never include it.
    if (durationSeconds === 0) {
      await Model.deleteOne({ _id: open._id, status: "active" });
      return null;
    }

    return Model.findOneAndUpdate(
      { _id: open._id, status: "active" },
      {
        $set: {
          endTime: boundedEnd,
          endReason,
          status,
          durationSeconds,
        },
      },
      { returnDocument: "after" }
    ).lean();
  }

  async function listSessions({ userId, deviceId, hostname, from, to, status, page = 1, pageSize = 50 }) {
    const filter = {};
    if (userId) filter.userId = userId;
    if (deviceId) filter.deviceId = deviceId;
    if (hostname) filter.hostname = hostname;
    if (status) filter.status = status;
    // Overlap semantics: any session touching the window is included.
    if (to) filter.startTime = { $lte: new Date(to) };
    if (from) {
      filter.$and = [{ $or: [{ endTime: null }, { endTime: { $gte: new Date(from) } }] }];
    }
    // Hide 0s offline-boundary ghosts (confirm + stale lastSeen on the same second).
    filter.$and = [
      ...(filter.$and || []),
      { $or: [{ status: "active" }, { durationSeconds: { $gt: 0 } }] },
    ];

    const limit = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);
    const skip = (Math.max(1, page) - 1) * limit;

    const [items, total] = await Promise.all([
      Model.find(filter).sort({ startTime: -1 }).skip(skip).limit(limit).lean(),
      Model.countDocuments(filter),
    ]);

    return { items, total, page: Math.max(1, page), pageSize: limit };
  }

  // Every session touching [from, to]. Callers turn these into intervals and subtract
  // them from credited work, which a bare per-user total cannot express: idle and break
  // time may only ever remove time that was credited in the first place.
  async function findOverlapping({ userIds, deviceIds, from, to }) {
    const filter = {};
    if (to) filter.startTime = { $lt: new Date(to) };
    if (from) filter.$or = [{ endTime: null }, { endTime: { $gt: new Date(from) } }];
    if (userIds) filter.userId = { $in: toObjectIds(userIds) };
    if (deviceIds) filter.deviceId = { $in: toObjectIds(deviceIds) };

    const rows = await Model.find(filter)
      .select("userId deviceId startTime endTime status durationSeconds")
      .sort({ startTime: 1 })
      .lean();

    return rows.filter((session) => {
      if (session.status === "active") return true;
      if (Number(session.durationSeconds) > 0) return true;
      if (!session.endTime) return true;
      return secondsBetween(session.startTime, session.endTime) > 0;
    });
  }

  return { openSession, closeSession, listSessions, findOverlapping };
}
