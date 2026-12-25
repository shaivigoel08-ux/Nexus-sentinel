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
  LayoutDashboard,
  Menu,
  Network,
  PlayCircle,
  Radio,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { useSentinel } from "@/contexts/SentinelContext";
import { API_CONFIG_ERROR, API_DOCS_URL } from "@/services/api";
import { Badge } from "@/components/ui";

const NAV = [
  { href: "/", label: "Command Center", icon: LayoutDashboard, code: "01" },
  { href: "/network", label: "Network Topology", icon: Network, code: "02" },
  { href: "/telemetry", label: "Telemetry Stream", icon: Activity, code: "03" },
  { href: "/detection", label: "Threat Detection", icon: ShieldAlert, code: "04" },
  { href: "/incidents", label: "Incident Command", icon: Radio, code: "05" },
  { href: "/intelligence", label: "AI Intelligence", icon: BrainCircuit, code: "06" },
  { href: "/simulation", label: "Simulation Control", icon: PlayCircle, code: "07" },
  { href: "/analytics", label: "Threat Analytics", icon: BarChart3, code: "08" },
];

const WS_LABEL = {
  connected: { text: "LIVE STREAM", cls: "text-emerald-glow border-emerald-glow/35 bg-emerald-glow/10" },
  connecting: { text: "CONNECTING", cls: "text-amber-glow border-amber-glow/35 bg-amber-glow/10" },
  reconnecting: { text: "RECONNECTING", cls: "text-amber-glow border-amber-glow/35 bg-amber-glow/10" },
  disconnected: { text: "DISCONNECTED", cls: "text-rose-glow border-rose-glow/35 bg-rose-glow/10" },
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { connectionState, reconnectAttempt, simulation, liveEvents } = useSentinel();
  const [mobileOpen, setMobileOpen] = useState(false);
  const ws = WS_LABEL[connectionState];

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border/70 px-5 py-5">
        <div className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-glow/40 bg-cyan-glow/10 text-cyan-glow shadow-glow">
          <ShieldCheck className="h-5 w-5" />
          <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-glow" />
        </div>
        <div>
          <p className="text-sm font-bold tracking-[0.14em] text-ice">NEXUS</p>
          <p className="font-mono text-[10px] tracking-[0.26em] text-cyan-glow/80">SENTINEL</p>
        </div>
      </div>

      <div className="mx-4 mt-5 rounded-lg border border-cyan-glow/20 bg-cyan-glow/5 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Cpu className="h-3.5 w-3.5 text-cyan-glow" />
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-glow">
            Synthetic Sandbox
          </span>
        </div>
        <p className="mt-1 text-[10px] leading-relaxed text-muted">
          Isolated simulation. No real infrastructure is accessed or modified.
        </p>
      </div>

      <nav className="mt-5 flex-1 space-y-1 px-3" aria-label="Primary navigation">
        {NAV.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`group flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-medium transition-all ${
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

      <div className="border-t border-border/70 px-5 py-4">
        <div className="flex items-center justify-between text-[10px] text-muted">
          <span className="font-mono tracking-wider">ML ENGINE</span>
          <span className="text-emerald-glow">ISOLATION FOREST</span>
        </div>
        <p className="mt-1.5 font-mono text-[10px] text-muted/70">v1.0.0 · 128 synthetic assets</p>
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
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted">
              NEXUS SENTINEL / {NAV.find((n) => n.href === pathname)?.label ?? "Console"}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            {simulation && <Badge value={simulation.status} label={`SIM ${simulation.status}`} />}
            <span className={`chip ${ws.cls}`} title={API_CONFIG_ERROR ?? undefined}>
              <span
                className={`h-1.5 w-1.5 rounded-full bg-current ${
                  connectionState === "connected" ? "animate-pulse" : ""
                }`}
              />
              {ws.text}
              {connectionState === "reconnecting" && reconnectAttempt > 0 ? ` #${reconnectAttempt}` : ""}
            </span>
            <span className="hidden font-mono text-[10px] text-muted md:inline">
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
    </div>
  );
}
