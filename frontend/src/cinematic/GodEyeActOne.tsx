"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Volume2, VolumeX } from "lucide-react";
import { SpeechOutputService } from "@/air-command/voice/SpeechOutputService";
import { useCinematic } from "./CinematicContext";
import { GodEyeAudioEngine } from "./godEyeAudio";
import { GodEyeReactorScene } from "./GodEyeReactorScene";

const SYSTEM_MESSAGES = [
  { at: 0.14, text: "INITIALIZING NEXUS CORE" },
  { at: 0.34, text: "POWER SYSTEM ONLINE" },
  { at: 0.54, text: "NEURAL NETWORK BOOTING" },
  { at: 0.72, text: "SECURITY PROTOCOL LOADING" },
] as const;

const VOICE_LINE = "Initializing Nexus intelligence architecture.";
const ACT_DURATION_MS = 9600;

/**
 * PROJECT GOD EYE — ACT 01: THE AWAKENING
 * Full-screen JARVIS-inspired WebGL activation sequence using Three.js,
 * procedural Web Audio bass/electrical/mechanical synthesis, and the
 * existing ElevenLabs voice proxy. Transitions into ACT 02 on completion.
 * Does NOT modify backend, database, or dashboard modules.
 */
export function GodEyeActOne() {
  const { animationsEnabled, introVisible, introRunId, skipIntro } = useCinematic();
  const progressRef = useRef(0);
  const audioRef = useRef<GodEyeAudioEngine | null>(null);
  const ttsRef = useRef<SpeechOutputService | null>(null);
  const voiceSpokenRef = useRef(false);
  const lockFiredRef = useRef<Set<number>>(new Set());

  const [progress, setProgress] = useState(0);
  const [messageIdx, setMessageIdx] = useState(-1);
  const [flashActive, setFlashActive] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [actTwoReady, setActTwoReady] = useState(false);

  const cleanupAudio = useCallback(() => {
    audioRef.current?.dispose();
    audioRef.current = null;
    ttsRef.current?.stop();
  }, []);

  const triggerVoiceAndAudio = useCallback(
    (force = false) => {
      if (!force && !soundEnabled) return;
      if (!audioRef.current) {
        audioRef.current = new GodEyeAudioEngine();
      }
      audioRef.current.start(0.36);
      if (!voiceSpokenRef.current) {
        voiceSpokenRef.current = true;
        if (!ttsRef.current) ttsRef.current = new SpeechOutputService();
        ttsRef.current.setMuted(false);
        void ttsRef.current.speak(VOICE_LINE);
      }
    },
    [soundEnabled],
  );

  const handleSkip = useCallback(() => {
    cleanupAudio();
    setFlashActive(false);
    skipIntro();
  }, [cleanupAudio, skipIntro]);

  useEffect(() => {
    if (!animationsEnabled || !introVisible) return;

    progressRef.current = 0;
    voiceSpokenRef.current = false;
    lockFiredRef.current.clear();

    // Attempt audio/voice startup (browsers allow if user interacted earlier)
    if (soundEnabled) {
      triggerVoiceAndAudio(false);
    }

    const start = performance.now();
    let raf = 0;
    let done = false;
    let initialized = false;

    const tick = (now: number) => {
      if (!initialized) {
        initialized = true;
        setFlashActive(false);
        setActTwoReady(false);
      }
      const p = Math.min(1, (now - start) / ACT_DURATION_MS);
      progressRef.current = p;
      setProgress(p);
      audioRef.current?.setIntensity(p);

      // Determine active animated system message & trigger lock SFX
      let idx = -1;
      for (let i = 0; i < SYSTEM_MESSAGES.length; i += 1) {
        if (p >= SYSTEM_MESSAGES[i].at) {
          idx = i;
          if (!lockFiredRef.current.has(i)) {
            lockFiredRef.current.add(i);
            audioRef.current?.triggerLock(360 + i * 110);
            if (i === 1 || i === 3) audioRef.current?.triggerSpark();
          }
        }
      }
      setMessageIdx(idx);

      // Maximum-power blue energy flash release near end
      if (p >= 0.88 && !done) {
        done = true;
        setFlashActive(true);
        audioRef.current?.triggerFlashImpact();
        window.dispatchEvent(new CustomEvent("god-eye:act-01-complete"));

        window.setTimeout(() => {
          setActTwoReady(true);
        }, 420);

        window.setTimeout(() => {
          cleanupAudio();
          // Hand off seamlessly to ACT 02 (ACT 02 calls completeIntro() when finished)
          skipIntro();
        }, 1150);
        return;
      }

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleSkip();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      cleanupAudio();
    };
  }, [animationsEnabled, cleanupAudio, handleSkip, introRunId, introVisible, skipIntro, soundEnabled, triggerVoiceAndAudio]);

  if (!animationsEnabled || !introVisible) return null;

  const activeMessage = messageIdx >= 0 ? SYSTEM_MESSAGES[messageIdx].text : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Project God Eye — Act 01: The Awakening"
      onClick={() => triggerVoiceAndAudio(false)}
      className="fixed inset-0 z-[120] overflow-hidden bg-black text-sky-100 select-none"
    >
      {/* Real Three.js WebGL Reactor */}
      <GodEyeReactorScene progressRef={progressRef} />

      {/* Subtle cinematic vignette & scanlines */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_38%,rgba(0,0,0,0.88)_100%)]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(56,189,248,0.45) 3px)",
        }}
      />

      {/* Top HUD bar */}
      <div className="relative z-10 flex items-center justify-between px-6 py-5 font-mono text-[10px] tracking-[0.26em] text-sky-300/80">
        <div className="flex items-center gap-3">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
          <span>PROJECT GOD EYE // ACT 01</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (!next) {
                cleanupAudio();
              } else {
                triggerVoiceAndAudio(true);
              }
            }}
            className="inline-flex items-center gap-1.5 border border-cyan-500/35 bg-black/50 px-2.5 py-1 text-[9px] text-cyan-200 backdrop-blur-sm transition hover:border-cyan-300"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {soundEnabled ? "AUDIO ON" : "MUTED"}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSkip();
            }}
            className="border border-slate-500/40 bg-black/50 px-3 py-1 text-[9px] text-slate-200 backdrop-blur-sm transition hover:border-cyan-400 hover:text-cyan-200"
          >
            SKIP INTRO
          </button>
        </div>
      </div>

      {/* Bottom animated system status & power gauge */}
      <div className="pointer-events-none fixed inset-x-0 bottom-10 z-10 flex flex-col items-center px-6 text-center">
        <div className="min-h-[28px]">
          <AnimatePresence mode="wait">
            {activeMessage && (
              <motion.p
                key={activeMessage}
                initial={{ opacity: 0, y: 8, letterSpacing: "0.42em" }}
                animate={{ opacity: 1, y: 0, letterSpacing: "0.28em" }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.4 }}
                className="font-mono text-xs font-semibold text-cyan-200 drop-shadow-[0_0_14px_rgba(56,189,248,0.85)] sm:text-sm"
              >
                {activeMessage}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        {/* Reactor power bar */}
        <div className="mt-4 h-[2px] w-72 overflow-hidden bg-cyan-950/80 sm:w-96">
          <div
            className="h-full bg-gradient-to-r from-blue-500 via-cyan-300 to-white shadow-[0_0_16px_rgba(56,189,248,0.9)] transition-[width] duration-75"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>

        <div className="mt-2 flex w-72 items-center justify-between font-mono text-[9px] tracking-[0.2em] text-sky-400/75 sm:w-96">
          <span>CORE POWER {Math.round(progress * 100)}%</span>
          <span>{actTwoReady ? "ENTERING ACT 02" : "THE AWAKENING"}</span>
        </div>
      </div>

      {/* Volumetric Blue Energy Flash into ACT 02 */}
      <AnimatePresence>
        {flashActive && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 1, 0.92, 0] }}
            transition={{ duration: 1.15, times: [0, 0.22, 0.52, 1], ease: "easeOut" }}
            className="pointer-events-none fixed inset-0 z-30 bg-[radial-gradient(circle_at_center,#ffffff_0%,#7dd3fc_28%,#0284c7_68%,#000814_100%)]"
          />
        )}
      </AnimatePresence>
    </div>
  );
}
