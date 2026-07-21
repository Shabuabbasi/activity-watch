import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getToken } from "./api";
import type { ActivityEvent } from "./types";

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
