import type { ReactNode } from "react";
import { formatDuration } from "../lib/format";

export function StatCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div className="card flex flex-col gap-1">
      <span className="text-sm text-[var(--color-muted)]">{label}</span>
      <span className={`text-3xl font-bold ${accent ? "text-[var(--color-brand-2)]" : ""}`}>{value}</span>
      {hint && <span className="text-xs text-[var(--color-muted)]">{hint}</span>}
    </div>
  );
}

export function SectionCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function BarList({
  items,
}: {
  items: Array<{ label: string; sublabel?: ReactNode; seconds: number }>;
}) {
  const max = Math.max(1, ...items.map((i) => i.seconds));
  if (!items.length) return <EmptyState>No data for this period.</EmptyState>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item, i) => (
        <li key={`${item.label}-${i}`}>
          <div className="mb-1 flex items-center justify-between gap-3 text-sm">
            <span className="truncate" title={item.label}>
              {item.label}
              {item.sublabel && <span className="ml-2 text-xs text-[var(--color-muted)]">{item.sublabel}</span>}
            </span>
            <span className="shrink-0 text-[var(--color-muted)]">{formatDuration(item.seconds)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[var(--color-panel-2)]">
            <div
              className="h-full rounded-full"
              style={{
                width: `${(item.seconds / max) * 100}%`,
                backgroundImage: "linear-gradient(90deg, var(--color-brand), var(--color-brand-2))",
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ProductivityRing({ score }: { score: number }) {
  const color = score >= 70 ? "#22c55e" : score >= 40 ? "#f59e0b" : "#ef4444";
  return (
    <div
      className="relative grid h-32 w-32 place-items-center rounded-full"
      style={{ background: `conic-gradient(${color} ${score * 3.6}deg, var(--color-panel-2) 0deg)` }}
    >
      <div className="grid h-24 w-24 place-items-center rounded-full bg-[var(--color-panel)]">
        <span className="text-3xl font-bold">{score}</span>
        <span className="text-xs text-[var(--color-muted)]">score</span>
      </div>
    </div>
  );
}

export type BadgeTone =
  | "online"
  | "offline"
  | "neutral"
  | "success"
  | "info"
  | "accent"
  | "warning"
  | "caution"
  | "danger";

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  const tones: Record<BadgeTone, string> = {
    online: "bg-green-500/15 text-green-400 border-green-500/30",
    offline: "bg-gray-500/15 text-gray-400 border-gray-500/30",
    neutral: "bg-[var(--color-panel-2)] text-[var(--color-muted)] border-[var(--color-border)]",
    success: "bg-green-500/15 text-green-600 border-green-500/30",
    info: "bg-teal-500/15 text-teal-600 border-teal-500/30",
    accent: "bg-indigo-500/15 text-indigo-600 border-indigo-500/30",
    warning: "bg-amber-500/15 text-amber-600 border-amber-500/30",
    caution: "bg-orange-500/15 text-orange-600 border-orange-500/30",
    danger: "bg-red-500/15 text-red-600 border-red-500/30",
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Spinner() {
  return (
    <div className="flex items-center justify-center p-10">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-brand)]" />
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-4 text-sm text-[var(--color-muted)]">{children}</p>;
}

export function ErrorBanner({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="mb-4 rounded-lg border border-red-500/40 bg-red-900/20 px-4 py-3 text-sm text-red-300">
      {message}
    </div>
  );
}

export function SuccessBanner({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="mb-4 rounded-lg border border-green-500/40 bg-green-500/10 px-4 py-3 text-sm text-green-700">
      {message}
    </div>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-[var(--color-muted)]">{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}
