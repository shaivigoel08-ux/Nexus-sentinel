"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bell,
  BrainCircuit,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileText,
  KeyRound,
  LayoutDashboard,
  Menu,
  Network,
  PlayCircle,
  Radio,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_CONFIG_ERROR, API_DOCS_URL } from "@/services/api";
import { Badge, Drawer, Modal, ToastContainer, formatTime } from "@/components/ui";
import { AirCommandWidget } from "@/air-command/AirCommandWidget";

const NAV = [
  { href: "/", label: "Command Center", icon: LayoutDashboard, code: "01" },
  { href: "/network", label: "Digital Twin", icon: Network, code: "02" },
  { href: "/threat-intel", label: "Threat Intel", icon: ShieldAlert, code: "03" },
  { href: "/incidents", label: "Incident Command", icon: Radio, code: "04" },
  { href: "/ml-explainability", label: "ML Explainability", icon: Sparkles, code: "05" },
  { href: "/response", label: "SOAR / Response", icon: ShieldOff, code: "06" },
  { href: "/telemetry", label: "Telemetry Stream", icon: Activity, code: "07" },
  { href: "/detection", label: "Threat Detection", icon: ShieldCheck, code: "08" },
  { href: "/simulation", label: "Simulation Studio", icon: PlayCircle, code: "09" },
  { href: "/analytics", label: "Threat Analytics", icon: BarChart3, code: "10" },
  { href: "/reports", label: "Executive Reports", icon: FileText, code: "11" },
  { href: "/intelligence", label: "AI Intelligence", icon: BrainCircuit, code: "12" },
  { href: "/audit", label: "Audit & Ledger", icon: ClipboardList, code: "13" },
];

const WS_LABEL = {
  connected: { text: "WS LIVE", cls: "text-emerald-glow border-emerald-glow/35 bg-emerald-glow/10" },
  connecting: { text: "WS INIT", cls: "text-amber-glow border-amber-glow/35 bg-amber-glow/10" },
  reconnecting: { text: "WS RETRY", cls: "text-amber-glow border-amber-glow/35 bg-amber-glow/10" },
  disconnected: { text: "WS DOWN", cls: "text-rose-glow border-rose-glow/35 bg-rose-glow/10" },
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    connectionState,
    reconnectAttempt,
    simulation,
    globalPosture,
    analystToken,
    setAnalystToken,
    analystActor,
    setAnalystActor,
    authRequired,
    authModalOpen,
    setAuthModalOpen,
    toasts,
    dismissToast,
    pushToast,
    refresh,
    notifications,
    unreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    clearNotifications,
  } = useSentinel();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<"all" | "unread" | "high">("all");
  const [utcNow, setUtcNow] = useState("");
  const [draftToken, setDraftToken] = useState(analystToken);
  const [draftActor, setDraftActor] = useState(analystActor);
  const ws = WS_LABEL[connectionState];

  useEffect(() => {
    const updateClock = () => {
      const d = new Date();
      setUtcNow(
        `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}Z`,
      );
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, []);

  const activeNav = NAV.find((n) => n.href === pathname);
  const filteredNotifs = notifications.filter((n) => {
    if (notifFilter === "unread") return !n.read;
    if (notifFilter === "high") return n.severity === "CRITICAL" || n.severity === "HIGH";
    return true;
  });

  function saveAuthSession(e: React.FormEvent) {
    e.preventDefault();
    setAnalystToken(draftToken.trim());
    setAnalystActor(draftActor.trim() || "soc-analyst");
    setAuthModalOpen(false);
    refresh();
    pushToast({
      tone: draftToken.trim() ? "success" : "info",
      title: draftToken.trim() ? "Analyst session configured" : "Analyst token cleared",
      detail: "Token is held in memory only for this browser session.",
    });
  }

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-3.5">
        <div className="relative flex h-8 w-8 items-center justify-center border border-[#3a3a3a] bg-void text-ice">
          <span className="hud-bracket-tl !h-2 !w-2 !border-t !border-l" />
          <span className="hud-bracket-br !h-2 !w-2 !border-b !border-r" />
          <ShieldCheck className="h-4 w-4 text-[#cf4a3a]" />
        </div>
        <div>
          <p className="text-xs font-bold tracking-[0.2em] text-ice">NEXUS</p>
          <p className="font-mono text-[9px] tracking-[0.24em] text-muted">SENTINEL HUD</p>
        </div>
      </div>

      <div className="mx-3 mt-3 border border-border bg-void px-2.5 py-2">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-ice">
            Synthetic Sandbox
          </span>
          <span className="h-1.5 w-1.5 bg-[#cf4a3a]" />
        </div>
        <p className="mt-0.5 text-[10px] leading-snug text-muted">
          Isolated telemetry &amp; operations.
        </p>
      </div>

      <nav className="mt-3 flex-1 space-y-0.5 overflow-y-auto px-2" aria-label="Primary navigation">
        {NAV.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`group flex items-center gap-2.5 px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                active
                  ? "border border-[#cf4a3a]/60 bg-[#cf4a3a]/10 text-white"
                  : "border border-transparent text-muted hover:border-border hover:bg-elevated hover:text-ice"
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? "text-[#cf4a3a]" : "text-muted group-hover:text-ice"}`} />
              <span className="flex-1 truncate">{item.label}</span>
              <span className={`font-mono text-[9px] tabular ${active ? "text-[#cf4a3a]" : "text-muted/50"}`}>
                [{item.code}]
              </span>
              {active && <ChevronRight className="h-3 w-3 text-[#cf4a3a]" />}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border px-4 py-3 font-mono text-[10px]">
        <div className="flex items-center justify-between text-muted">
          <span>ENGINE</span>
          <span className="text-ice">TS v2.0</span>
        </div>
        <p className="mt-0.5 text-[9px] text-muted/70">SharedEventBus · SQLite</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 border-r border-border bg-surface lg:block">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-void/80" onClick={() => setMobileOpen(false)} />
          <motion.aside
            initial={{ x: -240 }}
            animate={{ x: 0 }}
            transition={{ duration: 0.16 }}
            className="relative h-full w-60 border-r border-border bg-surface"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3.5 rounded p-1 text-muted hover:text-ice"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </motion.aside>
        </div>
      )}

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur-sm md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded border border-border p-1 text-muted hover:text-ice lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
              <Link href="/" className="hidden hover:text-cyan-glow sm:inline">
                NEXUS
              </Link>
              <span className="hidden sm:inline">/</span>
              <span className="truncate font-semibold text-ice">{activeNav?.label ?? "Console"}</span>
            </nav>

            {globalPosture && (
              <Link href="/" className="hidden items-center gap-1.5 border-l border-border pl-3 md:inline-flex" title="Overall live security posture">
                <Badge value={globalPosture.security_posture} label={`POSTURE ${globalPosture.security_posture}`} />
                <span className="font-mono text-[10px] tabular text-muted">
                  EXP {globalPosture.threat_exposure_score.toFixed(0)}
                </span>
              </Link>
            )}
          </div>

          <div className="flex items-center gap-2">
            {utcNow && (
              <span className="hidden font-mono text-[10px] tabular text-muted xl:inline" aria-label="UTC clock">
                {utcNow}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setDraftToken(analystToken);
                setDraftActor(analystActor);
                setAuthModalOpen(true);
              }}
              className={`chip cursor-pointer transition ${
                analystToken
                  ? "border-emerald-glow/40 bg-emerald-glow/10 text-emerald-glow hover:bg-emerald-glow/20"
                  : "border-amber-glow/40 bg-amber-glow/10 text-amber-glow hover:bg-amber-glow/20"
              }`}
              title="Configure in-memory X-Analyst-Token"
            >
              <KeyRound className="h-2.5 w-2.5" />
              {analystToken
                ? `AUTH: ${analystActor}`
                : authRequired
                  ? "AUTH: NOT SET"
                  : "AUTH: LOCAL OPEN"}
            </button>

            {simulation && (
              <Link href="/simulation">
                <Badge value={simulation.status} label={`SIM ${simulation.status}`} />
              </Link>
            )}

            <span className={`chip hidden sm:inline-flex ${ws.cls}`} title={API_CONFIG_ERROR ?? undefined}>
              <span
                className={`h-1.5 w-1.5 rounded-full bg-current ${
                  connectionState === "connected" ? "animate-pulse" : ""
                }`}
              />
              {ws.text}
              {connectionState === "reconnecting" && reconnectAttempt > 0 ? ` #${reconnectAttempt}` : ""}
            </span>

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              aria-label="Open event notifications"
              className="relative inline-flex h-7 items-center gap-1 rounded border border-border bg-elevated/60 px-2 font-mono text-[10px] text-ice hover:border-slate-500"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 && (
                <span className="inline-flex min-w-[16px] items-center justify-center rounded bg-rose-glow px-1 text-[9px] font-bold text-void tabular">
                  {unreadCount}
                </span>
              )}
            </button>

            {API_DOCS_URL && (
              <a
                href={API_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="hidden items-center gap-1 text-[10px] font-mono text-muted hover:text-cyan-glow md:inline-flex"
              >
                API <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </div>
        </header>

        <main className="mx-auto max-w-[1680px] px-4 py-5 md:px-6">{children}</main>

        <footer className="border-t border-border/60 px-6 py-3 text-center font-mono text-[10px] text-muted/60">
          NEXUS SENTINEL · Enterprise Cyber Defense Sandbox · All telemetry, assets and responses are synthetic
        </footer>
      </div>

      {/* Persistent Event Notification Center Drawer */}
      <Drawer
        open={notifOpen}
        title="Event Notification Center"
        subtitle={`${unreadCount} unread · ${notifications.length} persisted locally`}
        onClose={() => setNotifOpen(false)}
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div className="flex gap-1">
              {(["all", "unread", "high"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setNotifFilter(f)}
                  className={`rounded border px-2 py-1 font-mono text-[10px] uppercase ${
                    notifFilter === f
                      ? "border-cyan-glow/50 bg-cyan-glow/15 text-cyan-glow"
                      : "border-border bg-elevated/40 text-muted hover:text-ice"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <button type="button" onClick={markAllNotificationsRead} className="btn-ghost px-2 py-1 text-[10px]">
                <CheckCheck className="h-3 w-3" /> Read all
              </button>
              <button type="button" onClick={clearNotifications} className="btn-ghost px-2 py-1 text-[10px] text-rose-glow">
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            </div>
          </div>

          {filteredNotifs.length === 0 ? (
            <p className="py-10 text-center font-mono text-[11px] text-muted">No persisted notifications in this filter.</p>
          ) : (
            <div className="space-y-2">
              {filteredNotifs.map((n) => (
                <div
                  key={n.id}
                  onClick={() => markNotificationRead(n.id)}
                  className={`cursor-pointer rounded border p-2.5 transition ${
                    n.read ? "border-border/60 bg-void/40 opacity-75" : "border-cyan-glow/35 bg-elevated/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-cyan-glow" />}
                      <span className="font-semibold text-ice">{n.title}</span>
                    </div>
                    <Badge value={n.severity} />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">{n.detail}</p>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] text-muted">
                    <span>{formatTime(n.timestamp)}</span>
                    {n.href && (
                      <Link
                        href={n.href}
                        onClick={() => {
                          markNotificationRead(n.id);
                          setNotifOpen(false);
                        }}
                        className="text-cyan-glow hover:underline"
                      >
                        Inspect →
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Drawer>

      <Modal
        open={authModalOpen}
        title="Analyst Session Authentication"
        subtitle="Provide your X-Analyst-Token for protected endpoints. Held in memory only."
        onClose={() => setAuthModalOpen(false)}
      >
        <form onSubmit={saveAuthSession} className="space-y-4">
          <div>
            <label className="label" htmlFor="analyst-actor-input">
              Analyst Actor Identifier
            </label>
            <input
              id="analyst-actor-input"
              value={draftActor}
              onChange={(e) => setDraftActor(e.target.value)}
              placeholder="soc-analyst"
              className="input text-xs"
            />
          </div>
          <div>
            <label className="label" htmlFor="analyst-token-input">
              X-Analyst-Token
            </label>
            <input
              id="analyst-token-input"
              type="password"
              value={draftToken}
              onChange={(e) => setDraftToken(e.target.value)}
              placeholder="Enter backend analyst token"
              className="input font-mono text-xs"
              autoComplete="off"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setDraftToken("");
                setAnalystToken("");
                setAuthModalOpen(false);
                refresh();
              }}
            >
              Clear Token
            </button>
            <button type="submit" className="btn-primary">
              Save Session
            </button>
          </div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <AirCommandWidget />
    </div>
  );
}
