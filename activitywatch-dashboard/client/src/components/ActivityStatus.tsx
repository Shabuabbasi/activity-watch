import { useState, type ReactNode } from "react";
import { api, ApiError } from "../lib/api";
import { formatClock, formatDuration, timeAgo } from "../lib/format";
import type { ActivityState, ActivityView, BreakActionResult } from "../lib/types";
import { ActivityBadge, PresenceBadge } from "./ActivityBadge";
import { EmptyState } from "./ui";

const STATE_NOTES: Record<ActivityState, string> = {
  working: "Input activity detected. Counted as working time.",
  passive_work: "Reading or reviewing without input. Counted as working time.",
  meeting: "In a call. Counted as working time.",
  possible_idle: "No input for a while. Still counted as working time until it is confirmed.",
  confirmed_idle: "Confirmed idle since the activity check timed out. Deducted until keyboard/mouse activity, or until the idle maximum (then untracked).",
  break: "On an intentional break. This time is deducted from working time.",
  left: "Outside work hours, signed out, or past an idle/break cap. This time is untracked.",
  offline: "The device is not reporting. This time is untracked, neither working nor idle.",
};

function Axis({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs uppercase tracking-wide text-[var(--color-muted)]">{label}</span>
      <div className="flex flex-wrap items-center gap-2 text-sm">{children}</div>
    </div>
  );
}

export function ActivityStatus({ view, children }: { view: ActivityView | null; children?: ReactNode }) {
  if (!view) {
    return <EmptyState>No device is reporting activity yet.</EmptyState>;
  }

  const showsInactivity = view.activityState === "possible_idle" || view.activityState === "confirmed_idle";
  const foreground = view.foreground.app || view.foreground.title || view.foreground.url;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-x-10 gap-y-4">
        <Axis label="Presence">
          <PresenceBadge presence={view.presence} />
          <span className="text-[var(--color-muted)]">last seen {timeAgo(view.lastSeen || view.lastSignalAt)}</span>
        </Axis>
        <Axis label="Activity">
          <ActivityBadge state={view.activityState} />
          {view.stateSince && (
            <span className="text-[var(--color-muted)]">since {formatClock(view.stateSince)}</span>
          )}
          {showsInactivity && view.inactiveSeconds !== null && (
            <span className="text-[var(--color-muted)]">
              no input for {formatDuration(view.inactiveSeconds)}
            </span>
          )}
        </Axis>
        {view.activityState !== "offline" && view.activityState !== "left" && foreground && (
          <Axis label="Foreground">
            <span className="max-w-[280px] truncate" title={view.foreground.title || foreground}>
              {view.foreground.app || foreground}
            </span>
            {view.foreground.app && view.foreground.title && (
              <span className="max-w-[260px] truncate text-[var(--color-muted)]" title={view.foreground.title}>
                {view.foreground.title}
              </span>
            )}
          </Axis>
        )}
        <Axis label="Device">
          <span className="tag">{view.hostname}</span>
        </Axis>
      </div>

      <p className="text-xs text-[var(--color-muted)]">{STATE_NOTES[view.activityState]}</p>
      {children}
    </div>
  );
}

// Break start/resume share one request path, so both the banner and the inline
// actions use this state.
function useBreakAction(onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(path: string, body: Record<string, string>) {
    setBusy(true);
    setError("");
    try {
      await api.post<BreakActionResult>(path, body);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update your break");
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    startBreak: (hostname: string) => run("/api/breaks/start", { hostname, reason: "manual" }),
    resumeWork: (hostname: string) => run("/api/breaks/resume", { hostname }),
  };
}

export function BreakActions({ view, onChanged }: { view: ActivityView | null; onChanged: () => void }) {
  const { busy, error, startBreak, resumeWork } = useBreakAction(onChanged);
  if (!view) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {view.onBreak ? (
          <button className="btn-primary" disabled={busy} onClick={() => resumeWork(view.hostname)}>
            {busy ? "Resuming..." : "Resume work"}
          </button>
        ) : (
          <button className="btn-ghost" disabled={busy} onClick={() => startBreak(view.hostname)}>
            {busy ? "Starting..." : "Start break"}
          </button>
        )}
      </div>
      {error && <p className="text-xs text-error-600 dark:text-error-400">{error}</p>}
    </div>
  );
}

export function BreakBanner({ view, onResumed }: { view: ActivityView | null; onResumed: () => void }) {
  const { busy, error, resumeWork } = useBreakAction(onResumed);
  if (!view?.onBreak) return null;

  return (
    <div className="mb-5 rounded-2xl border border-orange-200 bg-orange-50 px-5 py-4 dark:border-orange-500/30 dark:bg-orange-500/10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold text-orange-700 dark:text-orange-400">You are on a break</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            Started {formatClock(view.stateSince)} ({timeAgo(view.stateSince)}). Break time is deducted from
            your working time.
          </p>
        </div>
        <button className="btn-primary" disabled={busy} onClick={() => resumeWork(view.hostname)}>
          {busy ? "Resuming..." : "Resume work"}
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-error-600 dark:text-error-400">{error}</p>}
    </div>
  );
}
