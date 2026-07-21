import { useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { formatDuration } from "../lib/format";
import type { AppUsage, Period } from "../lib/types";
import { PageHeader, SectionCard, BarList, Spinner, ErrorBanner } from "../components/ui";
import { RangePicker } from "../components/RangePicker";

export function Applications() {
  const [period, setPeriod] = useState<Period>("week");
  const { data, loading, error } = useApi<AppUsage[]>(
    () => api.get<AppUsage[]>("/api/me/apps", { period }),
    [period]
  );

  return (
    <div>
      <PageHeader title="Applications" subtitle="Time spent per application">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>
      <ErrorBanner message={error} />
      {loading && !data ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="Usage ranking">
            <BarList items={(data || []).map((a) => ({ label: a.app, seconds: a.seconds }))} />
          </SectionCard>
          <SectionCard title="Details">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--color-muted)]">
                  <th className="pb-2 font-medium">Application</th>
                  <th className="pb-2 text-right font-medium">Time</th>
                  <th className="pb-2 text-right font-medium">Events</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {(data || []).map((a) => (
                  <tr key={a.app}>
                    <td className="py-2 pr-2">{a.app}</td>
                    <td className="py-2 text-right text-[var(--color-muted)]">{formatDuration(a.seconds)}</td>
                    <td className="py-2 text-right text-[var(--color-muted)]">{a.events}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
