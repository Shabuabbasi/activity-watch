import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useActivityFeed } from "../lib/socket";
import { useClientPagination } from "../lib/useClientPagination";
import { DEFAULT_PAGE_SIZE } from "../lib/pagination";
import { formatDuration, timeAgo } from "../lib/format";
import type { ActivityEvent } from "../lib/types";
import { SectionCard, EmptyState, Badge, TableSkeleton } from "./ui";
import { Pagination } from "./Pagination";
import { DomainLink } from "./DomainLink";

type LiveFeedProps = {
  loadPath?: string;
  initial?: ActivityEvent[];
  showHost?: boolean;
  title?: string;
  from?: string;
  to?: string;
  // Read from props.filterUserId (not a destructured `userId`) so production
  // minify cannot drop the binding and leave a bare global `userId`.
  filterUserId?: string;
};

function eventLabel(event: ActivityEvent): string {
  if (event.data?.app) return event.data.app;
  if (event.data?.status) return event.data.status === "afk" ? "Away (AFK)" : "Active";
  if (event.data?.title) return event.data.title;
  return event.client;
}

export function LiveFeed(props: LiveFeedProps) {
  const { loadPath, initial, showHost = false, title = "Live activity", from, to } = props;
  const filterUserId = props.filterUserId;
  const [events, setEvents] = useState<ActivityEvent[]>(initial ?? []);
  const [loading, setLoading] = useState(Boolean(loadPath));
  const filterUserIdRef = useRef(filterUserId);
  filterUserIdRef.current = filterUserId;

  useEffect(() => {
    if (!loadPath) {
      setLoading(false);
      return undefined;
    }
    const path = loadPath;
    let cancelled = false;

    async function loadHistory() {
      setLoading(true);
      try {
        const data = await api.get<ActivityEvent[]>(path, { from, to });
        if (!cancelled && Array.isArray(data)) {
          setEvents((live) => {
            const byId = new Map(data.map((event) => [event._id, event]));
            for (const event of live) {
              if (!byId.has(event._id)) byId.set(event._id, event);
            }
            return Array.from(byId.values())
              .sort((a, b) => Date.parse(b.eventTimestamp) - Date.parse(a.eventTimestamp))
              .slice(0, 100);
          });
        }
      } catch {
        // Keep any rows already received over the socket.
      }
      if (!cancelled) setLoading(false);
    }

    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [loadPath, from, to]);

  useActivityFeed((event) => {
    const onlyFor = filterUserIdRef.current;
    if (onlyFor && event.userId && String(event.userId) !== onlyFor) return;
    setEvents((current) => [event, ...current.filter((row) => row._id !== event._id)].slice(0, 100));
  });

  const { page, setPage, pagedItems, total, pageSize } = useClientPagination(
    events,
    DEFAULT_PAGE_SIZE,
    loadPath
  );

  const newest = events[0];
  const newestAgeMs = newest ? Date.now() - Date.parse(newest.eventTimestamp) : Infinity;
  const ingestLive = Number.isFinite(newestAgeMs) && newestAgeMs < 2 * 60 * 1000;

  return (
    <SectionCard
      title={title}
      action={
        <Badge tone={ingestLive ? "online" : "offline"}>
          {ingestLive ? "live" : "no new events"}
        </Badge>
      }
    >
      {events.length === 0 && loading ? (
        <TableSkeleton rows={5} cols={2} />
      ) : events.length === 0 ? (
        <EmptyState>No activity yet.</EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-[var(--color-border)]">
            {pagedItems.map((event) => (
              <li key={event._id} className="py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium" title={event.data?.title || ""}>
                    {eventLabel(event)}
                  </span>
                  <span className="shrink-0 text-xs text-[var(--color-muted)]">
                    {timeAgo(event.eventTimestamp)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted)]">
                  {showHost && <span className="tag">{event.userName || event.hostname}</span>}
                  {event.data?.domain && <DomainLink domain={event.data.domain} />}
                  {event.data?.title && event.data?.app && (
                    <span className="truncate">{event.data.title}</span>
                  )}
                  {event.duration ? (
                    <span className="ml-auto text-[var(--color-brand-2)]">{formatDuration(event.duration)}</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
        </>
      )}
    </SectionCard>
  );
}
