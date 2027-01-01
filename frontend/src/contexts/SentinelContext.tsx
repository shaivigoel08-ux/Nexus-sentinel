"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiGet } from "@/services/api";
import { sentinelSocket, type ConnectionState, type WsEvent } from "@/services/ws";
import {
  DEMO_ATTACK_PATHS,
  DEMO_DASHBOARD_OVERVIEW,
  DEMO_LIVE_EVENTS,
  DEMO_SIMULATION_STATUS,
} from "@/cinematic/demoData";
import type {
  AttackPathOverlay,
  DashboardOverview,
  GlobalPostureSummary,
  NotificationItem,
  PlatformDomainEvent,
  SimulationStatus,
  WsMessage,
} from "@/types/sentinel";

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
  globalPosture: GlobalPostureSummary | null;
  liveEvents: LiveEvent[];
  attackPaths: AttackPathOverlay[];
  channelTokens: Record<string, number>;
  refreshToken: number;
  refresh: () => void;
  refreshSimulation: () => Promise<void>;
  analystToken: string;
  setAnalystToken: (token: string) => void;
  analystActor: string;
  setAnalystActor: (actor: string) => void;
  authRequired: boolean;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, "id">) => void;
  dismissToast: (id: string) => void;
  notifications: NotificationItem[];
  unreadCount: number;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;
}

const SentinelContext = createContext<SentinelContextValue | null>(null);

const MAX_LIVE_EVENTS = 50;
const MAX_ATTACK_PATHS = 8;
const MAX_NOTIFICATIONS = 60;
const NOTIF_STORAGE_KEY = "nexus_sentinel_notifications_v1";

function normalizeSeverity(raw: unknown): NotificationItem["severity"] {
  const s = String(raw ?? "INFO").toUpperCase();
  if (s === "CRITICAL" || s === "HIGH" || s === "MEDIUM" || s === "LOW") return s;
  return "INFO";
}

function wsToNotification(message: WsMessage): NotificationItem | null {
  const data = (message.data ?? {}) as Record<string, unknown>;
  const ts = message.timestamp || new Date().toISOString();

  if (message.type === "detection" && data.action === "created") {
    const detUid = String(data.detection_uid ?? "alert");
    return {
      id: `notif-det-${detUid}`,
      event_type: "detection",
      severity: normalizeSeverity(data.severity),
      title: `${String(data.severity ?? "HIGH")} Alert · ${String(data.node_code ?? detUid)}`,
      detail: `${String(data.rule_name ?? data.threat_category ?? "Detection triggered")} (${detUid})`,
      href: "/detection",
      timestamp: ts,
      read: false,
    };
  }
  if (message.type === "incident" && data.incident_uid) {
    const incUid = String(data.incident_uid);
    return {
      id: `notif-inc-${incUid}-${ts}`,
      event_type: "incident",
      severity: normalizeSeverity(data.severity ?? "HIGH"),
      title: `Incident ${incUid}`,
      detail: `Active incident synchronized on ${String(data.node_code ?? "synthetic asset")}`,
      href: data.incident_id ? `/intelligence?incident=${String(data.incident_id)}` : "/incidents",
      timestamp: ts,
      read: false,
    };
  }
  if (message.type === "response" && ["executed", "failed", "rolled_back", "requested"].includes(String(data.action))) {
    const exeUid = String(data.execution_uid ?? data.action_type ?? "soar");
    const act = String(data.action);
    return {
      id: `notif-rsp-${exeUid}-${act}`,
      event_type: "response",
      severity: act === "failed" ? "HIGH" : act === "requested" ? "MEDIUM" : "INFO",
      title: `SOAR ${String(data.action_type ?? "Action")} ${act.toUpperCase()}`,
      detail: `${exeUid} targeting ${String(data.target_ref ?? "sandbox")}`,
      href: "/response",
      timestamp: ts,
      read: false,
    };
  }
  if (message.type === "simulation" && (data.status === "running" || data.status === "stopped")) {
    return {
      id: `notif-sim-${String(data.session_uid ?? "sim")}-${String(data.status)}-${String(data.tick_count ?? 0)}`,
      event_type: "simulation",
      severity: "INFO",
      title: `Simulation ${String(data.status).toUpperCase()}`,
      detail: `Scenario ${String(data.scenario ?? "sandbox")} · tick ${String(data.tick_count ?? 0)}`,
      href: "/simulation",
      timestamp: ts,
      read: false,
    };
  }
  return null;
}

export function SentinelProvider({ children }: { children: React.ReactNode }) {
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [simulation, setSimulation] = useState<SimulationStatus | null>(null);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [globalPosture, setGlobalPosture] = useState<GlobalPostureSummary | null>(null);
  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>([]);
  const [attackPaths, setAttackPaths] = useState<AttackPathOverlay[]>([]);
  const [channelTokens, setChannelTokens] = useState<Record<string, number>>({});
  const [refreshToken, setRefreshToken] = useState(0);
  // Stored exclusively in React memory (never persisted to browser storage).
  const [analystToken, setAnalystToken] = useState<string>("");
  const [analystActor, setAnalystActor] = useState<string>("soc-analyst");
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const lastAutoRefresh = useRef(0);
  const hydratedNotifs = useRef(false);

  // Hydrate persistent non-sensitive operational notifications from localStorage on client mount
  useEffect(() => {
    if (hydratedNotifs.current || typeof window === "undefined") return;
    hydratedNotifs.current = true;
    try {
      const raw = window.localStorage.getItem(NOTIF_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as NotificationItem[];
        // Restore only after hydration so server and browser markup start identically.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (Array.isArray(parsed)) setNotifications(parsed.slice(0, MAX_NOTIFICATIONS));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!hydratedNotifs.current || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(notifications.slice(0, MAX_NOTIFICATIONS)));
    } catch {
      // ignore storage errors
    }
  }, [notifications]);

  const addNotification = useCallback((item: NotificationItem) => {
    setNotifications((prev) => {
      if (prev.some((n) => n.id === item.id)) return prev;
      return [item, ...prev].slice(0, MAX_NOTIFICATIONS);
    });
  }, []);

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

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

  const refreshGlobalPosture = useCallback(async () => {
    try {
      const ov = await apiGet<DashboardOverview>("dashboard/overview", { hours: 24 });
      if (ov && ov.security_posture) {
        setGlobalPosture({
          security_posture: ov.security_posture,
          threat_exposure_score: ov.threat_exposure_score ?? 0,
          network_health_score: ov.network_health_score ?? 100,
          critical_incidents: ov.critical_incidents ?? 0,
          compromised_nodes: ov.compromised_nodes ?? 0,
          open_alerts: ov.open_alerts ?? 0,
          pending_approvals: ov.response_automation?.pending_approvals ?? 0,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 0 || err.status === 408)) {
        const ov = DEMO_DASHBOARD_OVERVIEW;
        setGlobalPosture({
          security_posture: ov.security_posture ?? "ELEVATED",
          threat_exposure_score: ov.threat_exposure_score ?? 0,
          network_health_score: ov.network_health_score ?? 100,
          critical_incidents: ov.critical_incidents ?? 0,
          compromised_nodes: ov.compromised_nodes ?? 0,
          open_alerts: ov.open_alerts ?? 0,
          pending_approvals: ov.response_automation?.pending_approvals ?? 0,
        });
      }
      // silent during test mocks or transient offline states
    }
  }, []);

  const refreshSimulation = useCallback(async () => {
    try {
      const status = await apiGet<SimulationStatus>("simulation/status");
      setSimulation(status);
      setSimulationError(null);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 0 || err.status === 408)) {
        setSimulation(DEMO_SIMULATION_STATUS);
        setSimulationError(null);
      } else {
        setSimulationError(err instanceof Error ? err.message : "Unable to load simulation status");
      }
    }
  }, []);

  const syncRecentEvents = useCallback(async () => {
    try {
      const res = await apiGet<{ items?: PlatformDomainEvent[] }>("events/recent", { limit: 30 });
      if (Array.isArray(res?.items) && res.items.length > 0) {
        const mapped: LiveEvent[] = res.items.map((ev) => ({
          id: ev.event_uid || `${ev.event_type}-${ev.timestamp}`,
          type: ev.event_type,
          channel: ev.channel,
          timestamp: ev.timestamp,
          data: ev.payload,
        }));
        setLiveEvents((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const merged = [...prev];
          for (const item of mapped) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged.slice(0, MAX_LIVE_EVENTS);
        });
      }
    } catch {
      // keep silent when offline or during test mocks without events/recent
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void apiGet<SimulationStatus>("simulation/status")
      .then((status) => {
        if (cancelled) return;
        setSimulation(status);
        setSimulationError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 0 || err.status === 408)) {
          setSimulation(DEMO_SIMULATION_STATUS);
          setLiveEvents((prev) => (prev.length ? prev : DEMO_LIVE_EVENTS));
          setAttackPaths((prev) => (prev.length ? prev : DEMO_ATTACK_PATHS));
          setAuthRequired(false);
          setSimulationError(null);
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("nsx:demo-mode", { detail: { active: true } }));
          }
        } else {
          setSimulationError(err instanceof Error ? err.message : "Unable to load simulation status");
        }
      });
    // The helper only commits fetched records after its asynchronous request completes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void syncRecentEvents();
    void refreshGlobalPosture();
    void apiGet<{ analyst_auth_required?: boolean }>("status")
      .then((res) => {
        if (!cancelled && typeof res?.analyst_auth_required === "boolean") {
          setAuthRequired(res.analyst_auth_required);
        }
      })
      .catch(() => {});

    const offState = sentinelSocket.onState((state, attempt) => {
      setConnectionState(state);
      setReconnectAttempt(attempt);
      if (state === "connected") {
        void refreshSimulation();
        void syncRecentEvents();
        void refreshGlobalPosture();
      }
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

      const notif = wsToNotification(message);
      if (notif) addNotification(notif);

      const ch = message.channel || message.type;
      if (ch) {
        setChannelTokens((prev) => ({ ...prev, [ch]: (prev[ch] || 0) + 1 }));
      }
      if (message.type === "simulation" && message.data) {
        setSimulation((prev) => (prev ? { ...prev, ...(message.data as Partial<SimulationStatus>) } : prev));
        if (Array.isArray((message.data as { attack_path?: unknown }).attack_path)) {
          const path = (message.data as { attack_path: string[] }).attack_path;
          if (path.length >= 2) {
            setAttackPaths((prev) =>
              [
                {
                  id: `atk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  nodes: path,
                  severity: String((message.data as { severity?: string }).severity || "HIGH"),
                  stage: (message.data as { active_stage?: string }).active_stage,
                  scenario: (message.data as { scenario?: string }).scenario,
                  timestamp: message.timestamp,
                },
                ...prev,
              ].slice(0, MAX_ATTACK_PATHS),
            );
          }
        }
        void refreshSimulation();
      }
      if (message.type === "attack_path" && message.data && Array.isArray((message.data as { nodes?: unknown }).nodes)) {
        const nodesList = (message.data as { nodes: string[] }).nodes;
        if (nodesList.length >= 2) {
          setAttackPaths((prev) =>
            [
              {
                id: `atk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                nodes: nodesList,
                severity: String((message.data as { severity?: string }).severity || "HIGH"),
                stage: (message.data as { stage?: string }).stage,
                scenario: (message.data as { scenario?: string }).scenario,
                timestamp: message.timestamp,
              },
              ...prev,
            ].slice(0, MAX_ATTACK_PATHS),
          );
        }
      }
      if (["detection", "incident", "node", "telemetry", "response", "policy", "threat_intel"].includes(message.type)) {
        const now = Date.now();
        if (now - lastAutoRefresh.current >= 1500) {
          lastAutoRefresh.current = now;
          setRefreshToken((n) => n + 1);
          void refreshGlobalPosture();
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
  }, [refreshSimulation, syncRecentEvents, refreshGlobalPosture, addNotification]);

  const value = useMemo(
    () => ({
      connectionState,
      reconnectAttempt,
      simulation,
      simulationError,
      globalPosture,
      liveEvents,
      attackPaths,
      channelTokens,
      refreshToken,
      refresh,
      refreshSimulation,
      analystToken,
      setAnalystToken,
      analystActor,
      setAnalystActor,
      authRequired,
      authModalOpen,
      setAuthModalOpen,
      toasts,
      pushToast,
      dismissToast,
      notifications,
      unreadCount,
      markNotificationRead,
      markAllNotificationsRead,
      clearNotifications,
    }),
    [
      connectionState,
      reconnectAttempt,
      simulation,
      simulationError,
      globalPosture,
      liveEvents,
      attackPaths,
      channelTokens,
      refreshToken,
      refresh,
      refreshSimulation,
      analystToken,
      analystActor,
      authRequired,
      authModalOpen,
      toasts,
      pushToast,
      dismissToast,
      notifications,
      unreadCount,
      markNotificationRead,
      markAllNotificationsRead,
      clearNotifications,
    ],
  );

  return <SentinelContext.Provider value={value}>{children}</SentinelContext.Provider>;
}

export function useSentinel(): SentinelContextValue {
  const ctx = useContext(SentinelContext);
  if (!ctx) throw new Error("useSentinel must be used within SentinelProvider");
  return ctx;
}
