"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Volume2, VolumeX } from "lucide-react";
import { SpeechOutputService } from "@/air-command/voice/SpeechOutputService";
import { useCinematic } from "./CinematicContext";
import { GodEyeAudioEngine } from "./godEyeAudio";
import { GodEyeEarthScene } from "./GodEyeEarthScene";

const ACT_TWO_DURATION_MS = 11_500;
const VOICE_LINE_1 = "Global intelligence network establishing connection.";
const VOICE_LINE_2 = "Satellite synchronization complete. Intelligence architecture operational.";

const HUD_LEFT = [
  { title: "GLOBAL INTELLIGENCE NETWORK", metric: "128 NODES", status: "LINKED", bar: 92 },
  { title: "SATELLITE SYNCHRONIZATION", metric: "4 ORBITALS", status: "LOCKED", bar: 100 },
  { title: "NETWORK CONNECTIVITY", metric: "99.4% UPLINK", status: "NOMINAL", bar: 99 },
];

const HUD_RIGHT = [
  { title: "THREAT MONITORING", metric: "3 MARKERS", status: "TRACKING", bar: 68, warn: true },
  { title: "SYSTEM DIAGNOSTICS", metric: "CORE 100%", status: "OPTIMAL", bar: 96 },
  { title: "DATA STREAM INTEGRITY", metric: "SHA-256 OK", status: "VERIFIED", bar: 98 },
];

/**
 * PROJECT GOD EYE — ACT 02: GLOBAL INTELLIGENCE
 * Continues seamlessly from ACT 01 via the `god-eye:act-01-complete` event
 * (or can be triggered directly via `god-eye:play-act-02`).
 * All HUD metrics are explicitly labelled SIMULATED TELEMETRY unless live.
 */
export function GodEyeActTwo() {
  const { animationsEnabled, skipIntro } = useCinematic();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [caption, setCaption] = useState<string>(VOICE_LINE_1);
  const [enteringActThree, setEnteringActThree] = useState(false);

  const progressRef = useRef(0);
  const audioRef = useRef<GodEyeAudioEngine | null>(null);
  const ttsRef = useRef<SpeechOutputService | null>(null);
  const spoken2Ref = useRef(false);

  const cleanup = useCallback(() => {
    audioRef.current?.dispose();
    audioRef.current = null;
    ttsRef.current?.stop();
  }, []);

  const finish = useCallback(
    (emitActThree: boolean) => {
      cleanup();
      setVisible(false);
      setEnteringActThree(false);
      if (emitActThree) {
        // Hand off seamlessly to ACT 03 (ACT 03 calls completeIntro() when finished)
        window.dispatchEvent(new CustomEvent("god-eye:act-02-complete"));
      } else {
        skipIntro();
      }
    },
    [cleanup, skipIntro],
  );

  // Subscribe to ACT 01 handoff or manual ACT 02 launch
  useEffect(() => {
    if (!animationsEnabled) return;
    const launch = () => setVisible(true);
    window.addEventListener("god-eye:act-01-complete", launch);
    window.addEventListener("god-eye:play-act-02", launch);
    return () => {
      window.removeEventListener("god-eye:act-01-complete", launch);
      window.removeEventListener("god-eye:play-act-02", launch);
    };
  }, [animationsEnabled]);

  // Run ACT 02 timeline while visible
  useEffect(() => {
    if (!visible || !animationsEnabled) return;

    progressRef.current = 0;
    spoken2Ref.current = false;

    if (soundEnabled) {
      audioRef.current = new GodEyeAudioEngine();
      audioRef.current.start(0.28);
      ttsRef.current = new SpeechOutputService();
      ttsRef.current.setMuted(false);
      void ttsRef.current.speak(VOICE_LINE_1);
    }

    const start = performance.now();
    let raf = 0;
    let init = false;
    let completed = false;

    const tick = (now: number) => {
      if (!init) {
        init = true;
        setCaption(VOICE_LINE_1);
        setEnteringActThree(false);
      }
      const p = Math.min(1, (now - start) / ACT_TWO_DURATION_MS);
      progressRef.current = p;
      setProgress(p);
      audioRef.current?.setIntensity(0.35 + p * 0.65);

      if (p >= 0.42 && !spoken2Ref.current) {
        spoken2Ref.current = true;
        setCaption(VOICE_LINE_2);
        audioRef.current?.triggerLock(540);
        if (soundEnabled) {
          ttsRef.current?.stop();
          void ttsRef.current?.speak(VOICE_LINE_2);
        }
      }

      if (p >= 0.8 && !completed) {
        completed = true;
        setEnteringActThree(true);
        audioRef.current?.triggerFlashImpact();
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
      aria-label="Project God Eye — Act 02: Global Intelligence"
      className="fixed inset-0 z-[125] overflow-hidden bg-[#000208] text-sky-100 select-none"
    >
      <GodEyeEarthScene progressRef={progressRef} />

      {/* Top HUD */}
      <div className="relative z-10 flex items-center justify-between px-6 py-4 font-mono text-[10px] tracking-[0.22em] text-cyan-300/90">
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
          <span>PROJECT GOD EYE // ACT 02 · GLOBAL INTELLIGENCE</span>
          <span className="border border-cyan-500/30 bg-black/50 px-1.5 py-0.5 text-[8px] text-sky-300/80">
            SIMULATED TELEMETRY
          </span>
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

      {/* Left Holographic HUD Panels */}
      <div className="pointer-events-none fixed left-6 top-1/2 z-10 hidden w-60 -translate-y-1/2 space-y-3 lg:block">
        {HUD_LEFT.map((panel, i) => (
          <motion.div
            key={panel.title}
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: progress > 0.08 + i * 0.07 ? 1 : 0, x: 0 }}
            transition={{ duration: 0.5 }}
            className="border border-cyan-400/30 bg-[#020b18]/65 p-3 backdrop-blur-md"
          >
            <p className="font-mono text-[8px] tracking-[0.18em] text-cyan-300/85">{panel.title}</p>
            <div className="mt-1.5 flex items-baseline justify-between font-mono">
              <span className="text-xs font-bold text-white">{panel.metric}</span>
              <span className="text-[8px] text-cyan-300">{panel.status}</span>
            </div>
            <div className="mt-2 h-[2px] w-full bg-cyan-950">
              <div className="h-full bg-cyan-400" style={{ width: `${panel.bar}%` }} />
            </div>
          </motion.div>
        ))}
      </div>

      {/* Right Holographic HUD Panels */}
      <div className="pointer-events-none fixed right-6 top-1/2 z-10 hidden w-60 -translate-y-1/2 space-y-3 lg:block">
        {HUD_RIGHT.map((panel, i) => (
          <motion.div
            key={panel.title}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: progress > 0.12 + i * 0.07 ? 1 : 0, x: 0 }}
            transition={{ duration: 0.5 }}
            className={`border bg-[#020b18]/65 p-3 backdrop-blur-md ${
              panel.warn ? "border-red-500/40" : "border-cyan-400/30"
            }`}
          >
            <p className={`font-mono text-[8px] tracking-[0.18em] ${panel.warn ? "text-red-300" : "text-cyan-300/85"}`}>
              {panel.title}
            </p>
            <div className="mt-1.5 flex items-baseline justify-between font-mono">
              <span className="text-xs font-bold text-white">{panel.metric}</span>
              <span className={`text-[8px] ${panel.warn ? "text-red-400" : "text-cyan-300"}`}>{panel.status}</span>
            </div>
            <div className="mt-2 h-[2px] w-full bg-slate-900">
              <div
                className={`h-full ${panel.warn ? "bg-red-500" : "bg-cyan-400"}`}
                style={{ width: `${panel.bar}%` }}
              />
            </div>
          </motion.div>
        ))}
      </div>

      {/* Bottom voice caption & convergence indicator */}
      <div className="pointer-events-none fixed inset-x-0 bottom-8 z-10 flex flex-col items-center px-6 text-center">
        <AnimatePresence mode="wait">
          <motion.p
            key={caption}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="max-w-xl font-mono text-xs tracking-[0.14em] text-cyan-200 drop-shadow-[0_0_12px_rgba(56,189,248,0.8)]"
          >
            “{caption}”
          </motion.p>
        </AnimatePresence>

        <div className="mt-3 h-[2px] w-72 overflow-hidden bg-cyan-950 sm:w-96">
          <div
            className="h-full bg-gradient-to-r from-cyan-400 via-sky-300 to-white"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
        <p className="mt-1.5 font-mono text-[9px] tracking-[0.2em] text-sky-400/80">
          {enteringActThree ? "PARTICLE CONVERGENCE · ENTERING ACT 03" : `GLOBAL SYNC ${Math.round(progress * 100)}%`}
        </p>
      </div>
    </div>
  );
}
