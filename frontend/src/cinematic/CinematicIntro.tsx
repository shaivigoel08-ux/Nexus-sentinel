"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { FastForward } from "lucide-react";
import { useCinematic } from "./CinematicContext";

type SceneId = 1 | 2 | 3 | 4 | 5;

const TOTAL_DURATION_MS = 7450;

// Clean transparent-background cutout generated from uploaded `frontend/public/ironman 1.png`
// using Apple Vision neural foreground segmentation (396 x 528, original file untouched).
const IRONMAN_CUTOUT_SRC = "/ironman-cutout.png";

// Exact measured pixel centroids inside /ironman-cutout.png (396 x 528)
const REF_COORDS = {
  palm: { x: "19.03%", y: "30.89%" },
  reactor: { x: "62.65%", y: "47.43%" },
  leftEye: { x: "45.51%", y: "19.06%" },
  rightEye: { x: "59.31%", y: "18.48%" },
};

const SCENE_LABELS: Record<SceneId, string> = {
  1: "",
  2: "ARMOR ONLINE",
  3: "REPULSOR CHARGING",
  4: "",
  5: "",
};

function CosmicParticles({
  intensity,
  pullTo,
}: {
  intensity: number;
  pullTo: { x: number; y: number } | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ intensity, pullTo });

  useEffect(() => {
    stateRef.current.intensity = intensity;
    stateRef.current.pullTo = pullTo;
  }, [intensity, pullTo]);

  useEffect(() => {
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

    const particles = Array.from({ length: 92 }, (_, i) => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      vx: (Math.random() - 0.5) * 0.35,
      vy: -0.15 - Math.random() * 0.5,
      r: 0.7 + Math.random() * 2.0,
      alpha: 0.2 + Math.random() * 0.65,
      tone: i % 3, // 0 = cyan-white, 1 = electric blue, 2 = violet-magenta
    }));

    let rafId = 0;
    const tick = () => {
      rafId = window.requestAnimationFrame(tick);
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);

      const { intensity: amp, pullTo: target } = stateRef.current;
      if (amp <= 0.01) return;

      for (const p of particles) {
        if (target) {
          const dx = target.x - p.x;
          const dy = target.y - p.y;
          const dist = Math.hypot(dx, dy) + 1;
          p.vx += (dx / dist) * 0.16;
          p.vy += (dy / dist) * 0.16;
          p.vx *= 0.94;
          p.vy *= 0.94;
        }
        p.x += p.vx;
        p.y += p.vy;

        if (p.y < -10) p.y = height + 10;
        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        const a = p.alpha * amp;
        ctx.fillStyle =
          p.tone === 0
            ? `rgba(224, 247, 255, ${a})`
            : p.tone === 1
              ? `rgba(57, 230, 255, ${a * 0.85})`
              : `rgba(117, 69, 255, ${a * 0.75})`;
        ctx.fill();
      }
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}

function IntroSequence({
  onSkip,
  onComplete,
}: {
  onSkip: () => void;
  onComplete: () => void;
}) {
  const [scene, setScene] = useState<SceneId>(1);
  const palmAnchorRef = useRef<HTMLDivElement | null>(null);
  const [palmCenter, setPalmCenter] = useState({ x: 0, y: 0, ready: false });

  const measurePalm = () => {
    const el = palmAnchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    setPalmCenter({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      ready: true,
    });
  };

  useEffect(() => {
    const timers: number[] = [
      window.setTimeout(() => setScene(2), 950), // Scene 2: Iron Man emerges from pure black
      window.setTimeout(() => {
        measurePalm();
        setScene(3); // Scene 3: Arm surges forward, repulsor charges intensely
      }, 2850),
      window.setTimeout(() => {
        measurePalm();
        setScene(4); // Scene 4: Blinding white-blue burst expands from exact palm center
      }, 4650),
      window.setTimeout(() => setScene(5), 6000), // Scene 5: Hold whiteout, fade away to reveal site
      window.setTimeout(() => onComplete(), TOTAL_DURATION_MS),
    ];

    const syncPalm = window.setInterval(measurePalm, 60);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSkip();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", measurePalm);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.clearInterval(syncPalm);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", measurePalm);
    };
  }, [onComplete, onSkip]);

  const burstX = palmCenter.ready ? `${palmCenter.x}px` : "38%";
  const burstY = palmCenter.ready ? `${palmCenter.y}px` : "34%";

  const isBlack = scene === 1;
  const armorVisible = scene >= 2;
  const charging = scene >= 3;
  const whiteout = scene >= 4;
  const revealingWebsite = scene === 5;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Nexus Sentinel cinematic opening sequence"
      initial={{ opacity: 1 }}
      animate={{ opacity: revealingWebsite ? 0 : 1 }}
      transition={
        revealingWebsite
          ? { delay: 0.38, duration: 1.07, ease: [0.22, 1, 0.36, 1] }
          : { duration: 0.01 }
      }
      className="fixed inset-0 z-[120] h-[100dvh] w-[100vw] overflow-hidden bg-black text-[#F3F2FF]"
    >
      {/* Pure black base stage */}
      <div className="pointer-events-none absolute inset-0 bg-black" />

      {/* Subtle volumetric cosmic rim-backlight (NO leftover sky/reference background!) */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{
          opacity: whiteout ? 0 : charging ? 0.85 : armorVisible ? 0.55 : 0,
          scale: charging ? 1.15 : 1,
        }}
        transition={{ duration: 1.6, ease: "easeOut" }}
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 46% 62% at 50% 48%, rgba(57,230,255,0.2) 0%, rgba(117,69,255,0.16) 36%, rgba(0,0,0,0) 72%)",
        }}
      />

      {/* Atmospheric drifting cosmic particles (pull inward to palm in Scene 3) */}
      <CosmicParticles
        intensity={isBlack ? 0.5 : whiteout ? 0.12 : 0.95}
        pullTo={
          scene === 3 && palmCenter.ready
            ? { x: palmCenter.x, y: palmCenter.y }
            : null
        }
      />

      {/* SCENES 2 & 3: Dominant full-viewport transparent-background Iron Man cutout */}
      <div className="pointer-events-none fixed inset-0 flex items-end justify-center overflow-hidden">
        <motion.div
          initial={{
            opacity: 0,
            y: 36,
            scale: 0.94,
            filter: "brightness(0.14) contrast(1.18) drop-shadow(0 0 0 rgba(57,230,255,0))",
          }}
          animate={{
            opacity: armorVisible ? 1 : 0,
            y: scene === 4 ? 12 : charging ? 4 : 0,
            scale: scene === 4 ? 1.72 : charging ? 1.24 : 1.0,
            filter:
              scene === 4
                ? "brightness(1.9) contrast(1.1) drop-shadow(0 0 70px rgba(186,230,253,0.95))"
                : charging
                  ? "brightness(1.14) contrast(1.1) drop-shadow(0 0 36px rgba(57,230,255,0.34))"
                  : armorVisible
                    ? "brightness(1.02) contrast(1.08) drop-shadow(0 0 22px rgba(57,230,255,0.16))"
                    : "brightness(0.14) contrast(1.18) drop-shadow(0 0 0 rgba(57,230,255,0))",
          }}
          transition={{
            duration: scene === 4 ? 1.15 : charging ? 1.65 : 1.6,
            ease: [0.22, 1, 0.36, 1],
          }}
          style={{
            transformOrigin: `${REF_COORDS.palm.x} ${REF_COORDS.palm.y}`,
            height: "min(98dvh, 148vw)",
            aspectRatio: "396 / 528",
          }}
          className="relative max-w-[112vw] select-none"
        >
          {/* Isolated transparent cutout — crisp silhouette, strictly un-stretched */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={IRONMAN_CUTOUT_SRC}
            alt="Iron Man armored guardian with raised glowing palm repulsor"
            className="h-full w-full object-contain object-bottom"
            draggable={false}
          />

          {/* Metallic armor light sheen sweep during Scene 2 reveal (clipped to armor alpha) */}
          {scene === 2 && (
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{
                maskImage: `url(${IRONMAN_CUTOUT_SRC})`,
                WebkitMaskImage: `url(${IRONMAN_CUTOUT_SRC})`,
                maskSize: "contain",
                WebkitMaskSize: "contain",
                maskRepeat: "no-repeat",
                WebkitMaskRepeat: "no-repeat",
                maskPosition: "bottom center",
                WebkitMaskPosition: "bottom center",
              }}
            >
              <div
                className="nsx-im-sheen h-full w-1/3"
                style={{
                  background:
                    "linear-gradient(90deg, transparent, rgba(255,255,255,0.24), rgba(57,230,255,0.2), transparent)",
                }}
              />
            </div>
          )}

          {/* Subtle dynamic eye illumination overlays pinned to exact measured coords */}
          {[REF_COORDS.leftEye, REF_COORDS.rightEye].map((eye, idx) => (
            <motion.div
              key={idx}
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: armorVisible ? (charging ? 0.96 : 0.68) : 0 }}
              transition={{ delay: 0.35, duration: 0.7 }}
              className="pointer-events-none absolute h-[4.5%] w-[12%] -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                left: eye.x,
                top: eye.y,
                background:
                  "radial-gradient(circle, rgba(255,255,255,0.98) 0%, rgba(186,230,253,0.72) 45%, transparent 100%)",
                filter: "blur(3px)",
                mixBlendMode: "screen",
              }}
            />
          ))}

          {/* Dynamic circular chest arc reactor pulse pinned to exact measured coords */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.72 }}
            animate={{
              opacity: armorVisible ? (charging ? 1 : 0.76) : 0,
              scale: charging ? 1.32 : 1,
            }}
            transition={{ delay: 0.4, duration: 0.9, ease: "easeOut" }}
            className="pointer-events-none absolute h-[21%] w-[28%] rounded-full"
            style={{
              left: REF_COORDS.reactor.x,
              top: REF_COORDS.reactor.y,
              marginLeft: "-14%",
              marginTop: "-10.5%",
              background:
                "radial-gradient(circle, rgba(255,255,255,0.96) 0%, rgba(125,211,252,0.76) 42%, rgba(57,230,255,0.24) 68%, transparent 100%)",
              filter: "blur(8px)",
              mixBlendMode: "screen",
            }}
          />

          {/* EXACT PALM REPULSOR ANCHOR (measured live in viewport pixels for whiteout!) */}
          <div
            ref={palmAnchorRef}
            aria-hidden="true"
            className="pointer-events-none absolute h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              left: REF_COORDS.palm.x,
              top: REF_COORDS.palm.y,
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{
                opacity: charging ? 1 : armorVisible ? 0.6 : 0,
                scale: scene === 4 ? 4.4 : charging ? 2.8 : 1.1,
              }}
              transition={{ duration: scene === 4 ? 0.65 : 1.1, ease: "easeOut" }}
              className="h-full w-full rounded-full"
              style={{
                background:
                  "radial-gradient(circle, #FFFFFF 0%, #E0F7FF 34%, #39E6FF 66%, transparent 100%)",
                filter: "blur(5px)",
                mixBlendMode: "screen",
              }}
            />
          </div>
        </motion.div>
      </div>

      {/* Minimal status caption */}
      {SCENE_LABELS[scene] && (
        <motion.div
          key={scene}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 0.92, y: 0 }}
          className="pointer-events-none fixed inset-x-0 bottom-20 mx-auto w-fit whitespace-nowrap rounded-full border border-[#39E6FF]/35 bg-black/55 px-4 py-1 font-mono text-[11px] font-semibold tracking-[0.34em] text-[#39E6FF] backdrop-blur-sm sm:bottom-9"
        >
          {SCENE_LABELS[scene]}
        </motion.div>
      )}

      {/* SCENES 3 & 4: Anamorphic Lens Flare & Volumetric Rays locked to EXACT palm center */}
      {(scene === 3 || scene === 4) && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden"
        >
          <motion.div
            initial={{ opacity: 0, scaleX: 0.2 }}
            animate={{
              opacity: scene === 4 ? 1 : 0.88,
              scaleX: scene === 4 ? 3.5 : 1.25,
              scaleY: scene === 4 ? 3.8 : 1.15,
            }}
            transition={{ duration: scene === 4 ? 0.65 : 0.95, ease: "easeOut" }}
            className="nsx-im-flare absolute h-7 w-[82vw] rounded-full"
            style={{
              left: burstX,
              top: burstY,
              marginLeft: "-41vw",
              marginTop: "-14px",
              background:
                "linear-gradient(90deg, transparent 0%, rgba(57,230,255,0.65) 24%, rgba(255,255,255,1) 50%, rgba(117,69,255,0.58) 76%, transparent 100%)",
              filter: "blur(6px)",
            }}
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.3 }}
            animate={{
              opacity: scene === 4 ? 0.98 : 0.45,
              scale: scene === 4 ? 5.6 : 1.5,
            }}
            transition={{ duration: scene === 4 ? 0.85 : 1.1, ease: "easeOut" }}
            className="nsx-im-rays absolute h-[380px] w-[380px] rounded-full"
            style={{
              left: burstX,
              top: burstY,
              marginLeft: "-190px",
              marginTop: "-190px",
              background:
                "repeating-conic-gradient(from 0deg, rgba(255,255,255,0.75) 0deg 6deg, rgba(125,211,252,0.24) 6deg 14deg, transparent 14deg 28deg)",
              filter: "blur(4px)",
            }}
          />
        </div>
      )}

      {/* SCENE 4: Expanding white-blue energy sphere originating from EXACT palm center */}
      <motion.div
        aria-hidden="true"
        initial={{ scale: 0, opacity: 0 }}
        animate={
          whiteout
            ? { scale: 36, opacity: 1 }
            : scene === 3
              ? { scale: 0.95, opacity: 0.62 }
              : { scale: 0, opacity: 0 }
        }
        transition={
          whiteout
            ? { duration: 1.05, ease: [0.22, 1, 0.36, 1] }
            : { duration: 1.2, ease: "easeOut" }
        }
        className="pointer-events-none fixed h-36 w-36 rounded-full"
        style={{
          left: burstX,
          top: burstY,
          marginLeft: "-72px",
          marginTop: "-72px",
          background:
            "radial-gradient(circle, #FFFFFF 0%, #FFFFFF 36%, #BAE6FD 62%, rgba(57, 230, 255, 0.42) 80%, transparent 100%)",
        }}
      />

      {/* SCENE 4→5: Pure full-viewport white flash */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: scene === 4 || scene === 5 ? 1 : 0 }}
        transition={
          scene === 4
            ? { delay: 0.62, duration: 0.55, ease: "easeIn" }
            : { duration: 0.05 }
        }
        className="pointer-events-none fixed inset-0 bg-white"
      />

      {/* ALWAYS-ACCESSIBLE SKIP INTRO BUTTON */}
      <button
        type="button"
        onClick={onSkip}
        className={`fixed bottom-6 right-6 z-[130] inline-flex items-center gap-2 rounded-md border px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] backdrop-blur-md transition focus:outline-none focus:ring-2 ${
          whiteout
            ? "border-slate-900/40 bg-white/85 text-slate-900 hover:bg-slate-900 hover:text-white focus:ring-slate-900/40"
            : "border-white/30 bg-black/65 text-white hover:border-[#39E6FF] hover:text-[#39E6FF] focus:ring-[#39E6FF]/50"
        }`}
      >
        <FastForward className="h-3.5 w-3.5" />
        <span>Skip Intro</span>
      </button>
    </motion.div>
  );
}

export function CinematicIntro() {
  const { introVisible, introRunId, skipIntro, completeIntro } = useCinematic();

  if (!introVisible) return null;

  return (
    <IntroSequence
      key={introRunId}
      onSkip={skipIntro}
      onComplete={completeIntro}
    />
  );
}
