import { Router } from "express";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { Device } from "../models/Device.js";
import { parseBucketId, eventTypeForClient } from "../utils/bucket.js";
import { emitActivity } from "../sockets/index.js";
import { ingestLimiter } from "../middleware/rateLimit.js";

export const ingestRouter = Router();

// Receives forwarded ActivityWatch heartbeats. This is the integration seam with
// the upstream aw-server forwarder (forwarder.py -> BACKEND_URL). Events are
// attributed to an employee by resolving the device's assigned user.
ingestRouter.post("/events/ingest", ingestLimiter, async (req, res, next) => {
  try {
    const { source, bucket_id: bucketId, event } = req.body;
    if (!source || !bucketId || !event?.timestamp) {
      return res.status(400).json({ error: "Expected source, bucket_id, and event.timestamp" });
    }

    const { client, hostname } = parseBucketId(bucketId);
    const start = new Date(event.timestamp);
    const duration = Number(event.duration) || 0;

    // Resolve the employee that owns this device (null until an admin assigns it).
    const device = await Device.findOne({ hostname }).select("assignedUserId").lean();
    const userId = device?.assignedUserId || null;

    const doc = {
      source,
      bucketId,
      client,
      hostname,
      userId,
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

    await Device.updateOne(
      { hostname },
      {
        $set: { lastSeen: start },
        $min: { firstSeen: start },
        $addToSet: { clients: client },
        ...(isNewEvent ? { $inc: { eventCount: 1, totalDuration: duration } } : {}),
      },
      { upsert: true }
    );

    emitActivity(stored.toObject());
    res.status(201).json({ id: stored.id });
  } catch (error) {
    next(error);
  }
});
