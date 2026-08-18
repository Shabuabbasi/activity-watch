import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { Icon, type IconName } from "./icons";
import { Avatar } from "./ui";
import logo from "../public/sterlings-logo.png";

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const EMPLOYEE_NAV: NavGroup[] = [
  { title: "Overview", items: [{ to: "/", label: "Dashboard", icon: "grid", end: true }] },
  {
    title: "Activity",
    items: [
      { to: "/activity", label: "Idle & Attendance", icon: "pulse" },
      { to: "/applications", label: "Applications", icon: "apps" },
      { to: "/websites", label: "Websites", icon: "globe" },
    ],
  },
  {
    title: "Workspace",
    items: [
      { to: "/reports", label: "Reports", icon: "report" },
      { to: "/settings", label: "Settings", icon: "cog" },
    ],
  },
];

const ADMIN_NAV: NavGroup[] = [
  { title: "Overview", items: [{ to: "/admin", label: "Company", icon: "grid", end: true }] },
  {
    title: "Team",
    items: [
      { to: "/admin/employees", label: "Employees", icon: "users" },
      { to: "/admin/devices", label: "Devices", icon: "device" },
    ],
  },
  { title: "Policies", items: [{ to: "/admin/idle-settings", label: "Idle policy", icon: "clock" }] },
  { title: "Workspace", items: [{ to: "/reports", label: "Reports", icon: "report" }] },
];

const SIDEBAR_COLLAPSE_KEY = "sw_sidebar_collapsed";

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const nav = user?.role === "admin" ? ADMIN_NAV : EMPLOYEE_NAV;

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    function onClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg)]">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-gray-900/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-screen flex-col border-r border-[var(--color-border)] bg-[var(--color-panel)] transition-all duration-200
          ${collapsed ? "lg:w-[84px]" : "lg:w-[264px]"} w-[264px]
          ${mobileOpen ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}
      >
        <div className="flex h-16 shrink-0 items-center gap-3 border-b border-[var(--color-border)] px-4">
          <img src={logo} alt="Sterlings Works" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
          {!collapsed && (
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold leading-tight">Sterlings Works</h1>
              <p className="truncate text-xs text-[var(--color-muted)]">
                {user?.role === "admin" ? "Company monitoring" : "My activity"}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="ml-auto rounded-md p-1.5 text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] lg:hidden"
            aria-label="Close sidebar"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {nav.map((group) => (
            <div key={group.title} className="mb-5">
              {!collapsed && (
                <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
                  {group.title}
                </p>
              )}
              <ul className="flex flex-col gap-1">
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      title={collapsed ? item.label : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                          collapsed ? "justify-center" : ""
                        } ${
                          isActive
                            ? "bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-400"
                            : "text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] hover:text-[var(--color-ink)]"
                        }`
                      }
                    >
                      <Icon name={item.icon} />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-[var(--color-border)] p-3">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] lg:flex"
          >
            <Icon name="chevronsLeft" className={`h-4 w-4 transition ${collapsed ? "rotate-180" : ""}`} />
            {!collapsed && "Collapse"}
          </button>
        </div>
      </aside>

      <div className={`transition-all duration-200 ${collapsed ? "lg:pl-[84px]" : "lg:pl-[264px]"}`}>
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-panel)]/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-md p-1.5 text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] lg:hidden"
            aria-label="Open sidebar"
          >
            <Icon name="menu" />
          </button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-[var(--color-muted)]">
              {user?.role === "admin" ? "Admin workspace" : "Employee workspace"}
            </p>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg p-2 text-[var(--color-muted)] hover:bg-[var(--color-panel-2)] hover:text-[var(--color-ink)]"
            aria-label="Toggle dark mode"
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} />
          </button>

          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--color-panel-2)]"
            >
              <Avatar name={user?.name} size="sm" />
              <span className="hidden text-left sm:block">
                <span className="block text-sm font-medium leading-tight">{user?.name}</span>
                <span className="block text-xs capitalize leading-tight text-[var(--color-muted)]">
                  {user?.role}
                </span>
              </span>
              <Icon name="chevronDown" className="hidden h-4 w-4 sm:block" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 z-40 mt-2 w-52 rounded-xl border border-[var(--color-border)] bg-[var(--color-panel)] p-1.5 shadow-theme-lg">
                <NavLink
                  to="/profile"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-[var(--color-ink)] hover:bg-[var(--color-panel-2)]"
                >
                  <Icon name="user" className="h-4 w-4" />
                  Profile
                </NavLink>
                <NavLink
                  to="/settings"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-[var(--color-ink)] hover:bg-[var(--color-panel-2)]"
                >
                  <Icon name="cog" className="h-4 w-4" />
                  Settings
                </NavLink>
                <div className="my-1 border-t border-[var(--color-border)]" />
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-error-600 hover:bg-error-50 dark:text-error-400 dark:hover:bg-error-500/10"
                >
                  <Icon name="logout" className="h-4 w-4" />
                  Log out
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="min-w-0 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
