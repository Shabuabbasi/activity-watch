// Presence is the "is this machine reporting in?" axis and is deliberately kept
// independent of the activity/idle axis. A device that stops sending heartbeats
// (sleep, lid close, network loss, agent killed) is OFFLINE, which means its time
// is UNTRACKED — never idle.
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

export const PRESENCE = { ONLINE: "online", OFFLINE: "offline" };

export function isFresh(lastSeen, windowMs = ONLINE_WINDOW_MS, now = Date.now()) {
  return Boolean(lastSeen) && now - new Date(lastSeen).getTime() < windowMs;
}

export function presenceFor(lastSeen, windowMs = ONLINE_WINDOW_MS, now = Date.now()) {
  return isFresh(lastSeen, windowMs, now) ? PRESENCE.ONLINE : PRESENCE.OFFLINE;
}

// Heartbeats, popup replies, and the last state write are all proof of life.
export function latestAliveAt(...timestamps) {
  const times = timestamps
    .filter(Boolean)
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value));
  if (!times.length) return null;
  return new Date(Math.max(...times));
}

// Ingest presence: the Mac contacted us *now*. Never $set lastSeen to the event
// timestamp — flushing a queued hour-old heartbeat would rewind lastSeen and
// flap the device offline (and close a brand-new idle session at 0s).
export function ingestLastSeenUpdate(contactedAt, eventStart) {
  const seenAt = contactedAt instanceof Date ? contactedAt : new Date(contactedAt);
  const firstSeen = eventStart instanceof Date ? eventStart : new Date(eventStart);
  return {
    $max: { lastSeen: seenAt },
    $min: { firstSeen },
  };
}
