/**
 * NEXUS // AIR COMMAND — Unified 9-Service Modular Architecture Facade
 *
 * Separates computer vision, recognition, calibration, spatial mapping,
 * cursor control, profile persistence, diagnostics, voice guidance, and
 * safe DOM/3D interaction dispatch from React UI components.
 */

export {
  AirCommandGestureEngine as GestureRecognitionService,
  classifySingleHandPose,
  computeHandBBox,
  computePalmAngleDeg,
  getFingerStates,
  matchCustomTemplate,
  normalizeHandVector,
  palmScale,
} from "../gestureEngine";

export {
  AdaptiveDiagnosticsMonitor as CameraDiagnosticService,
  sampleFrameBrightness,
} from "../diagnostics";

export {
  createDefaultProfile,
  createProfile,
  loadProfiles,
  saveProfiles,
} from "../profiles";

export {
  CalibrationVoiceAssistant as VoiceAssistantService,
  isSpeechSupported,
  playActivationChime,
} from "../voiceAssistant";

import type {
  AirCommandSettings,
  CalibrationResult,
  DiagnosticSnapshot,
  GestureActionId,
  GestureType,
  SpatialBounds,
  TrackingPreset,
} from "../types";
import { DEFAULT_THRESHOLDS, PRESET_CONFIGS } from "../types";

/**
 * Shared MediaPipe loader configuration (lazy-loaded only on explicit user click).
 */
export const HandTrackingService = {
  WASM_CDN: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm",
  MODEL_URL:
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",

  isSupported(): boolean {
    return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  },

  async listVideoDevices(): Promise<MediaDeviceInfo[]> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return [];
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.filter((d) => d.kind === "videoinput");
  },

  stopStream(stream: MediaStream | null) {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      track.stop();
    }
  },
};

/**
 * Maps raw normalized hand coordinates inside personalized spatial bounds
 * to full-viewport [0..1] coordinates with sensitivity scaling.
 */
export const SpatialMappingService = {
  mapToViewport(
    rawX: number,
    rawY: number,
    bounds: SpatialBounds,
    sensitivityX = 1,
    sensitivityY = 1,
  ): { x: number; y: number } {
    const spanX = Math.max(0.15, bounds.xMax - bounds.xMin);
    const spanY = Math.max(0.15, bounds.yMax - bounds.yMin);
    const nx = ((rawX - bounds.xMin) / spanX - 0.5) * sensitivityX + 0.5;
    const ny = ((rawY - bounds.yMin) / spanY - 0.5) * sensitivityY + 0.5;
    return {
      x: Math.max(0, Math.min(1, nx)),
      y: Math.max(0, Math.min(1, ny)),
    };
  },

  computeBoundsFromSamples(
    samples: Array<{ x: number; y: number }>,
    fallback: SpatialBounds,
  ): SpatialBounds {
    if (samples.length < 3) return fallback;
    const xs = samples.map((p) => p.x);
    const ys = samples.map((p) => p.y);
    return {
      xMin: Math.max(0.02, Math.min(0.35, Math.min(...xs))),
      xMax: Math.min(0.98, Math.max(0.65, Math.max(...xs))),
      yMin: Math.max(0.02, Math.min(0.35, Math.min(...ys))),
      yMax: Math.min(0.98, Math.max(0.65, Math.max(...ys))),
    };
  },
};

/**
 * Cursor preset & tuning helpers.
 */
export const CursorControlService = {
  applyPreset(settings: AirCommandSettings, preset: TrackingPreset): AirCommandSettings {
    const p = PRESET_CONFIGS[preset];
    return {
      ...settings,
      preset,
      cursorSmoothing: p.smoothing,
      sensitivityX: p.sensitivityX,
      sensitivityY: p.sensitivityY,
      deadZone: p.deadZone,
      acceleration: p.acceleration,
    };
  },
};

/**
 * Calibration scoring & threshold recommendation service.
 * Note: Returns measured session diagnostics, not scientifically validated accuracy.
 */
export const CalibrationService = {
  buildResult(params: {
    diagnostics: DiagnosticSnapshot;
    learnedCount: number;
    totalLearnGestures: number;
    targetsHit: number;
    spatialBounds: SpatialBounds;
  }): CalibrationResult {
    const learnedPct = Math.round(
      (params.learnedCount / Math.max(1, params.totalLearnGestures)) * 100,
    );
    const cursorPct = Math.min(100, params.targetsHit * 20);
    const trackingQuality = Math.min(
      100,
      Math.round(params.diagnostics.handVisibilityPct * 0.45 + params.diagnostics.avgConfidence * 55),
    );
    const overallDiagnosticScore =
      params.diagnostics.fps === 0
        ? 0
        : Math.min(100, Math.round(trackingQuality * 0.4 + learnedPct * 0.3 + cursorPct * 0.3));
    const recommendedPreset: TrackingPreset =
      params.diagnostics.jitterPx > 12
        ? "precision"
        : params.diagnostics.fps >= 24
          ? "fast"
          : "balanced";

    return {
      id: `cal-${Date.now()}`,
      timestamp: new Date().toISOString(),
      overallDiagnosticScore,
      trackingQuality,
      cursorAccuracy: cursorPct,
      fps: params.diagnostics.fps,
      brightness: params.diagnostics.brightness,
      recommendedPreset,
      thresholds: {
        ...DEFAULT_THRESHOLDS,
        pinchRatio: params.diagnostics.brightness < 55 ? 0.42 : 0.38,
        calibratedAt: new Date().toISOString(),
      },
      spatialBounds: params.spatialBounds,
    };
  },
};

/**
 * Non-biometric local profile service convenience object.
 */
export const GestureProfileService = {
  createDefaultProfile: () => import("../profiles").then((m) => m.createDefaultProfile()),
  load: () => import("../profiles").then((m) => m.loadProfiles()),
  save: (...args: Parameters<typeof import("../profiles").saveProfiles>) =>
    import("../profiles").then((m) => m.saveProfiles(...args)),
};

/**
 * Safe DOM & 3D spatial event dispatcher with guard blocking destructive gesture clicks.
 */
export const GestureInteractionManager = {
  isSensitiveElement(el: HTMLElement): boolean {
    if (el.dataset.destructive === "true") return true;
    if (typeof el.className === "string" && el.className.includes("btn-danger")) return true;
    const text = (el.textContent || "").toLowerCase();
    return /\b(delete|purge|wipe|terminate|destroy|revoke all|reset db)\b/.test(text);
  },

  emitSpatialEvent(action: GestureActionId, rotationDeltaDeg = 0) {
    if (typeof window === "undefined") return;
    if (action === "zoom_in") {
      window.dispatchEvent(new CustomEvent("nexus:air-viz-expand"));
      window.dispatchEvent(new CustomEvent("nexus:air-viz-zoom-in"));
    } else if (action === "zoom_out") {
      window.dispatchEvent(new CustomEvent("nexus:air-viz-zoom-out"));
      window.dispatchEvent(new CustomEvent("nexus:air-viz-minimize"));
    } else if (action === "rotate_3d") {
      window.dispatchEvent(new CustomEvent("nexus:air-viz-rotate", { detail: { deltaDeg: rotationDeltaDeg } }));
    }
  },

  describeGesture(gesture: GestureType, action: GestureActionId): string {
    return `${gesture.replace(/_/g, " ")} → ${action.replace(/_/g, " ")}`;
  },
};
