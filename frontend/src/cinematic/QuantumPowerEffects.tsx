"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { RotateCcw, Scan, Snowflake, Sparkles, X } from "lucide-react";
import { useCinematic } from "./CinematicContext";
import { usePowers } from "./PowersContext";

const JUMP_DIMENSIONS = [
  { href: "/", title: "Command Nexus", dim: "DIMENSION 01", ring: "#7545FF", core: "#39E6FF" },
  { href: "/network", title: "Cosmic Network", dim: "DIMENSION 02", ring: "#318BFF", core: "#39E6FF" },
  { href: "/intelligence", title: "Quantum AI Core", dim: "DIMENSION 03", ring: "#D34BFF", core: "#7545FF" },
  { href: "/threat-intel", title: "Anomaly Chamber", dim: "DIMENSION 04", ring: "#FF365F", core: "#7545FF" },
  { href: "/simulation", title: "Parallel Realities", dim: "DIMENSION 05", ring: "#D34BFF", core: "#39E6FF" },
  { href: "/reports", title: "Holo Archive", dim: "DIMENSION 06", ring: "#39E6FF", core: "#318BFF" },
];

/**
 * Radial particle scatter & magnetic return for Energy Blast & Multiverse Surge.
 */
function BlastParticleBurst({
  originX,
  originY,
  surge,
}: {
  originX: number;
  originY: number;
  surge: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const count = surge ? 110 : 68;
    const colors = surge
      ? ["#FFFFFF", "#39E6FF", "#D34BFF", "#7545FF", "#FCD34D"]
      : ["#FFFFFF", "#39E6FF", "#7545FF", "#318BFF"];

    const particles = Array.from({ length: count }, (_, i) => {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
      const spd = 6 + Math.random() * (surge ? 16 : 11);
      return {
        x: originX,
        y: originY,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 1.6 + Math.random() * 2.8,
        color: colors[i % colors.length],
        life: 1,
      };
    });

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (const p of particles) {
        if (elapsed < 460) {
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.94;
          p.vy *= 0.94;
        } else {
          // Gentle magnetic drift back toward origin
          p.x += (originX - p.x) * 0.06;
          p.y += (originY - p.y) * 0.06;
        }
        p.life = Math.max(0, 1 - elapsed / (surge ? 1800 : 1150));
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (elapsed < (surge ? 1900 : 1180)) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);

    return () => window.cancelAnimationFrame(rafId);
  }, [originX, originY, surge]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[68]"
    />
  );
}

/**
 * Hidden rare cosmic rift Easter egg that occasionally shimmers in deep space.
 * Clicking it triggers a secret alternate-universe energy convergence!
 */
function HiddenCosmicRift() {
  const { triggerSecretConvergence } = usePowers();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const showTimer = window.setTimeout(() => setVisible(true), 18000);
    return () => window.clearTimeout(showTimer);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={() => {
        setVisible(false);
        triggerSecretConvergence("RARE COSMIC RIFT DISCOVERED · REALITY SHIFTED");
      }}
      title="Anomalous dimensional rift detected..."
      aria-label="Interact with hidden cosmic rift"
      className="fixed left-[252px] top-[72px] z-[64] flex h-8 w-8 items-center justify-center rounded-full opacity-55 transition hover:scale-125 hover:opacity-100 focus:outline-none"
    >
      <span
        className="nsx-spin-fast absolute inset-0 rounded-full"
        style={{
          background:
            "conic-gradient(from 0deg, #D34BFF, transparent 35%, #39E6FF, transparent 75%)",
        }}
      />
      <span className="relative h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_12px_#39E6FF]" />
    </button>
  );
}

export function QuantumPowerEffects() {
  const router = useRouter();
  const { animationsEnabled } = useCinematic();
  const [mounted, setMounted] = useState(false);
  const {
    blastEvent,
    timeFrozen,
    xrayActive,
    rewindActive,
    portalJumpOpen,
    setPortalJumpOpen,
    easterEggMessage,
  } = usePowers();

  useEffect(() => {
    const t = window.setTimeout(() => setMounted(true), 0);
    return () => window.clearTimeout(t);
  }, []);

  if (!animationsEnabled) return null;

  return (
    <>
      {/* 1. ENERGY BLAST SHOCKWAVE & PARTICLE BURST */}
      <AnimatePresence>
        {blastEvent && (
          <div key={blastEvent.id} className="pointer-events-none fixed inset-0 z-[67]">
            <motion.div
              initial={{ scale: 0.1, opacity: 0.95 }}
              animate={{ scale: blastEvent.surge ? 22 : 16, opacity: 0 }}
              transition={{
                duration: blastEvent.surge ? 1.15 : 0.85,
                ease: [0.16, 1, 0.3, 1],
              }}
              className="fixed h-28 w-28 rounded-full border-2 border-[#39E6FF]"
              style={{
                left: `${blastEvent.x}px`,
                top: `${blastEvent.y}px`,
                marginLeft: "-56px",
                marginTop: "-56px",
                boxShadow: blastEvent.surge
                  ? "0 0 80px rgba(211,75,255,0.85), inset 0 0 40px rgba(57,230,255,0.65)"
                  : "0 0 60px rgba(117,69,255,0.72)",
              }}
            />
            <BlastParticleBurst
              originX={blastEvent.x}
              originY={blastEvent.y}
              surge={blastEvent.surge}
            />
          </div>
        )}
      </AnimatePresence>

      {/* 2. TIME FREEZE CRYSTALLINE STASIS OVERLAY */}
      {timeFrozen && (
        <div
          data-testid="nsx-time-freeze-overlay"
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[62]"
          style={{
            boxShadow:
              "inset 0 0 110px rgba(57, 230, 255, 0.36), inset 0 0 24px rgba(186, 230, 253, 0.28)",
          }}
        >
          <div className="absolute bottom-[56px] left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#39E6FF]/75 bg-[#091224]/90 px-3.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#39E6FF] shadow-[0_0_24px_rgba(57,230,255,0.38)] backdrop-blur-md">
            <Snowflake className="h-3.5 w-3.5" />
            <span>Chronal Stasis · Time Frozen</span>
          </div>
        </div>
      )}

      {/* 3. X-RAY VISION SCANNING OVERLAY */}
      {xrayActive && (
        <div
          data-testid="nsx-xray-overlay"
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[62] overflow-hidden"
        >
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(57,230,255,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(57,230,255,0.18) 1px, transparent 1px)",
              backgroundSize: "34px 34px",
            }}
          />
          <div className="nsx-panel-scanbar" />
          <div className="absolute bottom-[56px] left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#FF365F]/75 bg-[#1a0814]/90 px-3.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#FF9BB0] shadow-[0_0_24px_rgba(255,54,95,0.38)] backdrop-blur-md">
            <Scan className="h-3.5 w-3.5 text-[#39E6FF]" />
            <span>X-Ray Threat Vision · Visual Scan Layer (Demo Data)</span>
          </div>
        </div>
      )}

      {/* 4. REALITY REWIND CHRONAL EFFECT */}
      <AnimatePresence>
        {rewindActive && (
          <motion.div
            data-testid="nsx-rewind-overlay"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none fixed inset-0 z-[66] flex items-center justify-center bg-[#09051a]/45 backdrop-blur-[1px]"
          >
            <motion.div
              initial={{ rotate: 0, scale: 0.85 }}
              animate={{ rotate: -540, scale: 1.05 }}
              transition={{ duration: 1.75, ease: "easeInOut" }}
              className="flex h-44 w-44 items-center justify-center rounded-full border-2 border-dashed border-[#D34BFF]/85 shadow-[0_0_60px_rgba(211,75,255,0.5)]"
            >
              <RotateCcw className="h-14 w-14 text-[#39E6FF]" />
            </motion.div>
            <span className="absolute bottom-[56px] rounded-full border border-[#D34BFF]/70 bg-[#140826]/90 px-4 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-[#E6B8FF] backdrop-blur-md">
              Rewinding Simulated Timeline...
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5. FULL-SCREEN PORTAL JUMP GATEWAY SELECTOR */}
      {mounted &&
        createPortal(
          <AnimatePresence>
            {portalJumpOpen && (
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="Dimensional Portal Jump Gateway"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[105] flex flex-col items-center justify-center p-6 backdrop-blur-xl"
                style={{ backgroundColor: "rgba(5, 5, 17, 0.92)" }}
                onClick={() => setPortalJumpOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => setPortalJumpOpen(false)}
                  aria-label="Close Portal Jump"
                  className="fixed right-6 top-6 rounded-md border border-[#252A4A] bg-[#101329] p-2 text-[#9295B5] hover:border-[#39E6FF] hover:text-[#39E6FF]"
                >
                  <X className="h-5 w-5" />
                </button>

                <div className="mb-8 text-center" onClick={(e) => e.stopPropagation()}>
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.3em] text-[#39E6FF]">
                    Multiverse Gateway Array
                  </p>
                  <h2 className="mt-1 font-display text-2xl text-[#F3F2FF] sm:text-3xl">
                    Select Destination Dimension
                  </h2>
                </div>

                <div
                  className="grid w-full max-w-4xl grid-cols-2 gap-6 sm:grid-cols-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  {JUMP_DIMENSIONS.map((dim) => (
                    <button
                      key={dim.href}
                      type="button"
                      onClick={() => {
                        setPortalJumpOpen(false);
                        router.push(dim.href);
                      }}
                      className="group flex flex-col items-center gap-3 rounded-xl border border-[#252A4A]/80 bg-[#0e1126]/80 p-5 transition hover:-translate-y-1.5 hover:border-[#39E6FF]/75 hover:bg-[#161b3d]/90"
                    >
                      <div
                        className="relative flex h-24 w-24 items-center justify-center rounded-full transition-transform duration-300 group-hover:scale-110"
                        style={{
                          border: `2px solid ${dim.ring}`,
                          boxShadow: `0 0 32px ${dim.ring}77, inset 0 0 24px ${dim.core}66`,
                        }}
                      >
                        <span
                          className="nsx-spin-med absolute inset-0 rounded-full"
                          style={{
                            background: `conic-gradient(from 0deg, ${dim.core}cc, transparent 36%, ${dim.ring}cc, transparent 78%)`,
                          }}
                        />
                        <span className="relative h-5 w-5 rounded-full bg-white shadow-[0_0_20px_#FFFFFF]" />
                      </div>
                      <div className="text-center">
                        <p className="font-mono text-[9px] tracking-[0.2em] text-[#9295B5]">
                          {dim.dim}
                        </p>
                        <p className="mt-0.5 font-heading text-xs font-semibold uppercase tracking-[0.12em] text-[#F3F2FF]">
                          {dim.title}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

      {/* 6. SECRET EASTER EGG TOAST */}
      <AnimatePresence>
        {easterEggMessage && (
          <motion.div
            initial={{ y: 20, opacity: 0, scale: 0.92 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 16, opacity: 0 }}
            className="pointer-events-none fixed bottom-[92px] left-1/2 z-[115] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#D34BFF]/80 bg-[#1a0b33]/95 px-5 py-2 font-mono text-[10.5px] font-bold uppercase tracking-[0.2em] text-[#F3F2FF] shadow-[0_0_40px_rgba(211,75,255,0.6)] backdrop-blur-md"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#39E6FF]" />
            <span>{easterEggMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <HiddenCosmicRift />
    </>
  );
}
