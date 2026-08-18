import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { User } from "../lib/types";
import { ErrorBanner, SuccessBanner } from "./ui";

export function WorkHoursForm() {
  const { user, refresh } = useAuth();
  const [workStartTime, setWorkStartTime] = useState(user?.workStartTime || "");
  const [workEndTime, setWorkEndTime] = useState(user?.workEndTime || "");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setWorkStartTime(user?.workStartTime || "");
    setWorkEndTime(user?.workEndTime || "");
  }, [user?.workStartTime, user?.workEndTime]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await api.patch<{ user: User }>("/api/me/work-hours", {
        workStartTime: workStartTime || null,
        workEndTime: workEndTime || null,
      });
      await refresh();
      setMessage(
        workStartTime && workEndTime
          ? `Workday saved: ${workStartTime}–${workEndTime}. Tracking stops at work end.`
          : "Work hours cleared. Tracking stays on 24 hours."
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save work hours");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <ErrorBanner message={error} />
      <SuccessBanner message={message} />
      <p className="text-sm text-[var(--color-muted)]">
        Set when your workday starts and ends (company timezone). After work end you are marked Left /
        untracked even if the Mac stays on. Leave both empty to keep 24-hour tracking.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-[var(--color-muted)]">Work start time</span>
          <input
            className="input"
            type="time"
            value={workStartTime}
            onChange={(e) => setWorkStartTime(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-[var(--color-muted)]">Work end time</span>
          <input
            className="input"
            type="time"
            value={workEndTime}
            onChange={(e) => setWorkEndTime(e.target.value)}
          />
        </label>
      </div>
      <button className="btn-primary self-start" disabled={saving}>
        {saving ? "Saving..." : "Save work hours"}
      </button>
    </form>
  );
}
