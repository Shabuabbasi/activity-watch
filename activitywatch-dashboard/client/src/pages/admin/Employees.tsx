import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { timeAgo } from "../../lib/format";
import type { AdminUserRow } from "../../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, Badge, EmptyState } from "../../components/ui";
import { ActivityBadge } from "../../components/ActivityBadge";

export function Employees() {
  const { data, loading, error, reload } = useApi<AdminUserRow[]>(() => api.get<AdminUserRow[]>("/api/admin/users"), []);
  const [showForm, setShowForm] = useState(false);

  return (
    <div>
      <PageHeader title="Employees" subtitle="Manage users and their access">
        <button className="btn-primary" onClick={() => setShowForm((s) => !s)}>
          {showForm ? "Close" : "+ Add employee"}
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

      <ErrorBanner message={error} />
      {loading && !data ? (
        <Spinner />
      ) : (
        <SectionCard title={`All users (${data?.length || 0})`}>
          {!data?.length ? (
            <EmptyState>No users yet.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[var(--color-muted)]">
                    <th className="pb-2 pr-4 font-medium">Name</th>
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
                  {data.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-4">
                        <div className="font-medium">{u.name}</div>
                        <div className="text-xs text-[var(--color-muted)]">{u.email}</div>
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
                        <Link to={`/admin/employees/${u.id}`} className="text-[var(--color-brand-2)] hover:underline">
                          View
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-4 text-xs text-[var(--color-muted)]">
                Presence is whether the employee's device is sending heartbeats. Activity is what they are
                doing. The two are independent: an online device can be idle, and offline time is untracked.
              </p>
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}

function CreateUserForm({ onCreated }: { onCreated: () => void }) {
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "employee" });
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
