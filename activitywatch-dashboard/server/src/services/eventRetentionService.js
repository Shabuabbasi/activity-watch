import { ActivityEvent } from "../models/ActivityEvent.js";
import { env } from "../config/env.js";

let timer = null;

/**
 * Deletes ActivityEvent rows older than EVENT_RETENTION_DAYS.
 * Keeps Mongo growth bounded for ~100-employee fleets.
 */
export async function runEventRetentionOnce(now = new Date()) {
  const days = env.retention.eventDays;
  if (!days || days <= 0) {
    return { deleted: 0, skipped: true };
  }

  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const result = await ActivityEvent.deleteMany({ eventTimestamp: { $lt: cutoff } });
  const deleted = result.deletedCount || 0;
  if (deleted > 0) {
    // eslint-disable-next-line no-console
    console.log(`[retention] deleted ${deleted} activity events older than ${days}d (before ${cutoff.toISOString()})`);
  }
  return { deleted, cutoff, skipped: false };
}

export function startEventRetention({ intervalMs = env.retention.intervalMs } = {}) {
  if (timer) return;
  if (!env.retention.eventDays || env.retention.eventDays <= 0) {
    // eslint-disable-next-line no-console
    console.log("[retention] disabled (EVENT_RETENTION_DAYS unset or 0)");
    return;
  }

  const tick = () => {
    runEventRetentionOnce().catch((error) => {
      // eslint-disable-next-line no-console
      console.error("[retention] failed:", error?.message || error);
    });
  };

  // Delay first run so boot stays fast; then daily (or configured) cadence.
  setTimeout(tick, Math.min(intervalMs, 60_000));
  timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === "function") timer.unref();

  // eslint-disable-next-line no-console
  console.log(
    `[retention] enabled: keep ${env.retention.eventDays} days of events; interval ${intervalMs}ms`
  );
}

export function stopEventRetention() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
