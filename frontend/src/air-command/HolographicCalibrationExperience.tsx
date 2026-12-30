"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { drawMechanicalHandArmour } from "./armourRenderer";
import { computePalmAngleDeg, palmScale } from "./gestureEngine";
import { CalibrationVoiceAssistant, isSpeechSupported, playActivationChime } from "./voiceAssistant";
import { DoomMaskEmblem } from "@/components/DoomMaskEmblem";
import {
  DEFAULT_THRESHOLDS,
  PRESET_CONFIGS,
  type AirCommandSettings,
  type CalibrationResult,
  type CameraStatus,
  type DiagnosticSnapshot,
  type GestureType,
  type SpatialBounds,
  type TrackedHand,
  type TrackingPreset,
} from "./types";

export type CalibrationMode = "quick" | "full" | "recalibration";
type StageId = "A" | "B" | "C" | "D" | "E" | "F" | "G";

const STAGE_META: Record<StageId, { title: string; subtitle: string; voice: string }> = {
  A: {
    title: "SCANNING ENVIRONMENT...",
    subtitle: "DOOMSDAY PROTOCOL INITIALIZING — position an open palm inside the emerald chamber.",
    voice: "Doomsday protocol initializing. Camera system activated. Scanning environment.",
  },
  B: {
    title: "MAPPING ARMOUR GEOMETRY...",
    subtitle: "Hand detected — calculating palm dimensions, wrist anchor, and joint orientation.",
    voice: "Hand detected. Mapping armour geometry.",
  },
  C: {
    title: "MECHANICAL GAUNTLET ASSEMBLING.",
    subtitle: "Perform each gesture to verify dark-silver articulated plate control.",
    voice: "Mechanical gauntlet assembling. Perform each requested gesture.",
  },
  D: {
    title: "SPATIAL ALIGNMENT...",
    subtitle: "Record your hand position across the five emerald target nodes.",
    voice: "Aligning spatial command grid across five nodes.",
  },
  E: {
    title: "EMERALD REACTOR ACTIVATING.",
    subtitle: "Select the precision targets using pinch or pointer click.",
    voice: "Emerald reactor activating. Select each precision target.",
  },
  F: {
    title: "FINAL VERIFICATION...",
    subtitle: "Reviewing tracking stability, frame rate, and armour integrity diagnostics.",
    voice: "Verifying Doctor Doom gauntlet synchronization.",
  },
  G: {
    title: "DOOMSDAY COMMAND CENTER ONLINE.",
    subtitle: "HAND SYNCHRONIZATION COMPLETE — DOCTOR DOOM SYSTEM ONLINE.",
    voice: "Hand synchronization complete. Doomsday command center online.",
  },
};

const MODE_STAGES: Record<CalibrationMode, StageId[]> = {
  quick: ["A", "D", "G"],
  full: ["A", "B", "C", "D", "E", "F", "G"],
  recalibration: ["B", "D", "E", "G"],
};

const LEARN_GESTURES: GestureType[] = [
  "OPEN_PALM",
  "CLOSED_FIST",
  "INDEX_FINGER",
  "PINCH",
  "TWO_FINGERS",
  "THUMBS_UP",
];

const SPATIAL_NODES = [
  { id: "tl", label: "TL", x: 18, y: 20 },
  { id: "tr", label: "TR", x: 82, y: 20 },
  { id: "c", label: "CENTER", x: 50, y: 50 },
  { id: "bl", label: "BL", x: 18, y: 80 },
  { id: "br", label: "BR", x: 82, y: 80 },
] as const;

export function HolographicCalibrationExperience({
  open,
  onClose,
  cameraStatus,
  cameraBlocked = false,
  onStartCamera,
  videoRef,
  trackedHandsRef,
  diagnostics,
  currentGesture,
  confidence,
  handCount,
  observedCursor,
  settings,
  onApplyCalibration,
}: {
  open: boolean;
  onClose: () => void;
  cameraStatus: CameraStatus;
  cameraBlocked?: boolean;
  onStartCamera: () => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  trackedHandsRef: React.MutableRefObject<TrackedHand[]>;
  diagnostics: DiagnosticSnapshot;
  currentGesture: GestureType;
  confidence: number;
  handCount: number;
  observedCursor: { x: number; y: number } | null;
  settings: AirCommandSettings;
  onApplyCalibration: (result: CalibrationResult, applyPreset: boolean) => void;
}) {
  const [mode, setMode] = useState<CalibrationMode>("full");
  const [stageIdx, setStageIdx] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceVolume, setVoiceVolume] = useState(0.65);
  const [learned, setLearned] = useState<Record<string, boolean>>({});
  const [spatialPoints, setSpatialPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [targetsHit, setTargetsHit] = useState(0);
  const [autoAdvanceMsg, setAutoAdvanceMsg] = useState("");
  const [geomReadout, setGeomReadout] = useState<{ landmarks: number; scale: string; angle: number; hand: string }>({
    landmarks: 0,
    scale: "—",
    angle: 0,
    hand: "NONE",
  });

  const assistantRef = useRef(new CalibrationVoiceAssistant());
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanVideoRef = useRef<HTMLVideoElement | null>(null);
  const chimePlayedRef = useRef(false);
  const assemblyRef = useRef(0);

  const stages = MODE_STAGES[mode];
  const stageId: StageId = stages[Math.min(stageIdx, stages.length - 1)];
  const meta = STAGE_META[stageId];
  const progressPct = Math.round(((stageIdx + 1) / stages.length) * 100);
  const isComplete = stageId === "G";

  // Hands-free auto-advance when each real stage completes
  useEffect(() => {
    if (!open || isComplete || stageIdx >= stages.length - 1) return;

    let ready = false;
    let delayMs = 1200;
    if (stageId === "A") {
      ready = cameraStatus === "active" && !cameraBlocked && handCount > 0;
    } else if (stageId === "B") {
      ready = cameraStatus === "active" && !cameraBlocked && geomReadout.landmarks === 21;
      delayMs = 2200;
    } else if (stageId === "C") {
      ready = LEARN_GESTURES.every((g) => Boolean(learned[g]));
    } else if (stageId === "D") {
      ready = spatialPoints.length >= SPATIAL_NODES.length;
      delayMs = 1000;
    } else if (stageId === "E") {
      ready = targetsHit >= 5;
      delayMs = 1000;
    } else if (stageId === "F") {
      ready = true;
      delayMs = 2600;
    }

    if (!ready) {
      const clearTimer = window.setTimeout(() => setAutoAdvanceMsg(""), 0);
      return () => window.clearTimeout(clearTimer);
    }

    const msgTimer = window.setTimeout(() => setAutoAdvanceMsg("Stage complete — advancing..."), 0);
    const advanceTimer = window.setTimeout(() => {
      setAutoAdvanceMsg("");
      setStageIdx((i) => Math.min(stages.length - 1, i + 1));
    }, delayMs);

    return () => {
      window.clearTimeout(msgTimer);
      window.clearTimeout(advanceTimer);
    };
  }, [
    open,
    isComplete,
    stageId,
    stageIdx,
    stages.length,
    cameraStatus,
    cameraBlocked,
    handCount,
    geomReadout.landmarks,
    learned,
    spatialPoints.length,
    targetsHit,
  ]);

  useEffect(() => {
    assistantRef.current.setEnabled(voiceEnabled);
    assistantRef.current.setVolume(voiceVolume);
  }, [voiceEnabled, voiceVolume]);

  useEffect(() => {
    if (!open) {
      assistantRef.current.stop();
      chimePlayedRef.current = false;
      return;
    }
    const text =
      stageId === "A" && cameraStatus !== "active"
        ? "Doomsday protocol initializing. Doctor Doom system online. Activate camera to begin."
        : meta.voice;
    assistantRef.current.speak(text);

    if (stageId === "G" && !chimePlayedRef.current) {
      chimePlayedRef.current = true;
      if (voiceEnabled) playActivationChime(voiceVolume);
    }
  }, [open, stageId, cameraStatus, meta.voice, voiceEnabled, voiceVolume]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const srcStream = videoRef.current?.srcObject;
    const dest = scanVideoRef.current;
    if (dest && srcStream instanceof MediaStream && dest.srcObject !== srcStream) {
      dest.srcObject = srcStream;
      dest.play().catch(() => {});
    }

    let raf = 0;
    let lastGeomTs = 0;
    const render = (now: number) => {
      const canvas = scanCanvasRef.current;
      const hands = trackedHandsRef.current;
      if (hands.length > 0 && stageId !== "A") {
        assemblyRef.current = Math.min(1, assemblyRef.current + 0.02);
      } else if (hands.length === 0) {
        assemblyRef.current = Math.max(0, assemblyRef.current - 0.03);
      } else {
        assemblyRef.current = Math.min(0.28, assemblyRef.current + 0.015);
      }

      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          drawMechanicalHandArmour(
            ctx,
            hands,
            canvas.width,
            canvas.height,
            settings.mirrorCamera,
            stageId === "A" ? "holographic" : settings.armourMode === "holographic" ? "combat_hud" : settings.armourMode,
            stageId === "G" ? 1 : assemblyRef.current,
            now,
          );
        }
      }

      if (now - lastGeomTs > 200) {
        lastGeomTs = now;
        const primary = hands[0];
        if (primary) {
          setGeomReadout({
            landmarks: primary.landmarks.length,
            scale: palmScale(primary.landmarks).toFixed(3),
            angle: computePalmAngleDeg(primary.landmarks),
            hand: primary.handedness.toUpperCase(),
          });
        } else {
          setGeomReadout({ landmarks: 0, scale: "—", angle: 0, hand: "NONE" });
        }
      }
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [open, cameraStatus, videoRef, trackedHandsRef, settings.mirrorCamera, settings.armourMode, stageId]);

  if (open && stageId === "C" && LEARN_GESTURES.includes(currentGesture) && !learned[currentGesture]) {
    setLearned((prev) => ({ ...prev, [currentGesture]: true }));
  }

  const computedBounds = useMemo<SpatialBounds>(() => {
    if (spatialPoints.length < 3) return settings.spatialBounds;
    const xs = spatialPoints.map((p) => p.x);
    const ys = spatialPoints.map((p) => p.y);
    return {
      xMin: Math.max(0.02, Math.min(0.35, Math.min(...xs))),
      xMax: Math.min(0.98, Math.max(0.65, Math.max(...xs))),
      yMin: Math.max(0.02, Math.min(0.35, Math.min(...ys))),
      yMax: Math.min(0.98, Math.max(0.65, Math.max(...ys))),
    };
  }, [spatialPoints, settings.spatialBounds]);

  const calibrationResult = useMemo<CalibrationResult>(() => {
    const learnedPct = Math.round((Object.values(learned).filter(Boolean).length / LEARN_GESTURES.length) * 100);
    const cursorPct = Math.min(100, targetsHit * 20);
    const trackingQuality = Math.min(100, Math.round(diagnostics.handVisibilityPct * 0.45 + diagnostics.avgConfidence * 55));
    const overall =
      diagnostics.fps === 0 ? 0 : Math.round(trackingQuality * 0.4 + learnedPct * 0.3 + cursorPct * 0.3);
    const recommendedPreset: TrackingPreset =
      diagnostics.jitterPx > 12 ? "precision" : diagnostics.fps >= 24 ? "fast" : "balanced";

    return {
      id: `doom-cal-${Date.now()}`,
      timestamp: new Date().toISOString(),
      overallDiagnosticScore: Math.min(100, overall),
      trackingQuality,
      cursorAccuracy: cursorPct,
      fps: diagnostics.fps,
      brightness: diagnostics.brightness,
      recommendedPreset,
      thresholds: {
        ...DEFAULT_THRESHOLDS,
        pinchRatio: diagnostics.brightness < 55 ? 0.42 : 0.38,
        calibratedAt: new Date().toISOString(),
      },
      spatialBounds: computedBounds,
    };
  }, [learned, targetsHit, diagnostics, computedBounds]);

  if (!open) return null;

  const speechAvailable = isSpeechSupported();
  const radius = 152;
  const circ = 2 * Math.PI * radius;
  const dashOffset = circ * (1 - progressPct / 100);

  const resetForMode = (nextMode: CalibrationMode) => {
    setMode(nextMode);
    setStageIdx(0);
    setLearned({});
    setSpatialPoints([]);
    setTargetsHit(0);
    chimePlayedRef.current = false;
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex flex-col justify-between overflow-y-auto bg-[#030705]/95 font-mono text-[#E5E6FA] backdrop-blur-md"
      style={{
        backgroundImage:
          "radial-gradient(circle at 50% 42%, rgba(49, 139, 255, 0.16), rgba(3, 7, 5, 0.98) 58%), linear-gradient(to right, rgba(49, 139, 255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(49, 139, 255,0.04) 1px, transparent 1px)",
        backgroundSize: "100% 100%, 44px 44px, 44px 44px",
      }}
      role="dialog"
      aria-label="DOCTOR DOOM — DOOMSDAY PROTOCOL"
    >
      {/* Top Gothic Silver Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#353C6E] bg-[#06100a]/90 px-5 py-3">
        <div className="flex items-center gap-3">
          <DoomMaskEmblem className="h-9 w-9 shrink-0" />
          <div>
            <p className="text-[10px] tracking-[0.26em] text-[#39E6FF]">DOCTOR DOOM — NEXUS SENTINEL</p>
            <h1 className="text-sm font-bold tracking-[0.2em] text-[#F3F2FF]">
              DOOMSDAY PROTOCOL // {isComplete ? "ONLINE" : "INITIALIZING..."}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["quick", "full", "recalibration"] as CalibrationMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => resetForMode(m)}
              className={`border px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.12em] ${
                mode === m
                  ? "border-[#39E6FF] bg-[#39E6FF]/20 text-white"
                  : "border-[#313766] bg-[#09160e] text-[#9295B5] hover:text-white"
              }`}
            >
              {m === "recalibration" ? "Recalibrate" : m}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            disabled={!speechAvailable}
            className={`inline-flex items-center gap-1 border px-2 py-1 text-[9px] uppercase ${
              voiceEnabled && speechAvailable
                ? "border-[#39E6FF]/70 bg-[#39E6FF]/15 text-[#39E6FF]"
                : "border-[#313766] bg-[#09160e] text-[#9295B5]"
            } disabled:opacity-45`}
          >
            {voiceEnabled ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
            {speechAvailable ? (voiceEnabled ? "Voice On" : "Voice Off") : "Text Only"}
          </button>

          {voiceEnabled && speechAvailable && (
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={voiceVolume}
              onChange={(e) => setVoiceVolume(Number(e.target.value))}
              className="w-16 accent-[#39E6FF]"
              aria-label="Voice volume"
            />
          )}

          <button
            type="button"
            onClick={() => assistantRef.current.replay()}
            className="border border-[#313766] p-1 text-[#9295B5] hover:border-[#39E6FF] hover:text-white"
            title="Replay voice instruction"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 border border-[#FF365F]/60 bg-[#FF365F]/15 px-2.5 py-1 text-[9px] font-bold uppercase text-[#e87c7c] hover:bg-[#FF365F]/25"
          >
            <X className="h-3.5 w-3.5" /> Exit
          </button>
        </div>
      </header>

      {/* Main Chamber */}
      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-6 px-5 py-6 lg:grid-cols-[260px_minmax(0,1fr)_280px]">
        {/* Left Live Diagnostics */}
        <aside className="hud-frame space-y-2.5 p-3.5 text-[10px]">
          <span className="hud-bracket-tl" />
          <span className="hud-bracket-br" />
          <p className="border-b border-[#2D335E] pb-1.5 text-[9px] font-bold uppercase tracking-[0.18em] text-[#39E6FF]">
            Armour Diagnostics
          </p>
          <div className="space-y-1.5 tabular">
            <div className="flex justify-between"><span className="text-[#8488AD]">CAMERA</span><span className={cameraStatus === "active" ? "text-[#39E6FF]" : "text-[#B4B7D6]"}>{cameraStatus.toUpperCase()}</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">HANDS</span><span className="text-white">{handCount}</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">LANDMARKS</span><span className="text-[#39E6FF]">{geomReadout.landmarks}/21</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">HAND ID</span><span className="text-[#E5E6FA]">{geomReadout.hand}</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">PALM ANGLE</span><span className="text-[#E5E6FA]">{geomReadout.angle}°</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">PALM SCALE</span><span className="text-[#E5E6FA]">{geomReadout.scale}</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">CONFIDENCE</span><span className="text-[#39E6FF]">{Math.round(confidence * 100)}%</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">FPS</span><span className="text-[#E5E6FA]">{diagnostics.fps}</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">BRIGHTNESS</span><span className="text-[#E5E6FA]">{diagnostics.brightness}/255</span></div>
            <div className="flex justify-between"><span className="text-[#8488AD]">JITTER</span><span className="text-[#E5E6FA]">{diagnostics.jitterPx}px</span></div>
          </div>

          {cameraBlocked && cameraStatus === "active" && (
            <p className="border border-[#FF365F]/60 bg-[#FF365F]/15 p-2 text-[9px] text-[#f0a8a8]">
              Privacy shutter / blocked camera detected. Open your webcam shutter so a real hand is visible.
            </p>
          )}
          {!cameraBlocked && diagnostics.brightness < 45 && cameraStatus === "active" && (
            <p className="border border-[#2f4a39] bg-[#0e2015] p-2 text-[9px] text-[#a7f3d0]">
              Low light detected. Increase front illumination for optimal lock.
            </p>
          )}
        </aside>

        {/* Central Emerald Scanning Ring */}
        <section className="relative flex flex-col items-center justify-center">
          <div className="relative flex h-[340px] w-[340px] items-center justify-center">
            <svg viewBox="0 0 340 340" className="pointer-events-none absolute inset-0 h-full w-full">
              <circle
                cx="170"
                cy="170"
                r="164"
                fill="none"
                stroke={isComplete ? "rgba(117, 69, 255,0.55)" : "rgba(184,196,188,0.3)"}
                strokeWidth="1"
                strokeDasharray="8 10"
                className={settings.reducedMotion ? "" : "origin-center animate-[spin_28s_linear_infinite]"}
              />
              <circle cx="170" cy="170" r={radius} fill="none" stroke="rgba(28,50,38,0.85)" strokeWidth="5" />
              <circle
                cx="170"
                cy="170"
                r={radius}
                fill="none"
                stroke={isComplete ? "#39E6FF" : "#318BFF"}
                strokeWidth="5"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 170 170)"
                style={{ transition: "stroke-dashoffset 0.5s ease" }}
              />
              <circle
                cx="170"
                cy="170"
                r="128"
                fill="none"
                stroke="rgba(49, 139, 255,0.28)"
                strokeWidth="1"
                strokeDasharray="3 6"
                className={settings.reducedMotion ? "" : "origin-center animate-[spin_18s_linear_infinite_reverse]"}
              />
            </svg>

            <div className={`relative h-[236px] w-[236px] overflow-hidden rounded-full border-2 ${isComplete ? "border-[#39E6FF]" : "border-[#9295B5]"} bg-[#030705]`}>
              <video
                ref={scanVideoRef}
                playsInline
                muted
                className={`h-full w-full object-cover ${settings.mirrorCamera ? "-scale-x-100" : ""} ${cameraStatus === "active" ? "opacity-85" : "opacity-0"}`}
              />
              <canvas
                ref={scanCanvasRef}
                width={480}
                height={480}
                className="pointer-events-none absolute inset-0 h-full w-full"
              />

              {!isComplete && cameraStatus === "active" && !settings.reducedMotion && (
                <div
                  className="pointer-events-none absolute inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-[#39E6FF] to-transparent opacity-75"
                  style={{ top: "50%" }}
                />
              )}

              {cameraStatus !== "active" && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center">
                  <Camera className="mb-2 h-8 w-8 text-[#39E6FF]" />
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-white">
                    {cameraStatus === "requesting"
                      ? "Awaiting Permission"
                      : cameraStatus === "initializing_model"
                        ? "Loading Tracker"
                        : "Camera Offline"}
                  </p>
                  <button
                    type="button"
                    onClick={onStartCamera}
                    className="mt-3 border border-[#39E6FF]/75 bg-[#39E6FF]/15 px-3 py-1 text-[9px] font-bold uppercase text-[#39E6FF] hover:bg-[#39E6FF]/25"
                  >
                    Activate Camera
                  </button>
                </div>
              )}

              {isComplete && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#06180f]/80 p-4 text-center">
                  <CheckCircle2 className="mb-2 h-10 w-10 text-[#39E6FF]" />
                  <p className="text-[10px] font-bold tracking-[0.16em] text-[#F3F2FF]">
                    HAND SYNCHRONIZATION COMPLETE
                  </p>
                  <p className="mt-1 text-[9px] font-bold tracking-[0.12em] text-[#39E6FF]">
                    DOOMSDAY COMMAND CENTER ONLINE
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 text-center">
            <p className="text-[10px] tracking-[0.2em] text-[#318BFF]">
              STAGE {stageId} · {progressPct}%
            </p>
            <h2 className="mt-1 text-lg font-bold tracking-[0.14em] text-[#F3F2FF]">{meta.title}</h2>
            <p className="mt-1 max-w-md text-[11px] text-[#9ab0a3]">{meta.subtitle}</p>
          </div>
        </section>

        {/* Right Interactive Check */}
        <aside className="hud-frame space-y-3 p-3.5 text-[10px]">
          <span className="hud-bracket-tr" />
          <span className="hud-bracket-bl" />
          <p className="border-b border-[#2D335E] pb-1.5 text-[9px] font-bold uppercase tracking-[0.18em] text-[#39E6FF]">
            Gauntlet Check
          </p>

          {stageId === "A" && (
            <div className="space-y-2">
              <p className="text-[#C5C8E6]">Show an open palm inside the ring to acquire landmark lock.</p>
              <div className={`border p-2.5 ${handCount > 0 ? "border-[#39E6FF] bg-[#39E6FF]/10 text-[#39E6FF]" : "border-[#313766] text-[#8E92B5]"}`}>
                {handCount > 0 ? `✓ ${handCount} hand(s) acquired (${currentGesture})` : "Scanning environment..."}
              </div>
            </div>
          )}

          {stageId === "B" && (
            <div className="space-y-1.5 border border-[#313766] bg-[#08150d] p-2.5 text-[#C5C8E6]">
              <p>Palm Scale: <strong className="text-[#39E6FF]">{geomReadout.scale}</strong></p>
              <p>Orientation: <strong className="text-[#39E6FF]">{geomReadout.angle}°</strong></p>
              <p>Landmarks: <strong className="text-white">{geomReadout.landmarks}/21</strong></p>
            </div>
          )}

          {stageId === "C" && (
            <div className="grid grid-cols-2 gap-1.5">
              {LEARN_GESTURES.map((g) => (
                <div
                  key={g}
                  className={`border px-2 py-2 text-center text-[9px] ${
                    learned[g] ? "border-[#39E6FF]/75 bg-[#39E6FF]/15 text-[#39E6FF]" : "border-[#2D335E] text-[#8E92B5]"
                  }`}
                >
                  {learned[g] ? "✓ " : ""}{g.replace(/_/g, " ")}
                </div>
              ))}
            </div>
          )}

          {stageId === "D" && (
            <div className="space-y-2">
              <p className="text-[#C5C8E6]">Tap each node while pointing toward it ({spatialPoints.length}/5).</p>
              <div className="relative h-36 border border-[#313766] bg-[#050d08]">
                {SPATIAL_NODES.map((n, i) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => setSpatialPoints((prev) => [...prev, observedCursor ?? { x: n.x / 100, y: n.y / 100 }])}
                    style={{ left: `${n.x}%`, top: `${n.y}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 border px-1.5 py-0.5 text-[8px] ${
                      i < spatialPoints.length
                        ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                        : "border-[#9295B5] bg-[#0b1910] text-[#E5E6FA]"
                    }`}
                  >
                    {n.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {stageId === "E" && (
            <div className="space-y-2">
              <p className="text-[#C5C8E6]">Select each emerald reactor target ({targetsHit}/5).</p>
              <div className="flex flex-wrap gap-2">
                {[0, 1, 2, 3, 4].map((i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setTargetsHit((n) => Math.max(n, i + 1))}
                    className={`h-10 w-10 border text-[10px] font-bold ${
                      i < targetsHit
                        ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                        : "border-[#9295B5] bg-[#0b1910] text-[#E5E6FA]"
                    }`}
                  >
                    T{i + 1}
                  </button>
                ))}
              </div>
            </div>
          )}

          {stageId === "F" && (
            <div className="space-y-1.5 text-[10px]">
              <p>Tracking Quality: <strong className="text-[#39E6FF]">{calibrationResult.trackingQuality}%</strong></p>
              <p>Diagnostic Score: <strong className="text-white">{calibrationResult.overallDiagnosticScore}/100</strong></p>
              <p>Preset: <strong className="text-[#39E6FF] uppercase">{PRESET_CONFIGS[calibrationResult.recommendedPreset].label}</strong></p>
              <p className="border border-[#2D335E] bg-[#08150d] p-2 text-[9px] text-[#8E92B5]">
                Measured session diagnostics only — not scientifically validated accuracy.
              </p>
            </div>
          )}

          {stageId === "G" && (
            <div className="space-y-2.5">
              <p className="font-bold text-[#39E6FF]">DOCTOR DOOM SYSTEM ONLINE</p>
              <p className="text-[#C5C8E6]">
                Apply measured gauntlet calibration ({PRESET_CONFIGS[calibrationResult.recommendedPreset].label}) and enter the chamber.
              </p>
              <button
                type="button"
                onClick={() => {
                  onApplyCalibration(calibrationResult, true);
                  onClose();
                }}
                className="w-full border border-[#39E6FF]/85 bg-[#39E6FF]/20 py-2 font-bold uppercase tracking-[0.14em] text-[#39E6FF] hover:bg-[#39E6FF]/30"
              >
                Enter Command Center
              </button>
            </div>
          )}
        </aside>
      </main>

      {/* Bottom Voice & Controls Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#353C6E] bg-[#06100a]/90 px-5 py-3 text-[10px]">
        <p className="max-w-2xl truncate text-[#B4B7D6]">
          <span className="mr-2 font-bold text-[#39E6FF]">[DOOM]</span>
          {autoAdvanceMsg || meta.voice}
        </p>

        <div className="flex items-center gap-2">
          <span className="hidden border border-[#39E6FF]/45 bg-[#39E6FF]/10 px-2 py-0.5 text-[8px] font-bold uppercase tracking-[0.12em] text-[#39E6FF] sm:inline-block">
            Auto-Advance
          </span>
          <button
            type="button"
            disabled={stageIdx === 0}
            onClick={() => setStageIdx((i) => Math.max(0, i - 1))}
            className="inline-flex items-center gap-1 border border-[#313766] px-3 py-1 text-[#C5C8E6] disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Back
          </button>
          <button
            type="button"
            disabled={stageIdx >= stages.length - 1}
            onClick={() => setStageIdx((i) => Math.min(stages.length - 1, i + 1))}
            className="inline-flex items-center gap-1 border border-[#39E6FF] bg-[#39E6FF]/15 px-3 py-1 font-bold text-[#39E6FF] disabled:opacity-40"
          >
            Next Stage <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </footer>
    </div>
  );
}
