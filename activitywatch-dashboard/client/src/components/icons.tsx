// Single source of truth for the small inline icon set used across the sidebar,
// header and stat cards. Kept as plain SVG paths (no icon library dependency).
const ICONS = {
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
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "M6 6l12 12M18 6L6 18",
  sun: "M12 4V2M12 22v-2M4.93 4.93L3.51 3.51M20.49 20.49l-1.42-1.42M4 12H2M22 12h-2M4.93 19.07l-1.42 1.42M20.49 3.51l-1.42 1.42M12 17a5 5 0 100-10 5 5 0 000 10z",
  moon: "M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z",
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 6l6 6-6 6",
  logout: "M16 17l5-5-5-5M21 12H9M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4",
  chevronsLeft: "M11 17l-5-5 5-5M18 17l-5-5 5-5",
  pauseCircle: "M10 9v6M14 9v6M12 21a9 9 0 100-18 9 9 0 000 18z",
  power: "M12 3v9M18.4 6.6a9 9 0 11-12.8 0",
  briefcase: "M4 8h16v11H4zM8 8V6a2 2 0 012-2h4a2 2 0 012 2v2M4 13h16",
  trendingUp: "M3 17l6-6 4 4 8-8M15 7h6v6",
  coffee: "M4 9h13v5a5 5 0 01-5 5H9a5 5 0 01-5-5zM17 9h1.5a2.5 2.5 0 010 5H17M6 3v2M10 3v2M14 3v2",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35",
  plus: "M12 5v14M5 12h14",
  monitor: "M4 5h16v11H4zM8 20h8M12 16v4",
} as const;

// Derived from ICONS itself (not hand-maintained) so adding/removing a glyph
// automatically updates every call site's allowed name — a typo becomes a
// compile error instead of a silently blank icon.
export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={`shrink-0 ${className}`}>
      <path d={ICONS[name]} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
