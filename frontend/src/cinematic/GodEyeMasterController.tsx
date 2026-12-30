"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Volume2, VolumeX } from "lucide-react";
import dynamic from "next/dynamic";
import { SpeechOutputService } from "@/air-command/voice/SpeechOutputService";
import { DoomMaskEmblem } from "@/components/DoomMaskEmblem";
import { useCinematic } from "./CinematicContext";
import { GodEyeAudioEngine } from "./godEyeAudio";
import { OperatorAuthTerminal } from "./OperatorAuthTerminal";

export type GodEyeActId = "act1" | "act2" | "act3" | "act4";
export const GOD_EYE_ACT_ORDER: readonly GodEyeActId[] = ["act1", "act2", "act3", "act4"];

export function getNextAct(current: GodEyeActId): GodEyeActId | "done" {
  const idx = GOD_EYE_ACT_ORDER.indexOf(current);
  if (idx < 0 || idx === GOD_EYE_ACT_ORDER.length - 1) return "done";
  return GOD_EYE_ACT_ORDER[idx + 1];
}

const GodEyeReactorScene = dynamic(
  () => import("./GodEyeReactorScene").then((m) => m.GodEyeReactorScene),
  { ssr: false },
);
const GodEyeEarthScene = dynamic(
  () => import("./GodEyeEarthScene").then((m) => m.GodEyeEarthScene),
  { ssr: false },
);

const ACT1_MS = 7800;
const ACT2_MS = 9200;
const ACT3_MS = 8200;

const ACT1_MESSAGES = [
  { at: 0.12, text: "INITIALIZING NEXUS CORE" },
  { at: 0.34, text: "POWER SYSTEM ONLINE" },
  { at: 0.56, text: "NEURAL NETWORK BOOTING" },
  { at: 0.76, text: "SECURITY PROTOCOL LOADING" },
] as const;

const ACT2_LEFT = [
  { title: "GLOBAL INTELLIGENCE NETWORK", metric: "128 NODES", status: "LINKED", bar: 92 },
  { title: "SATELLITE SYNCHRONIZATION", metric: "4 ORBITALS", status: "LOCKED", bar: 100 },
  { title: "NETWORK CONNECTIVITY", metric: "99.4% UPLINK", status: "NOMINAL", bar: 99 },
];
const ACT2_RIGHT = [
  { title: "THREAT MONITORING", metric: "3 MARKERS", status: "TRACKING", bar: 68, warn: true },
  { title: "SYSTEM DIAGNOSTICS", metric: "CORE 100%", status: "OPTIMAL", bar: 96 },
  { title: "DATA STREAM INTEGRITY", metric: "SHA-256 OK", status: "VERIFIED", bar: 98 },
];

const ACT_META: Record<GodEyeActId, { label: string; title: string }> = {
  act1: { label: "01", title: "THE AWAKENING" },
  act2: { label: "02", title: "GLOBAL INTELLIGENCE" },
  act3: { label: "03", title: "THE REVELATION" },
  act4: { label: "04", title: "COMMAND AUTHORIZATION" },
};

/**
 * PROJECT GOD EYE — MASTER CINEMATIC CONTROLLER
 * Orchestrates ACT 01 -> ACT 02 -> ACT 03 -> ACT 04 -> Existing Dashboard
 * with ONE shared audio engine, ONE shared ElevenLabs TTS service,
 * zero black gaps between acts, SKIP INTRO, REPLAY INTRO, once-per-session
 * playback (via CinematicContext), and reduced-motion respect.
 */
export function GodEyeMasterController() {
  const { animationsEnabled, introVisible, introRunId, completeIntro, skipIntro } = useCinematic();

  const [act, setAct] = useState<GodEyeActId>("act1");
  const [actProgress, setActProgress] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [caption, setCaption] = useState("");
  const [flash, setFlash] = useState(false);
  const [zoomingOut, setZoomingOut] = useState(false);

  const act1ProgressRef = useRef(0);
  const act2ProgressRef = useRef(0);
  const audioRef = useRef<GodEyeAudioEngine | null>(null);
  const ttsRef = useRef<SpeechOutputService | null>(null);
  const spokenKeysRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(true);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const stopAllAudio = useCallback(() => {
    audioRef.current?.dispose();
    audioRef.current = null;
    ttsRef.current?.stop();
  }, []);

  const ensureAudio = useCallback(() => {
    if (!soundEnabledRef.current) return;
    if (!audioRef.current) {
      audioRef.current = new GodEyeAudioEngine();
      audioRef.current.start(0.3);
    }
  }, []);

  const speakOnce = useCallback((key: string, line: string) => {
    window.setTimeout(() => setCaption(line), 0);
    if (!soundEnabledRef.current || spokenKeysRef.current.has(key)) return;
    spokenKeysRef.current.add(key);
    if (!ttsRef.current) ttsRef.current = new SpeechOutputService();
    ttsRef.current.setMuted(false);
    ttsRef.current.stop();
    void ttsRef.current.speak(line);
  }, []);

  const handleSkip = useCallback(() => {
    stopAllAudio();
    skipIntro();
  }, [skipIntro, stopAllAudio]);

  const handleEnterDashboard = useCallback(() => {
    if (zoomingOut) return;
    setZoomingOut(true);
    audioRef.current?.triggerFlashImpact();
    window.setTimeout(() => {
      stopAllAudio();
      completeIntro();
    }, 760);
  }, [completeIntro, stopAllAudio, zoomingOut]);

  // Reset controller state when a new intro run begins (initial load or Replay Intro)
  useEffect(() => {
    if (!animationsEnabled || !introVisible) {
      stopAllAudio();
      return;
    }
    spokenKeysRef.current.clear();
    act1ProgressRef.current = 0;
    act2ProgressRef.current = 0;
    const t = window.setTimeout(() => {
      setAct("act1");
      setActProgress(0);
      setFlash(false);
      setZoomingOut(false);
      ensureAudio();
    }, 0);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleSkip();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [animationsEnabled, ensureAudio, handleSkip, introRunId, introVisible, stopAllAudio]);

  // Clean up audio on unmount
  useEffect(() => () => stopAllAudio(), [stopAllAudio]);

  // Central synchronized timeline driver for ACTS 01 -> 02 -> 03 -> 04
  useEffect(() => {
    if (!animationsEnabled || !introVisible) return;

    if (act === "act1") {
      speakOnce("act1", "Initializing Nexus intelligence architecture.");
      const start = performance.now();
      let raf = 0;
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / ACT1_MS);
        act1ProgressRef.current = p;
        setActProgress(p);
        audioRef.current?.setIntensity(p);
        if (p >= 0.88) {
          setFlash(true);
          audioRef.current?.triggerFlashImpact();
        }
        if (p >= 1) {
          setFlash(false);
          setAct("act2");
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }

    if (act === "act2") {
      speakOnce("act2-a", "Global intelligence network establishing connection.");
      const start = performance.now();
      let raf = 0;
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / ACT2_MS);
        act2ProgressRef.current = p;
        setActProgress(p);
        audioRef.current?.setIntensity(0.4 + p * 0.55);
        if (p >= 0.48) {
          speakOnce("act2-b", "Satellite synchronization complete. Intelligence architecture operational.");
        }
        if (p >= 1) {
          audioRef.current?.triggerFlashImpact();
          setAct("act3");
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }

    if (act === "act3") {
      speakOnce("act3-a", "Nexus Sentinel intelligence architecture successfully initialized.");
      const start = performance.now();
      let raf = 0;
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / ACT3_MS);
        setActProgress(p);
        audioRef.current?.setIntensity(0.45 + p * 0.5);
        if (p >= 0.5) {
          speakOnce("act3-b", "Good evening, Operator. All intelligence networks are standing by.");
        }
        if (p >= 1) {
          audioRef.current?.triggerLock(520);
          setAct("act4");
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }

    // ACT 04 is driven directly by real backend verification inside OperatorAuthTerminal
  }, [act, animationsEnabled, introVisible, speakOnce]);

  if (!animationsEnabled || !introVisible) return null;

  const act1Msg =
    ACT1_MESSAGES.reduce<string | null>((acc, m) => (actProgress >= m.at ? m.text : acc), null) ??
    ACT1_MESSAGES[0].text;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`Project God Eye — ${ACT_META[act].title}`}
      onClick={() => ensureAudio()}
      initial={{ opacity: 0 }}
      animate={
        zoomingOut
          ? { opacity: 0, scale: 1.16, filter: "blur(10px)" }
          : { opacity: 1, scale: 1, filter: "blur(0px)" }
      }
      transition={{ duration: zoomingOut ? 0.72 : 0.4, ease: "easeInOut" }}
      className="fixed inset-0 z-[140] overflow-hidden bg-[radial-gradient(circle_at_center,#06192c_0%,#020710_58%,#000206_100%)] text-sky-100 select-none"
    >
      {/* Persistent Top Control Bar (never flickers between acts) */}
      <div className="fixed inset-x-0 top-0 z-40 flex items-center justify-between px-4 py-4 font-mono text-[9px] tracking-[0.22em] text-cyan-300/90 sm:px-6 sm:text-[10px]">
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)]" />
          <span className="hidden sm:inline">PROJECT GOD EYE //</span>
          <span className="font-bold text-white">
            ACT {ACT_META[act].label} · {ACT_META[act].title}
          </span>
        </div>

        {/* Act progress dots (clickable for instant preview/navigation) */}
        <div className="hidden items-center gap-1.5 md:flex">
          {GOD_EYE_ACT_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActProgress(0);
                setAct(id);
              }}
              className={`border px-2 py-0.5 text-[8px] transition ${
                act === id
                  ? "border-cyan-300 bg-cyan-500/20 text-white"
                  : "border-cyan-500/25 bg-black/40 text-cyan-300/60 hover:border-cyan-400/60"
              }`}
            >
              {ACT_META[id].label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const next = !soundEnabled;
              setSoundEnabled(next);
              if (!next) {
                stopAllAudio();
              } else {
                ensureAudio();
              }
            }}
            className="inline-flex items-center gap-1.5 border border-cyan-500/35 bg-black/50 px-2.5 py-1 text-[9px] text-cyan-200 hover:border-cyan-300"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{soundEnabled ? "AUDIO ON" : "MUTED"}</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSkip();
            }}
            className="border border-slate-500/40 bg-black/50 px-3 py-1 text-[9px] text-slate-200 hover:border-cyan-400 hover:text-cyan-200"
          >
            SKIP INTRO
          </button>
        </div>
      </div>

      {/* Zero-Gap Cross-Fading Act Stages */}
      <AnimatePresence mode="sync">
        {act === "act1" && (
          <motion.div
            key="act1"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55 }}
            className="absolute inset-0"
          >
            <GodEyeReactorScene progressRef={act1ProgressRef} />
            <div className="pointer-events-none fixed inset-x-0 bottom-10 z-20 flex flex-col items-center px-6 text-center">
              <p className="font-mono text-xs font-semibold tracking-[0.28em] text-cyan-200 drop-shadow-[0_0_14px_rgba(56,189,248,0.85)] sm:text-sm">
                {act1Msg}
              </p>
              <div className="mt-3 h-[2px] w-72 overflow-hidden bg-cyan-950 sm:w-96">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 via-cyan-300 to-white"
                  style={{ width: `${Math.round(actProgress * 100)}%` }}
                />
              </div>
            </div>
          </motion.div>
        )}

        {act === "act2" && (
          <motion.div
            key="act2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55 }}
            className="absolute inset-0"
          >
            <GodEyeEarthScene progressRef={act2ProgressRef} />
            <div className="pointer-events-none fixed left-6 top-1/2 z-20 hidden w-56 -translate-y-1/2 space-y-2.5 lg:block">
              {ACT2_LEFT.map((p) => (
                <div key={p.title} className="border border-cyan-400/30 bg-[#020b18]/65 p-2.5 backdrop-blur-md">
                  <p className="font-mono text-[8px] tracking-[0.16em] text-cyan-300/85">{p.title}</p>
                  <div className="mt-1 flex justify-between font-mono text-[10px]">
                    <span className="font-bold text-white">{p.metric}</span>
                    <span className="text-cyan-300">{p.status}</span>
                  </div>
                  <div className="mt-1.5 h-[2px] bg-cyan-950">
                    <div className="h-full bg-cyan-400" style={{ width: `${p.bar}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="pointer-events-none fixed right-6 top-1/2 z-20 hidden w-56 -translate-y-1/2 space-y-2.5 lg:block">
              {ACT2_RIGHT.map((p) => (
                <div
                  key={p.title}
                  className={`border bg-[#020b18]/65 p-2.5 backdrop-blur-md ${p.warn ? "border-red-500/40" : "border-cyan-400/30"}`}
                >
                  <p className={`font-mono text-[8px] tracking-[0.16em] ${p.warn ? "text-red-300" : "text-cyan-300/85"}`}>
                    {p.title}
                  </p>
                  <div className="mt-1 flex justify-between font-mono text-[10px]">
                    <span className="font-bold text-white">{p.metric}</span>
                    <span className={p.warn ? "text-red-400" : "text-cyan-300"}>{p.status}</span>
                  </div>
                  <div className="mt-1.5 h-[2px] bg-slate-900">
                    <div className={`h-full ${p.warn ? "bg-red-500" : "bg-cyan-400"}`} style={{ width: `${p.bar}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="pointer-events-none fixed inset-x-0 bottom-8 z-20 flex flex-col items-center px-6 text-center">
              <p className="max-w-xl font-mono text-[11px] tracking-[0.14em] text-cyan-200">“{caption}”</p>
              <span className="mt-1 font-mono text-[8px] tracking-[0.2em] text-sky-400/75">
                SIMULATED TELEMETRY · SYNC {Math.round(actProgress * 100)}%
              </span>
            </div>
          </motion.div>
        )}

        {act === "act3" && (
          <motion.div
            key="act3"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ duration: 0.6 }}
            className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center"
          >
            <svg viewBox="0 0 64 64" className="h-24 w-24 drop-shadow-[0_0_32px_rgba(56,189,248,0.85)]">
              <path
                d="M32 8 L52 16 V31 C52 44 43 53 32 57 C21 53 12 44 12 31 V16 Z"
                fill="rgba(2,20,40,0.65)"
                stroke="#39E6FF"
                strokeWidth="3"
                strokeLinejoin="round"
              />
              <path
                d="M22 32 L29 39 L43 25"
                fill="none"
                stroke="#39E6FF"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <h1 className="mt-6 bg-gradient-to-b from-white via-sky-200 to-cyan-500 bg-clip-text text-4xl font-black tracking-[0.3em] text-transparent drop-shadow-[0_0_28px_rgba(56,189,248,0.55)] sm:text-6xl">
              NEXUS SENTINEL
            </h1>
            <div className="mt-3 flex items-center gap-2.5">
              <DoomMaskEmblem className="h-6 w-6" />
              <span className="font-mono text-xs font-semibold tracking-[0.34em] text-cyan-300 sm:text-sm">
                DOOM INTELLIGENCE
              </span>
            </div>
            <div className="mt-5 font-mono text-[10px] tracking-[0.32em] text-slate-300 sm:text-xs">
              <p>BEYOND MONITORING.</p>
              <p className="mt-0.5 text-cyan-200">TOWARDS PREVENTION.</p>
            </div>
            <p className="mt-8 max-w-lg font-mono text-[11px] tracking-[0.14em] text-cyan-200/85">“{caption}”</p>
          </motion.div>
        )}

        {act === "act4" && (
          <motion.div
            key="act4"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55 }}
            className="absolute inset-0 flex flex-col items-center justify-center px-4"
          >
            <OperatorAuthTerminal
              onAuthorized={handleEnterDashboard}
              soundEnabled={soundEnabled}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* ACT 01 -> ACT 02 Blue Energy Flash Bridge */}
      <AnimatePresence>
        {flash && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.95, 0] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.75 }}
            className="pointer-events-none fixed inset-0 z-50 bg-[radial-gradient(circle_at_center,#ffffff_0%,#7dd3fc_30%,#0284c7_70%,transparent_100%)]"
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
