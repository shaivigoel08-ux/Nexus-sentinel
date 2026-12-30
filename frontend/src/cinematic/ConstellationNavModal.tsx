"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Sparkles, X } from "lucide-react";

interface StarNode {
  href: string;
  label: string;
  cluster: string;
  dim: string;
  x: number; // percentage
  y: number; // percentage
  color: string;
  desc: string;
}

const STARS: StarNode[] = [
  { href: "/", label: "Command Center", cluster: "COMMAND", dim: "D-01", x: 50, y: 46, color: "#39E6FF", desc: "Central Multiverse Nexus & global posture" },
  { href: "/network", label: "Digital Twin", cluster: "COMMAND", dim: "D-02", x: 30, y: 28, color: "#318BFF", desc: "3D reality chamber & portal travel" },
  { href: "/simulation", label: "Simulation Studio", cluster: "COMMAND", dim: "D-05", x: 70, y: 28, color: "#D34BFF", desc: "Parallel timeline scenarios & rewind" },
  { href: "/threat-intel", label: "Threat Intel", cluster: "INTELLIGENCE", dim: "D-04", x: 20, y: 50, color: "#FF365F", desc: "Anomaly detection dimension & IOCs" },
  { href: "/intelligence", label: "AI Intelligence", cluster: "INTELLIGENCE", dim: "D-03", x: 34, y: 68, color: "#7545FF", desc: "Quantum neural core & analyst Q&A" },
  { href: "/ml-explainability", label: "ML Explainability", cluster: "INTELLIGENCE", dim: "D-03B", x: 18, y: 74, color: "#A78BFA", desc: "Calibration & model provenance" },
  { href: "/incidents", label: "Incidents", cluster: "OPERATIONS", dim: "D-04B", x: 68, y: 68, color: "#FF5C7F", desc: "Active breach lifecycle & triage" },
  { href: "/response", label: "SOAR / Response", cluster: "OPERATIONS", dim: "D-04C", x: 82, y: 50, color: "#F59E0B", desc: "Playbooks & simulated containment" },
  { href: "/detection", label: "Threat Detection", cluster: "OPERATIONS", dim: "D-04D", x: 82, y: 74, color: "#FF365F", desc: "Detection engine & alert rules" },
  { href: "/telemetry", label: "Telemetry Stream", cluster: "MONITORING", dim: "D-06A", x: 42, y: 18, color: "#39E6FF", desc: "Live event stream observatory" },
  { href: "/analytics", label: "Threat Analytics", cluster: "MONITORING", dim: "D-06B", x: 58, y: 18, color: "#318BFF", desc: "Trend metrics & response KPIs" },
  { href: "/reports", label: "Executive Reports", cluster: "REPORTING", dim: "D-06C", x: 45, y: 84, color: "#39E6FF", desc: "Holographic intelligence archive" },
  { href: "/audit", label: "Audit & Ledger", cluster: "REPORTING", dim: "D-06D", x: 60, y: 84, color: "#7545FF", desc: "Immutable event ledger" },
];

const EDGES: Array<[string, string]> = [
  ["/", "/network"],
  ["/", "/simulation"],
  ["/", "/threat-intel"],
  ["/", "/intelligence"],
  ["/", "/incidents"],
  ["/", "/response"],
  ["/", "/telemetry"],
  ["/", "/analytics"],
  ["/network", "/telemetry"],
  ["/simulation", "/analytics"],
  ["/intelligence", "/ml-explainability"],
  ["/threat-intel", "/intelligence"],
  ["/threat-intel", "/ml-explainability"],
  ["/incidents", "/response"],
  ["/incidents", "/detection"],
  ["/response", "/detection"],
  ["/intelligence", "/reports"],
  ["/incidents", "/audit"],
  ["/reports", "/audit"],
];

/**
 * Interactive 3D Cosmic Constellation Navigation Map.
 * Represents all 13 existing routes as interconnected glowing dimensional stars
 * with cursor-responsive 3D perspective tilt. Existing sidebar remains untouched.
 */
export function ConstellationNavModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [hovered, setHovered] = useState<StarNode | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  useEffect(() => {
    const t = window.setTimeout(() => setMounted(true), 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const starByHref = new Map(STARS.map((s) => [s.href, s]));

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Cosmic Constellation Navigation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[108] flex flex-col items-center justify-center p-5 backdrop-blur-xl"
          style={{ backgroundColor: "rgba(4, 4, 16, 0.94)" }}
          onClick={onClose}
          onPointerMove={(e) => {
            const nx = e.clientX / window.innerWidth - 0.5;
            const ny = e.clientY / window.innerHeight - 0.5;
            setTilt({ rx: -ny * 10, ry: nx * 12 });
          }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Constellation Map"
            className="fixed right-6 top-6 rounded-md border border-[#252A4A] bg-[#101329] p-2 text-[#9295B5] hover:border-[#39E6FF] hover:text-[#39E6FF]"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="mb-4 text-center" onClick={(e) => e.stopPropagation()}>
            <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[#39E6FF]">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Cosmic Constellation Map · 13 Connected Dimensions</span>
            </p>
            <h2 className="mt-1 font-display text-2xl text-[#F3F2FF]">
              Navigate the Multiverse
            </h2>
          </div>

          {/* 3D tilting star-map canvas */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative h-[540px] w-full max-w-5xl rounded-2xl border border-[#7545FF]/35 bg-[#070718]/75 shadow-[0_0_80px_rgba(117,69,255,0.25)] transition-transform duration-150"
            style={{
              transform: `perspective(1200px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
            }}
          >
            {/* Flowing energy filament connections */}
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
              {EDGES.map(([a, b]) => {
                const sa = starByHref.get(a);
                const sb = starByHref.get(b);
                if (!sa || !sb) return null;
                const highlight = hovered?.href === a || hovered?.href === b || pathname === a || pathname === b;
                return (
                  <line
                    key={`${a}-${b}`}
                    x1={sa.x}
                    y1={sa.y}
                    x2={sb.x}
                    y2={sb.y}
                    stroke={highlight ? "#39E6FF" : "#7545FF"}
                    strokeOpacity={highlight ? 0.78 : 0.28}
                    strokeWidth={highlight ? 0.42 : 0.22}
                    strokeDasharray={highlight ? "2 1.2" : undefined}
                    className={highlight ? "nsx-dash-flow" : undefined}
                  />
                );
              })}
            </svg>

            {/* Interactive dimensional star nodes */}
            {STARS.map((star) => {
              const isCurrent = pathname === star.href;
              const isHub = star.href === "/";
              return (
                <button
                  key={star.href}
                  type="button"
                  data-ns-portal="1"
                  onMouseEnter={() => setHovered(star)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(star)}
                  onClick={() => {
                    onClose();
                    router.push(star.href);
                  }}
                  style={{ left: `${star.x}%`, top: `${star.y}%` }}
                  className="group absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 focus:outline-none"
                >
                  <span
                    className={`relative flex items-center justify-center rounded-full transition-transform duration-200 group-hover:scale-125 ${
                      isHub ? "h-12 w-12" : isCurrent ? "h-9 w-9" : "h-6 w-6"
                    }`}
                    style={{
                      border: `1.5px solid ${star.color}`,
                      boxShadow: `0 0 ${isHub ? 32 : 18}px ${star.color}aa, inset 0 0 12px ${star.color}55`,
                      backgroundColor: "rgba(7, 7, 22, 0.9)",
                    }}
                  >
                    <span
                      className="nsx-spin-med absolute inset-0 rounded-full opacity-75"
                      style={{
                        background: `conic-gradient(from 0deg, ${star.color}, transparent 45%)`,
                      }}
                    />
                    <span
                      className="relative rounded-full bg-white"
                      style={{ width: isHub ? 10 : 6, height: isHub ? 10 : 6 }}
                    />
                  </span>
                  <span className="whitespace-nowrap rounded bg-[#060614]/85 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-[0.08em] text-[#E5E6FA] group-hover:text-[#39E6FF]">
                    {star.label}
                  </span>
                </button>
              );
            })}

            {/* Live tooltip HUD inside map */}
            <div className="pointer-events-none absolute inset-x-4 bottom-3 flex items-center justify-between rounded-lg border border-[#252A4A]/80 bg-[#070718]/85 px-4 py-2 font-mono text-[10px]">
              {hovered ? (
                <>
                  <span className="text-[#39E6FF]">
                    {hovered.dim} · {hovered.cluster} · <strong className="text-white">{hovered.label}</strong>
                  </span>
                  <span className="text-[#9295B5]">{hovered.desc}</span>
                </>
              ) : (
                <>
                  <span className="text-[#9295B5]">Hover any star to inspect its dimension</span>
                  <span className="text-[#7545FF]">Click to open portal transition</span>
                </>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
