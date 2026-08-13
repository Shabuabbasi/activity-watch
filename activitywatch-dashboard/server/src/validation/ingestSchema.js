import { z } from "zod";

// ActivityWatch heartbeats POSTed to /api/events/ingest by aw-server's forwarder
// (aw_server/forwarder.py) look like:
//   { source: "activitywatch", bucket_id: "aw-watcher-window_host", event: {...},
//     deviceId?, sessionId?, employeeId? }
// where `event` mirrors aw_core.models.Event.to_json_dict():
//   { id?, timestamp: <ISO 8601 string>, duration: <seconds, number>, data: {...} }
// `data` is watcher-specific and intentionally open-ended (ActivityEvent's Mongo
// schema already stores it with strict:false), so we bound its shape/size instead
// of pinning it to one exact set of keys.

const MAX_DATA_KEYS = 40;
const MAX_STRING_VALUE_LENGTH = 4000;
// Generous upper bound for a single heartbeat's duration; real watchers report
// seconds-to-minutes. This only guards against a corrupt/hostile value blowing up
// endTimestamp math or device.totalDuration, never a legitimate event.
const MAX_DURATION_SECONDS = 7 * 24 * 60 * 60;

function isParsableDate(value) {
  return typeof value === "string" && value.trim() !== "" && !Number.isNaN(new Date(value).getTime());
}

// Trim a body-supplied identifier string, or drop it (undefined) if it is not a
// non-empty string — mirrors the previous manual `typeof ... === "string" && .trim()`
// checks in ingest.js so behavior for deviceId/sessionId/employeeId is unchanged.
const trimmedOptionalString = (maxLength) =>
  z
    .any()
    .optional()
    .transform((value) => {
      if (typeof value !== "string") return undefined;
      const trimmed = value.trim();
      return trimmed ? trimmed.slice(0, maxLength) : undefined;
    });

const eventDataPrimitive = z.union([
  z.string().max(MAX_STRING_VALUE_LENGTH),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

// Known fields get their real shape (matches ActivityEvent's dataSchema); any other
// watcher-specific extra (audible, incognito, etc.) is still accepted but must be a
// primitive value, and the object as a whole is capped in key count.
const eventDataSchema = z
  .object({
    app: z.string().max(500).optional(),
    title: z.string().max(2000).optional(),
    url: z.string().max(4000).optional(),
    status: z.enum(["afk", "not-afk"]).optional(),
  })
  .catchall(eventDataPrimitive)
  .refine((value) => Object.keys(value).length <= MAX_DATA_KEYS, {
    message: `event.data may not have more than ${MAX_DATA_KEYS} keys`,
  });

const eventSchema = z.object({
  // Unused server-side (Mongo assigns its own _id) but harmless to accept; zod
  // strips it silently since it's not part of the output shape we use.
  id: z.union([z.string(), z.number()]).optional(),
  timestamp: z
    .string({ required_error: "event.timestamp is required" })
    .min(1)
    .max(64)
    .refine(isParsableDate, { message: "event.timestamp must be a valid date string" }),
  // Same tolerance as the previous `Number(event.duration) || 0`: never reject an
  // event over a malformed/missing duration, just fall back to 0. Only a genuinely
  // unreasonable value is clamped.
  duration: z
    .any()
    .optional()
    .transform((value) => {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) return 0;
      return Math.min(n, MAX_DURATION_SECONDS);
    }),
  data: eventDataSchema.optional().default({}),
});

export const ingestEventSchema = z.object({
  source: z.string({ required_error: "source is required" }).trim().min(1).max(100),
  bucket_id: z.string({ required_error: "bucket_id is required" }).trim().min(1).max(300),
  event: eventSchema,
  deviceId: trimmedOptionalString(200),
  sessionId: trimmedOptionalString(200),
  employeeId: trimmedOptionalString(200),
});
