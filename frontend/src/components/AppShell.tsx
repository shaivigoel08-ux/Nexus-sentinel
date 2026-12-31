"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bell,
  BrainCircuit,
  CheckCheck,
  ClipboardList,
  ExternalLink,
  FileText,
  KeyRound,
  LayoutDashboard,
  Menu,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Radio,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_BASE, API_CONFIG_ERROR, API_DOCS_URL } from "@/services/api";
import { Badge, Drawer, Modal, ToastContainer, formatTime } from "@/components/ui";
import { AirCommandWidget } from "@/air-command/AirCommandWidget";
import { DoomMaskEmblem } from "@/components/DoomMaskEmblem";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "COMMAND",
    items: [
      { href: "/", label: "Command Center", icon: LayoutDashboard, group: "COMMAND" },
      { href: "/network", label: "Digital Twin", icon: Network, group: "COMMAND" },
      { href: "/simulation", label: "Simulation Studio", icon: PlayCircle, group: "COMMAND" },
    ],
  },
  {
    title: "INTELLIGENCE",
    items: [
      { href: "/threat-intel", label: "Threat Intelligence", icon: ShieldAlert, group: "INTELLIGENCE" },
      { href: "/intelligence", label: "AI Intelligence", icon: BrainCircuit, group: "INTELLIGENCE" },
      { href: "/ml-explainability", label: "ML Explainability", icon: Sparkles, group: "INTELLIGENCE" },
    ],
  },
  {
    title: "OPERATIONS",
    items: [
      { href: "/incidents", label: "Incident Command", icon: Radio, group: "OPERATIONS" },
      { href: "/response", label: "SOAR / Response", icon: ShieldOff, group: "OPERATIONS" },
      { href: "/detection", label: "Threat Detection", icon: ShieldCheck, group: "OPERATIONS" },
    ],
  },
  {
    title: "MONITORING",
    items: [
      { href: "/telemetry", label: "Telemetry Stream", icon: Activity, group: "MONITORING" },
      { href: "/analytics", label: "Threat Analytics", icon: BarChart3, group: "MONITORING" },
    ],
  },
  {
    title: "REPORTING",
    items: [
      { href: "/reports", label: "Executive Reports", icon: FileText, group: "REPORTING" },
      { href: "/audit", label: "Audit & Ledger", icon: ClipboardList, group: "REPORTING" },
    ],
  },
];

const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items);

const WS_LABEL = {
  connected: { text: "WS LIVE", cls: "text-[#39E6FF] border-[#39E6FF]/35 bg-[#39E6FF]/10" },
  connecting: { text: "WS INIT", cls: "text-[#F59E0B] border-[#F59E0B]/35 bg-[#F59E0B]/10" },
  reconnecting: { text: "WS RETRY", cls: "text-[#F59E0B] border-[#F59E0B]/35 bg-[#F59E0B]/10" },
  disconnected: { text: "WS DOWN", cls: "text-[#FF365F] border-[#FF365F]/35 bg-[#FF365F]/10" },
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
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

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [notifFilter, setNotifFilter] = useState<"all" | "unread" | "high">("all");
  const [utcNow, setUtcNow] = useState("");
  const [draftToken, setDraftToken] = useState(analystToken);
  const [draftActor, setDraftActor] = useState(analystActor);
  const [backendStatus, setBackendStatus] = useState<"checking" | "online" | "offline">("checking");
  const [backendLatency, setBackendLatency] = useState<number | null>(null);

  const probeBackend = React.useCallback(async () => {
    const cleanBase = API_BASE ? API_BASE.replace(/\/+$/, "") : "/api/v1";
    const t0 = performance.now();
    try {
      const res = await fetch(`${cleanBase}/status`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        setBackendStatus("offline");
        setBackendLatency(null);
        return;
      }
      setBackendStatus("online");
      setBackendLatency(Math.round(performance.now() - t0));
    } catch {
      setBackendStatus("offline");
      setBackendLatency(null);
    }
  }, []);

  useEffect(() => {
    const t0 = window.setTimeout(() => void probeBackend(), 0);
    const interval = window.setInterval(() => void probeBackend(), 15_000);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(interval);
    };
  }, [probeBackend]);

  const ws = WS_LABEL[connectionState];

  useEffect(() => {
    const updateClock = () => {
      const d = new Date();
      setUtcNow(
        `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}Z`,
      );
    };
    const t0 = window.setTimeout(updateClock, 0);
    const t = window.setInterval(updateClock, 1000);
    return () => {
      window.clearTimeout(t0);
      window.clearInterval(t);
    };
  }, []);

  // Ctrl+K / Cmd+K global command search shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const activeNav = ALL_NAV.find((n) => n.href === pathname);
  const filteredNotifs = notifications.filter((n) => {
    if (notifFilter === "unread") return !n.read;
    if (notifFilter === "high") return n.severity === "CRITICAL" || n.severity === "HIGH";
    return true;
  });

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ALL_NAV;
    return ALL_NAV.filter(
      (n) => n.label.toLowerCase().includes(q) || n.group.toLowerCase().includes(q) || n.href.includes(q),
    );
  }, [searchQuery]);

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

  const sidebarContent = (isCompact: boolean) => (
    <div className="flex h-full flex-col">
      {/* Enterprise Brand Header with subtle metallic insignia */}
      <div className={`flex items-center border-b border-[#252A4A] py-3.5 ${isCompact ? "justify-center px-2" : "justify-between px-4"}`}>
        <Link href="/" className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#303666] bg-[#070711]">
            <DoomMaskEmblem className="h-6 w-6" />
          </div>
          {!isCompact && (
            <div className="min-w-0">
              <p className="truncate text-xs font-bold tracking-[0.16em] text-[#F3F2FF]">
                NEXUS SENTINEL
              </p>
              <p className="truncate font-mono text-[9px] tracking-[0.14em] text-[#39E6FF]">
                LATVERIA TACTICAL OS
              </p>
            </div>
          )}
        </Link>
        {!isCompact && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            className="hidden rounded-md p-1 text-[#9295B5] hover:bg-[#1A1E38] hover:text-[#F3F2FF] lg:inline-flex"
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {isCompact && (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="mx-auto mt-2.5 hidden rounded-md border border-[#252A4A] p-1.5 text-[#9295B5] hover:border-[#39E6FF]/50 hover:text-[#39E6FF] lg:inline-flex"
          title="Expand sidebar"
          aria-label="Expand sidebar"
        >
          <PanelLeftOpen className="h-3.5 w-3.5" />
        </button>
      )}

      {/* Grouped Navigation */}
      <nav className="mt-2 flex-1 space-y-4 overflow-y-auto px-2 py-2" aria-label="Primary navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            {!isCompact && (
              <p className="mb-1.5 px-2.5 font-mono text-[9px] font-semibold uppercase tracking-[0.14em] text-[#6D7196]">
                {group.title}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    title={isCompact ? item.label : undefined}
                    className={`group flex items-center rounded-md text-xs font-medium transition-colors ${
                      isCompact ? "justify-center p-2" : "gap-2.5 px-2.5 py-1.5"
                    } ${
                      active
                        ? "border border-[#39E6FF]/35 bg-[#39E6FF]/10 text-[#39E6FF]"
                        : "border border-transparent text-[#9295B5] hover:bg-[#1A1E38] hover:text-[#F3F2FF]"
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#39E6FF]" : "text-[#9295B5] group-hover:text-[#F3F2FF]"}`} />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Status */}
      {!isCompact && (
        <div className="border-t border-[#252A4A] px-4 py-3 font-mono text-[10px]">
          <div className="flex items-center justify-between text-[#9295B5]">
            <span>ENVIRONMENT</span>
            <span className="text-[#39E6FF]">SANDBOX</span>
          </div>
          <p className="mt-0.5 text-[9px] text-[#6D7196]">Synthetic data · Local SQLite</p>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative z-10 min-h-screen">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden border-r border-[#252A4A] bg-[#101329] transition-[width] duration-200 lg:block ${
          collapsed ? "w-16" : "w-60"
        }`}
      >
        {sidebarContent(collapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/75" onClick={() => setMobileOpen(false)} />
          <motion.aside
            initial={{ x: -240 }}
            animate={{ x: 0 }}
            transition={{ duration: 0.16 }}
            className="relative h-full w-60 border-r border-[#252A4A] bg-[#101329]"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3.5 rounded p-1 text-[#9295B5] hover:text-[#F3F2FF]"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent(false)}
          </motion.aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className={`transition-[padding] duration-200 ${collapsed ? "lg:pl-16" : "lg:pl-60"}`}>
        {/* Top Command Bar */}
        <header className="sticky top-0 z-30 flex h-13 items-center justify-between gap-3 border-b border-[#252A4A] bg-[#101329]/95 px-4 py-2 backdrop-blur-md md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-[#252A4A] p-1.5 text-[#9295B5] hover:text-[#F3F2FF] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-[#9295B5]">
              <Link href="/" className="hidden hover:text-[#39E6FF] sm:inline">
                LATVERIA OS
              </Link>
              <span className="hidden sm:inline">/</span>
              <span className="truncate font-semibold text-[#F3F2FF]">{activeNav?.label ?? "Console"}</span>
            </nav>

            {globalPosture && (
              <Link href="/" className="hidden items-center gap-1.5 border-l border-[#252A4A] pl-3 md:inline-flex" title="Overall live security posture">
                <Badge value={globalPosture.security_posture} label={`POSTURE ${globalPosture.security_posture}`} />
                <span className="font-mono text-[10px] tabular text-[#9295B5]">
                  EXP {globalPosture.threat_exposure_score.toFixed(0)}
                </span>
              </Link>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Live Backend Online / Offline Status Box */}
            <button
              type="button"
              onClick={() => {
                setBackendStatus("checking");
                void probeBackend();
              }}
              title={
                backendStatus === "online"
                  ? `Backend online${backendLatency !== null ? ` (${backendLatency}ms)` : ""} — click to recheck`
                  : backendStatus === "offline"
                    ? "Backend unreachable — click to recheck"
                    : "Checking backend connectivity..."
              }
              aria-label={`Backend status: ${backendStatus}`}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] transition-colors ${
                backendStatus === "online"
                  ? "border-emerald-500/45 bg-emerald-950/40 text-emerald-300 hover:border-emerald-400"
                  : backendStatus === "offline"
                    ? "border-red-500/50 bg-red-950/40 text-red-300 hover:border-red-400"
                    : "border-amber-500/45 bg-amber-950/35 text-amber-200 hover:border-amber-400"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  backendStatus === "online"
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                    : backendStatus === "offline"
                      ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]"
                      : "animate-pulse bg-amber-400"
                }`}
              />
              <span className="hidden sm:inline">
                {backendStatus === "online"
                  ? "BACKEND ONLINE"
                  : backendStatus === "offline"
                    ? "BACKEND OFFLINE"
                    : "CHECKING..."}
              </span>
            </button>

            {/* Global Command Search Trigger */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="hidden items-center gap-2 rounded-md border border-[#252A4A] bg-[#070711] px-2.5 py-1 text-[11px] text-[#9295B5] transition-colors hover:border-[#39E6FF]/50 hover:text-[#F3F2FF] md:inline-flex"
              aria-label="Open command search"
            >
              <Search className="h-3.5 w-3.5 text-[#39E6FF]" />
              <span>Search modules...</span>
              <kbd className="rounded border border-[#252A4A] bg-[#14172B] px-1 font-mono text-[9px] text-[#B4B7D6]">
                Ctrl+K
              </kbd>
            </button>

            {utcNow && (
              <span className="hidden font-mono text-[10px] tabular text-[#9295B5] xl:inline" aria-label="UTC clock">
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
                  ? "border-[#39E6FF]/40 bg-[#39E6FF]/10 text-[#39E6FF]"
                  : authRequired
                    ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]"
                    : "border-emerald-500/45 bg-emerald-950/35 text-emerald-300"
              }`}
              title={
                analystToken
                  ? "Authenticated session active"
                  : authRequired
                    ? "Configure in-memory X-Analyst-Token"
                    : "Open sandbox mode — no token required"
              }
            >
              <KeyRound className="h-2.5 w-2.5" />
              {analystToken
                ? `AUTH: ${analystActor}`
                : authRequired
                  ? "AUTH: NOT SET"
                  : "AUTH: OPEN"}
            </button>

            {simulation && (
              <Link href="/simulation" className="hidden sm:inline-flex">
                <Badge value={simulation.status} label={`SIM ${simulation.status}`} />
              </Link>
            )}

            <span className={`chip hidden sm:inline-flex ${ws.cls}`} title={API_CONFIG_ERROR ?? undefined}>
              <span
                className={`h-1.5 w-1.5 rounded-full bg-current ${connectionState === "connected" ? "animate-pulse" : ""
                  }`}
              />
              {ws.text}
              {connectionState === "reconnecting" && reconnectAttempt > 0 ? ` #${reconnectAttempt}` : ""}
            </span>

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              aria-label="Open event notifications"
              className="relative inline-flex h-7 items-center gap-1 rounded-md border border-[#252A4A] bg-[#1A1E38] px-2 font-mono text-[10px] text-[#F3F2FF] hover:border-[#39E6FF]/50"
            >
              <Bell className="h-3.5 w-3.5" />
              {unreadCount > 0 && (
                <span className="inline-flex min-w-[16px] items-center justify-center rounded bg-[#FF365F] px-1 text-[9px] font-bold text-white tabular">
                  {unreadCount}
                </span>
              )}
            </button>

            {API_DOCS_URL && (
              <a
                href={API_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="hidden items-center gap-1 font-mono text-[10px] text-[#9295B5] hover:text-[#39E6FF] md:inline-flex"
              >
                API <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </div>
        </header>

        <main className="mx-auto max-w-[1680px] px-4 py-5 md:px-6">{children}</main>

        <footer className="border-t border-[#252A4A]/70 px-6 py-3 text-center font-mono text-[10px] text-[#6D7196]">
          NEXUS SENTINEL · LATVERIA TACTICAL OS · Synthetic cyber defense sandbox environment
        </footer>
      </div>

      {/* Global Command Search Modal (Ctrl+K) */}
      <Modal
        open={searchOpen}
        title="Command Search"
        subtitle="Navigate rapidly across NEXUS SENTINEL modules"
        onClose={() => setSearchOpen(false)}
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#39E6FF]" />
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Type a module name (e.g., Threat, Digital Twin, SOAR, Reports)..."
              className="input pl-8"
            />
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {searchResults.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.href}
                  type="button"
                  onClick={() => {
                    router.push(item.href);
                    setSearchOpen(false);
                    setSearchQuery("");
                  }}
                  className="flex w-full items-center justify-between rounded-md border border-transparent px-3 py-2 text-left text-xs text-[#F3F2FF] hover:border-[#39E6FF]/35 hover:bg-[#1A1E38]"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 text-[#39E6FF]" />
                    {item.label}
                  </span>
                  <span className="font-mono text-[9px] text-[#9295B5]">{item.group}</span>
                </button>
              );
            })}
            {searchResults.length === 0 && (
              <p className="py-6 text-center text-xs text-[#9295B5]">No matching modules found.</p>
            )}
          </div>
        </div>
      </Modal>

      {/* Event Notification Center Drawer */}
      <Drawer
        open={notifOpen}
        title="Event Notification Center"
        subtitle={`${unreadCount} unread · ${notifications.length} persisted locally`}
        onClose={() => setNotifOpen(false)}
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252A4A] pb-2.5">
            <div className="flex gap-1">
              {(["all", "unread", "high"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setNotifFilter(f)}
                  className={`rounded-md border px-2 py-1 font-mono text-[10px] uppercase ${
                    notifFilter === f
                      ? "border-[#39E6FF]/50 bg-[#39E6FF]/15 text-[#39E6FF]"
                      : "border-[#252A4A] bg-[#1A1E38] text-[#9295B5] hover:text-[#F3F2FF]"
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
              <button type="button" onClick={clearNotifications} className="btn-ghost px-2 py-1 text-[10px] text-[#FF365F]">
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            </div>
          </div>

          {filteredNotifs.length === 0 ? (
            <p className="py-10 text-center font-mono text-[11px] text-[#9295B5]">No persisted notifications in this filter.</p>
          ) : (
            <div className="space-y-2">
              {filteredNotifs.map((n) => (
                <div
                  key={n.id}
                  onClick={() => markNotificationRead(n.id)}
                  className={`cursor-pointer rounded-md border p-2.5 transition ${
                    n.read ? "border-[#252A4A]/60 bg-[#070711] opacity-75" : "border-[#39E6FF]/35 bg-[#1A1E38]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-[#39E6FF]" />}
                      <span className="font-semibold text-[#F3F2FF]">{n.title}</span>
                    </div>
                    <Badge value={n.severity} />
                  </div>
                  <p className="mt-1 text-[11px] text-[#9295B5]">{n.detail}</p>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] text-[#9295B5]">
                    <span>{formatTime(n.timestamp)}</span>
                    {n.href && (
                      <Link
                        href={n.href}
                        onClick={() => {
                          markNotificationRead(n.id);
                          setNotifOpen(false);
                        }}
                        className="text-[#39E6FF] hover:underline"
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

      {/* Analyst Auth Modal */}
      <Modal
        open={authModalOpen}
        title="Analyst Session Authentication"
        subtitle={
          authRequired
            ? "Provide your X-Analyst-Token for protected endpoints. Held in memory only."
            : "Open sandbox mode is active — no X-Analyst-Token is required unless ANALYST_API_KEY is set on the backend."
        }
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
