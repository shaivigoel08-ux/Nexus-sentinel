"use client";

import React from "react";
import { motion } from "framer-motion";
import { useCinematic } from "./CinematicContext";

/**
 * Non-blocking hexagonal energy shield activation overlay.
 * Strictly pointer-events-none so the underlying Nexus Sentinel UI stays 100% interactive.
 */
export function DefenceShieldEffect() {
  const { animationsEnabled, shieldActive } = useCinematic();

  if (!animationsEnabled || !shieldActive) return null;

  return (
    <div
      data-testid="nsx-shield-overlay"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
    >
      {/* Animated hex matrix */}
      <div className="nsx-hex-grid nsx-shield-shell absolute inset-0" />

      {/* Cosmic violet & nebula cyan perimeter aura */}
      <div
        className="absolute inset-0"
        style={{
          boxShadow:
            "inset 0 0 110px rgba(117, 69, 255, 0.42), inset 0 0 24px rgba(57, 230, 255, 0.36)",
        }}
      />

      {/* Sweeping energy scanline */}
      <div className="nsx-panel-scanbar" />

      {/* Concentric shield lock pulse — centered via inset/margin so Framer Motion scale doesn't clobber transform */}
      <motion.div
        initial={{ scale: 0.35, opacity: 0.9 }}
        animate={{ scale: 1.9, opacity: 0 }}
        transition={{ duration: 1.4, ease: "easeOut" }}
        className="absolute inset-0 m-auto h-[420px] w-[420px] rounded-full border-2 border-[#39E6FF]/75"
      />

      {/* Shield corner anchors */}
      <div className="nsx-corner-bracket left-4 top-4 border-l-2 border-t-2" />
      <div className="nsx-corner-bracket right-4 top-4 border-r-2 border-t-2" />
      <div className="nsx-corner-bracket bottom-4 left-4 border-b-2 border-l-2" />
      <div className="nsx-corner-bracket bottom-4 right-4 border-b-2 border-r-2" />

      {/* Passive status badge positioned clear of header bar */}
      <div className="absolute left-1/2 top-[60px] -translate-x-1/2 rounded border border-[#39E6FF]/60 bg-[#0D1024]/90 px-3.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#39E6FF] shadow-[0_0_20px_rgba(57, 230, 255,0.28)]">
        Defense Shield Active · Perimeter Locked
      </div>
    </div>
  );
}
