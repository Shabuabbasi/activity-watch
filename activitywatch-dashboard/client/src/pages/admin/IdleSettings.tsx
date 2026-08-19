import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDateTime, formatDuration } from "../../lib/format";
import type { ActivityState, IdleConfig, IdleConfigResponse } from "../../lib/types";
import {
  PageHeader,
  SectionCard,
  ErrorBanner,
  SuccessBanner,
  Badge,
  CardSkeleton,
  Switch,
  InfoTooltip,
  type BadgeTone,
} from "../../components/ui";
import { ACTIVITY_STATES, ActivityBadge, isWorkingState } from "../../components/ActivityBadge";
import { Icon } from "../../components/icons";

type NumericField =
  | "passiveThresholdSeconds"
  | "idleTimeoutSeconds"
  | "popupCountdownSeconds"
  | "offlineThresholdSeconds"
  | "idleMaxSeconds"
  | "breakMaxSeconds";

type ListField = "meetingApps" | "meetingTitles" | "readingApps" | "readingTitles";

// Every editable field is held as text so a half-typed number stays in the input.
type FieldValues = Record<NumericField | ListField, string>;
type FieldErrors = Partial<Record<NumericField | ListField, string>>;

const MAX_MATCHERS = 200;

const NUMERIC_FIELDS: Array<{ field: NumericField; label: string; min: number; max: number; help: string }> = [
  {
    field: "passiveThresholdSeconds",
    label: "Passive threshold",
    min: 30,
    max: 3600,
    help: "No input for this long moves a device from Working to Possibly idle. Still counted as working time.",
  },
  {
    field: "idleTimeoutSeconds",
    label: "Idle timeout",
    min: 60,
    max: 7200,
    help: "No input for this long triggers the activity check. Must be greater than the passive threshold.",
  },
  {
    field: "popupCountdownSeconds",
    label: "Check countdown",
    min: 10,
    max: 600,
    help: "Time to answer the activity check. No answer within this window records confirmed idle.",
  },
  {
    field: "offlineThresholdSeconds",
    label: "Offline threshold",
    min: 60,
    max: 3600,
    help: "No heartbeat for this long marks a device offline. Offline time is untracked, never idle or working.",
  },
  {
    field: "idleMaxSeconds",
    label: "Idle maximum",
    min: 60,
    max: 28800,
    help: "Confirmed idle is counted from the activity check timeout, for at most this long. Then Left / untracked. Breaks use the break maximum instead.",
  },
  {
    field: "breakMaxSeconds",
    label: "Break maximum",
    min: 60,
    max: 28800,
    help: "A break session closes after this long. Remaining time is Left / untracked, not break.",
  },
];

const LIST_FIELDS: Array<{ field: ListField; label: string; help: string }> = [
  { field: "meetingApps", label: "Apps", help: "Matched against the foreground application name." },
  { field: "meetingTitles", label: "Titles / URLs", help: "Matched against the window title or browser URL." },
  { field: "readingApps", label: "Apps", help: "Matched against the foreground application name." },
  { field: "readingTitles", label: "Titles / URLs", help: "Matched against the window title or browser URL." },
];

function toFieldValues(config: IdleConfig): FieldValues {
  return {
    passiveThresholdSeconds: String(config.passiveThresholdSeconds),
    idleTimeoutSeconds: String(config.idleTimeoutSeconds),
    popupCountdownSeconds: String(config.popupCountdownSeconds),
    offlineThresholdSeconds: String(config.offlineThresholdSeconds),
    idleMaxSeconds: String(config.idleMaxSeconds ?? 1800),
    breakMaxSeconds: String(config.breakMaxSeconds ?? 3600),
    meetingApps: config.meetingApps.join("\n"),
    meetingTitles: config.meetingTitles.join("\n"),
    readingApps: config.readingApps.join("\n"),
    readingTitles: config.readingTitles.join("\n"),
  };
}

function parseMatchers(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function minutesHint(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 60) return "";
  const minutes = seconds / 60;
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)}m`;
}

// Mirrors the server-side validation so an invalid policy never leaves the browser.
function validate(
  values: FieldValues,
  popupEnabled: boolean,
  allowUserQuit: boolean
): { errors: FieldErrors; patch: Partial<IdleConfig> } {
  const errors: FieldErrors = {};
  const numbers: Partial<Record<NumericField, number>> = {};

  for (const { field, label, min, max } of NUMERIC_FIELDS) {
    const raw = values[field].trim();
    const value = Number(raw);
    if (!raw || !Number.isInteger(value)) {
      errors[field] = `${label} must be a whole number of seconds.`;
      continue;
    }
    if (value < min || value > max) {
      errors[field] = `${label} must be between ${min} and ${max} seconds.`;
      continue;
    }
    numbers[field] = value;
  }

  if (
    numbers.idleTimeoutSeconds !== undefined &&
    numbers.passiveThresholdSeconds !== undefined &&
    numbers.idleTimeoutSeconds <= numbers.passiveThresholdSeconds
  ) {
    errors.idleTimeoutSeconds = `Idle timeout must be greater than the passive threshold (${numbers.passiveThresholdSeconds}s).`;
  }

  const lists: Partial<Record<ListField, string[]>> = {};
  for (const { field, label } of LIST_FIELDS) {
    const matchers = parseMatchers(values[field]);
    if (matchers.length > MAX_MATCHERS) {
      errors[field] = `${label} accepts at most ${MAX_MATCHERS} entries (${matchers.length} given).`;
      continue;
    }
    lists[field] = matchers;
  }

  return { errors, patch: { ...numbers, ...lists, popupEnabled, allowUserQuit } };
}

function stateCaption(state: ActivityState): string {
  if (state === "offline" || state === "left") return "untracked";
  return isWorkingState(state) ? "working" : "deducted";
}

export function IdleSettings() {
  const { data, loading, error } = useApi<IdleConfigResponse>(
    (signal) => api.get<IdleConfigResponse>("/api/config/idle", undefined, signal),
    []
  );

  const [config, setConfig] = useState<IdleConfig | null>(null);
  const [values, setValues] = useState<FieldValues | null>(null);
  const [popupEnabled, setPopupEnabled] = useState(true);
  const [allowUserQuit, setAllowUserQuit] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setConfig(data.config);
    setValues(toFieldValues(data.config));
    setPopupEnabled(data.config.popupEnabled);
    setAllowUserQuit(data.config.allowUserQuit);
  }, [data]);

  function editField(field: NumericField | ListField, value: string) {
    setValues((current) => (current ? { ...current, [field]: value } : current));
    setMessage("");
  }

  function setMatchers(field: ListField, entries: string[]) {
    editField(field, entries.join("\n"));
  }

  function loadFrom(source: IdleConfig, note: string) {
    setValues(toFieldValues(source));
    setPopupEnabled(source.popupEnabled);
    setAllowUserQuit(source.allowUserQuit);
    setFieldErrors({});
    setSaveError("");
    setMessage(note);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values) return;

    const { errors, patch } = validate(values, popupEnabled, allowUserQuit);
    setFieldErrors(errors);
    setMessage("");
    if (Object.keys(errors).length) {
      setSaveError("Fix the highlighted fields and try again.");
      return;
    }

    setSaving(true);
    setSaveError("");
    try {
      const result = await api.put<IdleConfigResponse>("/api/config/idle", patch);
      setConfig(result.config);
      setValues(toFieldValues(result.config));
      setPopupEnabled(result.config.popupEnabled);
      setAllowUserQuit(result.config.allowUserQuit);
      setMessage("Idle policy saved. Devices pick it up on their next heartbeat.");
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Could not save the idle policy");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader title="Idle Policy" subtitle="Thresholds and matchers that classify working, idle and break time.">
        {config && (
          <Badge tone={config.isDefault ? "warning" : "success"}>
            {config.isDefault ? "Default policy" : `Saved ${formatDateTime(config.updatedAt)}`}
          </Badge>
        )}
      </PageHeader>

      <ErrorBanner message={error || saveError} />
      <SuccessBanner message={message} />

      {loading && !data ? (
        <div className="card">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        </div>
      ) : (
        data &&
        values && (
          <form onSubmit={submit} className="flex flex-col gap-5">
            <SectionCard title="Policy overview">
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap gap-2">
                  {ACTIVITY_STATES.map((state) => (
                    <div
                      key={state}
                      className="flex items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] px-2.5 py-1.5"
                    >
                      <ActivityBadge state={state} />
                      <span className="text-[11px] text-[var(--color-muted)]">{stateCaption(state)}</span>
                    </div>
                  ))}
                </div>

                <PolicyFlow values={values} />
              </div>
            </SectionCard>

            <SectionCard
              title="Thresholds"
              action={
                <button
                  type="button"
                  className="btn-ghost !px-3 !py-1 text-xs"
                  onClick={() => loadFrom(data.defaults, "Shipping defaults loaded into the form. Save to apply them.")}
                >
                  Restore defaults
                </button>
              }
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {NUMERIC_FIELDS.map(({ field, label, min, max, help }) => (
                  <div key={field} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {label}
                        <InfoTooltip text={help} />
                      </span>
                      <span className="text-[11px] text-[var(--color-muted)]">
                        {min}–{max}s · default {data.defaults[field]}s
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        className="input pr-10"
                        type="number"
                        min={min}
                        max={max}
                        step={1}
                        value={values[field]}
                        onChange={(e) => editField(field, e.target.value)}
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--color-muted)]">
                        sec
                      </span>
                    </div>
                    <div className="flex min-h-[16px] items-center justify-between text-xs">
                      <span className="text-[var(--color-muted)]">
                        {minutesHint(Number(values[field])) && `≈ ${minutesHint(Number(values[field]))}`}
                      </span>
                      {fieldErrors[field] && (
                        <span className="text-error-600 dark:text-error-400">{fieldErrors[field]}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  Activity check popup
                  <InfoTooltip
                    text={`When on, employees are asked if they're still working before idle is confirmed. When off, the idle timeout confirms idle immediately. Default: ${data.defaults.popupEnabled ? "enabled" : "disabled"}.`}
                  />
                </span>
                <Switch
                  checked={popupEnabled}
                  onChange={(v) => {
                    setPopupEnabled(v);
                    setMessage("");
                  }}
                  label={popupEnabled ? "Enabled" : "Disabled"}
                />
              </div>
            </SectionCard>

            <SectionCard title="Desktop agent">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  Allow Quit Sterlings Agent
                  <InfoTooltip
                    text={`When on, employees see "Quit Sterlings Agent" in the SW menu bar item and can stop tracking until their next login. When off, the option is hidden (recommended for strict deployments). Default: ${data.defaults.allowUserQuit ? "allowed" : "hidden"}.`}
                  />
                </span>
                <Switch
                  checked={allowUserQuit}
                  onChange={(v) => {
                    setAllowUserQuit(v);
                    setMessage("");
                  }}
                  label={allowUserQuit ? "Allowed" : "Hidden"}
                />
              </div>
            </SectionCard>

            <SectionCard
              title="Meeting & reading matchers"
              action={<span className="text-xs text-[var(--color-muted)]">case-insensitive substring match</span>}
            >
              <div className="flex flex-col gap-5">
                <MatcherGroup
                  tone="accent"
                  label="Meeting"
                  tooltip="Matches are recorded as a meeting and always count as working time."
                  appsField="meetingApps"
                  titlesField="meetingTitles"
                  values={values}
                  fieldErrors={fieldErrors}
                  defaults={data.defaults}
                  onChange={setMatchers}
                />
                <div className="border-t border-[var(--color-border)]" />
                <MatcherGroup
                  tone="info"
                  label="Reading"
                  tooltip="Reaching the idle timeout in a match keeps the person in passive work instead of idle."
                  appsField="readingApps"
                  titlesField="readingTitles"
                  values={values}
                  fieldErrors={fieldErrors}
                  defaults={data.defaults}
                  onChange={setMatchers}
                />
              </div>
            </SectionCard>

            <div className="flex flex-wrap items-center gap-3">
              <button className="btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save policy"}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={saving || !config}
                onClick={() => config && loadFrom(config, "")}
              >
                Discard changes
              </button>
              <span className="text-xs text-[var(--color-muted)]">
                {config?.isDefault ? "Running shipping defaults." : `Last changed ${formatDateTime(config?.updatedAt)}.`}
              </span>
            </div>
          </form>
        )
      )}
    </div>
  );
}

// Turns the numeric thresholds into a compact, live-updating timeline instead of a
// paragraph: this is the order the desktop agent actually evaluates them in.
function PolicyFlow({ values }: { values: FieldValues }) {
  const passive = Number(values.passiveThresholdSeconds) || 0;
  const idle = Number(values.idleTimeoutSeconds) || 0;
  const countdown = Number(values.popupCountdownSeconds) || 0;
  const offline = Number(values.offlineThresholdSeconds) || 0;

  const steps: Array<{ label: string; tone: BadgeTone; caption: string }> = [
    { label: "Active", tone: "success", caption: "input detected" },
    { label: "Possibly idle", tone: "warning", caption: `after ${formatDuration(passive)}` },
    { label: "Activity check", tone: "info", caption: `at ${formatDuration(idle)} · ${formatDuration(countdown)} to answer` },
    { label: "Confirmed idle", tone: "danger", caption: `starts when check times out; cap ${formatDuration(Number(values.idleMaxSeconds) || 0)}` },
    { label: "Left", tone: "offline", caption: "untracked after the idle cap" },
  ];

  return (
    <div className="flex flex-col gap-3 border-t border-[var(--color-border)] pt-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {steps.map((step, i) => (
          <div key={step.label} className="flex items-center gap-1.5">
            <div className="flex flex-col items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] px-3 py-2 text-center">
              <Badge tone={step.tone}>{step.label}</Badge>
              <span className="text-[11px] text-[var(--color-muted)]">{step.caption}</span>
            </div>
            {i < steps.length - 1 && <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-[var(--color-muted)]" />}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="tag">
          Meeting match → <span className="font-medium text-[var(--color-ink)]">Meeting</span> (working)
        </span>
        <span className="tag">
          Reading match → <span className="font-medium text-[var(--color-ink)]">Passive work</span> (working)
        </span>
        <span className="tag">
          No heartbeat {formatDuration(offline)} → <span className="font-medium text-[var(--color-ink)]">Offline</span>{" "}
          (untracked)
        </span>
        <span className="tag">
          Break cap {formatDuration(Number(values.breakMaxSeconds) || 0)} →{" "}
          <span className="font-medium text-[var(--color-ink)]">Left</span> (untracked)
        </span>
      </div>
    </div>
  );
}

function MatcherGroup({
  tone,
  label,
  tooltip,
  appsField,
  titlesField,
  values,
  fieldErrors,
  defaults,
  onChange,
}: {
  tone: BadgeTone;
  label: string;
  tooltip: string;
  appsField: ListField;
  titlesField: ListField;
  values: FieldValues;
  fieldErrors: FieldErrors;
  defaults: IdleConfig;
  onChange: (field: ListField, entries: string[]) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1.5">
        <Badge tone={tone}>{label}</Badge>
        <InfoTooltip text={tooltip} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {([appsField, titlesField] as ListField[]).map((field) => {
          const meta = LIST_FIELDS.find((f) => f.field === field)!;
          return (
            <div key={field} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {meta.label}
                  <InfoTooltip text={meta.help} />
                </span>
                <span className="text-[11px] text-[var(--color-muted)]">
                  {parseMatchers(values[field]).length}/{MAX_MATCHERS} · default {defaults[field].length}
                </span>
              </div>
              <MatcherList
                entries={parseMatchers(values[field])}
                onChange={(entries) => onChange(field, entries)}
                placeholder={`Add ${meta.label.toLowerCase()}…`}
              />
              {fieldErrors[field] && (
                <span className="text-xs text-error-600 dark:text-error-400">{fieldErrors[field]}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Compact chip editor. Reads/writes the same newline-separated matcher list the form
// already validates and submits, so no change to the underlying data shape.
function MatcherList({
  entries,
  onChange,
  placeholder,
}: {
  entries: string[];
  onChange: (entries: string[]) => void;
  placeholder: string;
}) {
  const [draft, setDraft] = useState("");

  function commit() {
    const additions = draft
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!additions.length) return;
    onChange(Array.from(new Set([...entries, ...additions])));
    setDraft("");
  }

  function remove(entry: string) {
    onChange(entries.filter((e) => e !== entry));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-[42px] flex-wrap gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-2">
        {entries.length === 0 && <span className="px-1 py-0.5 text-xs text-[var(--color-muted)]">No matchers yet</span>}
        {entries.map((entry) => (
          <span
            key={entry}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--color-border)] bg-[var(--color-panel-2)] px-2 py-0.5 text-xs"
          >
            <span className="max-w-[160px] truncate">{entry}</span>
            <button
              type="button"
              onClick={() => remove(entry)}
              className="text-[var(--color-muted)] hover:text-error-600 dark:hover:text-error-400"
              aria-label={`Remove ${entry}`}
            >
              <Icon name="close" className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <textarea
          className="input !py-1.5 text-xs"
          rows={1}
          placeholder={`${placeholder} (paste a list, one per line, or comma-separated)`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
        />
        <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" onClick={commit}>
          Add
        </button>
      </div>
    </div>
  );
}
