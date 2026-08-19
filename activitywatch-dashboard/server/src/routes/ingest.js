import { Router } from "express";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { Device } from "../models/Device.js";
import { parseBucketId, eventTypeForClient } from "../utils/bucket.js";
import { ingestLastSeenUpdate } from "../utils/presence.js";
import { emitActivity } from "../sockets/index.js";
import { ingestLimiter } from "../middleware/rateLimit.js";
import { ingestAuthChain } from "../middleware/ingestAuth.js";
import { validate } from "../middleware/validate.js";
import { ingestEventSchema } from "../validation/ingestSchema.js";
import { ApiError } from "../middleware/error.js";

export const ingestRouter = Router();

// Receives forwarded ActivityWatch heartbeats. Attribution:
//   Valid employee Bearer (desktop login) → userId from token/session.
// Without a signed-in employee, ingest is rejected — no unclaimed (userId: null) rows.
ingestRouter.post(
  "/events/ingest",
  ingestLimiter,
  ...ingestAuthChain,
  validate(ingestEventSchema),
  async (req, res, next) => {
    try {
      if (!req.auth?.id) {
        throw new ApiError(401, "Employee login required to ingest activity");
      }

      const { source, bucket_id: bucketId, event } = req.body;

      const { client, hostname } = parseBucketId(bucketId);
      const start = new Date(event.timestamp);
      const duration = event.duration;

      const bodyDeviceId = req.body.deviceId || null;
      const bodySessionId = req.body.sessionId || null;

      let device = null;
      if (bodyDeviceId) {
        device = await Device.findOne({ deviceId: bodyDeviceId })
          .select("deviceId hostname")
          .lean();
      }
      if (!device) {
        device = await Device.findOne({ hostname }).select("deviceId hostname").lean();
      }

      const userId = req.auth.id;
      const sessionId = req.auth.sessionId || bodySessionId || null;
      const deviceId = bodyDeviceId || device?.deviceId || null;

      if (bodyDeviceId && req.auth.deviceId && bodyDeviceId !== req.auth.deviceId) {
        throw new ApiError(403, "Device ID does not match this session");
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

      // Presence is "the machine contacted us now", not the event's historical
      // timestamp. Flushing a queued hour-old window event with $set lastSeen=start
      // rewinds lastSeen and flaps the device offline on every 15s Devices poll.
      const seenAt = new Date();
      const deviceUpdate = {
        ...ingestLastSeenUpdate(seenAt, start),
        $addToSet: { clients: client },
        ...(isNewEvent ? { $inc: { eventCount: 1, totalDuration: duration } } : {}),
      };
      if (deviceId) deviceUpdate.$set = { deviceId };

      await Device.updateOne({ hostname }, deviceUpdate, { upsert: true });

      emitActivity(stored.toObject());
      res.status(201).json({ id: stored.id });
    } catch (error) {
      next(error);
    }
  }
);
