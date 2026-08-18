import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useClientPagination } from "../../lib/useClientPagination";
import { DEFAULT_PAGE_SIZE } from "../../lib/pagination";
import { timeAgo } from "../../lib/format";
import type { AdminUserRow } from "../../lib/types";
import { usePresenceLiveReload } from "../../lib/socket";
import { PageHeader, SectionCard, ErrorBanner, Badge, EmptyState, Avatar, TableSkeleton } from "../../components/ui";
import { ActivityBadge } from "../../components/ActivityBadge";
import { Pagination } from "../../components/Pagination";
import { Icon } from "../../components/icons";

type StatusFilter = "all" | "online" | "offline";

const PRESENCE_POLL_MS = 15_000;

export function Employees() {
  const { data, loading, error, reload, softReload } = useApi<AdminUserRow[]>(
    (signal) => api.get<AdminUserRow[]>("/api/admin/users", undefined, signal),
    [],
    { refreshIntervalMs: PRESENCE_POLL_MS }
  );
  usePresenceLiveReload(softReload);
  const [showForm, setShowForm] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data || []).filter((u) => {
      if (statusFilter === "online" && !u.online) return false;
      if (statusFilter === "offline" && u.online) return false;
      if (!q) return true;
      return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
    });
  }, [data, query, statusFilter]);

  const filterKey = `${query}|${statusFilter}`;
  const { page, setPage, pagedItems, total, pageSize } = useClientPagination(filtered, DEFAULT_PAGE_SIZE, filterKey);

  return (
    <div>
      <PageHeader title="Employees" subtitle="Manage users and their access">
        <button className="btn-primary" onClick={() => setShowForm((s) => !s)}>
          <Icon name="plus" className="h-4 w-4" />
          {showForm ? "Close" : "Add employee"}
        </button>
      </PageHeader>

      {showForm && (
        <CreateUserForm
          onCreated={() => {
            setShowForm(false);
            reload();
          }}
        />
      )}

      <ErrorBanner message={error} onRetry={reload} />

      <SectionCard
        title={`All employees (${total}${total !== (data?.length || 0) ? ` of ${data?.length}` : ""})`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]" />
              <input
                className="input !py-1.5 pl-8 text-sm sm:w-56"
                placeholder="Search name or email…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-1" role="group">
              {(["all", "online", "offline"] as StatusFilter[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  aria-pressed={statusFilter === s}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                    statusFilter === s ? "bg-[var(--color-brand)] text-white" : "text-[var(--color-muted)]"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {loading && !data ? (
          <TableSkeleton rows={6} cols={5} />
        ) : !data?.length ? (
          <EmptyState>No users yet.</EmptyState>
        ) : !filtered.length ? (
          <EmptyState>No employees match your search.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--color-muted)]">
                  <th className="pb-2 pr-4 font-medium">Employee</th>
                  <th className="pb-2 pr-4 font-medium">Role</th>
                  <th className="pb-2 pr-4 font-medium" title="Is the device reporting heartbeats?">
                    Presence
                  </th>
                  <th className="pb-2 pr-4 font-medium" title="What the employee is doing right now">
                    Activity
                  </th>
                  <th className="pb-2 pr-4 font-medium">Devices</th>
                  <th className="pb-2 pr-4 font-medium">Last login</th>
                  <th className="pb-2 font-medium"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {pagedItems.map((u) => (
                  <tr key={u.id} className="hover:bg-[var(--color-panel-2)]/60">
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.name} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{u.name}</div>
                          <div className="truncate text-xs text-[var(--color-muted)]">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 capitalize">{u.role}</td>
                    <td className="py-3 pr-4">
                      <Badge tone={u.online ? "online" : "offline"}>{u.online ? "online" : "offline"}</Badge>
                    </td>
                    <td className="py-3 pr-4">
                      {u.activity ? (
                        <ActivityBadge state={u.activity.activityState} />
                      ) : (
                        <span className="text-[var(--color-muted)]">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-[var(--color-muted)]">{u.deviceCount}</td>
                    <td className="py-3 pr-4 text-[var(--color-muted)]">{timeAgo(u.lastLoginAt)}</td>
                    <td className="py-3 text-right">
                      <Link
                        to={`/admin/employees/${u.id}`}
                        className="font-medium text-[var(--color-brand)] hover:underline"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} />
            <p className="mt-4 text-xs text-[var(--color-muted)]">
              Presence is whether the employee's device is sending heartbeats. Activity is what they are
              doing. The two are independent: an online device can be idle, and offline time is untracked.
            </p>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

function CreateUserForm({ onCreated }: { onCreated: () => void }) {
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    role: "employee",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.post("/api/admin/users", form);
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create user");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card mb-5">
      <h3 className="mb-4 text-base font-semibold">New employee</h3>
      <ErrorBanner message={error} />
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input className="input" placeholder="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <input className="input" type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        <input className="input" type="password" placeholder="Temp password (min 8)" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
        <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="employee">Employee</option>
          <option value="admin">Admin</option>
        </select>
        <button className="btn-primary sm:col-span-2 lg:col-span-1" disabled={saving}>
          {saving ? "Creating..." : "Create user"}
        </button>
      </form>
    </div>
  );
}
