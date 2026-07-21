import { api } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDuration, timeAgo } from "../../lib/format";
import type { AdminUserRow, DeviceRow } from "../../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, Badge, EmptyState } from "../../components/ui";

export function Devices() {
  const devices = useApi<DeviceRow[]>(() => api.get<DeviceRow[]>("/api/admin/devices"), []);
  const users = useApi<AdminUserRow[]>(() => api.get<AdminUserRow[]>("/api/admin/users"), []);

  async function assign(hostname: string, userId: string) {
    await api.post(`/api/admin/devices/${encodeURIComponent(hostname)}/assign`, { userId: userId || null });
    devices.reload();
  }

  return (
    <div>
      <PageHeader title="Devices" subtitle="Assign machines to employees so activity is attributed correctly" />
      <ErrorBanner message={devices.error} />
      {devices.loading && !devices.data ? (
        <Spinner />
      ) : (
        <SectionCard title={`Reporting devices (${devices.data?.length || 0})`}>
          {!devices.data?.length ? (
            <EmptyState>No devices have reported yet. Start ActivityWatch on an employee machine.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[var(--color-muted)]">
                    <th className="pb-2 pr-4 font-medium">Hostname</th>
                    <th className="pb-2 pr-4 font-medium">Status</th>
                    <th className="pb-2 pr-4 font-medium">Events</th>
                    <th className="pb-2 pr-4 font-medium">Tracked</th>
                    <th className="pb-2 pr-4 font-medium">Last seen</th>
                    <th className="pb-2 font-medium">Assigned to</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {devices.data.map((dev) => (
                    <tr key={dev.hostname}>
                      <td className="py-3 pr-4 font-medium">{dev.hostname}</td>
                      <td className="py-3 pr-4">
                        <Badge tone={dev.online ? "online" : "offline"}>{dev.online ? "online" : "offline"}</Badge>
                      </td>
                      <td className="py-3 pr-4 text-[var(--color-muted)]">{dev.events.toLocaleString()}</td>
                      <td className="py-3 pr-4 text-[var(--color-muted)]">{formatDuration(dev.totalDuration)}</td>
                      <td className="py-3 pr-4 text-[var(--color-muted)]">{timeAgo(dev.lastSeen)}</td>
                      <td className="py-3">
                        <select
                          className="input max-w-[220px]"
                          value={dev.assignedTo?.id || ""}
                          onChange={(e) => assign(dev.hostname, e.target.value)}
                        >
                          <option value="">Unassigned</option>
                          {(users.data || []).map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
