import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "./controlPlane";

/**
 * Loads one AI Support control-plane resource from the real backend.
 *
 * Every screen uses this hook so loading, error and refetch behaviour is
 * consistent and no screen can silently fall back to sample data: on failure
 * `data` stays null and `error` carries the API message.
 */
export interface SupportResource<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

export function useSupportResource<T>(
  loader: () => Promise<T>,
  deps: unknown[] = [],
): SupportResource<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.resolve()
      .then(() => loaderRef.current())
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const refetch = useCallback(() => setNonce((value) => value + 1), []);

  return { data, loading, error, refetch, setData };
}

export interface SupportAction<Args extends unknown[], T> {
  run: (...args: Args) => Promise<T | null>;
  pending: boolean;
  error: string | null;
  clearError: () => void;
}

/**
 * Runs one control-plane mutation with pending/error state. Returns `null`
 * when the API rejects the call so callers can branch on `if (result)`.
 */
export function useSupportAction<Args extends unknown[], T>(
  action: (...args: Args) => Promise<T>,
): SupportAction<Args, T> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actionRef = useRef(action);
  actionRef.current = action;

  const run = useCallback(async (...args: Args): Promise<T | null> => {
    setPending(true);
    setError(null);
    try {
      return await actionRef.current(...args);
    } catch (err) {
      setError(errorMessage(err));
      return null;
    } finally {
      setPending(false);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { run, pending, error, clearError };
}
