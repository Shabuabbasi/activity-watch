import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getToken, handleUnauthorized } from "./api";
import type { ActivityEvent, ActivityView } from "./types";

// A single shared Socket.io connection, reused by every live-data hook below.
// Previously each hook (useActivityFeed, useActivityStateFeed) opened its own
// connection, so a page using both (e.g. the dashboards, which render a
// <LiveFeed> alongside useLiveActivityState) opened two authenticated sockets
// to the same server at once. This keeps exactly one connection alive per
// browser tab, opened on first subscriber and closed once the last one
// unmounts, while every hook keeps its own independent event listener.
let sharedSocket: Socket | null = null;
let subscriberCount = 0;

function isAuthErrorPayload(err: unknown): boolean {
  const data = (err as { data?: { code?: string } } | undefined)?.data;
  return data?.code === "auth";
}

function acquireSocket(): Socket | null {
  if (sharedSocket) return sharedSocket;
  const token = getToken();
  if (!token) return null;

  const socket = io(api.apiUrl, {
    auth: { token },
    // Cloudflare HTTP/3 (QUIC) often fails the websocket upgrade with
    // net::ERR_QUIC_PROTOCOL_ERROR. Polling first stays on HTTP/1.1 or HTTP/2.
    transports: ["polling", "websocket"],
    rememberUpgrade: false,
  });
  // Mirrors the 401 handling in request()/download(): a rejected/expired
  // handshake or a server-initiated revocation mid-session (role/status
  // changed, session logged out elsewhere) should log the user out the same
  // way an API 401 does, not retry forever against a socket that can never
  // reconnect.
  socket.on("connect_error", (err) => {
    if (isAuthErrorPayload(err)) handleUnauthorized();
  });
  socket.on("force-logout", () => handleUnauthorized());

  sharedSocket = socket;
  return socket;
}

function releaseSocket() {
  subscriberCount -= 1;
  if (subscriberCount > 0) return;
  subscriberCount = 0;
  if (sharedSocket) {
    sharedSocket.removeAllListeners();
    sharedSocket.disconnect();
    sharedSocket = null;
  }
}

// Subscribes a handler to one event on the shared socket, creating the
// connection on the first subscriber and tearing it down once the last one
// unsubscribes. Each caller's handler is added/removed independently, so
// multiple hooks can listen for different (or the same) events without
// interfering with each other's listeners.
function useSocketEvent<T>(event: "activity-event" | "activity-state", onEvent: (payload: T) => void) {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    const socket = acquireSocket();
    if (!socket) return;
    subscriberCount += 1;

    const handler = (payload: T) => {
      try {
        handlerRef.current(payload);
      } catch (err) {
        console.error(`socket "${event}" handler failed`, err);
      }
    };
    socket.on(event, handler);

    return () => {
      socket.off(event, handler);
      releaseSocket();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);
}

// Subscribes to the authenticated activity feed. The server only emits events
// the current user is allowed to see (their own, or all if admin).
export function useActivityFeed(onEvent: (event: ActivityEvent) => void) {
  useSocketEvent<ActivityEvent>("activity-event", onEvent);
}

// Subscribes to presence/activity state changes, pushed on the same rooms as the
// activity feed.
export function useActivityStateFeed(onState: (view: ActivityView) => void) {
  useSocketEvent<ActivityView>("activity-state", onState);
}

// Keeps a page's activity view current. Admins receive states for every device, so
// pushes are only applied to the device the page is already showing.
export function useLiveActivityState(initial: ActivityView | null): ActivityView | null {
  const [live, setLive] = useState<ActivityView | null>(null);

  // `live` must not survive a switch to a different employee/device (e.g. an
  // admin navigating from one EmployeeDetail page to another): once set, it
  // would otherwise keep showing the *previous* identity's cached state
  // forever, since a push for the new device gets rejected below as "wrong
  // device" against that stale cache. Re-fetches for the *same* identity
  // (e.g. a period change, or a periodic dashboard reload) intentionally
  // leave `live` alone so a more recent socket push isn't discarded.
  const identity = initial ? `${initial.userId ?? ""}:${initial.deviceId}` : null;
  const previousIdentity = useRef(identity);
  useEffect(() => {
    if (previousIdentity.current === identity) return;
    previousIdentity.current = identity;
    setLive(null);
  }, [identity]);

  useActivityStateFeed((view) => {
    setLive((current) => {
      const shown = current || initial;
      if (shown && view.deviceId !== shown.deviceId) return current;
      return view;
    });
  });

  return live || initial;
}

// Keep admin list pages (Employees / Devices / dashboard presence) fresh without
// a manual hard refresh. Polling catches "went offline" after the presence
// window; activity-state pushes make "came online" / idle changes feel immediate.
// Window-title activity-event is handled by LiveFeed and must not refetch the
// full dashboard — that abort-storm cancelled in-flight queries before they
// could finish.
export function usePresenceLiveReload(softReload: () => void, debounceMs = 2_500) {
  const softReloadRef = useRef(softReload);
  softReloadRef.current = softReload;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wait = Math.max(800, debounceMs);

  const schedule = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    // Burst of heartbeats → one list refetch.
    timerRef.current = setTimeout(() => softReloadRef.current(), wait);
  };

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    []
  );

  useActivityStateFeed(schedule);
}
