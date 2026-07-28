import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { formatDateTime, formatDuration } from "../lib/format";
import type { BreakSession, IdleSession, SessionPage, SessionStatus } from "../lib/types";
import { Badge, type BadgeTone, EmptyState, ErrorBanner, SectionCard, Spinner } from "./ui";

type SessionKind = "idle" | "break";
type Session = IdleSession | BreakSession;

const PAGE_SIZE = 10;

const KINDS: Record<SessionKind, { title: string; path: string; note: string }> = {
  idle: {
    title: "Idle sessions",
    path: "/api/idle/sessions",
    note: "Only confirmed idle time is deducted from working time. Sessions closed at an offline boundary cover time the device was not reporting, which is untracked rather than idle.",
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

function elapsedSeconds(session: Session): number {
  if (session.status !== "active") return session.durationSeconds;
  return Math.max(0, Math.round((Date.now() - new Date(session.startTime).getTime()) / 1000));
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
    () => api.get<SessionPage<Session>>(path, { userId, from, to, page, pageSize: PAGE_SIZE }),
    [path, userId, from, to, page]
  );

  const total = data?.total || 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstRow = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const lastRow = Math.min(page * PAGE_SIZE, total);

  return (
    <SectionCard title={title} action={<span className="text-xs text-[var(--color-muted)]">{total} total</span>}>
      <ErrorBanner message={error} />
      {loading && !data ? (
        <Spinner />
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
                        <div className="font-medium">{formatDateTime(session.startTime)}</div>
                        <div className="text-xs text-[var(--color-muted)]">{session.hostname}</div>
                      </td>
                      <td className="py-3 pr-4 text-[var(--color-muted)]">
                        {session.endTime ? formatDateTime(session.endTime) : "—"}
                        {session.endReason && (
                          <div className="text-xs">{END_REASON_LABELS[session.endReason] || session.endReason}</div>
                        )}
                      </td>
                      <td className="py-3 pr-4">{formatDuration(elapsedSeconds(session))}</td>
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

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--color-muted)]">
            <span>
              Showing {firstRow}–{lastRow} of {total}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="btn-ghost !px-3 !py-1 text-xs"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span>
                Page {page} of {lastPage}
              </span>
              <button
                className="btn-ghost !px-3 !py-1 text-xs"
                disabled={page >= lastPage}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
      <p className="mt-4 text-xs text-[var(--color-muted)]">{note}</p>
    </SectionCard>
  );
}
