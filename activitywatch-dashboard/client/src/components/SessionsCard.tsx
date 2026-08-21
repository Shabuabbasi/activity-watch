import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { formatDateTime, formatDuration } from "../lib/format";
import type { BreakSession, IdleSession, SessionPage, SessionStatus } from "../lib/types";
import { Badge, type BadgeTone, EmptyState, ErrorBanner, SectionCard, TableSkeleton } from "./ui";
import { Pagination } from "./Pagination";

type SessionKind = "idle" | "break";
type Session = IdleSession | BreakSession;

const PAGE_SIZE = 10;

const KINDS: Record<SessionKind, { title: string; path: string; note: string }> = {
  idle: {
    title: "Idle sessions",
    path: "/api/idle/sessions",
    note: "Only confirmed idle time is deducted from working time. Idle sessions closed at an offline boundary cover time the device stopped reporting (sleep / network loss); that gap is untracked rather than idle. Intentional breaks stay open across sleep until Resume Work or the break cap.",
  },
  break: {
    title: "Break sessions",
    path: "/api/breaks/sessions",
    note: "Break time is deducted from working time.",
  },
};

const REASON_LABELS: Record<string, string> = {
  no_response: "No answer to the activity check",
  popup_disabled: "Idle timeout (activity check disabled)",
  manual: "Started manually",
  locked: "Screen locked",
  sleep: "Machine asleep",
  offline_gap: "Device stopped reporting",
  popup_break: "Break taken from the activity check",
  lunch: "Lunch",
  meeting: "Meeting",
  other: "Other",
};

const END_REASON_LABELS: Record<string, string> = {
  input_resumed: "input resumed",
  break_started: "break started",
  resumed: "resumed work",
  manual: "ended manually",
  offline_gap: "device stopped reporting",
  admin: "ended by an administrator",
  cap: "reached maximum duration",
  schedule: "work hours ended",
  logout: "signed out",
};

const STATUS_PRESENTATION: Record<SessionStatus, { label: string; tone: BadgeTone; hint: string }> = {
  active: { label: "Ongoing", tone: "warning", hint: "Still open right now." },
  ended: { label: "Ended", tone: "neutral", hint: "Closed normally." },
  closed_offline: {
    label: "Closed at offline boundary",
    tone: "offline",
    hint: "The device stopped sending heartbeats, so the session was cut there. Time after that point is untracked, not idle.",
  },
};

function elapsedSeconds(session: Session, now: number): number {
  if (session.status !== "active") return session.durationSeconds;
  return Math.max(0, Math.round((now - new Date(session.startTime).getTime()) / 1000));
}

export function SessionsCard({
  kind,
  userId,
  from,
  to,
}: {
  kind: SessionKind;
  userId?: string;
  from?: string;
  to?: string;
}) {
  const [page, setPage] = useState(1);
  const { title, path, note } = KINDS[kind];

  useEffect(() => {
    setPage(1);
  }, [kind, userId, from, to]);

  const { data, loading, error } = useApi<SessionPage<Session>>(
    (signal) => api.get<SessionPage<Session>>(path, { userId, from, to, page, pageSize: PAGE_SIZE }, signal),
    [path, userId, from, to, page]
  );

  // An "active" session's elapsed time was otherwise computed once at fetch
  // time and never advanced again until the next unrelated re-render — only
  // ticking while there is actually an active session to display.
  const [now, setNow] = useState(() => Date.now());
  const hasActiveSession = Boolean(data?.items.some((session) => session.status === "active"));
  useEffect(() => {
    if (!hasActiveSession) return;
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, [hasActiveSession]);

  const total = data?.total || 0;

  return (
    <SectionCard title={title} action={<span className="text-xs text-[var(--color-muted)]">{total} total</span>}>
      <ErrorBanner message={error} />
      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : !data?.items.length ? (
        <EmptyState>No {kind === "idle" ? "idle" : "break"} sessions in this period.</EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--color-muted)]">
                  <th className="pb-2 pr-4 font-medium">Started</th>
                  <th className="pb-2 pr-4 font-medium">Ended</th>
                  <th className="pb-2 pr-4 font-medium">Duration</th>
                  <th className="pb-2 pr-4 font-medium">Reason</th>
                  <th className="pb-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {data.items.map((session) => {
                  const status = STATUS_PRESENTATION[session.status];
                  return (
                    <tr key={session._id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium">{formatDateTime(session.startTime, { seconds: true })}</div>
                        <div className="text-xs text-[var(--color-muted)]">{session.hostname}</div>
                      </td>
                      <td className="py-3 pr-4 text-[var(--color-muted)]">
                        {session.endTime ? formatDateTime(session.endTime, { seconds: true }) : "—"}
                        {session.endReason && (
                          <div className="text-xs">{END_REASON_LABELS[session.endReason] || session.endReason}</div>
                        )}
                      </td>
                      <td className="py-3 pr-4">{formatDuration(elapsedSeconds(session, now))}</td>
                      <td className="py-3 pr-4 text-[var(--color-muted)]">
                        {REASON_LABELS[session.reason] || session.reason}
                      </td>
                      <td className="py-3">
                        <span title={status.hint}>
                          <Badge tone={status.tone}>{status.label}</Badge>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}
      <p className="mt-4 text-xs text-[var(--color-muted)]">{note}</p>
    </SectionCard>
  );
}
