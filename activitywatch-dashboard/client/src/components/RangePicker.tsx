import type { Period } from "../lib/types";

const OPTIONS: Array<{ value: Period; label: string }> = [
  { value: "day", label: "Today" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
];

export function RangePicker({
  value,
  onChange,
}: {
  value: Period;
  onChange: (p: Period) => void;
}) {
  return (
    <div
      className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-1"
      role="group"
    >
      {OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          aria-pressed={value === opt.value}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
            value === opt.value
              ? "bg-[var(--color-brand)] text-white"
              : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
