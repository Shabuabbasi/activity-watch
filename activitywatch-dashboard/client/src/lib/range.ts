import type { Period } from "./types";

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

// Mirrors the server's period resolution so session lists cover the same window as
// the summary endpoints for the same RangePicker selection.
export function periodRange(period: Period): { from: string; to: string } {
  const now = new Date();
  const from = startOfDay(now);
  if (period === "week") from.setDate(from.getDate() - 6);
  if (period === "month") from.setDate(from.getDate() - 29);
  return { from: from.toISOString(), to: endOfDay(now).toISOString() };
}
