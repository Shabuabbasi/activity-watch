import { useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { formatDuration } from "../lib/format";
import type { EmployeeDashboard } from "../lib/types";
import type { Period } from "../lib/types";
import { PageHeader, StatCard, SectionCard, BarList, ProductivityRing, Spinner, ErrorBanner } from "../components/ui";
import { RangePicker } from "../components/RangePicker";
import { TimelineChart } from "../components/TimelineChart";
import { DomainLink } from "../components/DomainLink";
import { LiveFeed } from "../components/LiveFeed";

export function Dashboard() {
  const [period, setPeriod] = useState<Period>("day");
  const { data, loading, error } = useApi<EmployeeDashboard>(
    () => api.get<EmployeeDashboard>("/api/me/dashboard", { period }),
    [period]
  );

  const activeTotal = (data?.activeSeconds || 0) + (data?.idleSeconds || 0);
  const activePct = activeTotal ? Math.round(((data?.activeSeconds || 0) / activeTotal) * 100) : 0;

  return (
    <div>
      <PageHeader title="My Dashboard" subtitle="Your activity at a glance">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <ErrorBanner message={error} />
      {loading && !data ? (
        <Spinner />
      ) : (
        data && (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard label="Working time" value={formatDuration(data.workingSeconds)} />
              <StatCard label="Active time" value={formatDuration(data.activeSeconds)} hint={`${activePct}% of tracked`} accent />
              <StatCard label="Idle time" value={formatDuration(data.idleSeconds)} />
              <StatCard label="Events tracked" value={data.totals.events.toLocaleString()} />
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <SectionCard title="Activity timeline">
                <TimelineChart data={data.timeline.hours} />
              </SectionCard>
              <SectionCard title="Productivity">
                <div className="flex flex-col items-center gap-4">
                  <ProductivityRing score={data.productivityScore} />
                  <div className="w-full space-y-2 text-sm">
                    <Breakdown label="Productive" seconds={data.productivityBreakdown.productive} color="#22c55e" />
                    <Breakdown label="Neutral" seconds={data.productivityBreakdown.neutral} color="#f59e0b" />
                    <Breakdown label="Distracting" seconds={data.productivityBreakdown.distracting} color="#ef4444" />
                  </div>
                </div>
              </SectionCard>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <SectionCard title="Top applications">
                <BarList items={data.topApps.map((a) => ({ label: a.app, seconds: a.seconds }))} />
              </SectionCard>
              <SectionCard title="Top websites">
                <BarList
                  items={data.topWebsites.map((w) => ({
                    label: w.domain,
                    sublabel: <DomainLink domain={w.domain} />,
                    seconds: w.seconds,
                  }))}
                />
              </SectionCard>
            </div>

            <LiveFeed loadPath="/api/me/activity" />
          </div>
        )
      )}
    </div>
  );
}

function Breakdown({ label, seconds, color }: { label: string; seconds: number; color: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-2 text-[var(--color-muted)]">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <span>{formatDuration(seconds)}</span>
    </div>
  );
}
