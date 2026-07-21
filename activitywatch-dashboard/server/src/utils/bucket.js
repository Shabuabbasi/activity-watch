// ActivityWatch bucket ids look like "{watcher}_{hostname}",
// e.g. "aw-watcher-window_MacBook-Pro-2". The hostname identifies the device.
export function parseBucketId(bucketId = "") {
  const idx = bucketId.indexOf("_");
  if (idx === -1) return { client: bucketId || "unknown", hostname: "unknown" };
  return {
    client: bucketId.slice(0, idx) || "unknown",
    hostname: bucketId.slice(idx + 1) || "unknown",
  };
}

// Classify an event by its watcher (client) name.
export function eventTypeForClient(client = "") {
  if (client.includes("window")) return "currentwindow";
  if (client.includes("afk")) return "afkstatus";
  if (client.includes("web")) return "web.tab.current";
  return "unknown";
}
