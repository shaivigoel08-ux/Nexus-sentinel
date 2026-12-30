"use client";

import React, { useEffect, useRef } from "react";
import type { VoiceState } from "./types";

interface HolographicAiCoreProps {
  state: VoiceState;
  audioLevel: number; // 0..1 normalized real mic/speech amplitude
  size?: number;
}

const STATE_PALETTE: Record<VoiceState, { primary: string; secondary: string; glow: string }> = {
  IDLE: { primary: "#22d3ee", secondary: "#3b82f6", glow: "rgba(34,211,238,0.28)" },
  LISTENING: { primary: "#38bdf8", secondary: "#06b6d4", glow: "rgba(56,189,248,0.65)" },
  PROCESSING: { primary: "#60a5fa", secondary: "#22d3ee", glow: "rgba(96,165,250,0.55)" },
  SPEAKING: { primary: "#67e8f9", secondary: "#38bdf8", glow: "rgba(103,232,249,0.72)" },
  CONFIRMING: { primary: "#f59e0b", secondary: "#fbbf24", glow: "rgba(245,158,11,0.55)" },
  ERROR: { primary: "#ef4444", secondary: "#f87171", glow: "rgba(239,68,68,0.55)" },
  DISABLED: { primary: "#475569", secondary: "#334155", glow: "rgba(71,85,105,0.18)" },
};

/**
 * JARVIS-inspired holographic AI core (Option A: electric cyan & blue).
 * GPU-friendly 2D canvas with concentric counter-rotating rings, subtle orbital
 * particles, scanning arc, and real audio-reactive radial waveform bars.
 */
export function HolographicAiCore({ state, audioLevel, size = 116 }: HolographicAiCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<VoiceState>(state);
  const levelRef = useRef<number>(audioLevel);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const baseR = size * 0.3;
    let raf = 0;
    let t = 0;

    const particles = Array.from({ length: 14 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / 14,
      dist: baseR + 10 + (i % 3) * 6,
      speed: (i % 2 === 0 ? 1 : -1) * (0.004 + (i % 4) * 0.002),
      r: i % 3 === 0 ? 1.6 : 1.0,
    }));

    const render = () => {
      const st = stateRef.current;
      const lvl = levelRef.current;
      const pal = STATE_PALETTE[st];

      const speedMult =
        st === "PROCESSING" ? 3.2 : st === "LISTENING" ? 1.8 : st === "SPEAKING" ? 2.1 : st === "DISABLED" ? 0.15 : 0.7;
      t += 0.016 * speedMult;

      ctx.clearRect(0, 0, size, size);

      // Core ambient halo
      const haloR = baseR * (1.28 + lvl * 0.42);
      const grad = ctx.createRadialGradient(cx, cy, baseR * 0.15, cx, cy, haloR);
      grad.addColorStop(0, pal.glow);
      grad.addColorStop(1, "rgba(2, 6, 12, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Outer segmented rotating ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.55);
      ctx.strokeStyle = pal.secondary;
      ctx.lineWidth = 1.1;
      ctx.globalAlpha = st === "DISABLED" ? 0.25 : 0.55;
      for (let i = 0; i < 4; i += 1) {
        const start = i * (Math.PI / 2) + 0.18;
        ctx.beginPath();
        ctx.arc(0, 0, baseR + 16, start, start + Math.PI / 2 - 0.42);
        ctx.stroke();
      }
      ctx.restore();

      // Counter-rotating dashed precision ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-t * 0.85);
      ctx.setLineDash([3, 5]);
      ctx.strokeStyle = pal.primary;
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = st === "DISABLED" ? 0.2 : 0.7;
      ctx.beginPath();
      ctx.arc(0, 0, baseR + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Scanning sweep arc during processing/listening
      if (st === "PROCESSING" || st === "LISTENING" || st === "CONFIRMING") {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 2.2);
        ctx.strokeStyle = pal.primary;
        ctx.lineWidth = 2.2;
        ctx.globalAlpha = 0.9;
        ctx.beginPath();
        ctx.arc(0, 0, baseR + 12.5, 0, Math.PI * 0.55);
        ctx.stroke();
        ctx.restore();
      }

      // Audio-reactive radial waveform bars around core
      const barCount = 24;
      for (let i = 0; i < barCount; i += 1) {
        const a = (Math.PI * 2 * i) / barCount + t * 0.2;
        const idlePulse = st === "IDLE" ? 0.08 + Math.sin(t * 2 + i * 0.6) * 0.06 : 0.12;
        const wave = Math.sin(t * 6 + i * 0.9) * 0.5 + 0.5;
        const activeAmp =
          st === "SPEAKING" || st === "LISTENING"
            ? Math.max(0.14, lvl * (0.65 + wave * 0.85))
            : st === "PROCESSING"
              ? 0.2 + wave * 0.35
              : idlePulse;
        const innerR = baseR * 0.66;
        const outerR = innerR + 3 + activeAmp * 11;
        ctx.strokeStyle = pal.primary;
        ctx.lineWidth = 1.4;
        ctx.globalAlpha = st === "DISABLED" ? 0.22 : 0.45 + activeAmp * 0.5;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
        ctx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Inner core sphere
      ctx.save();
      const coreR = baseR * (0.42 + lvl * 0.12 + (st === "IDLE" ? Math.sin(t * 2) * 0.02 : 0));
      const coreGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, coreR);
      coreGrad.addColorStop(0, "#e0f2fe");
      coreGrad.addColorStop(0.55, pal.primary);
      coreGrad.addColorStop(1, "rgba(2, 16, 30, 0.25)");
      ctx.globalAlpha = st === "DISABLED" ? 0.28 : 0.92;
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Subtle orbital particles
      if (st !== "DISABLED") {
        for (const p of particles) {
          p.angle += p.speed * speedMult;
          const px = cx + Math.cos(p.angle) * (p.dist + lvl * 5);
          const py = cy + Math.sin(p.angle) * (p.dist + lvl * 5);
          ctx.fillStyle = pal.primary;
          ctx.globalAlpha = 0.55;
          ctx.beginPath();
          ctx.arc(px, py, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="shrink-0"
      aria-label={`DOOM Intelligence core state ${state}`}
    />
  );
}
