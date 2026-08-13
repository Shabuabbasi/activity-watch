import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useLiveActivityState } from "../lib/socket";
import { periodRange } from "../lib/range";
import { formatDuration } from "../lib/format";
import type { ActivityView, Period } from "../lib/types";
import { PageHeader, SectionCard, ErrorBanner, CardSkeleton } from "../components/ui";
import { RangePicker } from "../components/RangePicker";
import { ActivityStatus, BreakActions, BreakBanner } from "../components/ActivityStatus";
import { SessionsCard } from "../components/SessionsCard";

export function Activity() {
  const [period, setPeriod] = useState<Period>("day");
  const range = useMemo(() => periodRange(period), [period]);

  const current = useApi<ActivityView>((signal) => api.get<ActivityView>("/api/idle/current", undefined, signal), []);
  const activity = useLiveActivityState(current.data);

  return (
    <div>
      <PageHeader title="Idle & Attendance" subtitle="Your presence, activity state and time away">
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <ErrorBanner message={current.error} onRetry={current.reload} />
      <BreakBanner view={activity} onResumed={current.reload} />

      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <SectionCard title="Current status">
            {current.loading && !activity ? (
              <CardSkeleton />
            ) : (
              <ActivityStatus view={activity}>
                <BreakActions view={activity} onChanged={current.reload} />
                <p className="text-xs text-[var(--color-muted)]">
                  Presence and activity are tracked separately. Your device can be online while you are idle,
                  and time when it is offline is untracked rather than idle.
                </p>
              </ActivityStatus>
            )}
          </SectionCard>
        </div>
        <SectionCard title="Policy in effect">
          {activity ? (
            <dl className="space-y-2 text-sm">
              <Policy
                label="Marked possibly idle after"
                value={formatDuration(activity.policy.passiveThresholdSeconds)}
              />
              <Policy label="Activity check after" value={formatDuration(activity.policy.idleTimeoutSeconds)} />
              <Policy
                label="Time to answer the check"
                value={formatDuration(activity.policy.popupCountdownSeconds)}
              />
              <Policy label="Activity check" value={activity.policy.popupEnabled ? "Enabled" : "Disabled"} />
            </dl>
          ) : (
            <p className="text-sm text-[var(--color-muted)]">
              The policy is shown once your device reports its state.
            </p>
          )}
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 gap-5">
        <SessionsCard kind="idle" from={range.from} to={range.to} />
        <SessionsCard kind="break" from={range.from} to={range.to} />
      </div>
    </div>
  );
}

function Policy({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-[var(--color-muted)]">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
