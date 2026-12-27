"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  BrainCircuit,
  ChevronRight,
  Cpu,
  ExternalLink,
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
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_CONFIG_ERROR, API_DOCS_URL } from "@/services/api";
import { Badge, Modal, ToastContainer } from "@/components/ui";

const NAV = [
  { href: "/", label: "Command Center", icon: LayoutDashboard, code: "01" },
  { href: "/network", label: "Digital Twin", icon: Network, code: "02" },
  { href: "/threat-intel", label: "Threat Intel", icon: ShieldAlert, code: "03" },
  { href: "/incidents", label: "Incident Command", icon: Radio, code: "04" },
  { href: "/ml-explainability", label: "ML Explainability", icon: Sparkles, code: "05" },
  { href: "/response", label: "Defensive Response", icon: ShieldOff, code: "06" },
  { href: "/telemetry", label: "Telemetry Stream", icon: Activity, code: "07" },
  { href: "/detection", label: "Threat Detection", icon: ShieldCheck, code: "08" },
  { href: "/simulation", label: "Simulation Control", icon: PlayCircle, code: "09" },
  { href: "/analytics", label: "Threat Analytics", icon: BarChart3, code: "10" },
  { href: "/intelligence", label: "AI Intelligence", icon: BrainCircuit, code: "11" },
];

const WS_LABEL = {
  connected: { text: "LIVE STREAM", cls: "text-emerald-glow border-emerald-glow/35 bg-emerald-glow/10" },
  connecting: { text: "CONNECTING", cls: "text-amber-glow border-amber-glow/35 bg-amber-glow/10" },
  reconnecting: { text: "RECONNECTING", cls: "text-amber-glow border-amber-glow/35 bg-amber-glow/10" },
  disconnected: { text: "DISCONNECTED", cls: "text-rose-glow border-rose-glow/35 bg-rose-glow/10" },
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    connectionState,
    reconnectAttempt,
    simulation,
    liveEvents,
    analystToken,
    setAnalystToken,
    analystActor,
    setAnalystActor,
    authModalOpen,
    setAuthModalOpen,
    toasts,
    dismissToast,
    pushToast,
    refresh,
  } = useSentinel();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [draftToken, setDraftToken] = useState(analystToken);
  const [draftActor, setDraftActor] = useState(analystActor);
  const ws = WS_LABEL[connectionState];

  const activeNav = NAV.find((n) => n.href === pathname);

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
      <div className="flex items-center gap-3 border-b border-border/70 px-5 py-4">
        <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow shadow-glow">
          <ShieldCheck className="h-5 w-5" />
          <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-glow" />
        </div>
        <div>
          <p className="text-sm font-bold tracking-[0.14em] text-ice">NEXUS</p>
          <p className="font-mono text-[10px] tracking-[0.26em] text-cyan-glow/80">SENTINEL</p>
        </div>
      </div>

      <div className="mx-4 mt-4 rounded-lg border border-cyan-glow/20 bg-cyan-glow/5 px-3 py-2">
        <div className="flex items-center gap-2">
          <Cpu className="h-3.5 w-3.5 text-cyan-glow" />
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-glow">
            Synthetic Sandbox
          </span>
        </div>
        <p className="mt-1 text-[10px] leading-relaxed text-muted">
          All telemetry, assets, and defensive actions are simulated.
        </p>
      </div>

      <nav className="mt-4 flex-1 space-y-0.5 overflow-y-auto px-3" aria-label="Primary navigation">
        {NAV.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-all ${
                active
                  ? "border border-cyan-glow/35 bg-cyan-glow/10 text-cyan-glow shadow-glow"
                  : "border border-transparent text-muted hover:bg-elevated/50 hover:text-ice"
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? "text-cyan-glow" : "text-muted group-hover:text-ice"}`} />
              <span className="flex-1">{item.label}</span>
              <span className={`font-mono text-[9px] ${active ? "text-cyan-glow/70" : "text-muted/50"}`}>
                {item.code}
              </span>
              {active && <ChevronRight className="h-3 w-3 text-cyan-glow" />}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-border/70 px-5 py-3.5">
        <div className="flex items-center justify-between text-[10px] text-muted">
          <span className="font-mono tracking-wider">ML ADAPTER</span>
          <span className="text-emerald-glow">PHASE 4 / 5</span>
        </div>
        <p className="mt-1 font-mono text-[10px] text-muted/70">NodeTypeConditioned · Platt</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-border/70 bg-surface/95 backdrop-blur-lg lg:block">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-void/80" onClick={() => setMobileOpen(false)} />
          <motion.aside
            initial={{ x: -260 }}
            animate={{ x: 0 }}
            className="relative h-full w-64 border-r border-border bg-surface"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-md p-1 text-muted hover:text-ice"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </motion.aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-border/70 bg-void/85 px-4 backdrop-blur-md md:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md border border-border p-1.5 text-muted hover:text-ice lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
              <Link href="/" className="hover:text-cyan-glow">
                NEXUS SENTINEL
              </Link>
              <span>/</span>
              <span className="text-ice/90">{activeNav?.label ?? "Console"}</span>
            </nav>
          </div>
          <div className="flex items-center gap-2.5">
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
              <KeyRound className="h-3 w-3" />
              {analystToken ? `AUTH: ${analystActor}` : "AUTH: NOT SET"}
            </button>
            {simulation && <Badge value={simulation.status} label={`SIM ${simulation.status}`} />}
            <span className={`chip hidden sm:inline-flex ${ws.cls}`} title={API_CONFIG_ERROR ?? undefined}>
              <span
                className={`h-1.5 w-1.5 rounded-full bg-current ${
                  connectionState === "connected" ? "animate-pulse" : ""
                }`}
              />
              {ws.text}
              {connectionState === "reconnecting" && reconnectAttempt > 0 ? ` #${reconnectAttempt}` : ""}
            </span>
            <span className="hidden font-mono text-[10px] text-muted xl:inline">
              {liveEvents.length} WS events
            </span>
            {API_DOCS_URL && (
              <a
                href={API_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="hidden items-center gap-1 text-[11px] text-muted hover:text-cyan-glow md:inline-flex"
              >
                API <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </header>

        <main className="mx-auto max-w-[1600px] px-4 py-7 md:px-8">{children}</main>

        <footer className="border-t border-border/50 px-8 py-4 text-center font-mono text-[10px] text-muted/60">
          NEXUS SENTINEL · Defensive AI Simulation Console · All telemetry, assets and responses are synthetic
        </footer>
      </div>

      <Modal
        open={authModalOpen}
        title="Analyst Session Authentication"
        subtitle="Provide your X-Analyst-Token for protected Phase 5 endpoints. Held in memory only."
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
              Apply Session Token
            </button>
          </div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
