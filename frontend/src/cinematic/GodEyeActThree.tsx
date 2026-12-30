"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Fingerprint, Volume2, VolumeX } from "lucide-react";
import { SpeechOutputService } from "@/air-command/voice/SpeechOutputService";
import { DoomMaskEmblem } from "@/components/DoomMaskEmblem";
import { useCinematic } from "./CinematicContext";
import { GodEyeAudioEngine } from "./godEyeAudio";

const ACT_THREE_DURATION_MS = 10_500;
const VOICE_LINE_1 = "Nexus Sentinel intelligence architecture successfully initialized.";
const VOICE_LINE_2 = "Good evening, Operator. All intelligence networks are standing by.";

/** Samples points directly along the official NEXUS SENTINEL shield-check logo path (viewBox 0 0 64 64). */
function sampleOfficialLogoPoints(count: number): Array<{ x: number; y: number }> {
  const segs: Array<[number, number, number, number]> = [
    [32, 8, 52, 16],
    [52, 16, 52, 31],
    [52, 31, 47, 45],
    [47, 45, 32, 57],
    [32, 57, 17, 45],
    [17, 45, 12, 31],
    [12, 31, 12, 16],
    [12, 16, 32, 8],
    // Inner checkmark
    [22, 32, 29, 39],
    [29, 39, 43, 25],
  ];
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const s = segs[i % segs.length];
    const t = Math.random();
    const jitter = (Math.random() - 0.5) * 0.9;
    pts.push({
      x: s[0] + (s[2] - s[0]) * t + jitter - 32,
      y: s[1] + (s[3] - s[1]) * t + jitter - 32,
    });
  }
  return pts;
}

/**
 * PROJECT GOD EYE — ACT 03: THE REVELATION
 * Continues seamlessly from ACT 02 via `god-eye:act-02-complete`
 * (or can be triggered directly via `god-eye:play-act-03`).
 * Assembles 1,400 particles into the official NEXUS SENTINEL shield-check logo,
 * reveals metallic 3D typography, neural network lines, energy waves,
 * and hands off to a biometric scanning transition for ACT 04.
 */
export function GodEyeActThree() {
  const { animationsEnabled, skipIntro } = useCinematic();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [caption, setCaption] = useState<string>(VOICE_LINE_1);
  const [showBiometric, setShowBiometric] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(0);
  const audioRef = useRef<GodEyeAudioEngine | null>(null);
  const ttsRef = useRef<SpeechOutputService | null>(null);
  const spoken2Ref = useRef(false);
  const impactRef = useRef(false);

  const cleanup = useCallback(() => {
    audioRef.current?.dispose();
    audioRef.current = null;
    ttsRef.current?.stop();
  }, []);

  const finish = useCallback(
    (emitActFour: boolean) => {
      cleanup();
      setVisible(false);
      setShowBiometric(false);
      if (emitActFour) {
        // Hand off seamlessly to ACT 04 (ACT 04 calls completeIntro() on CTA click)
        window.dispatchEvent(new CustomEvent("god-eye:act-03-complete"));
      } else {
        skipIntro();
      }
    },
    [cleanup, skipIntro],
  );

  // Listen for ACT 02 handoff or manual launch
  useEffect(() => {
    if (!animationsEnabled) return;
    const launch = () => setVisible(true);
    window.addEventListener("god-eye:act-02-complete", launch);
    window.addEventListener("god-eye:play-act-03", launch);
    return () => {
      window.removeEventListener("god-eye:act-02-complete", launch);
      window.removeEventListener("god-eye:play-act-03", launch);
    };
  }, [animationsEnabled]);

  // Particle assembly + neural network + energy wave canvas
  useEffect(() => {
    if (!visible || !animationsEnabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const logoPts = sampleOfficialLogoPoints(1200);
    const particles = logoPts.map((target) => {
      const angle = Math.random() * Math.PI * 2;
      const dist = 20 + Math.random() * Math.max(window.innerWidth, window.innerHeight) * 0.45;
      return {
        tx: target.x,
        ty: target.y,
        sx: Math.cos(angle) * dist,
        sy: Math.sin(angle) * dist,
        size: 1.0 + Math.random() * 1.4,
      };
    });

    const netNodes = Array.from({ length: 34 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      vx: (Math.random() - 0.5) * 0.25,
      vy: (Math.random() - 0.5) * 0.25,
    }));

    let raf = 0;
    let t = 0;
    const draw = () => {
      t += 0.016;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const cx = w / 2;
      const cy = h * 0.36;
      const p = progressRef.current;

      ctx.clearRect(0, 0, w, h);

      // Subtle neural-network background constellation
      const netAlpha = Math.min(0.45, Math.max(0, (p - 0.15) * 0.9));
      if (netAlpha > 0.02) {
        for (const n of netNodes) {
          n.x = (n.x + n.vx + w) % w;
          n.y = (n.y + n.vy + h) % h;
        }
        ctx.strokeStyle = `rgba(56, 189, 248, ${netAlpha * 0.22})`;
        ctx.lineWidth = 0.8;
        for (let i = 0; i < netNodes.length; i += 1) {
          for (let j = i + 1; j < netNodes.length; j += 1) {
            const dx = netNodes[i].x - netNodes[j].x;
            const dy = netNodes[i].y - netNodes[j].y;
            if (dx * dx + dy * dy < 150 * 150) {
              ctx.beginPath();
              ctx.moveTo(netNodes[i].x, netNodes[i].y);
              ctx.lineTo(netNodes[j].x, netNodes[j].y);
              ctx.stroke();
            }
          }
        }
        ctx.fillStyle = `rgba(125, 211, 252, ${netAlpha * 0.65})`;
        for (const n of netNodes) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Expanding blue energy waves behind the official logo
      for (let k = 0; k < 3; k += 1) {
        const waveP = ((t * 0.38 + k * 0.33) % 1);
        const rad = 40 + waveP * 320;
        const alpha = (1 - waveP) * 0.26 * Math.min(1, p * 2.5);
        ctx.strokeStyle = `rgba(56, 189, 248, ${alpha})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Converging particles assembling into official NEXUS SENTINEL logo
      const assemble = Math.min(1, Math.max(0, p / 0.42));
      const eased = 1 - Math.pow(1 - assemble, 3);
      const scale = Math.min(w, h) * 0.0044;
      const clampedScale = Math.max(2.1, Math.min(3.1, scale));

      for (const pt of particles) {
        const x = cx + pt.sx * (1 - eased) + pt.tx * clampedScale * eased;
        const y = cy + pt.sy * (1 - eased) + pt.ty * clampedScale * eased;
        ctx.fillStyle = eased > 0.85 ? "rgba(186, 230, 253, 0.92)" : "rgba(56, 189, 248, 0.78)";
        ctx.beginPath();
        ctx.arc(x, y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // Energy glow behind assembled shield
      const glowAlpha = Math.min(0.65, eased * 0.65);
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 130);
      g.addColorStop(0, `rgba(125, 211, 252, ${glowAlpha * 0.5})`);
      g.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 130, 0, Math.PI * 2);
      ctx.fill();

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [animationsEnabled, visible]);

  // Timeline, audio, and voice narration
  useEffect(() => {
    if (!visible || !animationsEnabled) return;
    progressRef.current = 0;
    spoken2Ref.current = false;
    impactRef.current = false;

    if (soundEnabled) {
      audioRef.current = new GodEyeAudioEngine();
      audioRef.current.start(0.34);
      ttsRef.current = new SpeechOutputService();
      ttsRef.current.setMuted(false);
      void ttsRef.current.speak(VOICE_LINE_1);
    }

    const start = performance.now();
    let raf = 0;
    let init = false;
    const tick = (now: number) => {
      if (!init) {
        init = true;
        setCaption(VOICE_LINE_1);
        setShowBiometric(false);
      }
      const p = Math.min(1, (now - start) / ACT_THREE_DURATION_MS);
      progressRef.current = p;
      setProgress(p);
      audioRef.current?.setIntensity(0.4 + p * 0.6);

      if (p >= 0.34 && !impactRef.current) {
        impactRef.current = true;
        audioRef.current?.triggerFlashImpact();
      }
      if (p >= 0.52 && !spoken2Ref.current) {
        spoken2Ref.current = true;
        setCaption(VOICE_LINE_2);
        audioRef.current?.triggerLock(480);
        if (soundEnabled) {
          ttsRef.current?.stop();
          void ttsRef.current?.speak(VOICE_LINE_2);
        }
      }
      if (p >= 0.78) {
        setShowBiometric(true);
      }
      if (p >= 1) {
        finish(true);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      cleanup();
    };
  }, [animationsEnabled, cleanup, finish, soundEnabled, visible]);

  if (!visible || !animationsEnabled) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Project God Eye — Act 03: The Revelation"
      className="fixed inset-0 z-[130] overflow-hidden bg-[#01040b] text-sky-100 select-none"
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* Top HUD */}
      <div className="relative z-10 flex items-center justify-between px-6 py-4 font-mono text-[10px] tracking-[0.22em] text-cyan-300/90">
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
          <span>PROJECT GOD EYE // ACT 03 · THE REVELATION</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (!next) cleanup();
            }}
            className="inline-flex items-center gap-1.5 border border-cyan-500/35 bg-black/50 px-2.5 py-1 text-[9px] text-cyan-200 hover:border-cyan-300"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {soundEnabled ? "AUDIO ON" : "MUTED"}
          </button>
          <button
            type="button"
            onClick={() => finish(false)}
            className="border border-slate-500/40 bg-black/50 px-3 py-1 text-[9px] text-slate-200 hover:border-cyan-400 hover:text-cyan-200"
          >
            SKIP
          </button>
        </div>
      </div>

      {/* Metallic 3D Identity Reveal */}
      <div className="pointer-events-none fixed inset-x-0 top-[52%] z-10 flex flex-col items-center px-6 text-center">
        <motion.h1
          initial={{ opacity: 0, scale: 0.92, letterSpacing: "0.48em" }}
          animate={{
            opacity: progress > 0.28 ? 1 : 0,
            scale: progress > 0.28 ? 1 : 0.92,
            letterSpacing: "0.3em",
          }}
          transition={{ duration: 0.8, ease: "easeOut" }}
          className="bg-gradient-to-b from-white via-sky-200 to-cyan-500 bg-clip-text text-3xl font-black text-transparent drop-shadow-[0_0_28px_rgba(56,189,248,0.55)] sm:text-5xl"
        >
          NEXUS SENTINEL
        </motion.h1>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: progress > 0.42 ? 1 : 0, y: progress > 0.42 ? 0 : 10 }}
          transition={{ duration: 0.6 }}
          className="mt-3 flex items-center gap-2.5"
        >
          <DoomMaskEmblem className="h-6 w-6" />
          <span className="font-mono text-xs font-semibold tracking-[0.34em] text-cyan-300 sm:text-sm">
            DOOM INTELLIGENCE
          </span>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: progress > 0.54 ? 1 : 0, y: progress > 0.54 ? 0 : 8 }}
          transition={{ duration: 0.6 }}
          className="mt-5 font-mono text-[10px] tracking-[0.32em] text-slate-300/90 sm:text-xs"
        >
          <p>BEYOND MONITORING.</p>
          <p className="mt-0.5 text-cyan-200">TOWARDS PREVENTION.</p>
        </motion.div>

        {/* Biometric scanning transition preview for ACT 04 */}
        <AnimatePresence>
          {showBiometric && (
            <motion.div
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="mt-6 flex items-center gap-2.5 border border-cyan-400/45 bg-cyan-950/35 px-4 py-2 font-mono text-[10px] tracking-[0.22em] text-cyan-200 backdrop-blur-md"
            >
              <Fingerprint className="h-4 w-4 animate-pulse text-cyan-300" />
              <span>BIOMETRIC HANDSHAKE READY · ENTERING ACT 04</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom voice caption */}
      <div className="pointer-events-none fixed inset-x-0 bottom-7 z-10 flex flex-col items-center px-6 text-center">
        <AnimatePresence mode="wait">
          <motion.p
            key={caption}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="max-w-xl font-mono text-[11px] tracking-[0.14em] text-cyan-200/90"
          >
            “{caption}”
          </motion.p>
        </AnimatePresence>
        <div className="mt-3 h-[2px] w-72 overflow-hidden bg-cyan-950 sm:w-96">
          <div
            className="h-full bg-gradient-to-r from-cyan-400 via-sky-200 to-white"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
