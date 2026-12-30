"use client";

import React, { useMemo, useState } from "react";
import { Crosshair, Radar } from "lucide-react";
import { useSentinel } from "@/contexts/SentinelContext";

interface ScannerBlip {
  id: string;
  label: string;
  severity: string;
  x: number;
  y: number;
  vector: string;
}

const DEFAULT_BLIPS: ScannerBlip[] = [
  { id: "b1", label: "Gateway Edge Probe", severity: "HIGH", x: 28, y: 34, vector: "10.24.0.14 → GW-01" },
  { id: "b2", label: "Anomalous DNS Burst", severity: "MEDIUM", x: 69, y: 27, vector: "DMZ-04 → EXT" },
  { id: "b3", label: "Elevated Auth Entropy", severity: "CRITICAL", x: 61, y: 68, vector: "IAM-CORE-02" },
  { id: "b4", label: "TLS Fingerprint Drift", severity: "LOW", x: 35, y: 74, vector: "API-MESH-09" },
];

export function HolographicThreatScanner() {
  const { liveEvents } = useSentinel();
  const [cursor, setCursor] = useState({ x: 50, y: 50 });
  const [lockedId, setLockedId] = useState<string>("b3");
  const [scanning, setScanning] = useState(true);

  const blips = useMemo<ScannerBlip[]>(() => {
    const dynamic = liveEvents.slice(0, 2).map((ev, idx) => ({
      id: `live-${ev.id}`,
      label: `Live · ${ev.type}`,
      severity: String((ev.data as { severity?: string } | undefined)?.severity ?? "MEDIUM"),
      x: 42 + idx * 18,
      y: 44 - idx * 11,
      vector: ev.channel ?? "WS-BUS",
    }));
    return [...DEFAULT_BLIPS, ...dynamic];
  }, [liveEvents]);

  const locked = blips.find((b) => b.id === lockedId) ?? blips[0];

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setCursor({ x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) });
  };

  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
      <div
        onMouseMove={handleMove}
        className="relative h-[320px] cursor-crosshair overflow-hidden rounded-lg border border-[#39E6FF]/40 bg-[radial-gradient(circle_at_center,rgba(57, 230, 255,0.14),#030b08_72%)] md:col-span-7"
      >
        <div className="nsx-hud-grid pointer-events-none absolute inset-0 opacity-30" />

        {/* Concentric range rings */}
        <svg viewBox="0 0 300 300" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <circle cx="150" cy="150" r="130" fill="none" stroke="#39E6FF" strokeOpacity="0.26" />
          <circle cx="150" cy="150" r="90" fill="none" stroke="#39E6FF" strokeOpacity="0.32" strokeDasharray="6 6" />
          <circle cx="150" cy="150" r="50" fill="none" stroke="#39E6FF" strokeOpacity="0.4" />
          <line x1="150" y1="12" x2="150" y2="288" stroke="#39E6FF" strokeOpacity="0.22" />
          <line x1="12" y1="150" x2="288" y2="150" stroke="#39E6FF" strokeOpacity="0.22" />
        </svg>

        {/* Rotating sweep cone */}
        {scanning && (
          <div
            className="nsx-radar-sweep pointer-events-none absolute left-1/2 top-1/2 h-[300px] w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              background:
                "conic-gradient(from 0deg, rgba(57, 230, 255, 0.34) 0deg, rgba(57, 230, 255, 0.04) 55deg, transparent 70deg)",
            }}
          />
        )}

        {/* Cursor targeting crosshair */}
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${cursor.x}%`, top: `${cursor.y}%` }}
        >
          <Crosshair className="h-5 w-5 text-[#39E6FF]/80" />
        </div>

        {/* Anomaly blips */}
        {blips.map((blip) => {
          const isLocked = blip.id === locked.id;
          const color =
            blip.severity.toUpperCase() === "CRITICAL"
              ? "#FF365F"
              : blip.severity.toUpperCase() === "HIGH"
                ? "#F59E0B"
                : blip.severity.toUpperCase() === "MEDIUM"
                  ? "#39E6FF"
                  : "#39E6FF";
          return (
            <button
              key={blip.id}
              type="button"
              onClick={() => setLockedId(blip.id)}
              title={blip.label}
              aria-label={`Lock target ${blip.label}`}
              className="absolute -translate-x-1/2 -translate-y-1/2 focus:outline-none"
              style={{ left: `${blip.x}%`, top: `${blip.y}%` }}
            >
              <span
                className={`block h-3 w-3 rounded-full ${isLocked ? "ring-4 ring-white/30" : ""}`}
                style={{ backgroundColor: color, boxShadow: `0 0 14px ${color}` }}
              />
            </button>
          );
        })}

        <div className="pointer-events-none absolute left-3 top-2.5 font-mono text-[10px] tracking-[0.14em] text-[#39E6FF]">
          AZ {cursor.x.toFixed(0)}° · EL {cursor.y.toFixed(0)}°
        </div>
      </div>

      {/* Lock-on inspector */}
      <div className="flex flex-col justify-between space-y-4 rounded-lg border border-[#252A4A] bg-[#0D1024] p-4 font-mono text-xs md:col-span-5">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#39E6FF]">
              <Radar className="h-3.5 w-3.5" />
              <span>Target Lock</span>
            </span>
            <button
              type="button"
              onClick={() => setScanning((v) => !v)}
              className="rounded border border-[#252A4A] bg-[#070711] px-2.5 py-1 text-[10px] uppercase text-[#39E6FF] hover:border-[#39E6FF]/60"
            >
              {scanning ? "Pause Sweep" : "Resume Sweep"}
            </button>
          </div>

          <div className="rounded border border-[#39E6FF]/35 bg-[#070711] p-3 space-y-1.5">
            <p className="text-xs font-bold text-[#F3F2FF]">{locked.label}</p>
            <p className="text-[10px] text-[#39E6FF]">VECTOR: {locked.vector}</p>
            <p className="text-[10px] text-[#9295B5]">SEVERITY: {locked.severity.toUpperCase()}</p>
          </div>

          <div className="space-y-1.5">
            {blips.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setLockedId(b.id)}
                className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left text-[10px] transition ${
                  b.id === locked.id
                    ? "border-[#39E6FF]/60 bg-[#191E3D] text-[#F3F2FF]"
                    : "border-[#252A4A] bg-[#070711] text-[#9295B5] hover:text-[#F3F2FF]"
                }`}
              >
                <span className="truncate">{b.label}</span>
                <span className="ml-2 shrink-0 text-[#39E6FF]">{b.severity}</span>
              </button>
            ))}
          </div>
        </div>

        <p className="text-[10px] text-[#6D7196]">
          Click any radar blip to inspect signal metadata. Purely read-only holographic overlay.
        </p>
      </div>
    </div>
  );
}
