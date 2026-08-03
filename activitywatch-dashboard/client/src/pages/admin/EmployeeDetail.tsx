import { useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useLiveActivityState } from "../../lib/socket";
import { periodRange } from "../../lib/range";
import { formatClock } from "../../lib/format";
import type { EmployeeDashboard, Period, User, DeviceRow } from "../../lib/types";
import { PageHeader, SectionCard, BarList, ProductivityRing, Spinner, ErrorBanner, Badge } from "../../components/ui";
import { RangePicker } from "../../components/RangePicker";
import { DomainLink } from "../../components/DomainLink";
import { LiveFeed } from "../../components/LiveFeed";
import { ActivityBadge, PresenceBadge } from "../../components/ActivityBadge";
import { ActivityStatus } from "../../components/ActivityStatus";
import { AttendanceBreakdown, AttendanceStatCards } from "../../components/AttendanceCards";
import { SessionsCard } from "../../components/SessionsCard";

interface UserDetail extends User {
  devices: DeviceRow[];
}

export function EmployeeDetail() {
  const { id } = useParams<{ id: string }>();
  const [period, setPeriod] = useState<Period>("week");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const range = useMemo(() => periodRange(period), [period]);

  const detail = useApi<UserDetail>(() => api.get<UserDetail>(`/api/admin/users/${id}`), [id]);
  const dashboard = useApi<EmployeeDashboard>(
    () => {
      const hostname = detail.data?.devices?.[0]?.hostname;
      return api.get<EmployeeDashboard>(`/api/admin/users/${id}/dashboard`, { period, hostname });
    },
    [id, period, detail.data?.devices?.[0]?.hostname]
  );
  const activity = useLiveActivityState(dashboard.data?.activity || null);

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

  async function resetPassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError("");
    setPasswordMessage("");
    if (newPassword.length < 8) {
      setPasswordError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }
    setSavingPassword(true);
    try {
      await api.patch(`/api/admin/users/${id}`, { password: newPassword });
      setPasswordMessage("Password updated. The employee’s sessions were signed out.");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : "Could not update password");
    } finally {
      setSavingPassword(false);
    }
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

      <div className="mb-5">
        <SectionCard title="Presence & activity">
          {dashboard.loading && !activity ? (
            <Spinner />
          ) : (
            <ActivityStatus view={activity}>
              {d && d.activityByDevice.length > 1 && (
                <ul className="flex flex-col gap-2 border-t border-[var(--color-border)] pt-3">
                  {d.activityByDevice.map((view) => (
                    <li key={view.deviceId} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="tag">{view.hostname}</span>
                      <PresenceBadge presence={view.presence} />
                      <ActivityBadge state={view.activityState} />
                      {view.stateSince && (
                        <span className="text-xs text-[var(--color-muted)]">
                          since {formatClock(view.stateSince)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </ActivityStatus>
          )}
        </SectionCard>
      </div>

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
                    <p className="text-xs text-[var(--color-muted)]">
                      No devices assigned. Employee login binds a free machine, or assign one from the Devices page.
                    </p>
                  )}
                </div>
                <form onSubmit={resetPassword} className="space-y-2 border-t border-[var(--color-border)] pt-3">
                  <p className="font-medium">Reset password</p>
                  <ErrorBanner message={passwordError} />
                  {passwordMessage ? (
                    <p className="text-xs text-green-600">{passwordMessage}</p>
                  ) : (
                    <p className="text-xs text-[var(--color-muted)]">
                      Sets a new password and signs the employee out of all sessions.
                    </p>
                  )}
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="New password (min 8)"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                  <input
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Confirm password"
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                  <button className="btn-primary !px-3 !py-1.5 text-xs" type="submit" disabled={savingPassword}>
                    {savingPassword ? "Saving…" : "Update password"}
                  </button>
                </form>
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
                <AttendanceStatCards data={d} />
                <SectionCard title="How the time is counted">
                  <AttendanceBreakdown data={d} />
                </SectionCard>
                <div className="card flex items-center justify-center">
                  <ProductivityRing score={d.productivityScore} />
                </div>
              </div>
            )
          )}
        </div>
      </div>

      {d && (
        <div className="mb-5 grid grid-cols-1 gap-5">
          <SessionsCard kind="idle" userId={id} from={range.from} to={range.to} />
          <SessionsCard kind="break" userId={id} from={range.from} to={range.to} />
        </div>
      )}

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

      <LiveFeed userId={id} loadPath={`/api/admin/users/${id}/activity`} showHost title="Recent activity" />
    </div>
  );
}
