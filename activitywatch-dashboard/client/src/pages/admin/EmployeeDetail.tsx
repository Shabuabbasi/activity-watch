import { useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useLiveActivityState } from "../../lib/socket";
import { periodRange } from "../../lib/range";
import { formatClock } from "../../lib/format";
import type { EmployeeDashboard, Period, User, DeviceRow } from "../../lib/types";
import { PageHeader, SectionCard, BarList, ProductivityRing, Spinner, ErrorBanner, Badge, Avatar, StatCardsSkeleton, BarListSkeleton, ProductivityRingSkeleton, Skeleton, TableSkeleton } from "../../components/ui";
import { Icon } from "../../components/icons";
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
  const [period, setPeriod] = useState<Period>("day");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionBusy, setActionBusy] = useState<"status" | "fullUrls" | null>(null);
  const range = useMemo(() => periodRange(period), [period]);

  const detail = useApi<UserDetail>((signal) => api.get<UserDetail>(`/api/admin/users/${id}`, undefined, signal), [id]);
  // userId already scopes this payload. Do not wait on devices[0].hostname:
  // that dep aborted the first dashboard request as soon as the user record
  // loaded, and it hid activity from every machine except the first.
  const dashboard = useApi<EmployeeDashboard>(
    (signal) => api.get<EmployeeDashboard>(`/api/admin/users/${id}/dashboard`, { period }, signal),
    [id, period]
  );
  const activity = useLiveActivityState(dashboard.data?.activity || null);

  async function toggleFullUrls() {
    // Guards against a stale click firing before data loads and against a
    // second click landing while the first request is still in flight.
    if (!detail.data || actionBusy) return;
    setActionBusy("fullUrls");
    setActionError("");
    try {
      await api.patch(`/api/admin/users/${id}`, {
        permissions: { canViewFullUrls: !detail.data.permissions.canViewFullUrls },
      });
      detail.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not update full URL access");
    } finally {
      setActionBusy(null);
    }
  }

  async function toggleStatus() {
    if (!detail.data || actionBusy) return;
    setActionBusy("status");
    setActionError("");
    try {
      await api.patch(`/api/admin/users/${id}`, {
        status: detail.data.status === "active" ? "disabled" : "active",
      });
      detail.reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not update status");
    } finally {
      setActionBusy(null);
    }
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
      <Link
        to="/admin/employees"
        className="mb-4 inline-flex items-center gap-1 text-sm text-[var(--color-muted)] hover:text-[var(--color-ink)]"
      >
        <Icon name="chevronsLeft" className="h-4 w-4" />
        Back to employees
      </Link>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <Avatar name={detail.data?.name} />
            {detail.data?.name || "Employee"}
          </span>
        }
        subtitle={detail.data?.email}
      >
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
                <ErrorBanner message={actionError} />
                <div className="flex items-center justify-between">
                  <span className="text-[var(--color-muted)]">Status</span>
                  <button onClick={toggleStatus} disabled={!!actionBusy} className="disabled:opacity-60">
                    <Badge tone={detail.data.status === "active" ? "online" : "offline"}>
                      {actionBusy === "status" ? "Saving…" : detail.data.status}
                    </Badge>
                  </button>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--color-muted)]">Full URL access</span>
                  <button
                    className="btn-ghost !px-3 !py-1 text-xs disabled:opacity-60"
                    onClick={toggleFullUrls}
                    disabled={!!actionBusy}
                  >
                    {actionBusy === "fullUrls" ? "Saving…" : detail.data.permissions.canViewFullUrls ? "Revoke" : "Grant"}
                  </button>
                </div>
                <div className="space-y-1 border-t border-[var(--color-border)] pt-3">
                  <p className="font-medium">Work hours</p>
                  <p className="text-sm">
                    {detail.data.workStartTime && detail.data.workEndTime
                      ? `${detail.data.workStartTime} – ${detail.data.workEndTime}`
                      : "Not set (24-hour tracking)"}
                  </p>
                  <p className="text-xs text-[var(--color-muted)]">
                    Employees set this themselves in their Settings page.
                  </p>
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
                    <p className="text-xs text-success-600 dark:text-success-400">{passwordMessage}</p>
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
          {dashboard.loading ? (
            <div className="grid grid-cols-2 gap-4">
              <StatCardsSkeleton count={4} />
              <SectionCard title="How the time is counted">
                <div className="space-y-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="h-4 w-full" />
                  ))}
                </div>
              </SectionCard>
              <div className="card flex items-center justify-center">
                <ProductivityRingSkeleton />
              </div>
            </div>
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

      {dashboard.loading ? (
        <div className="mb-5 flex flex-col gap-5">
          <SectionCard title="Idle sessions">
            <TableSkeleton rows={4} cols={5} />
          </SectionCard>
          <SectionCard title="Break sessions">
            <TableSkeleton rows={4} cols={5} />
          </SectionCard>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <SectionCard title="Top applications">
              <BarListSkeleton />
            </SectionCard>
            <SectionCard title="Top websites">
              <BarListSkeleton />
            </SectionCard>
          </div>
        </div>
      ) : (
        d && (
          <>
            <div className="mb-5 grid grid-cols-1 gap-5">
              <SessionsCard kind="idle" userId={id} from={range.from} to={range.to} />
              <SessionsCard kind="break" userId={id} from={range.from} to={range.to} />
            </div>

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
          </>
        )
      )}

      <LiveFeed
        filterUserId={id}
        loadPath={`/api/admin/users/${id}/activity`}
        from={range.from}
        to={range.to}
        showHost
        title="Recent activity"
      />
    </div>
  );
}
