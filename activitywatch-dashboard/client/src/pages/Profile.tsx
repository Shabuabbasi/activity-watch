import { useAuth } from "../lib/auth";
import { initials, timeAgo } from "../lib/format";
import { PageHeader, SectionCard, Badge } from "../components/ui";

export function Profile() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div>
      <PageHeader title="Profile" subtitle="Your account details" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <SectionCard title="Account">
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <div className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-[var(--color-brand)] to-[var(--color-brand-2)] text-2xl font-bold text-white">
              {initials(user.name)}
            </div>
            <div className="w-full">
              <p className="text-lg font-semibold">{user.name}</p>
              <p className="break-words text-sm text-[var(--color-muted)]">{user.email}</p>
            </div>
            <Badge tone="neutral">{user.role}</Badge>
          </div>
        </SectionCard>

        <SectionCard title="Details">
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <Detail label="Full name" value={user.name} />
            <Detail label="Email" value={user.email} />
            <Detail label="Role" value={user.role} capitalize />
            <Detail label="Status" value={user.status} capitalize />
            <Detail label="Full URL access" value={user.permissions.canViewFullUrls ? "Granted" : "Restricted"} />
            <Detail label="Last login" value={timeAgo(user.lastLoginAt)} />
          </dl>
        </SectionCard>
      </div>
    </div>
  );
}

function Detail({ label, value, capitalize = false }: { label: string; value?: string; capitalize?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
      <dt className="text-xs text-[var(--color-muted)]">{label}</dt>
      <dd className={`mt-1 break-words font-medium ${capitalize ? "capitalize" : ""}`}>{value || "—"}</dd>
    </div>
  );
}
