"use client";

import React, { useEffect, useState } from "react";
import { useSentinel } from "@/contexts/SentinelContext";
import { useCinematic } from "./CinematicContext";

/**
 * Non-blocking Zero Hour emergency visual mode overlay.
 * Strictly pointer-events-none so all controls and navigation stay clickable.
 */
export function ZeroHourModeOverlay() {
  const { animationsEnabled, zeroHourActive } = useCinematic();
  const { globalPosture, liveEvents } = useSentinel();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!zeroHourActive) {
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 1000);
    return () => {
      window.clearInterval(timer);
      setElapsedSec(0);
    };
  }, [zeroHourActive]);

  if (!animationsEnabled || !zeroHourActive) return null;

  const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const secs = String(elapsedSec % 60).padStart(2, "0");

  return (
    <div
      data-testid="nsx-zero-hour-overlay"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[61] overflow-hidden"
    >
      {/* Breathing crimson edge vignette */}
      <div className="nsx-zero-hour-vignette absolute inset-0" />

      {/* Top & bottom hazard bars */}
      <div className="nsx-hazard-stripe absolute inset-x-0 top-0 h-1.5" />
      <div className="nsx-hazard-stripe absolute inset-x-0 bottom-0 h-1.5" />

      {/* Danger corner brackets */}
      <div className="nsx-corner-bracket-danger left-3 top-3 border-l-2 border-t-2" />
      <div className="nsx-corner-bracket-danger right-3 top-3 border-r-2 border-t-2" />
      <div className="nsx-corner-bracket-danger bottom-3 left-3 border-b-2 border-l-2" />
      <div className="nsx-corner-bracket-danger bottom-3 right-3 border-b-2 border-r-2" />

      {/* Floating telemetry strip positioned cleanly below the sticky top header bar */}
      <div className="absolute left-1/2 top-[60px] flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded border border-[#FF365F]/75 bg-[#240814]/90 px-4 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#FF9BB0] shadow-[0_0_24px_rgba(255,54,95,0.4)]">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF365F]" />
        <span className="nsx-text-glow-danger">ZERO HOUR PROTOCOL</span>
        <span className="text-[#FF365F]">T+{mins}:{secs}</span>
        <span className="hidden text-[#9295B5] sm:inline">
          POSTURE: {globalPosture?.security_posture ?? "ELEVATED"} · {liveEvents.length} EVENTS
        </span>
      </div>
    </div>
  );
}
