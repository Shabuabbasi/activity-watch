import crypto from "node:crypto";
import { Device } from "../models/Device.js";
import { ActivityEvent } from "../models/ActivityEvent.js";
import { ApiError } from "../middleware/error.js";

export const DEVICE_OWNED_MESSAGE =
  "This device is already assigned to another employee. Please contact your administrator.";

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

/** True when the device has an owner other than userId. */
export function isAssignedToOther(device, userId) {
  if (!device?.assignedUserId) return false;
  if (userId == null) return true;
  return String(device.assignedUserId) !== String(userId);
}

function rejectIfOwnedByOther(device, userId) {
  if (isAssignedToOther(device, userId)) {
    throw new ApiError(409, DEVICE_OWNED_MESSAGE);
  }
}

/**
 * Fail fast before creating a new account when this machine is already owned.
 * Register always requires an unbound device (new users never inherit ownership).
 */
export async function assertDeviceBindable({ deviceId, hostname, userId = null, requireUnassigned = false }) {
  if (!deviceId || typeof deviceId !== "string") throw new ApiError(400, "deviceId is required");
  if (!hostname || typeof hostname !== "string") throw new ApiError(400, "hostname is required");

  const normalizedHostname = hostname.trim();
  const normalizedDeviceId = deviceId.trim();
  if (!normalizedHostname || !normalizedDeviceId) {
    throw new ApiError(400, "deviceId and hostname are required");
  }

  const byDeviceId = await Device.findOne({ deviceId: normalizedDeviceId });
  if (byDeviceId) {
    if (requireUnassigned && byDeviceId.assignedUserId) {
      throw new ApiError(409, DEVICE_OWNED_MESSAGE);
    }
    rejectIfOwnedByOther(byDeviceId, userId);

    if (byDeviceId.hostname !== normalizedHostname) {
      const conflict = await Device.findOne({ hostname: normalizedHostname });
      if (conflict && String(conflict._id) !== String(byDeviceId._id)) {
        if (requireUnassigned && conflict.assignedUserId) {
          throw new ApiError(409, DEVICE_OWNED_MESSAGE);
        }
        rejectIfOwnedByOther(conflict, userId);
      }
    }
    return;
  }

  const byHostname = await Device.findOne({ hostname: normalizedHostname });
  if (byHostname) {
    if (requireUnassigned && byHostname.assignedUserId) {
      throw new ApiError(409, DEVICE_OWNED_MESSAGE);
    }
    rejectIfOwnedByOther(byHostname, userId);
  }
}

// Create or update a device and bind it to the authenticated employee when unbound.
// Once assigned, ownership is sticky: only an admin can unassign/reassign.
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
    // only when it is unbound or already owned by this same employee.
    device = await Device.findOne({ hostname: normalizedHostname });
    if (device) {
      rejectIfOwnedByOther(device, userId);
      device.deviceId = normalizedDeviceId;
    } else {
      device = new Device({
        deviceId: normalizedDeviceId,
        hostname: normalizedHostname,
        firstSeen: now,
      });
    }
  } else {
    rejectIfOwnedByOther(device, userId);

    if (device.hostname !== normalizedHostname) {
      // Hostname renamed on the machine: free the new hostname if it is an unbound stub.
      const conflict = await Device.findOne({ hostname: normalizedHostname });
      if (conflict && String(conflict._id) !== String(device._id)) {
        rejectIfOwnedByOther(conflict, userId);
        // Merge unbound/same-user stub into this device, then remove the stub.
        await ActivityEvent.updateMany(
          { hostname: conflict.hostname },
          { hostname: device.hostname, deviceId: normalizedDeviceId }
        );
        await Device.deleteOne({ _id: conflict._id });
      }
      device.hostname = normalizedHostname;
    }
  }

  const previousUserId = device.assignedUserId ? String(device.assignedUserId) : null;

  // Strict binding: only set ownership when the device has no owner yet.
  // Never overwrite an existing assignedUserId here (admin assign is the only override).
  if (!device.assignedUserId) {
    device.assignedUserId = userId;
  }

  device.os = os || device.os || null;
  device.appVersion = appVersion || device.appVersion || null;
  device.lastLoginAt = now;
  device.lastSeen = now;
  if (sessionId) device.boundSessionId = sessionId;
  if (!device.firstSeen) device.firstSeen = now;

  await device.save();

  // Attribute unbound events for this hostname to the binder (first assign only).
  if (!previousUserId) {
    await ActivityEvent.updateMany(
      { hostname: device.hostname, userId: null },
      { userId, deviceId: normalizedDeviceId }
    );
  } else {
    await ActivityEvent.updateMany(
      { hostname: device.hostname, userId: null },
      { userId: device.assignedUserId, deviceId: normalizedDeviceId }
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
