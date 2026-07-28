import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { formatDateTime } from "../../lib/format";
import type { IdleConfig, IdleConfigResponse } from "../../lib/types";
import { PageHeader, SectionCard, Spinner, ErrorBanner, SuccessBanner, Badge } from "../../components/ui";

type NumericField =
  | "passiveThresholdSeconds"
  | "idleTimeoutSeconds"
  | "popupCountdownSeconds"
  | "offlineThresholdSeconds";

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
    help: "Seconds without keyboard or mouse input before a device moves from Working to Possibly idle. Short inactivity such as reading still counts as working time.",
  },
  {
    field: "idleTimeoutSeconds",
    label: "Idle timeout",
    min: 60,
    max: 7200,
    help: "Seconds without input before the activity check appears. Must be longer than the passive threshold. Reaching it inside a meeting or a reading app keeps the person in passive work instead.",
  },
  {
    field: "popupCountdownSeconds",
    label: "Activity check countdown",
    min: 10,
    max: 600,
    help: "How long the employee has to answer the activity check. No answer records the time as confirmed idle.",
  },
  {
    field: "offlineThresholdSeconds",
    label: "Offline threshold",
    min: 60,
    max: 3600,
    help: "Seconds without a heartbeat before a device counts as offline. Offline time is untracked: it is never recorded as idle or as working time.",
  },
];

const LIST_FIELDS: Array<{ field: ListField; label: string; help: string }> = [
  {
    field: "meetingApps",
    label: "Meeting apps",
    help: "Compared against the foreground application name. Time in these apps is recorded as a meeting and counts as working time.",
  },
  {
    field: "meetingTitles",
    label: "Meeting titles or URLs",
    help: "Compared against the window title or browser URL, for calls that run in a browser tab.",
  },
  {
    field: "readingApps",
    label: "Reading apps",
    help: "Compared against the foreground application name. Reaching the idle timeout in these apps keeps the person in passive work.",
  },
  {
    field: "readingTitles",
    label: "Reading titles or URLs",
    help: "Compared against the window title or browser URL, for documents and reviews opened in a browser.",
  },
];

function toFieldValues(config: IdleConfig): FieldValues {
  return {
    passiveThresholdSeconds: String(config.passiveThresholdSeconds),
    idleTimeoutSeconds: String(config.idleTimeoutSeconds),
    popupCountdownSeconds: String(config.popupCountdownSeconds),
    offlineThresholdSeconds: String(config.offlineThresholdSeconds),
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
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} min`;
}

// Mirrors the server-side validation so an invalid policy never leaves the browser.
function validate(
  values: FieldValues,
  popupEnabled: boolean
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

  return { errors, patch: { ...numbers, ...lists, popupEnabled } };
}

export function IdleSettings() {
  const { data, loading, error } = useApi<IdleConfigResponse>(
    () => api.get<IdleConfigResponse>("/api/config/idle"),
    []
  );

  const [config, setConfig] = useState<IdleConfig | null>(null);
  const [values, setValues] = useState<FieldValues | null>(null);
  const [popupEnabled, setPopupEnabled] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [saveError, setSaveError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setConfig(data.config);
    setValues(toFieldValues(data.config));
    setPopupEnabled(data.config.popupEnabled);
  }, [data]);

  function editField(field: NumericField | ListField, value: string) {
    setValues((current) => (current ? { ...current, [field]: value } : current));
    setMessage("");
  }

  function loadFrom(source: IdleConfig, note: string) {
    setValues(toFieldValues(source));
    setPopupEnabled(source.popupEnabled);
    setFieldErrors({});
    setSaveError("");
    setMessage(note);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values) return;

    const { errors, patch } = validate(values, popupEnabled);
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
      setMessage("Idle policy saved. Devices pick it up on their next heartbeat.");
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Could not save the idle policy");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Idle policy"
        subtitle="Thresholds and matchers that decide when time counts as work, idle or a break"
      >
        {config && (
          <Badge tone={config.isDefault ? "warning" : "success"}>
            {config.isDefault ? "using shipping defaults" : `saved ${formatDateTime(config.updatedAt)}`}
          </Badge>
        )}
      </PageHeader>

      <ErrorBanner message={error || saveError} />
      <SuccessBanner message={message} />

      {loading && !data ? (
        <Spinner />
      ) : (
        data &&
        values && (
          <form onSubmit={submit} className="flex flex-col gap-5">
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
              <p className="mb-4 text-sm text-[var(--color-muted)]">
                Inactivity is graded rather than treated as a single state. After the passive threshold a device
                is Possibly idle but still counted as working. At the idle timeout the desktop agent asks whether
                the person is still working; no answer within the countdown turns that time into confirmed idle,
                which together with breaks is the only time deducted from working time. A device that stops
                sending heartbeats for longer than the offline threshold is untracked rather than idle.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {NUMERIC_FIELDS.map(({ field, label, min, max, help }) => (
                  <label key={field} className="flex flex-col gap-1.5 text-sm">
                    <span className="font-medium">
                      {label} <span className="font-normal text-[var(--color-muted)]">(seconds)</span>
                    </span>
                    <input
                      className="input"
                      type="number"
                      min={min}
                      max={max}
                      step={1}
                      value={values[field]}
                      onChange={(e) => editField(field, e.target.value)}
                    />
                    <span className="text-xs text-[var(--color-muted)]">
                      {help} Allowed {min}–{max}s. Default {data.defaults[field]}s.
                      {minutesHint(Number(values[field])) ? ` You entered ${minutesHint(Number(values[field]))}.` : ""}
                    </span>
                    {fieldErrors[field] && <span className="text-xs text-red-600">{fieldErrors[field]}</span>}
                  </label>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel-2)] p-3">
                <div>
                  <p className="text-sm font-medium">Activity check popup</p>
                  <p className="text-xs text-[var(--color-muted)]">
                    When enabled, employees are asked whether they are still working before idle time is
                    confirmed. When disabled, reaching the idle timeout records confirmed idle straight away.
                    Default {data.defaults.popupEnabled ? "enabled" : "disabled"}.
                  </p>
                </div>
                <label className="flex shrink-0 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--color-brand)]"
                    checked={popupEnabled}
                    onChange={(e) => {
                      setPopupEnabled(e.target.checked);
                      setMessage("");
                    }}
                  />
                  {popupEnabled ? "Enabled" : "Disabled"}
                </label>
              </div>
            </SectionCard>

            <SectionCard title="Meeting & reading matchers">
              <p className="mb-4 text-sm text-[var(--color-muted)]">
                One matcher per line; blank lines are dropped and entries are trimmed. Each matcher is a
                case-insensitive substring match: app lists are compared against the foreground application
                name, title lists against the window title or browser URL. Meetings count as working time, and
                reading matchers keep long stretches without input classified as passive work.
              </p>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {LIST_FIELDS.map(({ field, label, help }) => (
                  <label key={field} className="flex flex-col gap-1.5 text-sm">
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium">{label}</span>
                      <span className="text-xs text-[var(--color-muted)]">
                        {parseMatchers(values[field]).length} of {MAX_MATCHERS} · default{" "}
                        {data.defaults[field].length}
                      </span>
                    </span>
                    <textarea
                      className="input min-h-[160px] font-mono text-xs"
                      value={values[field]}
                      onChange={(e) => editField(field, e.target.value)}
                    />
                    <span className="text-xs text-[var(--color-muted)]">{help}</span>
                    {fieldErrors[field] && <span className="text-xs text-red-600">{fieldErrors[field]}</span>}
                  </label>
                ))}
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
                {config?.isDefault
                  ? "No policy has been saved yet, so devices are running the shipping defaults."
                  : `Last changed ${formatDateTime(config?.updatedAt)}.`}
              </span>
            </div>
          </form>
        )
      )}
    </div>
  );
}
