"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Fingerprint, ShieldCheck, Volume2, VolumeX } from "lucide-react";
import { SpeechOutputService } from "@/air-command/voice/SpeechOutputService";
import { useCinematic } from "./CinematicContext";
import { GodEyeAudioEngine } from "./godEyeAudio";

const STAGES = [
  "INITIALIZING OPERATOR IDENTIFICATION",
  "VERIFYING SECURITY CLEARANCE",
  "ESTABLISHING SECURE CONNECTION",
  "SYNCHRONIZING COMMAND SYSTEMS",
  "ACCESS AUTHORIZATION COMPLETE",
] as const;

const VOICE_SEQUENCE =
  "Operator authentication successful. All systems operational. Welcome to Nexus Sentinel.";

/**
 * PROJECT GOD EYE — ACT 04: COMMAND AUTHORIZATION
 * Simulated visual authorization sequence continuing seamlessly from ACT 03.
 * Does NOT replace real analyst authentication (X-Analyst-Token) or the dashboard.
 */
export function GodEyeActFour() {
  const { animationsEnabled, completeIntro, skipIntro } = useCinematic();
  const [visible, setVisible] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [verified, setVerified] = useState(false);
  const [zoomingOut, setZoomingOut] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const audioRef = useRef<GodEyeAudioEngine | null>(null);
  const ttsRef = useRef<SpeechOutputService | null>(null);
  const spokenRef = useRef(false);

  const cleanup = useCallback(() => {
    audioRef.current?.dispose();
    audioRef.current = null;
    ttsRef.current?.stop();
  }, []);

  const enterCommandCenter = useCallback(() => {
    if (zoomingOut) return;
    setZoomingOut(true);
    audioRef.current?.triggerFlashImpact();
    window.setTimeout(() => {
      cleanup();
      setVisible(false);
      setZoomingOut(false);
      completeIntro();
    }, 820);
  }, [cleanup, completeIntro, zoomingOut]);

  const handleSkip = useCallback(() => {
    cleanup();
    setVisible(false);
    setZoomingOut(false);
    skipIntro();
  }, [cleanup, skipIntro]);

  // Listen for ACT 03 completion or manual launch
  useEffect(() => {
    if (!animationsEnabled) return;
    const launch = () => setVisible(true);
    window.addEventListener("god-eye:act-03-complete", launch);
    window.addEventListener("god-eye:play-act-04", launch);
    return () => {
      window.removeEventListener("god-eye:act-03-complete", launch);
      window.removeEventListener("god-eye:play-act-04", launch);
    };
  }, [animationsEnabled]);

  // Sequential verification stages + audio/voice
  useEffect(() => {
    if (!visible || !animationsEnabled) return;

    spokenRef.current = false;
    if (soundEnabled) {
      audioRef.current = new GodEyeAudioEngine();
      audioRef.current.start(0.24);
    }

    const timers: number[] = [];
    // Reset smoothly on microtask/timer to satisfy strict effect lint rules
    timers.push(
      window.setTimeout(() => {
        setStageIdx(0);
        setVerified(false);
        setZoomingOut(false);
      }, 0),
    );

    STAGES.forEach((_, idx) => {
      timers.push(
        window.setTimeout(() => {
          setStageIdx(idx);
          audioRef.current?.triggerLock(380 + idx * 75);
          if (idx === STAGES.length - 1) {
            setVerified(true);
            if (soundEnabled && !spokenRef.current) {
              spokenRef.current = true;
              ttsRef.current = new SpeechOutputService();
              ttsRef.current.setMuted(false);
              void ttsRef.current.speak(VOICE_SEQUENCE);
            }
          }
        }, 1050 * (idx + 1)),
      );
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleSkip();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      for (const id of timers) window.clearTimeout(id);
      window.removeEventListener("keydown", onKey);
      cleanup();
    };
  }, [animationsEnabled, cleanup, handleSkip, soundEnabled, visible]);

  if (!visible || !animationsEnabled) return null;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Project God Eye — Act 04: Command Authorization"
      initial={{ opacity: 0 }}
      animate={
        zoomingOut
          ? { opacity: 0, scale: 1.18, filter: "blur(10px)" }
          : { opacity: 1, scale: 1, filter: "blur(0px)" }
      }
      transition={{ duration: zoomingOut ? 0.78 : 0.45, ease: "easeInOut" }}
      className="fixed inset-0 z-[135] flex flex-col items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,#06192c_0%,#020812_62%,#010308_100%)] text-sky-100 select-none"
    >
      {/* Subtle architectural grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(56,189,248,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.4) 1px, transparent 1px)",
          backgroundSize: "52px 52px",
        }}
      />

      {/* Top HUD */}
      <div className="fixed inset-x-0 top-0 z-10 flex items-center justify-between px-6 py-4 font-mono text-[10px] tracking-[0.22em] text-cyan-300/90">
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
          <span>PROJECT GOD EYE // ACT 04 · COMMAND AUTHORIZATION</span>
          <span className="hidden border border-cyan-500/30 bg-black/40 px-1.5 py-0.5 text-[8px] text-sky-300/75 sm:inline">
            SIMULATED VISUAL CHECK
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
            onClick={handleSkip}
            className="border border-slate-500/40 bg-black/50 px-3 py-1 text-[9px] text-slate-200 hover:border-cyan-400 hover:text-cyan-200"
          >
            SKIP INTRO
          </button>
        </div>
      </div>

      {/* Elevated Official NEXUS SENTINEL Logo */}
      <motion.div
        initial={{ y: 40, opacity: 0.4 }}
        animate={{ y: -8, opacity: 1 }}
        transition={{ duration: 0.8, ease: "easeOut" }}
        className="mb-6 flex flex-col items-center"
      >
        <svg viewBox="0 0 64 64" className="h-14 w-14 drop-shadow-[0_0_18px_rgba(56,189,248,0.65)]">
          <path
            d="M32 8 L52 16 V31 C52 44 43 53 32 57 C21 53 12 44 12 31 V16 Z"
            fill="rgba(2,18,34,0.6)"
            stroke="#39E6FF"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <path
            d="M22 32 L29 39 L43 25"
            fill="none"
            stroke="#39E6FF"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="mt-2 bg-gradient-to-b from-white via-sky-200 to-cyan-400 bg-clip-text text-lg font-bold tracking-[0.32em] text-transparent">
          NEXUS SENTINEL
        </span>
      </motion.div>

      {/* Glass Holographic Biometric Scanner Card */}
      <div className="relative w-full max-w-md overflow-hidden border border-cyan-400/35 bg-[#030d1b]/70 p-6 backdrop-blur-xl shadow-[0_0_48px_rgba(14,165,233,0.18)]">
        {/* Vertical Cyan Scanning Beam */}
        {!verified && (
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: "220%" }}
            transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
            className="pointer-events-none absolute inset-y-0 w-16 bg-gradient-to-r from-transparent via-cyan-400/25 to-transparent"
          />
        )}

        {/* Biometric Ring */}
        <div className="flex flex-col items-center">
          <div
            className={`relative flex h-24 w-24 items-center justify-center rounded-full border-2 transition-colors duration-500 ${
              verified
                ? "border-cyan-300 shadow-[0_0_30px_rgba(56,189,248,0.55)]"
                : "border-cyan-500/50"
            }`}
          >
            {!verified && (
              <div className="absolute inset-[-8px] animate-spin rounded-full border border-dashed border-cyan-400/60" />
            )}
            {verified ? (
              <ShieldCheck className="h-10 w-10 text-cyan-200" />
            ) : (
              <Fingerprint className="h-10 w-10 animate-pulse text-cyan-300" />
            )}
          </div>
        </div>

        {/* Sequential Verification Stages */}
        <div className="mt-5 space-y-1.5 font-mono text-[10px] tracking-[0.14em]">
          {STAGES.map((label, i) => {
            const done = i < stageIdx || verified;
            const active = i === stageIdx && !verified;
            return (
              <div
                key={label}
                className={`flex items-center justify-between border px-2.5 py-1.5 transition-all ${
                  done
                    ? "border-cyan-400/40 bg-cyan-500/10 text-cyan-100"
                    : active
                      ? "border-sky-400/60 bg-sky-500/12 text-white"
                      : "border-slate-800 bg-black/25 text-slate-600"
                }`}
              >
                <span>{label}</span>
                {done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-cyan-300" />
                ) : active ? (
                  <span className="h-2 w-2 animate-ping rounded-full bg-cyan-300" />
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Final Verified Status Grid */}
        <AnimatePresence>
          {verified && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45 }}
              className="mt-5 space-y-3"
            >
              <div className="grid grid-cols-1 gap-1.5 border border-cyan-400/30 bg-[#020914]/80 p-3 font-mono text-[10px] tracking-[0.16em]">
                <div className="flex justify-between">
                  <span className="text-slate-400">OPERATOR STATUS:</span>
                  <span className="font-bold text-cyan-300">VERIFIED</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SYSTEM STATUS:</span>
                  <span className="font-bold text-cyan-300">OPERATIONAL</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">INTELLIGENCE CORE:</span>
                  <span className="font-bold text-cyan-300">ONLINE</span>
                </div>
              </div>

              {/* Glowing Animated Final CTA Button */}
              <motion.button
                type="button"
                onClick={enterCommandCenter}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="group relative w-full overflow-hidden border border-cyan-300 bg-cyan-500/15 py-3 font-mono text-xs font-bold tracking-[0.24em] text-white shadow-[0_0_24px_rgba(34,211,238,0.4)] transition hover:bg-cyan-500/25 hover:shadow-[0_0_38px_rgba(56,189,248,0.75)]"
              >
                <span className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-cyan-200/35 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
                INITIALIZE COMMAND CENTER
              </motion.button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
