import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api";

interface QueryState<T> {
  data: T | null;
  loading: boolean;
  error: string;
  reload: () => void;
  /** Refetch without clearing the table / flashing the loading skeleton. */
  softReload: () => void;
}

interface UseApiOptions {
  /** While the page is mounted, refetch this often (ms). Uses soft reload. */
  refreshIntervalMs?: number;
}

// Lightweight data-fetching hook. Re-runs whenever `deps` change.
//
// `fn` receives an AbortSignal that fires when the request is superseded (deps
// changed, an explicit reload(), or the component unmounted) before it settled.
// Soft reloads (the poll interval, live presence) do not abort: overlapping
// calls are coalesced so a slow dashboard query can finish instead of being
// cancelled by the next socket event.
export function useApi<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  deps: unknown[],
  options: UseApiOptions = {}
): QueryState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const silentRef = useRef(false);
  const dataRef = useRef<T | null>(null);
  dataRef.current = data;
  const inFlightRef = useRef(false);
  const pendingSoftRef = useRef(false);
  const generationRef = useRef(0);
  const runRef = useRef<(signal: AbortSignal) => Promise<T>>(fn);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);

  useEffect(() => {
    const controller = new AbortController();
    const generation = ++generationRef.current;
    inFlightRef.current = true;
    pendingSoftRef.current = false;
    let cancelled = false;
    // Period / filter changes must not inherit a queued silent refresh.
    if (runRef.current !== run) {
      runRef.current = run;
      silentRef.current = false;
    }
    const silent = silentRef.current;
    silentRef.current = false;

    if (!silent || dataRef.current == null) {
      setLoading(true);
      setError("");
    }

    run(controller.signal)
      .then((result) => {
        if (cancelled || generation !== generationRef.current) return;
        setData(result);
      })
      .catch((err) => {
        if (cancelled || generation !== generationRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Soft refresh failures should not blank an already-rendered list.
        if (!silent || dataRef.current == null) {
          setError(err instanceof ApiError ? err.message : "Something went wrong");
        }
      })
      .finally(() => {
        if (generation !== generationRef.current) return;
        if (cancelled) {
          inFlightRef.current = false;
          return;
        }
        setLoading(false);
        if (pendingSoftRef.current) {
          pendingSoftRef.current = false;
          silentRef.current = true;
          inFlightRef.current = true;
          setTick((t) => t + 1);
        } else {
          inFlightRef.current = false;
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [run, tick]);

  const reload = useCallback(() => {
    pendingSoftRef.current = false;
    silentRef.current = false;
    setTick((t) => t + 1);
  }, []);

  const softReload = useCallback(() => {
    if (inFlightRef.current) {
      pendingSoftRef.current = true;
      return;
    }
    silentRef.current = true;
    inFlightRef.current = true;
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const intervalMs = options.refreshIntervalMs;
    if (!intervalMs || intervalMs < 1000) return;

    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      softReload();
    }, intervalMs);
    return () => clearInterval(id);
  }, [options.refreshIntervalMs, softReload]);

  return { data, loading, error, reload, softReload };
}
