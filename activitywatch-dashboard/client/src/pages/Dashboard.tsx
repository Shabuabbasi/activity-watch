import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useAuth } from "../lib/auth";
import { useLiveActivityState } from "../lib/socket";
import { formatDuration } from "../lib/format";
import { periodRange } from "../lib/range";
import type { EmployeeDashboard } from "../lib/types";
import type { Period } from "../lib/types";
import { WorkHoursForm } from "../components/WorkHoursForm";
import {
  PageHeader,
  SectionCard,
  BarList,
  ProductivityRing,
  ErrorBanner,
  StatCardsSkeleton,
  BarListSkeleton,
  ChartSkeleton,
  ProductivityRingSkeleton,
  Skeleton,
} from "../components/ui";
import { RangePicker } from "../components/RangePicker";
import { TimelineChart } from "../components/TimelineChart";
import { DomainLink } from "../components/DomainLink";
import { LiveFeed } from "../components/LiveFeed";
import { ActivityStatus, BreakActions, BreakBanner } from "../components/ActivityStatus";
import { AttendanceBreakdown, AttendanceStatCards } from "../components/AttendanceCards";

function DashboardPeriodSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <StatCardsSkeleton count={4} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <SectionCard title="Activity timeline">
          <ChartSkeleton />
        </SectionCard>
        <SectionCard title="How your time is counted">
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-4 w-full" />
            ))}
          </div>
        </SectionCard>
        <SectionCard title="Productivity">
          <ProductivityRingSkeleton />
        </SectionCard>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Top applications">
          <BarListSkeleton />
        </SectionCard>
        <SectionCard title="Top websites">
          <BarListSkeleton />
        </SectionCard>
      </div>
    </div>
  );
}

export function Dashboard() {
  const { user } = useAuth();
  const [period, setPeriod] = useState<Period>("day");
  const { data, loading, error, reload } = useApi<EmployeeDashboard>(
    (signal) => api.get<EmployeeDashboard>("/api/me/dashboard", { period }, signal),
    [period]
  );
  const hoursSet = Boolean(user?.workStartTime && user?.workEndTime);
  const range = periodRange(period);

  const activity = useLiveActivityState(data?.activity || null);

  return (
    <div>
      <PageHeader title="My Dashboard" subtitle="Your activity at a glance">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <ErrorBanner message={error} onRetry={reload} />
      {loading && !data ? (
        <DashboardPeriodSkeleton />
      ) : (
        data && (
          <div className="flex flex-col gap-5">
            <BreakBanner view={activity} onResumed={reload} />

            <SectionCard title="Right now">
              <ActivityStatus view={activity}>
                <BreakActions view={activity} onChanged={reload} />
              </ActivityStatus>
            </SectionCard>

            {hoursSet ? (
              <p className="text-sm text-[var(--color-muted)]">
                Work hours {user?.workStartTime}–{user?.workEndTime}. Tracking stops at work end.{" "}
                <Link to="/settings" className="font-medium text-[var(--color-brand)] hover:underline">
                  Change in Settings
                </Link>
              </p>
            ) : (
              <SectionCard title="Set your work hours">
                <WorkHoursForm />
              </SectionCard>
            )}

            {loading ? (
              <DashboardPeriodSkeleton />
            ) : (
              <div className="flex flex-col gap-5">
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <AttendanceStatCards data={data} />
                </div>

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                  <SectionCard title="Activity timeline">
                    <TimelineChart data={data.timeline.hours} />
                  </SectionCard>
                  <SectionCard title="How your time is counted">
                    <AttendanceBreakdown data={data} />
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
              </div>
            )}

            <LiveFeed loadPath="/api/me/activity" from={range.from} to={range.to} />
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
