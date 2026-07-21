// Browser watchers store the full URL in event.data.url. For privacy we surface
// only the domain by default; the full URL stays in the database and is gated
// behind the `canViewFullUrls` permission.
export function domainFromUrl(url) {
  if (!url || typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "") || null;
  } catch {
    // Fall back to a best-effort regex for malformed / scheme-less URLs.
    const match = url.match(/^(?:https?:\/\/)?([^/:?#]+)/i);
    return match ? match[1].replace(/^www\./, "") : null;
  }
}
