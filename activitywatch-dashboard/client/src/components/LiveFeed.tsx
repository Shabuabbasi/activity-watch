import { useEffect, useMemo, useRef, useState } from "react";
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
  // Named this way (and read as props.filterUserId) so the production minifier
  // cannot drop a `userId` destructure binding and leave a bare global `userId`.
  filterUserId?: string;
};

function eventLabel(event: ActivityEvent): string {
  if (event.data?.app) return event.data.app;
  if (event.data?.status) return event.data.status === "afk" ? "Away (AFK)" : "Active";
  if (event.data?.title) return event.data.title;
  return event.client;
}

export function LiveFeed(props: LiveFeedProps) {
  const { loadPath, initial, showHost = false, title = "Live activity" } = props;
  const filterUserId = props.filterUserId;
  const initialEvents = useMemo(() => initial ?? [], [initial]);
  const [events, setEvents] = useState<ActivityEvent[]>(initialEvents);
  const [loading, setLoading] = useState(false);
  const filterUserIdRef = useRef(filterUserId);
  filterUserIdRef.current = filterUserId;

  useEffect(() => {
    if (!loadPath) return;
    let cancelled = false;
    setLoading(true);
    setEvents(initialEvents);
    api
      .get<ActivityEvent[]>(loadPath)
      .then((data) => !cancelled && setEvents(data))
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadPath, initialEvents]);

  useActivityFeed((event) => {
    const onlyFor = filterUserIdRef.current;
    if (onlyFor && String(event.userId ?? "") !== onlyFor) return;
    setEvents((current) => [event, ...current.filter((e) => e._id !== event._id)].slice(0, 100));
  });

  const { page, setPage, pagedItems, total, pageSize } = useClientPagination(events, DEFAULT_PAGE_SIZE, loadPath);

  return (
    <SectionCard title={title} action={<Badge tone="online">live</Badge>}>
      {loading ? (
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
