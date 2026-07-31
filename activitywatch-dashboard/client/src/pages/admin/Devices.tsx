import { useMemo, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDuration, timeAgo } from "../../lib/format";
import type { AdminUserRow, DeviceRow } from "../../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, Badge, EmptyState } from "../../components/ui";

export function Devices() {
  const devices = useApi<DeviceRow[]>(() => api.get<DeviceRow[]>("/api/admin/devices"), []);
  const users = useApi<AdminUserRow[]>(() => api.get<AdminUserRow[]>("/api/admin/users"), []);
  const [actionError, setActionError] = useState("");
  const [busyHostname, setBusyHostname] = useState<string | null>(null);
  const [reassignFor, setReassignFor] = useState<string | null>(null);
  const [reassignUserId, setReassignUserId] = useState("");

  const employees = useMemo(
    () => (users.data || []).filter((u) => u.role === "employee" && u.status === "active"),
    [users.data]
  );

  async function assignDevice(hostname: string, userId: string | null) {
    setActionError("");
    setBusyHostname(hostname);
    try {
      await api.post(`/api/admin/devices/${encodeURIComponent(hostname)}/assign`, { userId });
      setReassignFor(null);
      setReassignUserId("");
      await devices.reload();
    } catch (error) {
      setActionError(error instanceof ApiError ? error.message : "Could not update device assignment");
    } finally {
      setBusyHostname(null);
    }
  }

  return (
    <div>
      <PageHeader
        title="Devices"
        subtitle="Each machine stays bound to one employee until an admin unassigns or reassigns it"
      />
      <ErrorBanner message={devices.error || users.error || actionError} />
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
                    <th className="pb-2 pr-4 font-medium">Assigned employee</th>
                    <th className="pb-2 pr-4 font-medium">Status</th>
                    <th className="pb-2 pr-4 font-medium">OS</th>
                    <th className="pb-2 pr-4 font-medium">Events</th>
                    <th className="pb-2 pr-4 font-medium">Tracked</th>
                    <th className="pb-2 pr-4 font-medium">Last seen</th>
                    <th className="pb-2 font-medium">Admin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {devices.data.map((dev) => {
                    const employee = dev.employee || dev.assignedTo;
                    const busy = busyHostname === dev.hostname;
                    const reassigning = reassignFor === dev.hostname;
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
                            <span className="text-[var(--color-muted)]">Unassigned — awaiting employee login</span>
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
                        <td className="py-3 pr-4 text-[var(--color-muted)]">{timeAgo(dev.lastSeen)}</td>
                        <td className="py-3">
                          <div className="flex min-w-[12rem] flex-col gap-2">
                            {employee ? (
                              <button
                                type="button"
                                className="btn-ghost !px-3 !py-1 text-xs"
                                disabled={busy}
                                onClick={() => assignDevice(dev.hostname, null)}
                              >
                                {busy ? "Working…" : "Unassign"}
                              </button>
                            ) : null}
                            {reassigning ? (
                              <div className="flex flex-col gap-2">
                                <select
                                  className="input !py-1 text-xs"
                                  value={reassignUserId}
                                  onChange={(e) => setReassignUserId(e.target.value)}
                                  disabled={busy}
                                >
                                  <option value="">Select employee…</option>
                                  {employees.map((u) => (
                                    <option key={u.id} value={u.id}>
                                      {u.name} ({u.email})
                                    </option>
                                  ))}
                                </select>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    className="btn-primary !px-3 !py-1 text-xs"
                                    disabled={busy || !reassignUserId}
                                    onClick={() => assignDevice(dev.hostname, reassignUserId)}
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-ghost !px-3 !py-1 text-xs"
                                    disabled={busy}
                                    onClick={() => {
                                      setReassignFor(null);
                                      setReassignUserId("");
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="btn-ghost !px-3 !py-1 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  setReassignFor(dev.hostname);
                                  setReassignUserId(employee?.id || "");
                                }}
                              >
                                {employee ? "Reassign" : "Assign"}
                              </button>
                            )}
                          </div>
                        </td>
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
