import { Router } from "express";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { Device } from "../models/Device.js";
import { parseBucketId, eventTypeForClient } from "../utils/bucket.js";
import { emitActivity } from "../sockets/index.js";
import { ingestLimiter } from "../middleware/rateLimit.js";
import { optionalBearerAuth } from "../middleware/optionalBearerAuth.js";

export const ingestRouter = Router();

// Receives forwarded ActivityWatch heartbeats. Attribution priority:
//   1. Valid Bearer token (employee login) → userId from token
//   2. Legacy: hostname → Device.assignedUserId
//   3. else null (unclaimed)
// Watchers and collection are unchanged; only identity annotation is accepted here.
ingestRouter.post("/events/ingest", ingestLimiter, optionalBearerAuth, async (req, res, next) => {
  try {
    const { source, bucket_id: bucketId, event } = req.body;
    if (!source || !bucketId || !event?.timestamp) {
      return res.status(400).json({ error: "Expected source, bucket_id, and event.timestamp" });
    }

    const { client, hostname } = parseBucketId(bucketId);
    const start = new Date(event.timestamp);
    const duration = Number(event.duration) || 0;

    const bodyDeviceId =
      typeof req.body.deviceId === "string" && req.body.deviceId.trim()
        ? req.body.deviceId.trim()
        : null;
    const bodySessionId =
      typeof req.body.sessionId === "string" && req.body.sessionId.trim()
        ? req.body.sessionId.trim()
        : null;

    let device = null;
    if (bodyDeviceId) {
      device = await Device.findOne({ deviceId: bodyDeviceId })
        .select("assignedUserId deviceId hostname")
        .lean();
    }
    if (!device) {
      device = await Device.findOne({ hostname }).select("assignedUserId deviceId hostname").lean();
    }

    let userId = null;
    let sessionId = null;
    const deviceId = bodyDeviceId || device?.deviceId || null;

    if (req.auth?.id) {
      userId = req.auth.id;
      sessionId = bodySessionId || req.auth.sessionId || null;
    } else {
      userId = device?.assignedUserId || null;
      sessionId = bodySessionId || null;
    }

    const doc = {
      source,
      bucketId,
      client,
      hostname,
      userId,
      deviceId,
      sessionId,
      eventType: eventTypeForClient(client),
      eventTimestamp: start,
      endTimestamp: new Date(start.getTime() + duration * 1000),
      duration,
      data: event.data || {},
    };

    const result = await ActivityEvent.findOneAndUpdate(
      { bucketId, eventTimestamp: start },
      doc,
      { upsert: true, returnDocument: "after", includeResultMetadata: true, setDefaultsOnInsert: true }
    );
    const stored = result.value;
    const isNewEvent = !result.lastErrorObject?.updatedExisting;

    const deviceUpdate = {
      $set: { lastSeen: start },
      $min: { firstSeen: start },
      $addToSet: { clients: client },
      ...(isNewEvent ? { $inc: { eventCount: 1, totalDuration: duration } } : {}),
    };
    if (deviceId) deviceUpdate.$set.deviceId = deviceId;
    // Only stamp assignedUserId from a verified Bearer login when the device has none yet.
    if (req.auth?.id && !device?.assignedUserId) {
      deviceUpdate.$set.assignedUserId = req.auth.id;
    }

    await Device.updateOne({ hostname }, deviceUpdate, { upsert: true });

    emitActivity(stored.toObject());
    res.status(201).json({ id: stored.id });
  } catch (error) {
    next(error);
  }
});
