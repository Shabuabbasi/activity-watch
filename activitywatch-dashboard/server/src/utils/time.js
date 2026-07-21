// Helpers for building the date ranges used across dashboards and reports.

export function startOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

// Resolve a named period ("day" | "week" | "month") or explicit from/to strings
// into a concrete [from, to] range.
export function resolveRange({ period, from, to } = {}) {
  if (from || to) {
    return {
      from: from ? new Date(from) : new Date(0),
      to: to ? new Date(to) : endOfDay(),
    };
  }

  const now = new Date();
  switch (period) {
    case "week": {
      const start = startOfDay(now);
      start.setDate(start.getDate() - 6);
      return { from: start, to: endOfDay(now) };
    }
    case "month": {
      const start = startOfDay(now);
      start.setDate(start.getDate() - 29);
      return { from: start, to: endOfDay(now) };
    }
    case "day":
    default:
      return { from: startOfDay(now), to: endOfDay(now) };
  }
}

export function formatDuration(seconds = 0) {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${total}s`;
}
