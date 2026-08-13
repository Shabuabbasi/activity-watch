import { useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useClientPagination } from "../lib/useClientPagination";
import { DEFAULT_PAGE_SIZE } from "../lib/pagination";
import { formatDuration } from "../lib/format";
import type { AppUsage, Period } from "../lib/types";
import { PageHeader, SectionCard, BarList, ErrorBanner, EmptyState, TableSkeleton, BarListSkeleton } from "../components/ui";
import { Pagination } from "../components/Pagination";
import { RangePicker } from "../components/RangePicker";

function ApplicationsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <SectionCard title="Usage ranking">
        <BarListSkeleton rows={6} />
      </SectionCard>
      <SectionCard title="Details">
        <TableSkeleton rows={6} cols={3} />
      </SectionCard>
    </div>
  );
}

export function Applications() {
  const [period, setPeriod] = useState<Period>("day");
  const { data, loading, error, reload } = useApi<AppUsage[]>(
    (signal) => api.get<AppUsage[]>("/api/me/apps", { period }, signal),
    [period]
  );
  const { page, setPage, pagedItems, total, pageSize } = useClientPagination(data || [], DEFAULT_PAGE_SIZE, period);

  return (
    <div>
      <PageHeader title="Applications" subtitle="Time spent per application">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>
      <ErrorBanner message={error} onRetry={reload} />
      {loading ? (
        <ApplicationsSkeleton />
      ) : !data?.length ? (
        <SectionCard title="Usage ranking">
          <EmptyState>No application activity for this period.</EmptyState>
        </SectionCard>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="Usage ranking">
            <BarList items={data.map((a) => ({ label: a.app, seconds: a.seconds }))} />
          </SectionCard>
          <SectionCard title="Details">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[var(--color-muted)]">
                    <th className="pb-2 font-medium">Application</th>
                    <th className="pb-2 text-right font-medium">Time</th>
                    <th className="pb-2 text-right font-medium">Events</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {pagedItems.map((a) => (
                    <tr key={a.app}>
                      <td className="py-2 pr-2">{a.app}</td>
                      <td className="py-2 text-right text-[var(--color-muted)]">{formatDuration(a.seconds)}</td>
                      <td className="py-2 text-right text-[var(--color-muted)]">{a.events}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
