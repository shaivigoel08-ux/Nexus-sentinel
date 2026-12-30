"use client";

import React, { useEffect, useRef, useState } from "react";

const BLAST_COOLDOWN_MS = 1800;

/**
 * Interactive Command Center Quantum Energy Orb.
 * - Click to unleash a radial violet-blue Energy Blast wave (with cooldown ring).
 * - Secret Easter egg: click 5 times rapidly to unleash a Multiverse Surge!
 * Decoupled via window CustomEvents so Command Center stays mountable even
 * without the optional CinematicLayer provider.
 */
export function QuantumOrbWidget() {
  const [cooldown, setCooldown] = useState(0);
  const clicksRef = useRef<number[]>([]);
  const intervalRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
      }
    };
  }, []);

  const startCooldown = () => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
    }
    setCooldown(1);
    const start = performance.now();
    intervalRef.current = window.setInterval(() => {
      const pct = 1 - (performance.now() - start) / BLAST_COOLDOWN_MS;
      if (pct <= 0) {
        setCooldown(0);
        if (intervalRef.current !== null) {
          window.clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
      } else {
        setCooldown(pct);
      }
    }, 50);
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const now = Date.now();
    clicksRef.current = [...clicksRef.current.filter((t) => now - t < 2400), now];

    if (clicksRef.current.length >= 5) {
      clicksRef.current = [];
      window.dispatchEvent(
        new CustomEvent("nsx:secret-convergence", {
          detail: { label: "QUANTUM OVERLOAD · MULTIVERSE ENERGY SURGE!" },
        }),
      );
      startCooldown();
      return;
    }

    if (cooldown > 0) return;

    window.dispatchEvent(
      new CustomEvent("nsx:power-blast", {
        detail: { x: cx, y: cy, surge: false },
      }),
    );
    startCooldown();
  };

  const dashOffset = cooldown * 138;

  return (
    <button
      type="button"
      onClick={handleClick}
      title="Click to release Quantum Energy Pulse (secret: click 5x rapidly)"
      aria-label="Quantum Energy Orb — click to trigger energy pulse"
      className="group relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#39E6FF]/50 bg-[#0b0e24]/80 transition hover:scale-110 hover:border-[#39E6FF] focus:outline-none focus:ring-2 focus:ring-[#39E6FF]/50"
      style={{
        boxShadow:
          "0 0 24px rgba(117, 69, 255, 0.5), inset 0 0 18px rgba(57, 230, 255, 0.35)",
      }}
    >
      {/* Cooldown progress ring */}
      <svg viewBox="0 0 48 48" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90">
        <circle
          cx="24"
          cy="24"
          r="22"
          fill="none"
          stroke="#39E6FF"
          strokeWidth="2"
          strokeDasharray="138"
          strokeDashoffset={dashOffset}
          opacity={cooldown > 0 ? 0.95 : 0.3}
        />
      </svg>

      {/* Spinning inner energy ring */}
      <span
        className="nsx-spin-med pointer-events-none absolute inset-1.5 rounded-full"
        style={{
          background:
            "conic-gradient(from 0deg, rgba(57,230,255,0.85), transparent 36%, rgba(211,75,255,0.85), transparent 76%)",
        }}
      />

      {/* Luminous quantum heart */}
      <span className="relative h-4 w-4 rounded-full bg-white shadow-[0_0_16px_#39E6FF,0_0_28px_#7545FF] transition-transform group-hover:scale-110" />
    </button>
  );
}
