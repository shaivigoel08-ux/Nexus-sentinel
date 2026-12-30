"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import {
  DEFAULT_THRESHOLDS,
  PRESET_CONFIGS,
  type AirCommandSettings,
  type CalibrationResult,
  type DiagnosticSnapshot,
  type GestureType,
  type SpatialBounds,
  type TrackingPreset,
} from "./types";

const PHASES = [
  "Camera Diagnostics",
  "Hand Positioning",
  "Hand Geometry",
  "Spatial Bounds",
  "Cursor Accuracy",
  "Gesture Check",
  "Results",
] as const;

const BOUNDS_STEPS = [
  { id: "tl", label: "Top-Left", x: 16, y: 18 },
  { id: "tr", label: "Top-Right", x: 84, y: 18 },
  { id: "c", label: "Center", x: 50, y: 50 },
  { id: "bl", label: "Bottom-Left", x: 16, y: 82 },
  { id: "br", label: "Bottom-Right", x: 84, y: 82 },
] as const;

const GEOMETRY_POSES = [
  { key: "OPEN_PALM", label: "Open Palm" },
  { key: "CLOSED_FIST", label: "Closed Fist" },
  { key: "INDEX_FINGER", label: "Index Finger" },
  { key: "PINCH", label: "Pinch" },
] as const;

const GESTURE_CHECK_LIST: GestureType[] = [
  "OPEN_PALM",
  "INDEX_FINGER",
  "PINCH",
  "TWO_FINGERS",
  "THREE_FINGERS",
  "THUMBS_UP",
  "OK_SIGN",
  "SWIPE_LEFT",
  "SWIPE_RIGHT",
];

export function CalibrationWizard({
  open,
  onClose,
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
  diagnostics: DiagnosticSnapshot;
  currentGesture: GestureType;
  confidence: number;
  handCount: number;
  observedCursor: { x: number; y: number } | null;
  settings: AirCommandSettings;
  onApplyCalibration: (result: CalibrationResult, applyPreset: boolean) => void;
}) {
  const [phase, setPhase] = useState(0);
  const [capturedPoses, setCapturedPoses] = useState<Record<string, boolean>>({});
  const [boundPoints, setBoundPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [targetsHit, setTargetsHit] = useState<number>(0);
  const [verifiedGestures, setVerifiedGestures] = useState<Record<string, boolean>>({});

  // Passive capture of observed live gestures during wizard steps
  if (open && phase === 2 && GEOMETRY_POSES.some((p) => p.key === currentGesture) && !capturedPoses[currentGesture]) {
    setCapturedPoses((prev) => ({ ...prev, [currentGesture]: true }));
  }
  if (open && phase === 5 && GESTURE_CHECK_LIST.includes(currentGesture) && !verifiedGestures[currentGesture]) {
    setVerifiedGestures((prev) => ({ ...prev, [currentGesture]: true }));
  }

  const computedBounds = useMemo<SpatialBounds>(() => {
    if (boundPoints.length < 3) return settings.spatialBounds;
    const xs = boundPoints.map((p) => p.x);
    const ys = boundPoints.map((p) => p.y);
    return {
      xMin: Math.max(0.02, Math.min(0.35, Math.min(...xs))),
      xMax: Math.min(0.98, Math.max(0.65, Math.max(...xs))),
      yMin: Math.max(0.02, Math.min(0.35, Math.min(...ys))),
      yMax: Math.min(0.98, Math.max(0.65, Math.max(...ys))),
    };
  }, [boundPoints, settings.spatialBounds]);

  const result = useMemo<CalibrationResult>(() => {
    const geomScore = Math.round((Object.values(capturedPoses).filter(Boolean).length / GEOMETRY_POSES.length) * 100);
    const gestScore = Math.round((Object.values(verifiedGestures).filter(Boolean).length / GESTURE_CHECK_LIST.length) * 100);
    const cursorAccuracy = Math.min(100, Math.round(targetsHit * 20));
    const trackingQuality = Math.min(
      100,
      Math.round(
        diagnostics.handVisibilityPct * 0.4 +
          diagnostics.avgConfidence * 60,
      ),
    );
    const overall = Math.round(
      trackingQuality * 0.35 + Math.max(geomScore, 40) * 0.25 + Math.max(cursorAccuracy, 40) * 0.2 + Math.max(gestScore, 40) * 0.2,
    );
    const recommendedPreset: TrackingPreset =
      diagnostics.jitterPx > 12 ? "precision" : diagnostics.fps >= 24 ? "fast" : "balanced";

    return {
      id: `cal-${Date.now()}`,
      timestamp: new Date().toISOString(),
      overallDiagnosticScore: Math.min(100, overall),
      trackingQuality,
      cursorAccuracy,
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
  }, [capturedPoses, verifiedGestures, targetsHit, diagnostics, computedBounds]);

  if (!open) return null;

  const resetWizard = () => {
    setPhase(0);
    setCapturedPoses({});
    setBoundPoints([]);
    setTargetsHit(0);
    setVerifiedGestures({});
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl border border-[#39E6FF]/50 bg-[#05090b] font-mono text-[#e2e8f0] shadow-[0_0_48px_rgba(0,229,255,0.18)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#183038] px-4 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[#39E6FF]" />
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-white">
                Intelligent Calibration Wizard
              </h2>
              <p className="text-[10px] text-[#7dd3c8]">
                Phase {phase + 1} / {PHASES.length} · {PHASES[phase]}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="border border-[#24414a] p-1 text-[#94a3b8] hover:border-[#39E6FF] hover:text-white"
            aria-label="Close calibration wizard"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Phase progress bar */}
        <div className="grid grid-cols-7 gap-0.5 border-b border-[#14262c] bg-[#040709] p-1">
          {PHASES.map((label, i) => (
            <button
              key={label}
              type="button"
              onClick={() => setPhase(i)}
              className={`h-1.5 transition-colors ${
                i === phase ? "bg-[#39E6FF]" : i < phase ? "bg-[#39E6FF]/70" : "bg-[#19282e]"
              }`}
              title={`${i + 1}. ${label}`}
            />
          ))}
        </div>

        {/* Body */}
        <div className="min-h-[250px] p-4 text-xs">
          {phase === 0 && (
            <div className="space-y-3">
              <p className="text-[11px] text-[#cbd5e1]">
                Automated local camera diagnostics — inspect illumination, frame rate, and visibility before calibrating.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[10px]">
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">QUALITY</span>
                  <p className={`mt-1 font-bold ${diagnostics.qualityRating === "OPTIMAL" ? "text-[#39E6FF]" : diagnostics.qualityRating === "FAIR" ? "text-[#facc15]" : "text-[#FF6E8E]"}`}>
                    {diagnostics.qualityRating}
                  </p>
                </div>
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">FPS</span>
                  <p className="mt-1 font-bold text-[#39E6FF]">{diagnostics.fps}</p>
                </div>
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">BRIGHTNESS</span>
                  <p className="mt-1 font-bold text-white">{diagnostics.brightness}/255</p>
                </div>
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">RESOLUTION</span>
                  <p className="mt-1 font-bold text-white">{diagnostics.resolution || "—"}</p>
                </div>
              </div>
              <p className="text-[10px] text-[#94a3b8]">
                {diagnostics.brightness < 50
                  ? "Recommendation: Increase front lighting for stronger landmark stability."
                  : "Lighting and camera frame look ready for personalized calibration."}
              </p>
            </div>
          )}

          {phase === 1 && (
            <div className="flex flex-col items-center justify-center py-6 text-center">
              <div className={`flex h-36 w-52 items-center justify-center border-2 border-dashed ${handCount > 0 ? "border-[#39E6FF] bg-[#39E6FF]/10" : "border-[#39E6FF]/60 bg-[#081216]"}`}>
                <div>
                  <p className={`text-xs font-bold uppercase ${handCount > 0 ? "text-[#39E6FF]" : "text-[#39E6FF]"}`}>
                    {handCount > 0 ? `${handCount} Hand(s) Locked` : "Place Hand Inside Frame"}
                  </p>
                  <p className="mt-1 text-[10px] text-[#94a3b8]">
                    Visibility: {diagnostics.handVisibilityPct}% · Conf: {Math.round(confidence * 100)}%
                  </p>
                </div>
              </div>
              <p className="mt-3 text-[10px] text-[#94a3b8]">
                Keep palm, wrist, and all 5 fingers clearly visible at a comfortable distance.
              </p>
            </div>
          )}

          {phase === 2 && (
            <div className="space-y-3">
              <p className="text-[11px] text-[#cbd5e1]">
                Perform each base pose once so the engine verifies your observed landmark geometry.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {GEOMETRY_POSES.map((p) => {
                  const ok = Boolean(capturedPoses[p.key]);
                  return (
                    <div
                      key={p.key}
                      className={`flex items-center justify-between border p-3 text-[11px] ${
                        ok ? "border-[#39E6FF]/60 bg-[#39E6FF]/10 text-white" : "border-[#1d323a] bg-[#0C0E20] text-[#94a3b8]"
                      }`}
                    >
                      <span>{p.label}</span>
                      {ok && <CheckCircle2 className="h-4 w-4 text-[#39E6FF]" />}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {phase === 3 && (
            <div className="space-y-3">
              <p className="text-[11px] text-[#cbd5e1]">
                Point toward each corner and center target, then click Record ({boundPoints.length}/5 captured).
              </p>
              <div className="relative h-44 w-full border border-[#28305C] bg-[#04090c]">
                {BOUNDS_STEPS.map((pt, idx) => (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() =>
                      setBoundPoints((prev) => [
                        ...prev,
                        observedCursor ?? { x: pt.x / 100, y: pt.y / 100 },
                      ])
                    }
                    style={{ left: `${pt.x}%`, top: `${pt.y}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 border px-2 py-1 text-[9px] uppercase ${
                      idx < boundPoints.length
                        ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                        : "border-[#39E6FF] bg-[#07151b] text-[#39E6FF]"
                    }`}
                  >
                    {pt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {phase === 4 && (
            <div className="space-y-3">
              <p className="text-[11px] text-[#cbd5e1]">
                Move your cursor across the targets and pinch or click each one ({targetsHit}/5 hits).
              </p>
              <div className="flex flex-wrap justify-center gap-3 py-6">
                {[0, 1, 2, 3, 4].map((i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setTargetsHit((n) => Math.max(n, i + 1))}
                    className={`h-14 w-14 border-2 text-[10px] font-bold ${
                      i < targetsHit
                        ? "border-[#39E6FF] bg-[#39E6FF]/20 text-[#39E6FF]"
                        : "border-[#39E6FF] bg-[#08151a] text-[#39E6FF] hover:bg-[#39E6FF]/15"
                    }`}
                  >
                    T{i + 1}
                  </button>
                ))}
              </div>
              <p className="text-center text-[10px] text-[#94a3b8]">
                Measured cursor jitter: <strong className="text-[#39E6FF]">{diagnostics.jitterPx}px</strong> · Recommended preset:{" "}
                <strong className="text-[#39E6FF]">{PRESET_CONFIGS[result.recommendedPreset].label}</strong>
              </p>
            </div>
          )}

          {phase === 5 && (
            <div className="space-y-2.5">
              <p className="text-[11px] text-[#cbd5e1]">
                Test gestures live — detected gestures check off automatically ({Object.values(verifiedGestures).filter(Boolean).length}/{GESTURE_CHECK_LIST.length}).
              </p>
              <div className="grid grid-cols-3 gap-2 text-[10px]">
                {GESTURE_CHECK_LIST.map((g) => {
                  const ok = Boolean(verifiedGestures[g]);
                  return (
                    <div
                      key={g}
                      className={`border px-2 py-2 text-center ${
                        ok ? "border-[#39E6FF]/60 bg-[#39E6FF]/10 text-[#39E6FF]" : "border-[#1c3037] bg-[#0C0E20] text-[#94a3b8]"
                      }`}
                    >
                      {g.replace(/_/g, " ")}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {phase === 6 && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[10px]">
                <div className="border border-[#39E6FF]/45 bg-[#39E6FF]/10 p-2.5">
                  <span className="text-[#94a3b8]">DIAGNOSTIC SCORE</span>
                  <p className="mt-1 text-lg font-bold text-[#39E6FF]">{result.overallDiagnosticScore}/100</p>
                </div>
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">TRACKING</span>
                  <p className="mt-1 text-lg font-bold text-white">{result.trackingQuality}%</p>
                </div>
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">CURSOR TEST</span>
                  <p className="mt-1 text-lg font-bold text-[#39E6FF]">{result.cursorAccuracy}%</p>
                </div>
                <div className="border border-[#252B52] bg-[#0C0E20] p-2.5">
                  <span className="text-[#64748b]">PRESET</span>
                  <p className="mt-1 text-sm font-bold text-white uppercase">
                    {PRESET_CONFIGS[result.recommendedPreset].label}
                  </p>
                </div>
              </div>
              <p className="border border-[#274048] bg-[#0C0E20] p-2 text-[9px] text-[#94a3b8]">
                Note: Measured diagnostic summary only — not a scientifically validated recognition accuracy percentage.
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={resetWizard}
                  className="inline-flex items-center gap-1 border border-[#2a454f] px-3 py-1.5 text-[10px] text-[#cbd5e1] hover:border-[#39E6FF]"
                >
                  <RotateCcw className="h-3 w-3" /> Retest
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApplyCalibration(result, true);
                    onClose();
                  }}
                  className="border border-[#39E6FF]/70 bg-[#39E6FF]/15 px-3 py-1.5 text-[10px] font-bold uppercase text-[#39E6FF] hover:bg-[#39E6FF]/25"
                >
                  Save &amp; Apply to Profile
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer nav */}
        <div className="flex items-center justify-between border-t border-[#183038] bg-[#060c0f] px-4 py-2.5">
          <button
            type="button"
            disabled={phase === 0}
            onClick={() => setPhase((p) => Math.max(0, p - 1))}
            className="inline-flex items-center gap-1 border border-[#253f48] px-2.5 py-1 text-[10px] text-[#cbd5e1] disabled:opacity-40"
          >
            <ChevronLeft className="h-3 w-3" /> Back
          </button>
          <button
            type="button"
            disabled={phase === PHASES.length - 1}
            onClick={() => setPhase((p) => Math.min(PHASES.length - 1, p + 1))}
            className="inline-flex items-center gap-1 border border-[#39E6FF]/60 bg-[#39E6FF]/10 px-2.5 py-1 text-[10px] text-[#39E6FF] disabled:opacity-40"
          >
            Next <ChevronRight className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
}
