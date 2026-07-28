import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { initials } from "../lib/format";
import logo from "../public/sterlings-logo.png";

interface NavItem {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
}

const EMPLOYEE_NAV: NavItem[] = [
  { to: "/", label: "Dashboard", icon: "grid", end: true },
  { to: "/activity", label: "Idle & Attendance", icon: "pulse" },
  { to: "/applications", label: "Applications", icon: "apps" },
  { to: "/websites", label: "Websites", icon: "globe" },
  { to: "/reports", label: "Reports", icon: "report" },
  { to: "/profile", label: "Profile", icon: "user" },
  { to: "/settings", label: "Settings", icon: "cog" },
];

const ADMIN_NAV: NavItem[] = [
  { to: "/admin", label: "Company", icon: "grid", end: true },
  { to: "/admin/employees", label: "Employees", icon: "users" },
  { to: "/admin/devices", label: "Devices", icon: "device" },
  { to: "/admin/idle-settings", label: "Idle policy", icon: "clock" },
  { to: "/reports", label: "Reports", icon: "report" },
  { to: "/profile", label: "Profile", icon: "user" },
  { to: "/settings", label: "Settings", icon: "cog" },
];

const ICONS: Record<string, string> = {
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  apps: "M4 6h16M4 12h16M4 18h10",
  globe: "M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20",
  report: "M7 3h7l5 5v13H7zM14 3v5h5M9 13h6M9 17h6",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 20a8 8 0 0116 0",
  cog: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1l2-1.5-2-3.5-2.4 1a7 7 0 00-1.7-1L14 2h-4l-.8 2.5a7 7 0 00-1.7 1l-2.4-1-2 3.5L3.1 11a7 7 0 000 2l-2 1.5 2 3.5 2.4-1a7 7 0 001.7 1L10 22h4l.8-2.5a7 7 0 001.7-1l2.4 1 2-3.5-2-1.5a7 7 0 00.1-1z",
  users: "M9 12a4 4 0 100-8 4 4 0 000 8zM1 21a7 7 0 0114 0M17 11a3 3 0 100-6M17 8a7 7 0 016 6",
  device: "M4 5h16v10H4zM2 19h20M9 15v4M15 15v4",
  pulse: "M3 12h3.5l2.5 6 3.5-14 2.5 8h6",
  clock: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7.5V12l3 2",
};

function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5 shrink-0">
      <path d={ICONS[name]} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const nav = user?.role === "admin" ? ADMIN_NAV : EMPLOYEE_NAV;

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <div className="relative min-h-screen bg-[var(--color-bg)]">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 top-0 h-72 w-72 rounded-full bg-[var(--color-brand)]/10 blur-3xl" />
        <div className="absolute -right-24 bottom-0 h-72 w-72 rounded-full bg-[var(--color-brand-2)]/10 blur-3xl" />
      </div>

      <div className="relative grid min-h-screen grid-cols-1 md:grid-cols-[260px_1fr]">
        <aside className="glass-panel flex flex-col gap-1 border-b p-4 md:sticky md:top-0 md:h-screen md:border-b-0 md:border-r">
          <div className="mb-6 flex items-center gap-3">
            <img src={logo} alt="Sterlings Works" className="h-10 w-10 shrink-0 rounded-xl object-contain" />
            <div>
              <h1 className="text-base font-bold leading-tight">
                Sterlings <span className="gradient-text">Watcher</span>
              </h1>
              <p className="text-xs text-[var(--color-muted)]">
                {user?.role === "admin" ? "Company monitoring" : "My activity"}
              </p>
            </div>
          </div>

          <nav className="flex flex-col gap-1">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? "bg-gradient-to-r from-[var(--color-brand)]/10 to-[var(--color-brand-2)]/10 text-[var(--color-brand)] shadow-sm"
                      : "text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] hover:text-[var(--color-ink)]"
                  }`
                }
              >
                <Icon name={item.icon} />
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="mt-auto flex items-center gap-3 rounded-xl border border-[var(--color-border)] bg-white/70 p-3 shadow-sm">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[var(--color-brand)] to-[var(--color-brand-2)] text-sm font-semibold text-white">
              {initials(user?.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user?.name}</p>
              <p className="truncate text-xs text-[var(--color-muted)] capitalize">{user?.role}</p>
            </div>
            <button
              onClick={handleLogout}
              title="Log out"
              className="rounded-md p-1.5 text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] hover:text-red-500"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
                <path d="M16 17l5-5-5-5M21 12H9M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </aside>

        <main className="min-w-0 p-5 md:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
