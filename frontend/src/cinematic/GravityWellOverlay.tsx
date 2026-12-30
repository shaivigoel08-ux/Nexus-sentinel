"use client";

import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

interface OrbitParticle {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  color: string;
}

/**
 * Interactive Cosmic Gravity Well.
 * - Drag anywhere or click directly to release a gravitational lensing ripple.
 * - Nearby decorative particles orbit & bend around the singularity.
 * - Gently tugs nearby .panel elements via CSS translate while active,
 *   and restores every panel cleanly on deactivate/unmount.
 */
export function GravityWellOverlay({
  active,
  onClose,
}: {
  active: boolean;
  onClose: () => void;
}) {
  const [pos, setPos] = useState(() => ({
    x: typeof window !== "undefined" ? window.innerWidth * 0.56 : 720,
    y: typeof window !== "undefined" ? window.innerHeight * 0.44 : 380,
    ready: typeof window !== "undefined",
  }));
  const [rippleKey, setRippleKey] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const posRef = useRef({ x: pos.x, y: pos.y });
  const draggingRef = useRef(false);

  useEffect(() => {
    posRef.current = { x: pos.x, y: pos.y };
  }, [pos.x, pos.y]);

  // Subtle gravitational tug on nearby .panel cards
  useEffect(() => {
    if (!active) {
      document.querySelectorAll<HTMLElement>(".panel").forEach((p) => {
        p.style.removeProperty("margin-left");
        p.style.removeProperty("--ns-gw-x");
        p.style.removeProperty("--ns-gw-y");
      });
      return;
    }

    const applyTug = () => {
      const { x: gx, y: gy } = posRef.current;
      document.querySelectorAll<HTMLElement>(".panel").forEach((panel) => {
        const rect = panel.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = gx - cx;
        const dy = gy - cy;
        const dist = Math.hypot(dx, dy) + 1;
        if (dist < 420) {
          const pull = ((420 - dist) / 420) * 10;
          panel.style.setProperty("--ns-gw-x", `${((dx / dist) * pull).toFixed(1)}px`);
          panel.style.setProperty("--ns-gw-y", `${((dy / dist) * pull).toFixed(1)}px`);
        } else {
          panel.style.removeProperty("--ns-gw-x");
          panel.style.removeProperty("--ns-gw-y");
        }
      });
    };

    const id = window.setInterval(applyTug, 110);
    return () => {
      window.clearInterval(id);
      document.querySelectorAll<HTMLElement>(".panel").forEach((p) => {
        p.style.removeProperty("--ns-gw-x");
        p.style.removeProperty("--ns-gw-y");
      });
    };
  }, [active]);

  // Orbiting accretion particles drawn around the singularity
  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const colors = ["#39E6FF", "#7545FF", "#D34BFF", "#FCD34D", "#BAE6FD"];
    const particles: OrbitParticle[] = Array.from({ length: 110 }, (_, i) => ({
      angle: Math.random() * Math.PI * 2,
      radius: 44 + Math.random() * 195,
      speed: 0.009 + (1 - Math.random() * 0.7) * 0.025,
      size: 1.1 + Math.random() * 2.2,
      color: colors[i % colors.length],
    }));

    let rafId = 0;
    const tick = () => {
      rafId = window.requestAnimationFrame(tick);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const { x: cx, y: cy } = posRef.current;

      // Soft gravitational lensing aura
      const grad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 220);
      grad.addColorStop(0, "rgba(0, 0, 0, 0.92)");
      grad.addColorStop(0.18, "rgba(117, 69, 255, 0.38)");
      grad.addColorStop(0.32, "rgba(57, 230, 255, 0.16)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 220, 0, Math.PI * 2);
      ctx.fill();

      // Keplerian spiral particles (inner orbits spin faster)
      for (const p of particles) {
        const velFactor = 90 / Math.max(40, p.radius);
        p.angle += p.speed * velFactor;
        const px = cx + Math.cos(p.angle) * p.radius;
        const py = cy + Math.sin(p.angle) * p.radius * 0.68;
        ctx.fillStyle = p.color;
        ctx.globalAlpha = 0.3 + 0.6 * (1 - p.radius / 250);
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [active]);

  // Drag handling
  useEffect(() => {
    if (!active) return;
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      setPos({ x: e.clientX, y: e.clientY, ready: true });
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [active]);

  if (!active || !pos.ready) return null;

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[63]"
      />

      {/* Interactive draggable singularity core */}
      <button
        type="button"
        data-ns-portal="1"
        data-testid="nsx-gravity-well"
        aria-label="Interactive Gravity Well — drag to move or click for ripple"
        onPointerDown={(e) => {
          e.stopPropagation();
          draggingRef.current = true;
        }}
        onClick={() => {
          setRippleKey((k) => k + 1);
          window.dispatchEvent(
            new CustomEvent("nsx:power-blast", {
              detail: { x: pos.x, y: pos.y, surge: false },
            }),
          );
        }}
        className="fixed z-[69] flex h-24 w-24 cursor-grab items-center justify-center rounded-full active:cursor-grabbing focus:outline-none"
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          marginLeft: "-48px",
          marginTop: "-48px",
        }}
      >
        <span
          className="nsx-spin-fast absolute inset-0 rounded-full"
          style={{
            background:
              "conic-gradient(from 0deg, #39E6FF, transparent 28%, #D34BFF, transparent 58%, #FCD34D, transparent 86%)",
            filter: "blur(1.5px)",
          }}
        />
        <span className="absolute inset-2 rounded-full border border-[#39E6FF]/70 bg-black shadow-[0_0_28px_rgba(117,69,255,0.85),inset_0_0_16px_rgba(57,230,255,0.45)]" />
      </button>

      {/* Expanding ripple ring on click */}
      {rippleKey > 0 && (
        <span
          key={rippleKey}
          aria-hidden="true"
          className="nsx-shockwave-ring pointer-events-none fixed z-[64] h-28 w-28 rounded-full border-2 border-[#D34BFF]/85"
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            marginLeft: "-56px",
            marginTop: "-56px",
          }}
        />
      )}

      {/* Status + quick close pill */}
      <div className="fixed bottom-[56px] left-1/2 z-[71] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#D34BFF]/70 bg-[#120926]/90 px-3.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#E9B8FF] backdrop-blur-md">
        <span>Gravity Well Active · Drag or Click Singularity</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Gravity Well"
          className="rounded-full p-0.5 text-[#9295B5] hover:bg-white/10 hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </>
  );
}
