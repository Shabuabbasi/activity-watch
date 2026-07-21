import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDuration } from "../../lib/format";
import type { EmployeeDashboard, Period, User, DeviceRow } from "../../lib/types";
import { PageHeader, StatCard, SectionCard, BarList, ProductivityRing, Spinner, ErrorBanner, Badge } from "../../components/ui";
import { RangePicker } from "../../components/RangePicker";
import { DomainLink } from "../../components/DomainLink";
import { LiveFeed } from "../../components/LiveFeed";

interface UserDetail extends User {
  devices: DeviceRow[];
}

export function EmployeeDetail() {
  const { id } = useParams<{ id: string }>();
  const [period, setPeriod] = useState<Period>("week");

  const detail = useApi<UserDetail>(() => api.get<UserDetail>(`/api/admin/users/${id}`), [id]);
  const dashboard = useApi<EmployeeDashboard>(
    () => api.get<EmployeeDashboard>(`/api/admin/users/${id}/dashboard`, { period }),
    [id, period]
  );

  async function toggleFullUrls() {
    if (!detail.data) return;
    await api.patch(`/api/admin/users/${id}`, {
      permissions: { canViewFullUrls: !detail.data.permissions.canViewFullUrls },
    });
    detail.reload();
  }

  async function toggleStatus() {
    if (!detail.data) return;
    await api.patch(`/api/admin/users/${id}`, {
      status: detail.data.status === "active" ? "disabled" : "active",
    });
    detail.reload();
  }

  const d = dashboard.data;

  return (
    <div>
      <Link to="/admin/employees" className="mb-4 inline-block text-sm text-[var(--color-brand-2)] hover:underline">
        &larr; Back to employees
      </Link>
      <PageHeader title={detail.data?.name || "Employee"} subtitle={detail.data?.email}>
        <RangePicker value={period} onChange={setPeriod} />
      </PageHeader>

      <ErrorBanner message={detail.error || dashboard.error} />

      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <SectionCard title="Access & devices">
          {detail.loading && !detail.data ? (
            <Spinner />
          ) : (
            detail.data && (
              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--color-muted)]">Status</span>
                  <button onClick={toggleStatus}>
                    <Badge tone={detail.data.status === "active" ? "online" : "offline"}>{detail.data.status}</Badge>
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--color-muted)]">Full URL access</span>
                  <button className="btn-ghost !px-3 !py-1 text-xs" onClick={toggleFullUrls}>
                    {detail.data.permissions.canViewFullUrls ? "Revoke" : "Grant"}
                  </button>
                </div>
                <div>
                  <p className="mb-1 text-[var(--color-muted)]">Assigned devices</p>
                  {detail.data.devices.length ? (
                    <ul className="space-y-1">
                      {detail.data.devices.map((dev) => (
                        <li key={dev.hostname} className="tag w-full justify-between">
                          <span>{dev.hostname}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-[var(--color-muted)]">No devices assigned. Assign one from the Devices page.</p>
                  )}
                </div>
              </div>
            )
          )}
        </SectionCard>

        <div className="lg:col-span-2">
          {dashboard.loading && !d ? (
            <Spinner />
          ) : (
            d && (
              <div className="grid grid-cols-2 gap-4">
                <StatCard label="Working time" value={formatDuration(d.workingSeconds)} />
                <StatCard label="Active time" value={formatDuration(d.activeSeconds)} accent />
                <StatCard label="Idle time" value={formatDuration(d.idleSeconds)} />
                <div className="card flex items-center justify-center">
                  <ProductivityRing score={d.productivityScore} />
                </div>
              </div>
            )
          )}
        </div>
      </div>

      {d && (
        <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="Top applications">
            <BarList items={d.topApps.map((a) => ({ label: a.app, seconds: a.seconds }))} />
          </SectionCard>
          <SectionCard title="Top websites">
            <BarList
              items={d.topWebsites.map((w) => ({
                label: w.domain,
                sublabel: <DomainLink domain={w.domain} />,
                seconds: w.seconds,
              }))}
            />
          </SectionCard>
        </div>
      )}

      <LiveFeed loadPath={`/api/admin/users/${id}/activity`} showHost title="Recent activity" />
    </div>
  );
}
