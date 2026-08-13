import { useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useClientPagination } from "../lib/useClientPagination";
import { DEFAULT_PAGE_SIZE } from "../lib/pagination";
import { formatDuration } from "../lib/format";
import type { Period, WebsiteUsage } from "../lib/types";
import { PageHeader, SectionCard, ErrorBanner, EmptyState, TableSkeleton } from "../components/ui";
import { Pagination } from "../components/Pagination";
import { RangePicker } from "../components/RangePicker";
import { DomainLink } from "../components/DomainLink";

export function Websites() {
  const [period, setPeriod] = useState<Period>("day");
  const { data, loading, error, reload } = useApi<WebsiteUsage[]>(
    (signal) => api.get<WebsiteUsage[]>("/api/me/websites", { period }, signal),
    [period]
  );
  const { page, setPage, pagedItems, total, pageSize } = useClientPagination(data || [], DEFAULT_PAGE_SIZE, period);

  return (
    <div>
      <PageHeader title="Websites" subtitle="Browser activity by domain. Full URLs are private by default.">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>
      <ErrorBanner message={error} onRetry={reload} />
      {loading ? (
        <SectionCard title="Visited domains">
          <TableSkeleton rows={6} cols={4} />
        </SectionCard>
      ) : (
        <SectionCard title="Visited domains">
          {!data?.length ? (
            <EmptyState>No browser activity for this period.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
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
                  {pagedItems.map((w) => (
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
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
