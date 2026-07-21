// Default categorisation used to compute productivity scores. Admins can override
// or extend these via the Category collection; DB entries take precedence.
//
// category: "productive" | "neutral" | "distracting"
export const DEFAULT_CATEGORIES = {
  app: {
    "code": "productive",
    "visual studio code": "productive",
    "cursor": "productive",
    "intellij idea": "productive",
    "pycharm": "productive",
    "terminal": "productive",
    "iterm2": "productive",
    "xcode": "productive",
    "figma": "productive",
    "notion": "productive",
    "slack": "neutral",
    "microsoft teams": "neutral",
    "zoom": "neutral",
    "mail": "neutral",
    "outlook": "neutral",
    "finder": "neutral",
    "system settings": "neutral",
    "youtube": "distracting",
    "netflix": "distracting",
    "spotify": "distracting",
    "discord": "distracting",
    "steam": "distracting",
  },
  domain: {
    "github.com": "productive",
    "gitlab.com": "productive",
    "stackoverflow.com": "productive",
    "developer.mozilla.org": "productive",
    "docs.google.com": "productive",
    "chatgpt.com": "productive",
    "openai.com": "productive",
    "notion.so": "productive",
    "jira.com": "productive",
    "atlassian.net": "productive",
    "linkedin.com": "neutral",
    "mail.google.com": "neutral",
    "calendar.google.com": "neutral",
    "youtube.com": "distracting",
    "netflix.com": "distracting",
    "facebook.com": "distracting",
    "instagram.com": "distracting",
    "twitter.com": "distracting",
    "x.com": "distracting",
    "reddit.com": "distracting",
    "tiktok.com": "distracting",
  },
};

const WEIGHTS = { productive: 1, neutral: 0.5, distracting: 0 };

// Build a lookup that merges DB overrides over the defaults.
export function buildCategoryLookup(overrides = []) {
  const app = { ...DEFAULT_CATEGORIES.app };
  const domain = { ...DEFAULT_CATEGORIES.domain };
  for (const o of overrides) {
    if (o.kind === "domain") domain[o.match.toLowerCase()] = o.category;
    else app[o.match.toLowerCase()] = o.category;
  }
  return { app, domain };
}

export function categoryForApp(lookup, app) {
  if (!app) return "neutral";
  return lookup.app[app.toLowerCase()] || "neutral";
}

export function categoryForDomain(lookup, domain) {
  if (!domain) return "neutral";
  return lookup.domain[domain.toLowerCase()] || "neutral";
}

// Turn a map of { category -> seconds } into a 0-100 score.
export function scoreFromBuckets({ productive = 0, neutral = 0, distracting = 0 }) {
  const total = productive + neutral + distracting;
  if (!total) return 0;
  const weighted =
    productive * WEIGHTS.productive +
    neutral * WEIGHTS.neutral +
    distracting * WEIGHTS.distracting;
  return Math.round((weighted / total) * 100);
}
