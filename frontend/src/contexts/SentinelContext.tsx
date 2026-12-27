"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiGet } from "@/services/api";
import { sentinelSocket, type ConnectionState, type WsEvent } from "@/services/ws";
import type { SimulationStatus, WsMessage } from "@/types/sentinel";

interface LiveEvent {
  id: string;
  type: string;
  channel?: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

export interface ToastMessage {
  id: string;
  tone: "success" | "error" | "info" | "warning";
  title: string;
  detail?: string;
}

interface SentinelContextValue {
  connectionState: ConnectionState;
  reconnectAttempt: number;
  simulation: SimulationStatus | null;
  simulationError: string | null;
  liveEvents: LiveEvent[];
  refreshToken: number;
  refresh: () => void;
  refreshSimulation: () => Promise<void>;
  analystToken: string;
  setAnalystToken: (token: string) => void;
  analystActor: string;
  setAnalystActor: (actor: string) => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, "id">) => void;
  dismissToast: (id: string) => void;
}

const SentinelContext = createContext<SentinelContextValue | null>(null);

const MAX_LIVE_EVENTS = 40;

export function SentinelProvider({ children }: { children: React.ReactNode }) {
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [simulation, setSimulation] = useState<SimulationStatus | null>(null);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);
  const [refreshToken, setRefreshToken] = useState(0);
  // Stored exclusively in React memory (never persisted to browser storage).
  const [analystToken, setAnalystToken] = useState<string>("");
  const [analystActor, setAnalystActor] = useState<string>("soc-analyst");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const lastAutoRefresh = useRef(0);

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const refreshSimulation = useCallback(async () => {
    try {
      const status = await apiGet<SimulationStatus>("simulation/status");
      setSimulation(status);
      setSimulationError(null);
    } catch (err) {
      setSimulationError(err instanceof Error ? err.message : "Unable to load simulation status");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiGet<SimulationStatus>("simulation/status")
      .then((status) => {
        if (cancelled) return;
        setSimulation(status);
        setSimulationError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setSimulationError(err instanceof Error ? err.message : "Unable to load simulation status");
      });
    const offState = sentinelSocket.onState((state, attempt) => {
      setConnectionState(state);
      setReconnectAttempt(attempt);
      if (state === "connected") void refreshSimulation();
    });
    const offMessage = sentinelSocket.onMessage((event: WsEvent) => {
      const message = event as WsMessage;
      setLiveEvents((prev) =>
        [
          {
            id: `${message.type}-${message.timestamp}-${Math.random().toString(36).slice(2, 7)}`,
            type: message.type,
            channel: message.channel,
            timestamp: message.timestamp,
            data: message.data,
          },
          ...prev,
        ].slice(0, MAX_LIVE_EVENTS),
      );
      if (message.type === "simulation" && message.data) {
        setSimulation((prev) => (prev ? { ...prev, ...(message.data as Partial<SimulationStatus>) } : prev));
        void refreshSimulation();
      }
      if (["detection", "incident", "node", "telemetry", "response"].includes(message.type)) {
        const now = Date.now();
        if (now - lastAutoRefresh.current >= 1500) {
          lastAutoRefresh.current = now;
          setRefreshToken((n) => n + 1);
        }
      }
    });
    sentinelSocket.start();
    return () => {
      cancelled = true;
      offState();
      offMessage();
      sentinelSocket.stop();
    };
  }, [refreshSimulation]);

  const value = useMemo(
    () => ({
      connectionState,
      reconnectAttempt,
      simulation,
      simulationError,
      liveEvents,
      refreshToken,
      refresh,
      refreshSimulation,
      analystToken,
      setAnalystToken,
      analystActor,
      setAnalystActor,
      authModalOpen,
      setAuthModalOpen,
      toasts,
      pushToast,
      dismissToast,
    }),
    [
      connectionState,
      reconnectAttempt,
      simulation,
      simulationError,
      liveEvents,
      refreshToken,
      refresh,
      refreshSimulation,
      analystToken,
      analystActor,
      authModalOpen,
      toasts,
      pushToast,
      dismissToast,
    ],
  );

  return <SentinelContext.Provider value={value}>{children}</SentinelContext.Provider>;
}

export function useSentinel(): SentinelContextValue {
  const ctx = useContext(SentinelContext);
  if (!ctx) throw new Error("useSentinel must be used within SentinelProvider");
  return ctx;
}
