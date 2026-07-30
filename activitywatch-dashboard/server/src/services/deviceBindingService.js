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

// Create or update a device and bind it to the authenticated employee.
// deviceId is the stable key; hostname is kept unique for AW bucket compatibility.
export async function bindDeviceToUser({
  userId,
  deviceId,
  hostname,
  os = null,
  appVersion = null,
  sessionId = null,
}) {
  if (!userId) throw new ApiError(400, "userId is required");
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
    // Reinstalls wipe local device-id.txt and mint a new UUID — reclaim the hostname
    // when it is unbound or already owned by this same employee.
    device = await Device.findOne({ hostname: normalizedHostname });
    if (device) {
      if (
        device.deviceId &&
        device.deviceId !== normalizedDeviceId &&
        device.assignedUserId &&
        String(device.assignedUserId) !== String(userId)
      ) {
        throw new ApiError(
          409,
          `Hostname ${normalizedHostname} is bound to another employee`
        );
      }
      device.deviceId = normalizedDeviceId;
    } else {
      device = new Device({
        deviceId: normalizedDeviceId,
        hostname: normalizedHostname,
        firstSeen: now,
      });
    }
  } else if (device.hostname !== normalizedHostname) {
    // Hostname renamed on the machine: free the new hostname if it is an unbound stub.
    const conflict = await Device.findOne({ hostname: normalizedHostname });
    if (conflict && String(conflict._id) !== String(device._id)) {
      if (conflict.assignedUserId && String(conflict.assignedUserId) !== String(userId)) {
        throw new ApiError(409, `Hostname ${normalizedHostname} is bound to another employee`);
      }
      // Merge unbound/same-user stub into this device, then remove the stub.
      await ActivityEvent.updateMany(
        { hostname: conflict.hostname },
        { hostname: device.hostname, deviceId: normalizedDeviceId }
      );
      await Device.deleteOne({ _id: conflict._id });
    }
    device.hostname = normalizedHostname;
  }

  const previousUserId = device.assignedUserId ? String(device.assignedUserId) : null;
  device.assignedUserId = userId;
  device.os = os || device.os || null;
  device.appVersion = appVersion || device.appVersion || null;
  device.lastLoginAt = now;
  device.lastSeen = now;
  if (sessionId) device.boundSessionId = sessionId;
  if (!device.firstSeen) device.firstSeen = now;

  await device.save();

  // Attribute unbound (or previously-other-user) events for this hostname to the binder.
  if (previousUserId !== String(userId)) {
    await ActivityEvent.updateMany(
      {
        hostname: device.hostname,
        $or: [{ userId: null }, ...(previousUserId ? [{ userId: previousUserId }] : [])],
      },
      { userId, deviceId: normalizedDeviceId }
    );
  } else {
    await ActivityEvent.updateMany(
      { hostname: device.hostname, userId: null },
      { userId, deviceId: normalizedDeviceId }
    );
  }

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
