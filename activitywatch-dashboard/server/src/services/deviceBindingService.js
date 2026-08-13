import crypto from "node:crypto";
import { Device } from "../models/Device.js";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { ApiError } from "../middleware/error.js";

function deviceToJSON(device) {
  if (!device) return null;
  const doc = typeof device.toObject === "function" ? device.toObject() : device;
  return {
    id: String(doc._id),
    deviceId: doc.deviceId || null,
    hostname: doc.hostname,
    os: doc.os || null,
    appVersion: doc.appVersion || null,
    assignedUserId: doc.assignedUserId ? String(doc.assignedUserId) : null,
    lastSeen: doc.lastSeen || null,
    lastLoginAt: doc.lastLoginAt || null,
    boundSessionId: doc.boundSessionId || null,
  };
}

/**
 * Create or update a device record without assigning permanent ownership.
 * deviceId is the stable key; hostname is kept unique for AW bucket compatibility.
 */
export async function upsertDeviceRecord({
  deviceId,
  hostname,
  os = null,
  appVersion = null,
  sessionId = null,
}) {
  if (!deviceId || typeof deviceId !== "string") throw new ApiError(400, "deviceId is required");
  if (!hostname || typeof hostname !== "string") throw new ApiError(400, "hostname is required");

  const normalizedHostname = hostname.trim();
  const normalizedDeviceId = deviceId.trim();
  if (!normalizedHostname || !normalizedDeviceId) {
    throw new ApiError(400, "deviceId and hostname are required");
  }

  const now = new Date();
  let device = await Device.findOne({ deviceId: normalizedDeviceId });

  if (!device) {
    // Prefer claiming an existing hostname row (legacy ingest may have created it).
    device = await Device.findOne({ hostname: normalizedHostname });
    if (device) {
      device.deviceId = normalizedDeviceId;
    } else {
      device = new Device({
        deviceId: normalizedDeviceId,
        hostname: normalizedHostname,
        firstSeen: now,
      });
    }
  } else if (device.hostname !== normalizedHostname) {
    // Hostname renamed on the machine: free the new hostname if it is a stub row.
    const conflict = await Device.findOne({ hostname: normalizedHostname });
    if (conflict && String(conflict._id) !== String(device._id)) {
      await ActivityEvent.updateMany(
        { hostname: conflict.hostname },
        { hostname: device.hostname, deviceId: normalizedDeviceId }
      );
      await Device.deleteOne({ _id: conflict._id });
    }
    device.hostname = normalizedHostname;
  }

  device.os = os || device.os || null;
  device.appVersion = appVersion || device.appVersion || null;
  device.lastLoginAt = now;
  device.lastSeen = now;
  if (sessionId) device.boundSessionId = sessionId;
  if (!device.firstSeen) device.firstSeen = now;

  await device.save();
  return device;
}

export async function findDeviceByDeviceId(deviceId) {
  if (!deviceId) return null;
  return Device.findOne({ deviceId: String(deviceId).trim() });
}

export function newDeviceId() {
  return crypto.randomUUID();
}

export { deviceToJSON };
