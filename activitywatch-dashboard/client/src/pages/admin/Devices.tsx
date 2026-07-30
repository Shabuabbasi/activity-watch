import { api } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDuration, timeAgo } from "../../lib/format";
import type { DeviceRow } from "../../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, Badge, EmptyState } from "../../components/ui";

export function Devices() {
  const devices = useApi<DeviceRow[]>(() => api.get<DeviceRow[]>("/api/admin/devices"), []);

  return (
    <div>
      <PageHeader
        title="Devices"
        subtitle="Machines bound automatically when an employee signs in on the desktop agent"
      />
      <ErrorBanner message={devices.error} />
      {devices.loading && !devices.data ? (
        <Spinner />
      ) : (
        <SectionCard title={`Reporting devices (${devices.data?.length || 0})`}>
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
                    <th className="pb-2 pr-4 font-medium">Employee</th>
                    <th className="pb-2 pr-4 font-medium">Status</th>
                    <th className="pb-2 pr-4 font-medium">OS</th>
                    <th className="pb-2 pr-4 font-medium">Events</th>
                    <th className="pb-2 pr-4 font-medium">Tracked</th>
                    <th className="pb-2 font-medium">Last seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {devices.data.map((dev) => {
                    const employee = dev.employee || dev.assignedTo;
                    return (
                      <tr key={dev.deviceId || dev.hostname}>
                        <td className="py-3 pr-4">
                          <div className="font-medium">{dev.hostname}</div>
                          {dev.deviceId ? (
                            <div className="text-xs text-[var(--color-muted)] font-mono">{dev.deviceId}</div>
                          ) : null}
                        </td>
                        <td className="py-3 pr-4">
                          {employee ? (
                            <div>
                              <div className="font-medium">{employee.name}</div>
                              <div className="text-xs text-[var(--color-muted)]">{employee.email}</div>
                            </div>
                          ) : (
                            <span className="text-[var(--color-muted)]">Awaiting employee login</span>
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
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
