import { useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { formatDuration } from "../lib/format";
import type { Period, WebsiteUsage } from "../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, EmptyState } from "../components/ui";
import { RangePicker } from "../components/RangePicker";
import { DomainLink } from "../components/DomainLink";

export function Websites() {
  const [period, setPeriod] = useState<Period>("week");
  const { data, loading, error } = useApi<WebsiteUsage[]>(
    () => api.get<WebsiteUsage[]>("/api/me/websites", { period }),
    [period]
  );

  return (
    <div>
      <PageHeader title="Websites" subtitle="Browser activity by domain. Full URLs are private by default.">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>
      <ErrorBanner message={error} />
      {loading && !data ? (
        <Spinner />
      ) : (
        <SectionCard title="Visited domains">
          {!data?.length ? (
            <EmptyState>No browser activity for this period.</EmptyState>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--color-muted)]">
                  <th className="pb-2 font-medium">Browser</th>
                  <th className="pb-2 font-medium">Last page title</th>
                  <th className="pb-2 font-medium">Domain</th>
                  <th className="pb-2 text-right font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {data.map((w) => (
                  <tr key={w.domain}>
                    <td className="py-2.5 pr-2">{w.app || "Browser"}</td>
                    <td className="max-w-[280px] truncate py-2.5 pr-2" title={w.title}>
                      {w.title || "—"}
                    </td>
                    <td className="py-2.5 pr-2">
                      <DomainLink domain={w.domain} />
                    </td>
                    <td className="py-2.5 text-right text-[var(--color-muted)]">{formatDuration(w.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SectionCard>
      )}
    </div>
  );
}
