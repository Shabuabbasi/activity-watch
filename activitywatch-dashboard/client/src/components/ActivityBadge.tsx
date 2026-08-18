import type { ActivityState, Presence } from "../lib/types";
import { Badge, type BadgeTone } from "./ui";

// Single source of truth for how each activity state is named and coloured. Passive
// work and meetings are shown in positive tones because they count as working time;
// offline is neutral because that time is untracked, not idle.
const PRESENTATION: Record<ActivityState, { label: string; tone: BadgeTone }> = {
  working: { label: "Working", tone: "success" },
  passive_work: { label: "Passive work", tone: "info" },
  meeting: { label: "In a meeting", tone: "accent" },
  possible_idle: { label: "Possibly idle", tone: "warning" },
  confirmed_idle: { label: "Idle", tone: "danger" },
  break: { label: "On break", tone: "caution" },
  left: { label: "Left (untracked)", tone: "offline" },
  offline: { label: "Offline (untracked)", tone: "offline" },
};

// States that are counted as working time by the server.
const WORKING_STATES: ActivityState[] = ["working", "passive_work", "meeting", "possible_idle"];

export const ACTIVITY_STATES = Object.keys(PRESENTATION) as ActivityState[];

export function activityLabel(state: ActivityState): string {
  return PRESENTATION[state]?.label || state;
}

export function isWorkingState(state: ActivityState): boolean {
  return WORKING_STATES.includes(state);
}

export function ActivityBadge({ state }: { state: ActivityState }) {
  const presentation = PRESENTATION[state];
  if (!presentation) return <Badge tone="neutral">{state}</Badge>;
  return <Badge tone={presentation.tone}>{presentation.label}</Badge>;
}

export function PresenceBadge({ presence }: { presence: Presence }) {
  return <Badge tone={presence === "online" ? "online" : "offline"}>{presence}</Badge>;
}
