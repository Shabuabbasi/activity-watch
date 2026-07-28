import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getToken } from "./api";
import type { ActivityEvent, ActivityView } from "./types";

// Subscribes to the authenticated activity feed. The server only emits events
// the current user is allowed to see (their own, or all if admin).
export function useActivityFeed(onEvent: (event: ActivityEvent) => void) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    const socket: Socket = io(api.apiUrl, { auth: { token } });
    socket.on("activity-event", (event: ActivityEvent) => handlerRef.current(event));

    return () => {
      socket.disconnect();
    };
  }, []);
}

// Subscribes to presence/activity state changes, pushed on the same rooms as the
// activity feed.
export function useActivityStateFeed(onState: (view: ActivityView) => void) {
  const handlerRef = useRef(onState);
  handlerRef.current = onState;

  useEffect(() => {
    const token = getToken();
    if (!token) return;

    const socket: Socket = io(api.apiUrl, { auth: { token } });
    socket.on("activity-state", (view: ActivityView) => handlerRef.current(view));

    return () => {
      socket.disconnect();
    };
  }, []);
}

// Keeps a page's activity view current. Admins receive states for every device, so
// pushes are only applied to the device the page is already showing.
export function useLiveActivityState(initial: ActivityView | null): ActivityView | null {
  const [live, setLive] = useState<ActivityView | null>(null);

  useActivityStateFeed((view) => {
    setLive((current) => {
      const shown = current || initial;
      if (shown && view.deviceId !== shown.deviceId) return current;
      return view;
    });
  });

  return live || initial;
}
