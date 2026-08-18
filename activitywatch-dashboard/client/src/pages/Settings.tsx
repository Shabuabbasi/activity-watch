import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { WorkHoursForm } from "../components/WorkHoursForm";
import { PageHeader, SectionCard, ErrorBanner, SuccessBanner } from "../components/ui";

export function Settings() {
  const { user } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await api.post("/api/auth/change-password", { currentPassword, newPassword });
      setMessage("Password updated. Other sessions were signed out.");
      setCurrentPassword("");
      setNewPassword("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update password");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader title="Settings" subtitle="Manage your account and preferences" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Change password">
          <form onSubmit={changePassword} className="flex flex-col gap-4">
            <ErrorBanner message={error} />
            <SuccessBanner message={message} />
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="text-[var(--color-muted)]">Current password</span>
              <input
                className="input"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="text-[var(--color-muted)]">New password (min 8 chars)</span>
              <input
                className="input"
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </label>
            <button className="btn-primary self-start" disabled={saving}>
              {saving ? "Saving..." : "Update password"}
            </button>
          </form>
        </SectionCard>

        <SectionCard title="Work hours">
          <WorkHoursForm />
        </SectionCard>

        <SectionCard title="Preferences">
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
              <div>
                <p className="font-medium">Show full browser URLs</p>
                <p className="text-xs text-[var(--color-muted)]">
                  Controlled by an administrator for privacy compliance.
                </p>
              </div>
              <span
                className={
                  user?.permissions.canViewFullUrls
                    ? "text-success-600 dark:text-success-400"
                    : "text-[var(--color-muted)]"
                }
              >
                {user?.permissions.canViewFullUrls ? "Enabled" : "Disabled"}
              </span>
            </div>
            {user?.role === "admin" && (
              <p className="text-xs text-[var(--color-muted)]">
                Productivity categories and full-URL permissions can be managed via the admin API
                (<code>/api/admin/categories</code>, <code>/api/admin/users/:id</code>).
              </p>
            )}
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
