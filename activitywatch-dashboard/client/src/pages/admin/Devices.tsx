import { api } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useClientPagination } from "../../lib/useClientPagination";
import { DEFAULT_PAGE_SIZE } from "../../lib/pagination";
import { formatDuration, timeAgo } from "../../lib/format";
import type { DeviceRow } from "../../lib/types";
import { usePresenceLiveReload } from "../../lib/socket";
import { PageHeader, SectionCard, ErrorBanner, Badge, EmptyState, Avatar, TableSkeleton } from "../../components/ui";
import { Pagination } from "../../components/Pagination";
import { Icon } from "../../components/icons";

const PRESENCE_POLL_MS = 15_000;

export function Devices() {
  const devices = useApi<DeviceRow[]>(
    (signal) => api.get<DeviceRow[]>("/api/admin/devices", undefined, signal),
    [],
    { refreshIntervalMs: PRESENCE_POLL_MS }
  );
  usePresenceLiveReload(devices.softReload);

  const deviceList = devices.data || [];
  const { page, setPage, pagedItems, total, pageSize } = useClientPagination(deviceList, DEFAULT_PAGE_SIZE, deviceList.length);

  return (
    <div>
      <PageHeader
        title="Devices"
        subtitle="Physical machines reporting activity. The signed-in employee comes from their active agent session."
      />
      <ErrorBanner message={devices.error} onRetry={devices.reload} />
      {devices.loading && !devices.data ? (
        <SectionCard title="Reporting devices">
          <TableSkeleton rows={5} cols={6} />
        </SectionCard>
      ) : (
        <SectionCard
          title={`Reporting devices (${total})`}
          action={
            <span className="flex items-center gap-1.5 text-xs text-[var(--color-muted)]">
              <Icon name="monitor" className="h-4 w-4" />
              {devices.data?.filter((d) => d.online).length || 0} online now
            </span>
          }
        >
          {!devices.data?.length ? (
            <EmptyState>
              No devices have reported yet. Install the employee DMG and sign in on the desktop agent.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[var(--color-muted)]">
                    <th className="pb-2 pr-4 font-medium">Device</th>
                    <th className="pb-2 pr-4 font-medium">Signed in as</th>
                    <th className="pb-2 pr-4 font-medium">Status</th>
                    <th className="pb-2 pr-4 font-medium">OS</th>
                    <th className="pb-2 pr-4 font-medium">Events</th>
                    <th className="pb-2 pr-4 font-medium">Tracked</th>
                    <th className="pb-2 font-medium">Last seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {pagedItems.map((dev) => {
                    const employee = dev.activeUser || dev.employee || dev.assignedTo;
                    return (
                      <tr key={dev.deviceId || dev.hostname}>
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-2">
                            <Icon name="monitor" className="h-4 w-4 text-[var(--color-muted)]" />
                            <div>
                              <div className="font-medium">{dev.hostname}</div>
                              {dev.deviceId ? (
                                <div className="font-mono text-xs text-[var(--color-muted)]">{dev.deviceId}</div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          {employee ? (
                            <div className="flex items-center gap-2">
                              <Avatar name={employee.name} size="sm" />
                              <div>
                                <div className="font-medium">{employee.name}</div>
                                <div className="text-xs text-[var(--color-muted)]">{employee.email}</div>
                              </div>
                            </div>
                          ) : (
                            <span className="text-[var(--color-muted)]">Not signed in</span>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge tone={dev.online ? "online" : "offline"}>
                            {dev.online ? "online" : "offline"}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 text-[var(--color-muted)]">{dev.os || "—"}</td>
                        <td className="py-3 pr-4 text-[var(--color-muted)]">{dev.events.toLocaleString()}</td>
                        <td className="py-3 pr-4 text-[var(--color-muted)]">{formatDuration(dev.totalDuration)}</td>
                        <td className="py-3 text-[var(--color-muted)]">{timeAgo(dev.lastSeen)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
