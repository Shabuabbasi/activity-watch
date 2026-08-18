import { useState } from "react";
import { api } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDuration } from "../../lib/format";
import type { ActivityState, AdminDashboard as AdminDashboardData, Period } from "../../lib/types";
import { usePresenceLiveReload } from "../../lib/socket";
import {
  PageHeader,
  StatCard,
  SectionCard,
  BarList,
  ProductivityRing,
  ErrorBanner,
  StatCardsSkeleton,
  BarListSkeleton,
  ProductivityRingSkeleton,
  Skeleton,
} from "../../components/ui";
import { RangePicker } from "../../components/RangePicker";
import { DomainLink } from "../../components/DomainLink";
import { LiveFeed } from "../../components/LiveFeed";
import { ACTIVITY_STATES, ActivityBadge } from "../../components/ActivityBadge";
import { Icon } from "../../components/icons";

function AdminDashboardPeriodSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <StatCardsSkeleton count={8} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2 grid grid-cols-1 gap-5 sm:grid-cols-2">
          <SectionCard title="Top applications">
            <BarListSkeleton />
          </SectionCard>
          <SectionCard title="Top websites">
            <BarListSkeleton />
          </SectionCard>
        </div>
        <SectionCard title="Company productivity">
          <ProductivityRingSkeleton />
          <Skeleton className="mt-4 h-4 w-full" />
        </SectionCard>
      </div>
    </div>
  );
}

const PRESENCE_POLL_MS = 30_000;

export function AdminDashboard() {
  const [period, setPeriod] = useState<Period>("day");
  const { data, loading, error, reload, softReload } = useApi<AdminDashboardData>(
    (signal) => api.get<AdminDashboardData>("/api/admin/dashboard", { period }, signal),
    [period],
    { refreshIntervalMs: PRESENCE_POLL_MS }
  );
  usePresenceLiveReload(softReload, 5_000);

  return (
    <div>
      <PageHeader title="Company Dashboard" subtitle="Organisation-wide activity overview">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <ErrorBanner message={error} onRetry={reload} />
      {loading && !data ? (
        <AdminDashboardPeriodSkeleton />
      ) : (
        data && (
          <div className="flex flex-col gap-5">
            <ActivityRightNow breakdown={data.activityBreakdown} />

            {loading ? (
              <AdminDashboardPeriodSkeleton />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <StatCard label="Total employees" value={data.totalEmployees} icon={<Icon name="users" className="h-4.5 w-4.5" />} />
                  <StatCard
                    label="Online now"
                    value={data.employeesOnline}
                    hint={`${data.employeesOffline} offline`}
                    accent
                    icon={<Icon name="power" className="h-4.5 w-4.5" />}
                  />
                  <StatCard label="Active users" value={data.activeUsers} hint="in selected range" icon={<Icon name="pulse" className="h-4.5 w-4.5" />} />
                  <StatCard label="Total work hours" value={`${data.totalWorkHours}h`} hint="tracked time" icon={<Icon name="clock" className="h-4.5 w-4.5" />} />
                  <StatCard
                    label="Net work hours"
                    value={`${data.netWorkHours}h`}
                    hint="tracked minus confirmed idle and breaks"
                    accent
                    icon={<Icon name="trendingUp" className="h-4.5 w-4.5" />}
                  />
                  <StatCard label="Confirmed idle" value={formatDuration(data.confirmedIdleSeconds)} icon={<Icon name="pauseCircle" className="h-4.5 w-4.5" />} />
                  <StatCard label="Break time" value={formatDuration(data.breakSeconds)} icon={<Icon name="coffee" className="h-4.5 w-4.5" />} />
                  <StatCard
                    label="Meeting time"
                    value={formatDuration(data.meetingSeconds)}
                    hint="counts as working time"
                    icon={<Icon name="briefcase" className="h-4.5 w-4.5" />}
                  />
                </div>

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                  <div className="lg:col-span-2 grid grid-cols-1 gap-5 sm:grid-cols-2">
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
                  <SectionCard title="Company productivity">
                    <div className="flex flex-col items-center gap-4">
                      <ProductivityRing score={data.companyProductivity} />
                      <p className="text-center text-sm text-[var(--color-muted)]">
                        {data.unassignedDevices > 0
                          ? `${data.unassignedDevices} device(s) not yet assigned to an employee.`
                          : "All devices have an assigned employee."}
                      </p>
                    </div>
                  </SectionCard>
                </div>
              </>
            )}

            <LiveFeed initial={data.liveFeed} showHost title="Live activity feed" />
          </div>
        )
      )}
    </div>
  );
}

function ActivityRightNow({ breakdown }: { breakdown: Record<string, number> }) {
  const devices = ACTIVITY_STATES.reduce((total, state) => total + (breakdown[state] || 0), 0);

  return (
    <SectionCard
      title="Activity right now"
      action={<span className="text-xs text-[var(--color-muted)]">{devices} device(s) reporting</span>}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {ACTIVITY_STATES.map((state: ActivityState) => (
          <div
            key={state}
            className="flex flex-col items-start gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3"
          >
            <span className="text-2xl font-bold">{breakdown[state] || 0}</span>
            <ActivityBadge state={state} />
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-[var(--color-muted)]">
        Presence and activity are separate: a device can be online and idle at the same time. Offline devices
        are untracked, so their time counts as neither working nor idle. Passive work and meetings count as
        working time.
      </p>
    </SectionCard>
  );
}
