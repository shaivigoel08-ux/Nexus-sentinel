"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet } from "@/services/api";

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useApi<T>(
  path: string | null,
  params?: Record<string, string | number | boolean | undefined | null>,
  trigger?: number,
): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path));
  const [error, setError] = useState<string | null>(null);
  const [localTrigger, setLocalTrigger] = useState(0);
  const paramsKey = JSON.stringify(params ?? {});
  const active = useRef(true);

  const refetch = useCallback(() => setLocalTrigger((n) => n + 1), []);

  useEffect(() => {
    active.current = true;
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    apiGet<T>(path, params ? JSON.parse(paramsKey) : undefined, controller.signal)
      .then((result) => {
        if (!active.current) return;
        setData(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active.current || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "Request failed");
        setLoading(false);
      });
    return () => {
      active.current = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, paramsKey, trigger, localTrigger]);

  return { data, loading, error, refetch };
}
