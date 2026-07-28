// A meeting is legitimate work that generates no input events, so it must never
// trigger the idle popup. Detection is intentionally cheap and string-based: the only
// signals available are the foreground application name and window title/URL that
// the existing watchers already report.
function normalise(value) {
  return typeof value === "string" ? value.toLowerCase() : "";
}

function matchesAny(haystack, needles) {
  if (!haystack) return null;
  for (const needle of needles) {
    const candidate = normalise(needle).trim();
    if (candidate && haystack.includes(candidate)) return candidate;
  }
  return null;
}

// Returns the matched rule (for auditability) or null.
export function detectMeeting(foreground = {}, config = {}) {
  const app = normalise(foreground.app);
  const context = `${normalise(foreground.title)} ${normalise(foreground.url)}`.trim();

  const byApp = matchesAny(app, config.meetingApps || []);
  if (byApp) return { match: byApp, field: "app" };

  const byContext = matchesAny(context, config.meetingTitles || []);
  if (byContext) return { match: byContext, field: "title" };

  return null;
}

export function isMeeting(foreground, config) {
  return detectMeeting(foreground, config) !== null;
}
