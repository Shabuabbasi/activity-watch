// Sets of time, represented as `{ start, end }` pairs in epoch milliseconds.
//
// Attendance is interval arithmetic rather than a sum of durations: credit is the
// union of the periods that earned it, and a deduction is a subtraction. That is what
// makes it impossible to count a second twice, or to deduct a second that was never
// credited in the first place.
//
// Every operation normalises its inputs, so callers can pass overlapping or unsorted
// intervals freely and always get back a sorted, non-overlapping set.

function isUsable(interval) {
  return (
    interval &&
    Number.isFinite(interval.start) &&
    Number.isFinite(interval.end) &&
    interval.end > interval.start
  );
}

export function union(intervals = []) {
  const sorted = intervals.filter(isUsable).sort((a, b) => a.start - b.start);

  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      if (interval.end > last.end) last.end = interval.end;
      continue;
    }
    merged.push({ start: interval.start, end: interval.end });
  }
  return merged;
}

export function intersect(left, right) {
  const a = union(left);
  const b = union(right);

  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i].start, b[j].start);
    const end = Math.min(a[i].end, b[j].end);
    if (end > start) out.push({ start, end });
    // Advance whichever interval ends first; the other may still overlap the next one.
    if (a[i].end < b[j].end) i += 1;
    else j += 1;
  }
  return out;
}

export function subtract(left, right) {
  const a = union(left);
  const holes = union(right);

  const out = [];
  for (const interval of a) {
    let cursor = interval.start;
    for (const hole of holes) {
      if (hole.end <= cursor) continue;
      if (hole.start >= interval.end) break;
      if (hole.start > cursor) out.push({ start: cursor, end: hole.start });
      cursor = hole.end;
      if (cursor >= interval.end) break;
    }
    if (cursor < interval.end) out.push({ start: cursor, end: interval.end });
  }
  return out;
}

// Restrict a set of intervals to a reporting range. Either bound may be omitted.
export function clip(intervals, from, to) {
  const min = from ? new Date(from).getTime() : -Infinity;
  const max = to ? new Date(to).getTime() : Infinity;

  return union(intervals)
    .map((interval) => ({
      start: Math.max(interval.start, min),
      end: Math.min(interval.end, max),
    }))
    .filter(isUsable);
}

export function totalSeconds(intervals) {
  const total = union(intervals).reduce((sum, interval) => sum + (interval.end - interval.start), 0);
  return total / 1000;
}

// The earliest `maxSeconds` of a set of intervals. Used to bound credit that rests on
// weak evidence, so an unattended machine cannot accrue a whole day of it.
export function takeSeconds(intervals, maxSeconds) {
  let budget = Math.max(0, maxSeconds) * 1000;

  const out = [];
  for (const interval of union(intervals)) {
    if (budget <= 0) break;
    const span = Math.min(interval.end - interval.start, budget);
    out.push({ start: interval.start, end: interval.start + span });
    budget -= span;
  }
  return out;
}
