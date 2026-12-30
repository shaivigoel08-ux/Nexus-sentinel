"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiGet } from "@/services/api";
import { getDemoResponse } from "@/cinematic/demoData";

function emitDemoMode(active: boolean) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("nsx:demo-mode", { detail: { active } }));
  }
}

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  errorStatus: number | null;
  refetch: () => void;
}

export function useApi<T>(
  path: string | null,
  params?: Record<string, string | number | boolean | undefined | null>,
  trigger?: number,
  headers?: Record<string, string>,
): AsyncState<T> {
  const [localTrigger, setLocalTrigger] = useState(0);
  const paramsKey = JSON.stringify(params ?? {});
  const headersKey = JSON.stringify(headers ?? {});
  const requestKey = path ? `${path}|${paramsKey}|${headersKey}|${trigger ?? 0}|${localTrigger}` : null;

  const [state, setState] = useState<{
    key: string | null;
    data: T | null;
    error: string | null;
    errorStatus: number | null;
  }>({
    key: null,
    data: null,
    error: null,
    errorStatus: null,
  });

  const refetch = useCallback(() => setLocalTrigger((n) => n + 1), []);

  useEffect(() => {
    if (!path || !requestKey) {
      return;
    }
    let isCurrent = true;
    const controller = new AbortController();
    apiGet<T>(
      path,
      params ? JSON.parse(paramsKey) : undefined,
      controller.signal,
      headers ? JSON.parse(headersKey) : undefined,
    )
      .then((result) => {
        if (!isCurrent) return;
        emitDemoMode(false);
        setState({ key: requestKey, data: result, error: null, errorStatus: null });
      })
      .catch((err: unknown) => {
        if (!isCurrent || (err instanceof DOMException && err.name === "AbortError")) return;
        if (err instanceof ApiError && (err.status === 0 || err.status === 408)) {
          const demo = getDemoResponse<T>(path);
          if (demo !== null) {
            emitDemoMode(true);
            setState({ key: requestKey, data: demo, error: null, errorStatus: null });
            return;
          }
        }
        setState({
          key: requestKey,
          data: null,
          error: err instanceof Error ? err.message : "Request failed",
          errorStatus: err instanceof ApiError ? err.status : null,
        });
      });
    return () => {
      isCurrent = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const isSettled = requestKey !== null && state.key === requestKey;

  return {
    data: isSettled ? state.data : null,
    loading: requestKey !== null && !isSettled,
    error: isSettled ? state.error : null,
    errorStatus: isSettled ? state.errorStatus : null,
    refetch,
  };
}
