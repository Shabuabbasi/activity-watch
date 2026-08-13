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
// changed or the component unmounted) before it settled. Without this, a
// stale request's *result* was already ignored via the `cancelled` flag below,
// but the underlying HTTP request kept running to completion on the wire and
// the server kept doing the work for a response nobody would use — most
// noticeable when deps change quickly (e.g. clicking through employees, or
// switching report period/scope repeatedly). `cancelled` is kept alongside
// the signal as a fallback for any `fn` that does not forward it to `fetch`.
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

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const silent = silentRef.current;
    silentRef.current = false;

    if (!silent || dataRef.current == null) {
      setLoading(true);
      setError("");
    }

    run(controller.signal)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        // Soft refresh failures should not blank an already-rendered list.
        if (!silent || dataRef.current == null) {
          setError(err instanceof ApiError ? err.message : "Something went wrong");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [run, tick]);

  const reload = useCallback(() => {
    silentRef.current = false;
    setTick((t) => t + 1);
  }, []);

  const softReload = useCallback(() => {
    silentRef.current = true;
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
