// Reading docs, reviewing a diff, watching training material or studying a PDF are
// work without keystrokes. When the idle timeout is reached inside one of these
// contexts the employee stays in PASSIVE_WORK and is never prompted.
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

export function detectReading(foreground = {}, config = {}) {
  const app = normalise(foreground.app);
  const context = `${normalise(foreground.title)} ${normalise(foreground.url)}`.trim();

  const byApp = matchesAny(app, config.readingApps || []);
  if (byApp) return { match: byApp, field: "app" };

  const byContext = matchesAny(context, config.readingTitles || []);
  if (byContext) return { match: byContext, field: "title" };

  return null;
}

export function isReading(foreground, config) {
  return detectReading(foreground, config) !== null;
}
