import { formatDuration, formatDurationExact } from "../lib/format";
import type { EmployeeDashboard } from "../lib/types";
import { StatCard } from "./ui";
import { Icon } from "./icons";

export function AttendanceStatCards({ data }: { data: EmployeeDashboard }) {
  return (
    <>
      <StatCard
        label="Net working time"
        value={formatDuration(data.netWorkingSeconds)}
        hint="tracked time minus confirmed idle and breaks"
        accent
        icon={<Icon name="trendingUp" className="h-4.5 w-4.5" />}
      />
      <StatCard
        label="Tracked time"
        value={formatDuration(data.trackedSeconds)}
        hint="time the watchers observed; offline time is untracked"
        icon={<Icon name="monitor" className="h-4.5 w-4.5" />}
      />
      <StatCard
        label="ActivityWatch active time"
        value={formatDurationExact(data.activeSeconds)}
        hint="matches ActivityWatch 'Time active' semantics (active input only)"
        icon={<Icon name="pulse" className="h-4.5 w-4.5" />}
      />
      <StatCard
        label="Exact tracked time"
        value={formatDurationExact(data.trackedSeconds)}
        hint={`${Math.round(data.trackedSeconds).toLocaleString()} seconds`}
        icon={<Icon name="clock" className="h-4.5 w-4.5" />}
      />
      <StatCard
        label="Confirmed idle"
        value={formatDuration(data.confirmedIdleSeconds)}
        hint={`${data.idleSessionCount} idle session${data.idleSessionCount === 1 ? "" : "s"}`}
        icon={<Icon name="pauseCircle" className="h-4.5 w-4.5" />}
      />
      <StatCard
        label="Break time"
        value={formatDuration(data.breakSeconds)}
        hint={`${data.breakSessionCount} break${data.breakSessionCount === 1 ? "" : "s"}`}
        icon={<Icon name="coffee" className="h-4.5 w-4.5" />}
      />
    </>
  );
}

export function AttendanceBreakdown({ data }: { data: EmployeeDashboard }) {
  return (
    <div className="space-y-2 text-sm">
      <Row label="Active input" seconds={data.activeSeconds} color="#22c55e" />
      <Row label="Passive work" seconds={data.passiveSeconds} color="#14b8a6" />
      <Row label="Meetings" seconds={data.meetingSeconds} color="#6366f1" />
      <p className="pt-1 text-xs text-[var(--color-muted)]">
        Passive work (reading, reviewing) and meeting time count as working time. Only confirmed idle and
        break time are deducted.
      </p>
      <div className="border-t border-[var(--color-border)] pt-2">
        <Row label="Confirmed idle" seconds={data.confirmedIdleSeconds} color="#ef4444" />
        <Row label="On break" seconds={data.breakSeconds} color="#f97316" />
      </div>
      <div className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-muted)]">
        <div className="flex items-center justify-between">
          <span>Raw inactivity recorded by the watchers</span>
          <span>{formatDuration(data.idleSeconds)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span>Events tracked</span>
          <span>{data.totals.events.toLocaleString()}</span>
        </div>
      </div>
    </div>
  );
}

function Row({ label, seconds, color }: { label: string; seconds: number; color: string }) {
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
