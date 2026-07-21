// Renders a clickable domain. Full URLs are never shown here by design; only the
// domain is surfaced and linked (opens the site root in a new tab).
export function DomainLink({ domain }: { domain?: string }) {
  if (!domain || domain === "unknown" || domain === "newtab") {
    return <span className="text-[var(--color-muted)]">{domain || "unknown"}</span>;
  }
  return (
    <a
      href={`https://${domain}`}
      target="_blank"
      rel="noopener noreferrer"
      className="text-[var(--color-brand-2)] hover:underline"
    >
      {domain}
    </a>
  );
}
