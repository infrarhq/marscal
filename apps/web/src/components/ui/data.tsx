import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../api";

/**
 * Loads data on mount and whenever `deps` change; `reload` refreshes on demand.
 * Responses to superseded requests are ignored.
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  // Only the newest request may write state: a slow older response (for
  // example a previous date range) never overwrites a newer one.
  const seq = useRef(0);
  const reload = useCallback(async (_key?: string) => {
    const id = ++seq.current;
    setLoading(true);
    try {
      const next = await loadRef.current();
      if (id !== seq.current) return;
      setData(next);
      setError(undefined);
    } catch (err) {
      if (id !== seq.current) return;
      setError(err);
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);
  const key = JSON.stringify(deps);
  useEffect(() => {
    // Passing `key` re-runs the load whenever the caller's deps change.
    void reload(key);
  }, [reload, key]);
  return { data, error, loading, reload: () => reload(), setData };
}

/** Wraps an async action with busy and error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await fn();
    } catch (err) {
      setError(err);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}
