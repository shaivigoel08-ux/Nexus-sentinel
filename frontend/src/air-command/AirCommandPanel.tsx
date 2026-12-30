"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Camera,
  CameraOff,
  GripHorizontal,
  Hand,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { AirCommandGestureEngine, computeHandBBox, normalizeHandVector } from "./gestureEngine";
import { AdaptiveDiagnosticsMonitor, sampleFrameStats } from "./diagnostics";
import { HandLandmarkSmoother } from "./oneEuroFilter";
import { assessHandFraming, drawMechanicalHandArmour } from "./armourRenderer";
import { createProfile, loadProfiles, saveProfiles } from "./profiles";
import {
  drawHandSkeleton,
  HolographicCursorOverlay,
  type OverlayRuntimeState,
} from "./HandOverlay";
import { HolographicCalibrationExperience } from "./HolographicCalibrationExperience";
import { DoomIntelligenceTab } from "./DoomIntelligenceTab";
import {
  AIR_COMMAND_MODULES,
  DEFAULT_AIR_SETTINGS,
  GESTURE_LABELS,
  PRESET_CONFIGS,
  type AdaptiveAlert,
  type AirCommandSettings,
  type ArmourMode,
  type CalibrationResult,
  type CameraStatus,
  type DiagnosticSnapshot,
  type GestureActionId,
  type GestureProfile,
  type GestureToast,
  type GestureType,
  type HandLandmark,
  type HandSummary,
  type TrackedHand,
  type TrackingPreset,
} from "./types";

const WASM_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

type HudTab = "voice" | "overview" | "camera" | "tracking" | "cursor" | "gestures" | "calibration" | "profiles";

const INITIAL_DIAG: DiagnosticSnapshot = {
  brightness: 128,
  fps: 0,
  inferenceMs: 0,
  handVisibilityPct: 0,
  avgConfidence: 0,
  jitterPx: 0,
  interruptions: 0,
  resolution: "",
  qualityRating: "FAIR",
};

function isSensitiveElement(el: HTMLElement): boolean {
  if (el.dataset.destructive === "true") return true;
  if (typeof el.className === "string" && el.className.includes("btn-danger")) return true;
  const text = (el.textContent || "").toLowerCase();
  return /\b(delete|purge|wipe|terminate|destroy|revoke all|reset db)\b/.test(text);
}

const ACTION_OPTIONS: Array<{ value: GestureActionId; label: string }> = [
  { value: "none", label: "Disabled" },
  { value: "activate_mode", label: "Activate Mode" },
  { value: "pause_mode", label: "Pause Mode" },
  { value: "cursor_move", label: "Move Cursor" },
  { value: "click", label: "Click" },
  { value: "double_click", label: "Double Click" },
  { value: "navigate_mode", label: "Navigate Mode" },
  { value: "scroll_mode", label: "Scroll Mode" },
  { value: "confirm", label: "Confirm" },
  { value: "cancel", label: "Cancel" },
  { value: "prev_module", label: "Prev Module" },
  { value: "next_module", label: "Next Module" },
  { value: "scroll_up", label: "Scroll Up" },
  { value: "scroll_down", label: "Scroll Down" },
  { value: "activate_selected", label: "Activate Selected" },
  { value: "spatial_mode", label: "Spatial Mode" },
  { value: "manipulate_object", label: "Manipulate 3D" },
  { value: "zoom_in", label: "Zoom In / Expand" },
  { value: "zoom_out", label: "Zoom Out / Minimize" },
  { value: "rotate_3d", label: "Rotate 3D" },
  { value: "freeze_cursor", label: "Freeze Cursor" },
];

export function AirCommandPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const brightnessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<{
    detectForVideo: (
      v: HTMLVideoElement,
      t: number,
    ) => { landmarks?: HandLandmark[][]; handednesses?: Array<Array<{ categoryName?: string; score?: number }>> };
    close: () => void;
  } | null>(null);

  const engineRef = useRef(new AirCommandGestureEngine());
  const diagRef = useRef(new AdaptiveDiagnosticsMonitor());
  const smootherRef = useRef(new HandLandmarkSmoother());
  const lastTrackedRef = useRef<TrackedHand[]>([]);
  const cameraBlockedRef = useRef<boolean>(false);
  const [cameraBlocked, setCameraBlocked] = useState<boolean>(false);
  const [framingMessage, setFramingMessage] = useState<string>("");
  const rafRef = useRef<number>(0);
  const lastVideoTimeRef = useRef<number>(-1);
  const fpsWindowRef = useRef<{ frames: number; start: number }>({ frames: 0, start: 0 });
  const navActiveRef = useRef<boolean>(true);
  const toastTimerRef = useRef<number | null>(null);

  // Profiles loaded lazily from localStorage (non-sensitive preferences only)
  const [profileState, setProfileState] = useState<{ profiles: GestureProfile[]; activeId: string }>(() =>
    loadProfiles(),
  );
  const activeProfile =
    profileState.profiles.find((p) => p.id === profileState.activeId) ?? profileState.profiles[0];
  const settings = activeProfile.settings;
  const settingsRef = useRef<AirCommandSettings>(settings);

  const overlayRuntimeRef = useRef<OverlayRuntimeState>({
    cursor: null,
    pinchActive: false,
    cursorFrozen: false,
    navActive: true,
    spatialModeActive: false,
    highContrast: DEFAULT_AIR_SETTINGS.highContrastCursor,
    reducedMotion: DEFAULT_AIR_SETTINGS.reducedMotion,
    bounds: DEFAULT_AIR_SETTINGS.spatialBounds,
    lastPulse: null,
  });

  useEffect(() => {
    settingsRef.current = settings;
    overlayRuntimeRef.current.highContrast = settings.highContrastCursor;
    overlayRuntimeRef.current.reducedMotion = settings.reducedMotion;
    overlayRuntimeRef.current.bounds = settings.spatialBounds;
  }, [settings]);

  useEffect(() => {
    saveProfiles(profileState.profiles, profileState.activeId);
  }, [profileState]);

  const updateSettings = useCallback((patch: Partial<AirCommandSettings>) => {
    setProfileState((prev) => ({
      ...prev,
      profiles: prev.profiles.map((p) =>
        p.id === prev.activeId
          ? { ...p, updatedAt: new Date().toISOString(), settings: { ...p.settings, ...patch } }
          : p,
      ),
    }));
  }, []);

  // Panel geometry state
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== "undefined" ? Math.max(16, window.innerWidth - 420) : 780,
    y: typeof window !== "undefined" ? Math.max(60, window.innerHeight - 540) : 100,
  }));
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 396, h: 492 });
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<HudTab>("voice");
  const [wizardOpen, setWizardOpen] = useState(false);

  // Camera devices & runtime telemetry
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("off");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [navActive, setNavActive] = useState<boolean>(true);
  const [spatialMode, setSpatialMode] = useState<boolean>(false);
  const [handCount, setHandCount] = useState<number>(0);
  const [handsSummary, setHandsSummary] = useState<HandSummary[]>([]);
  const [gesture, setGesture] = useState<GestureType>("NONE");
  const [confidence, setConfidence] = useState<number>(0);
  const [cursorCoords, setCursorCoords] = useState<{ x: number; y: number } | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticSnapshot>(INITIAL_DIAG);
  const [adaptiveAlert, setAdaptiveAlert] = useState<AdaptiveAlert | null>(null);
  const [toast, setToast] = useState<GestureToast | null>(null);
  const [newProfileName, setNewProfileName] = useState("");
  const [customTplName, setCustomTplName] = useState("");
  const [customTplAction, setCustomTplAction] = useState<GestureActionId>("next_module");

  useEffect(() => {
    navActiveRef.current = navActive;
    overlayRuntimeRef.current.navActive = navActive;
  }, [navActive]);

  const activeModule =
    AIR_COMMAND_MODULES.find((m) => m.href === pathname) ?? AIR_COMMAND_MODULES[0];

  const showGestureToast = useCallback((g: GestureType, detail: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({
      id: Date.now(),
      gesture: g,
      label: GESTURE_LABELS[g].name,
      detail,
      timestamp: Date.now(),
    });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1600);
  }, []);

  const navigateRelative = useCallback(
    (delta: number, triggerGesture: GestureType) => {
      const idx = AIR_COMMAND_MODULES.findIndex((m) => m.href === pathname);
      const current = idx >= 0 ? idx : 0;
      const next = (current + delta + AIR_COMMAND_MODULES.length) % AIR_COMMAND_MODULES.length;
      const target = AIR_COMMAND_MODULES[next];
      router.push(target.href);
      showGestureToast(triggerGesture, `→ ${target.label}`);
    },
    [pathname, router, showGestureToast],
  );

  const clickAtCursor = useCallback(
    (cursor: { x: number; y: number } | null, isDouble: boolean, g: GestureType) => {
      if (!cursor) return;
      const px = cursor.x * window.innerWidth;
      const py = cursor.y * window.innerHeight;
      overlayRuntimeRef.current.lastPulse = { x: cursor.x, y: cursor.y, ts: Date.now(), gesture: g };
      const hit = document.elementFromPoint(px, py) as HTMLElement | null;
      if (!hit) return;
      const interactive =
        (hit.closest("button, a, [role='button'], [role='tab'], input, select") as HTMLElement | null) ??
        hit;
      if (isSensitiveElement(interactive)) {
        showGestureToast(g, "Sensitive action requires mouse confirmation");
        return;
      }
      interactive.click();
      if (isDouble) {
        interactive.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      }
      showGestureToast(g, `${isDouble ? "Double-clicked" : "Selected"} ${interactive.tagName.toLowerCase()}`);
    },
    [showGestureToast],
  );

  const dispatchAction = useCallback(
    (action: GestureActionId, triggerGesture: GestureType, cursor: { x: number; y: number } | null, rotationDeltaDeg: number) => {
      switch (action) {
        case "activate_mode":
        case "confirm":
          setNavActive(true);
          showGestureToast(triggerGesture, "Gesture navigation active");
          break;
        case "pause_mode":
        case "cancel":
          setNavActive(false);
          showGestureToast(triggerGesture, "Gesture navigation paused");
          break;
        case "prev_module":
          if (navActiveRef.current) navigateRelative(-1, triggerGesture);
          break;
        case "next_module":
          if (navActiveRef.current) navigateRelative(1, triggerGesture);
          break;
        case "click":
        case "activate_selected":
          if (navActiveRef.current) clickAtCursor(cursor, false, triggerGesture);
          break;
        case "double_click":
          if (navActiveRef.current) clickAtCursor(cursor, true, triggerGesture);
          break;
        case "scroll_up":
          window.scrollBy({ top: -320, behavior: "smooth" });
          showGestureToast(triggerGesture, "Scrolled up");
          break;
        case "scroll_down":
          window.scrollBy({ top: 320, behavior: "smooth" });
          showGestureToast(triggerGesture, "Scrolled down");
          break;
        case "spatial_mode":
          setSpatialMode((prev) => !prev);
          showGestureToast(triggerGesture, "Toggled spatial mode");
          break;
        case "zoom_in":
          if (navActiveRef.current) {
            window.dispatchEvent(new CustomEvent("nexus:air-viz-expand"));
            window.dispatchEvent(new CustomEvent("nexus:air-viz-zoom-in"));
            showGestureToast(triggerGesture, "Zoom in / expand 3D");
          }
          break;
        case "zoom_out":
          if (navActiveRef.current) {
            window.dispatchEvent(new CustomEvent("nexus:air-viz-zoom-out"));
            window.dispatchEvent(new CustomEvent("nexus:air-viz-minimize"));
            showGestureToast(triggerGesture, "Zoom out / minimize 3D");
          }
          break;
        case "rotate_3d":
          if (navActiveRef.current) {
            window.dispatchEvent(new CustomEvent("nexus:air-viz-rotate", { detail: { deltaDeg: rotationDeltaDeg } }));
          }
          break;
        case "freeze_cursor":
          showGestureToast(triggerGesture, "Cursor freeze toggled");
          break;
        default:
          break;
      }
    },
    [clickAtCursor, navigateRelative, showGestureToast],
  );

  const dispatchActionRef = useRef(dispatchAction);
  useEffect(() => {
    dispatchActionRef.current = dispatchAction;
  }, [dispatchAction]);

  const refreshDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === "videoinput"));
    } catch {
      // ignore enumeration errors
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    if (landmarkerRef.current) {
      try {
        landmarkerRef.current.close();
      } catch {
        // ignore close errors
      }
      landmarkerRef.current = null;
    }
    engineRef.current.reset();
    diagRef.current.reset();
    smootherRef.current.reset();
    lastTrackedRef.current = [];
    overlayRuntimeRef.current.cursor = null;
    overlayRuntimeRef.current.pinchActive = false;
    lastVideoTimeRef.current = -1;
    setHandCount(0);
    setHandsSummary([]);
    setGesture("NONE");
    setConfidence(0);
    setCursorCoords(null);
    setCameraStatus("off");
  }, []);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      stopCamera();
      setCameraError(null);
      setCameraStatus("requesting");

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus("error");
        setCameraError("Webcam API (getUserMedia) is unavailable in this browser.");
        return;
      }

      try {
        const targetId = deviceIdOverride ?? selectedDeviceId;
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: targetId ? { exact: targetId } : undefined,
            facingMode: targetId ? undefined : "user",
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });

        streamRef.current = stream;
        await refreshDevices();

        for (const track of stream.getVideoTracks()) {
          track.addEventListener("ended", () => {
            stopCamera();
            setCameraStatus("disconnected");
            setCameraError("Webcam disconnected.");
          });
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        if (!brightnessCanvasRef.current) {
          const c = document.createElement("canvas");
          c.width = 64;
          c.height = 48;
          brightnessCanvasRef.current = c;
        }

        setCameraStatus("initializing_model");

        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM_CDN);

        let landmarker;
        try {
          landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.78,
            minHandPresenceConfidence: 0.78,
            minTrackingConfidence: 0.72,
          });
        } catch {
          landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_URL, delegate: "CPU" },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.78,
            minHandPresenceConfidence: 0.78,
            minTrackingConfidence: 0.72,
          });
        }

        landmarkerRef.current = landmarker;
        fpsWindowRef.current = { frames: 0, start: performance.now() };
        setCameraStatus("active");

        let lastUiUpdate = 0;
        let lastDiagUpdate = 0;
        let lastInferenceAt = 0;
        let lastFps = 0;

        const loop = (now: number) => {
          const video = videoRef.current;
          const lm = landmarkerRef.current;
          if (!video || !lm || !streamRef.current) return;

          // Cap inference to ~24fps (40ms gap) so the UI & dashboard stay silky responsive
          if (
            video.readyState >= 2 &&
            video.currentTime !== lastVideoTimeRef.current &&
            now - lastInferenceAt >= 40
          ) {
            lastInferenceAt = now;
            lastVideoTimeRef.current = video.currentTime;
            const t0 = performance.now();
            const result = lm.detectForVideo(video, now);
            const inferenceMs = performance.now() - t0;

            const rawHands = (result.landmarks ?? []) as HandLandmark[][];
            const handedList = result.handednesses ?? [];

            // Check frame contrast periodically (with strict hysteresis so shutter icons never leak through)
            let stats = { brightness: 128, contrastStd: 40, isLikelyBlocked: cameraBlockedRef.current };
            const shouldCheckDiag = brightnessCanvasRef.current && now - lastDiagUpdate > 650;
            if (shouldCheckDiag && brightnessCanvasRef.current) {
              stats = sampleFrameStats(video, brightnessCanvasRef.current);
              cameraBlockedRef.current = stats.isLikelyBlocked;
            }

            // Reject phantom detections on flat privacy shutters or tiny non-hand icons
            const rawFiltered: TrackedHand[] = cameraBlockedRef.current
              ? []
              : rawHands
                  .map((landmarks, idx) => {
                    const cat = handedList[idx]?.[0];
                    const name: TrackedHand["handedness"] =
                      cat?.categoryName === "Left"
                        ? "Left"
                        : cat?.categoryName === "Right"
                          ? "Right"
                          : "Unknown";
                    return { landmarks, handedness: name, score: cat?.score ?? 0 };
                  })
                  .filter((h) => {
                    if (h.landmarks.length < 21 || h.score < 0.78) return false;
                    const box = computeHandBBox(h.landmarks);
                    const w = box.xMax - box.xMin;
                    const bh = box.yMax - box.yMin;
                    return w >= 0.08 && bh >= 0.08 && w * bh >= 0.012;
                  });

            // Smooth landmarks independently per Left/Right hand using One Euro Filter
            const tracked = smootherRef.current.smooth(rawFiltered, now);
            lastTrackedRef.current = tracked;

            const canvas = previewCanvasRef.current;
            if (canvas) {
              const ctx = canvas.getContext("2d");
              if (ctx) {
                if (settingsRef.current.armourEnabled) {
                  drawMechanicalHandArmour(
                    ctx,
                    tracked,
                    canvas.width,
                    canvas.height,
                    settingsRef.current.mirrorCamera,
                    settingsRef.current.armourMode,
                    1,
                    now,
                  );
                } else {
                  drawHandSkeleton(ctx, tracked, canvas.width, canvas.height, settingsRef.current.mirrorCamera, true);
                }
              }
            }

            const frame = engineRef.current.processTrackedHands(tracked, now, settingsRef.current);
            overlayRuntimeRef.current.cursor = frame.cursor;
            overlayRuntimeRef.current.pinchActive = frame.pinchActive;
            overlayRuntimeRef.current.cursorFrozen = frame.cursorFrozen;
            overlayRuntimeRef.current.spatialModeActive = frame.spatialModeActive;

            diagRef.current.recordFrame({
              handCount: frame.handCount,
              confidence: frame.confidence,
              cursor: frame.cursor,
            });

            if (frame.scrollDeltaY !== 0) {
              window.scrollBy({ top: frame.scrollDeltaY, behavior: "auto" });
            }

            if (frame.triggeredAction && frame.triggeredGesture) {
              dispatchActionRef.current(
                frame.triggeredAction,
                frame.triggeredGesture,
                frame.cursor,
                frame.rotationDeltaDeg,
              );
            }

            fpsWindowRef.current.frames += 1;
            const elapsed = now - fpsWindowRef.current.start;
            if (elapsed >= 500) {
              lastFps = Math.round((fpsWindowRef.current.frames * 1000) / elapsed);
              fpsWindowRef.current = { frames: 0, start: now };
            }

            if (now - lastUiUpdate > 110) {
              lastUiUpdate = now;
              setHandCount(frame.handCount);
              setHandsSummary(frame.handsSummary);
              setGesture(frame.gesture);
              setConfidence(frame.confidence);
              setCursorCoords(frame.cursor);
              setSpatialMode(frame.spatialModeActive);
              if (tracked[0]) {
                setFramingMessage(assessHandFraming(tracked[0].landmarks).message);
              } else {
                setFramingMessage("");
              }
            }

            if (shouldCheckDiag) {
              lastDiagUpdate = now;
              setCameraBlocked(stats.isLikelyBlocked);
              const res = video.videoWidth ? `${video.videoWidth}×${video.videoHeight}` : "";
              const ev = diagRef.current.evaluate({
                brightness: stats.brightness,
                fps: lastFps,
                inferenceMs,
                resolution: res,
                now: Date.now(),
                autoRecalibrate: settingsRef.current.autoRecalibrate,
              });
              setDiagnostics(ev.snapshot);
              if (stats.isLikelyBlocked) {
                setAdaptiveAlert({
                  id: `blocked-${Date.now()}`,
                  code: "hand_out_of_frame",
                  message: "Camera lens appears covered or privacy shutter is active.",
                  recommendation: "Open your webcam privacy shutter/switch so a real hand is visible.",
                  autoAdjusted: false,
                  timestamp: Date.now(),
                });
              } else if (ev.alert) {
                setAdaptiveAlert(ev.alert);
              }
              if (ev.suggestedSmoothingDelta !== 0) {
                const nextSmooth = Math.max(
                  0.14,
                  Math.min(0.7, settingsRef.current.cursorSmoothing + ev.suggestedSmoothingDelta),
                );
                updateSettings({ cursorSmoothing: Math.round(nextSmooth * 100) / 100 });
              }
            }
          }

          rafRef.current = requestAnimationFrame(loop);
        };

        rafRef.current = requestAnimationFrame(loop);
      } catch (err) {
        stopCamera();
        const message = err instanceof Error ? err.message : "Failed to initialize webcam or hand tracker.";
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          setCameraStatus("denied");
          setCameraError("Camera permission denied. Mouse and keyboard controls remain active.");
        } else {
          setCameraStatus("error");
          setCameraError(message);
        }
      }
    },
    [refreshDevices, selectedDeviceId, stopCamera, updateSettings],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      stopCamera();
    };
  }, [stopCamera]);

  const applyPreset = (preset: TrackingPreset) => {
    const p = PRESET_CONFIGS[preset];
    updateSettings({
      preset,
      cursorSmoothing: p.smoothing,
      sensitivityX: p.sensitivityX,
      sensitivityY: p.sensitivityY,
      deadZone: p.deadZone,
      acceleration: p.acceleration,
    });
  };

  const applyCalibrationResult = (result: CalibrationResult, applyRecommended: boolean) => {
    const p = applyRecommended ? PRESET_CONFIGS[result.recommendedPreset] : null;
    setProfileState((prev) => ({
      ...prev,
      profiles: prev.profiles.map((prof) =>
        prof.id === prev.activeId
          ? {
              ...prof,
              updatedAt: new Date().toISOString(),
              calibrationHistory: [result, ...prof.calibrationHistory].slice(0, 8),
              settings: {
                ...prof.settings,
                spatialBounds: result.spatialBounds,
                thresholds: result.thresholds,
                ...(p
                  ? {
                      preset: result.recommendedPreset,
                      cursorSmoothing: p.smoothing,
                      sensitivityX: p.sensitivityX,
                      sensitivityY: p.sensitivityY,
                      deadZone: p.deadZone,
                      acceleration: p.acceleration,
                    }
                  : {}),
              },
            }
          : prof,
      ),
    }));
  };

  const recordCustomTemplate = () => {
    const hand = lastTrackedRef.current[0]?.landmarks;
    if (!hand || !customTplName.trim()) return;
    const vector = normalizeHandVector(hand);
    if (vector.length === 0) return;
    const tpl = {
      id: `tpl-${Date.now()}`,
      name: customTplName.trim().slice(0, 28),
      action: customTplAction,
      vector,
      sampleCount: 1,
      createdAt: new Date().toISOString(),
    };
    updateSettings({ customTemplates: [...settings.customTemplates, tpl] });
    setCustomTplName("");
  };

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (expanded) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const orig = { ...pos };
    const onMove = (ev: PointerEvent) => {
      setPos({
        x: Math.max(8, Math.min(window.innerWidth - 180, orig.x + (ev.clientX - sx))),
        y: Math.max(8, Math.min(window.innerHeight - 60, orig.y + (ev.clientY - sy))),
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const orig = { ...size };
    const onMove = (ev: PointerEvent) => {
      setSize({
        w: Math.max(330, Math.min(720, orig.w + (ev.clientX - sx))),
        h: Math.max(380, Math.min(760, orig.h + (ev.clientY - sy))),
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const panelStyle: React.CSSProperties = expanded
    ? { right: 20, bottom: 20, width: "min(640px, calc(100vw - 40px))", height: "min(680px, calc(100vh - 80px))" }
    : minimized
      ? { left: pos.x, top: pos.y, width: 320 }
      : { left: pos.x, top: pos.y, width: size.w, height: size.h };

  const statusTone =
    cameraStatus === "active"
      ? "text-[#00e676] border-[#00e676]/50 bg-[#00e676]/10"
      : cameraStatus === "denied" || cameraStatus === "error" || cameraStatus === "disconnected"
        ? "text-[#c92a2a] border-[#c92a2a]/50 bg-[#c92a2a]/10"
        : "text-[#10b981] border-[#10b981]/40 bg-[#10b981]/10";

  const TABS: Array<{ id: HudTab; label: string }> = [
    { id: "voice", label: "Voice" },
    { id: "overview", label: "Over" },
    { id: "camera", label: "Cam" },
    { id: "tracking", label: "Track" },
    { id: "cursor", label: "Cursor" },
    { id: "gestures", label: "Gest" },
    { id: "calibration", label: "Cal" },
    { id: "profiles", label: "Prof" },
  ];

  return (
    <>
      <HolographicCursorOverlay runtimeRef={overlayRuntimeRef} active={cameraStatus === "active"} toast={toast} />

      <HolographicCalibrationExperience
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        cameraStatus={cameraStatus}
        cameraBlocked={cameraBlocked}
        onStartCamera={() => startCamera()}
        videoRef={videoRef}
        trackedHandsRef={lastTrackedRef}
        diagnostics={diagnostics}
        currentGesture={gesture}
        confidence={confidence}
        handCount={handCount}
        observedCursor={cursorCoords}
        settings={settings}
        onApplyCalibration={applyCalibrationResult}
      />

      <section
        style={panelStyle}
        className="fixed z-[85] flex flex-col overflow-hidden border border-[#10b981]/45 bg-[#050b07]/96 font-mono text-[#e2e8f0] backdrop-blur-md shadow-[0_0_32px_rgba(16,185,129,0.16)]"
        aria-label="NEXUS Gesture Control Center"
      >
        {/* Header */}
        <div
          onPointerDown={startDrag}
          className="flex cursor-move items-center justify-between gap-2 border-b border-[#26382d] bg-[#07120c] px-3 py-2 select-none"
        >
          <div className="flex min-w-0 items-center gap-2">
            <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[#4f7c8a]" />
            <Hand className="h-3.5 w-3.5 shrink-0 text-[#00e676]" />
            <span className="truncate text-[10px] font-bold uppercase tracking-[0.14em] text-[#e4ece7]">
              DOOM // GAUNTLET ENGINE
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setMinimized((v) => !v)} className="border border-[#2e4538] p-1 text-[#94a3b8] hover:border-[#10b981] hover:text-white" title="Minimize">
              <Minimize2 className="h-3 w-3" />
            </button>
            <button type="button" onClick={() => { setMinimized(false); setExpanded((v) => !v); }} className="border border-[#2e4538] p-1 text-[#94a3b8] hover:border-[#10b981] hover:text-white" title="Expand">
              <Maximize2 className="h-3 w-3" />
            </button>
            <button type="button" onClick={() => { stopCamera(); onClose(); }} className="border border-[#2e4538] p-1 text-[#94a3b8] hover:border-[#c92a2a] hover:text-[#c92a2a]" aria-label="Close Air Command">
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Status Bar */}
        <div className="flex items-center justify-between gap-1.5 border-b border-[#15262c] bg-[#060c0f] px-3 py-1 text-[9px]">
          <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 uppercase ${statusTone}`}>
            <span className={`h-1.5 w-1.5 rounded-full bg-current ${cameraStatus === "active" ? "animate-pulse" : ""}`} />
            {cameraStatus.replace("_", " ")}
          </span>
          <span className="text-[#94a3b8]">FPS <strong className="text-[#10b981]">{diagnostics.fps}</strong></span>
          <span className={handCount > 0 ? "text-[#00e676]" : "text-[#64748b]"}>
            {handCount}H · {spatialMode ? "SPATIAL" : settings.interactionMode.toUpperCase()}
          </span>
        </div>

        {!minimized && (
          <>
            {/* Navigation Tabs */}
            <div className="grid grid-cols-8 border-b border-[#26382d] bg-[#060b0e] text-[8px]">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`py-1.5 font-semibold uppercase tracking-wider transition-colors ${
                    activeTab === t.id
                      ? "border-b-2 border-[#00e676] bg-[#0a1a1d] text-[#00e676]"
                      : "text-[#7a9299] hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Body */}
            <div className="flex-1 space-y-2.5 overflow-y-auto p-3 text-[10px]">
              {/* Always-mounted hidden/visible video element so switching tabs never drops the camera stream */}
              <div className={activeTab === "overview" || activeTab === "camera" ? "relative aspect-[4/3] w-full overflow-hidden border border-[#2b4034] bg-[#020506]" : "sr-only"}>
                <video ref={videoRef} playsInline muted className={`h-full w-full object-cover ${settings.mirrorCamera ? "-scale-x-100" : ""}`} />
                <canvas ref={previewCanvasRef} width={640} height={480} className="pointer-events-none absolute inset-0 h-full w-full" />
                {cameraStatus === "active" && cameraBlocked && (
                <div className="pointer-events-none absolute inset-x-2 bottom-2 border border-[#fbbf24]/70 bg-black/85 px-2 py-1 text-center text-[9px] text-[#fde68a]">
                  Privacy shutter / covered lens detected — tracking suppressed
                </div>
              )}
              {cameraStatus !== "active" && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#030709]/92 px-3 text-center">
                    <Camera className="mb-1.5 h-6 w-6 text-[#10b981]/75" />
                    <p className="text-[10px] font-semibold uppercase text-white">
                      {cameraStatus === "requesting" ? "Requesting permission..." : cameraStatus === "initializing_model" ? "Loading MediaPipe model..." : cameraStatus === "denied" ? "Permission denied" : "Camera inactive"}
                    </p>
                    {cameraError && <p className="mt-1 text-[9px] text-[#c92a2a]">{cameraError}</p>}
                    <p className="mt-1.5 flex items-center gap-1 text-[8px] text-[#64748b]">
                      <ShieldCheck className="h-3 w-3 text-[#00e676]" /> Local processing only · Never uploaded
                    </p>
                  </div>
                )}
              </div>

              {adaptiveAlert && (
                <div className="flex items-start justify-between gap-2 border border-[#9ab8a3]/50 bg-[#9ab8a3]/10 p-2 text-[9px]">
                  <div>
                    <p className="font-semibold text-[#9ab8a3]">{adaptiveAlert.message}</p>
                    <p className="text-[#cbd5e1]">{adaptiveAlert.recommendation}</p>
                  </div>
                  <button type="button" onClick={() => setAdaptiveAlert(null)} className="text-[#94a3b8] hover:text-white">×</button>
                </div>
              )}

              {/* VOICE — DOOM INTELLIGENCE */}
              {activeTab === "voice" && <DoomIntelligenceTab lastInputSource="voice" />}

              {/* OVERVIEW */}
              {activeTab === "overview" && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="border border-[#1a2f36] bg-[#08140d] p-2">
                      <span className="text-[8px] uppercase text-[#64748b]">Active Gesture</span>
                      <p className="mt-0.5 truncate font-bold text-[#00e676]">{GESTURE_LABELS[gesture].name}</p>
                      <p className="truncate text-[9px] text-[#94a3b8]">{Math.round(confidence * 100)}% conf · {navActive ? "ON" : "PAUSED"}</p>
                    </div>
                    <div className="border border-[#1a2f36] bg-[#08140d] p-2">
                      <span className="text-[8px] uppercase text-[#64748b]">Module / Cursor</span>
                      <p className="mt-0.5 truncate font-bold text-[#10b981]">{activeModule.label}</p>
                      <p className="text-[9px] text-[#94a3b8]">
                        {cursorCoords ? `${Math.round(cursorCoords.x * 100)}%, ${Math.round(cursorCoords.y * 100)}%` : "Standby"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 border border-[#24382c] bg-[#08130c] p-1.5">
                    <span className="text-[8px] font-bold uppercase text-[#8fa196]">Gauntlet Mode</span>
                    <div className="flex items-center gap-1">
                      {(["holographic", "mechanical", "combat_hud"] as ArmourMode[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updateSettings({ armourEnabled: true, armourMode: m })}
                          className={`border px-1.5 py-0.5 text-[8px] font-bold uppercase ${
                            settings.armourEnabled && settings.armourMode === m
                              ? "border-[#00e676] bg-[#163122] text-[#00e676]"
                              : "border-[#2a3f32] bg-[#060f09] text-[#8fa196] hover:text-white"
                          }`}
                        >
                          {m === "holographic" ? "Holo" : m === "mechanical" ? "Armour" : "Doom"}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => updateSettings({ armourEnabled: !settings.armourEnabled })}
                        className={`border px-1.5 py-0.5 text-[8px] font-bold uppercase ${
                          settings.armourEnabled
                            ? "border-[#00e676]/60 text-[#00e676]"
                            : "border-[#475569] text-[#64748b]"
                        }`}
                      >
                        {settings.armourEnabled ? "ON" : "OFF"}
                      </button>
                    </div>
                  </div>
                  {framingMessage && cameraStatus === "active" && (
                    <p className="text-[9px] text-[#7dd3fc]">{framingMessage}</p>
                  )}
                  <div className="flex gap-2">
                    {cameraStatus === "active" || cameraStatus === "requesting" || cameraStatus === "initializing_model" ? (
                      <button type="button" onClick={stopCamera} className="inline-flex flex-1 items-center justify-center gap-1.5 border border-[#c92a2a]/60 bg-[#c92a2a]/15 py-1.5 font-bold uppercase text-[#c92a2a] hover:bg-[#c92a2a]/25">
                        <CameraOff className="h-3.5 w-3.5" /> Disable Camera
                      </button>
                    ) : (
                      <button type="button" onClick={() => startCamera()} className="inline-flex flex-1 items-center justify-center gap-1.5 border border-[#00e676]/70 bg-[#00e676]/15 py-1.5 font-bold uppercase text-[#00e676] hover:bg-[#00e676]/25">
                        <Camera className="h-3.5 w-3.5" /> Enable Camera
                      </button>
                    )}
                    <button type="button" onClick={() => setWizardOpen(true)} className="inline-flex items-center gap-1 border border-[#10b981]/50 bg-[#10b981]/10 px-2.5 py-1.5 font-semibold uppercase text-[#10b981]">
                      <SlidersHorizontal className="h-3.5 w-3.5" /> Calibrate
                    </button>
                  </div>
                </>
              )}

              {/* CAMERA */}
              {activeTab === "camera" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1.5 text-[9px]">
                    <div className="border border-[#1a2f36] bg-[#08140d] p-1.5">
                      <span className="text-[#64748b]">LUM</span>
                      <p className="font-bold text-white">{diagnostics.brightness}/255</p>
                    </div>
                    <div className="border border-[#1a2f36] bg-[#08140d] p-1.5">
                      <span className="text-[#64748b]">RES</span>
                      <p className="font-bold text-white">{diagnostics.resolution || "—"}</p>
                    </div>
                    <div className="border border-[#1a2f36] bg-[#08140d] p-1.5">
                      <span className="text-[#64748b]">INF</span>
                      <p className="font-bold text-[#10b981]">{diagnostics.inferenceMs}ms</p>
                    </div>
                  </div>
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      if (cameraStatus === "active") startCamera(e.target.value);
                    }}
                    className="w-full border border-[#2b4034] bg-[#070e11] px-2 py-1 text-[10px] text-white"
                  >
                    <option value="">Default Webcam</option>
                    {devices.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-[#cbd5e1]">
                      <input type="checkbox" checked={settings.mirrorCamera} onChange={(e) => updateSettings({ mirrorCamera: e.target.checked })} className="accent-[#00e676]" />
                      Mirror feed
                    </label>
                    <button type="button" onClick={() => startCamera()} className="inline-flex items-center gap-1 border border-[#10b981]/45 px-2 py-1 text-[9px] text-[#10b981]">
                      <RefreshCw className="h-3 w-3" /> Restart
                    </button>
                  </div>
                </div>
              )}

              {/* TRACKING */}
              {activeTab === "tracking" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[9px] text-[#94a3b8]">
                      INTERACTION
                      <select
                        value={settings.interactionMode}
                        onChange={(e) => updateSettings({ interactionMode: e.target.value as "one_hand" | "two_hand" })}
                        className="mt-1 w-full border border-[#2b4034] bg-[#070e11] px-1.5 py-1 text-white"
                      >
                        <option value="two_hand">Two-Hand</option>
                        <option value="one_hand">One-Hand</option>
                      </select>
                    </label>
                    <label className="block text-[9px] text-[#94a3b8]">
                      HANDEDNESS
                      <select
                        value={settings.handednessMode}
                        onChange={(e) => updateSettings({ handednessMode: e.target.value as "auto" | "left" | "right" })}
                        className="mt-1 w-full border border-[#2b4034] bg-[#070e11] px-1.5 py-1 text-white"
                      >
                        <option value="auto">Auto</option>
                        <option value="right">Right-Handed</option>
                        <option value="left">Left-Handed</option>
                      </select>
                    </label>
                  </div>
                  <div className="space-y-1.5">
                    {handsSummary.length === 0 ? (
                      <p className="border border-dashed border-[#1f343c] p-3 text-center text-[#64748b]">No hands detected in frame.</p>
                    ) : (
                      handsSummary.map((h, i) => (
                        <div key={i} className="border border-[#1a2f36] bg-[#08140d] p-2 text-[9px]">
                          <div className="flex justify-between font-bold">
                            <span className="text-[#00e676]">{h.handedness} Hand</span>
                            <span className="text-[#10b981]">{Math.round(h.score * 100)}%</span>
                          </div>
                          <p className="text-[#94a3b8]">Pose: {h.gesture} · Angle: {h.palmAngleDeg}°</p>
                        </div>
                      ))
                    )}
                  </div>
                  <p className="text-[9px] text-[#64748b]">
                    Visibility: {diagnostics.handVisibilityPct}% · Interruptions: {diagnostics.interruptions} · Quality: {diagnostics.qualityRating}
                  </p>
                </div>
              )}

              {/* CURSOR */}
              {activeTab === "cursor" && (
                <div className="space-y-2 text-[9px]">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["precision", "balanced", "fast"] as TrackingPreset[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => applyPreset(p)}
                        className={`border py-1 font-bold uppercase ${
                          settings.preset === p
                            ? "border-[#00e676] bg-[#00e676]/15 text-[#00e676]"
                            : "border-[#2b4034] bg-[#08140d] text-[#94a3b8]"
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <label className="block">
                    <div className="flex justify-between"><span>SENSITIVITY X</span><span className="text-[#10b981]">{settings.sensitivityX.toFixed(2)}×</span></div>
                    <input type="range" min={0.5} max={2.2} step={0.05} value={settings.sensitivityX} onChange={(e) => updateSettings({ sensitivityX: Number(e.target.value) })} className="w-full accent-[#00e676]" />
                  </label>
                  <label className="block">
                    <div className="flex justify-between"><span>SENSITIVITY Y</span><span className="text-[#10b981]">{settings.sensitivityY.toFixed(2)}×</span></div>
                    <input type="range" min={0.5} max={2.2} step={0.05} value={settings.sensitivityY} onChange={(e) => updateSettings({ sensitivityY: Number(e.target.value) })} className="w-full accent-[#00e676]" />
                  </label>
                  <label className="block">
                    <div className="flex justify-between"><span>SMOOTHING</span><span className="text-[#10b981]">{settings.cursorSmoothing.toFixed(2)}</span></div>
                    <input type="range" min={0.12} max={0.72} step={0.02} value={settings.cursorSmoothing} onChange={(e) => updateSettings({ cursorSmoothing: Number(e.target.value) })} className="w-full accent-[#00e676]" />
                  </label>
                  <label className="block">
                    <div className="flex justify-between"><span>DEAD ZONE</span><span className="text-[#10b981]">{settings.deadZone.toFixed(3)}</span></div>
                    <input type="range" min={0.001} max={0.015} step={0.001} value={settings.deadZone} onChange={(e) => updateSettings({ deadZone: Number(e.target.value) })} className="w-full accent-[#00e676]" />
                  </label>
                  <div className="flex flex-wrap gap-3 pt-1 text-[#cbd5e1]">
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={settings.highContrastCursor} onChange={(e) => updateSettings({ highContrastCursor: e.target.checked })} className="accent-[#10b981]" />
                      High-contrast cursor
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={settings.reducedMotion} onChange={(e) => updateSettings({ reducedMotion: e.target.checked })} className="accent-[#10b981]" />
                      Reduced motion
                    </label>
                  </div>
                </div>
              )}

              {/* GESTURES */}
              {activeTab === "gestures" && (
                <div className="space-y-2">
                  <div className="max-h-[210px] space-y-1 overflow-y-auto pr-1">
                    {(Object.keys(settings.gestureMappings) as Array<Exclude<GestureType, "NONE">>).map((gKey) => {
                      const cfg = settings.gestureMappings[gKey];
                      return (
                        <div key={gKey} className="flex items-center justify-between gap-1.5 border border-[#192f36] bg-[#08140d] px-2 py-1 text-[9px]">
                          <label className="flex min-w-0 flex-1 items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={cfg.enabled}
                              onChange={(e) =>
                                updateSettings({
                                  gestureMappings: {
                                    ...settings.gestureMappings,
                                    [gKey]: { ...cfg, enabled: e.target.checked },
                                  },
                                })
                              }
                              className="accent-[#00e676]"
                            />
                            <span className="truncate text-white">{GESTURE_LABELS[gKey].name}</span>
                          </label>
                          <select
                            value={cfg.action}
                            onChange={(e) =>
                              updateSettings({
                                gestureMappings: {
                                  ...settings.gestureMappings,
                                  [gKey]: { ...cfg, action: e.target.value as GestureActionId },
                                },
                              })
                            }
                            className="border border-[#1d3842] bg-[#050b0e] px-1 py-0.5 text-[9px] text-[#10b981]"
                          >
                            {ACTION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                  {/* Experimental local template recorder */}
                  <div className="border-t border-[#26382d] pt-2 text-[9px]">
                    <p className="mb-1 text-[#7dd3c8]">Experimental Custom Template (local landmarks only)</p>
                    <div className="flex gap-1">
                      <input value={customTplName} onChange={(e) => setCustomTplName(e.target.value)} placeholder="Gesture name" className="min-w-0 flex-1 border border-[#1d3842] bg-[#060d10] px-1.5 py-1 text-white" />
                      <select value={customTplAction} onChange={(e) => setCustomTplAction(e.target.value as GestureActionId)} className="border border-[#1d3842] bg-[#060d10] px-1 text-[#10b981]">
                        {ACTION_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                      </select>
                      <button type="button" onClick={recordCustomTemplate} className="border border-[#00e676]/60 bg-[#00e676]/10 px-2 text-[#00e676]" title="Record current visible hand pose">
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    {settings.customTemplates.length > 0 && (
                      <div className="mt-1.5 space-y-1">
                        {settings.customTemplates.map((tpl) => (
                          <div key={tpl.id} className="flex items-center justify-between border border-[#1d3842] px-1.5 py-0.5 text-[#cbd5e1]">
                            <span>{tpl.name} → {tpl.action}</span>
                            <button type="button" onClick={() => updateSettings({ customTemplates: settings.customTemplates.filter((t) => t.id !== tpl.id) })} className="text-[#c92a2a]">×</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* CALIBRATION */}
              {activeTab === "calibration" && (
                <div className="space-y-2.5 text-[10px]">
                  <button type="button" onClick={() => setWizardOpen(true)} className="w-full border border-[#00e676]/70 bg-[#00e676]/15 py-2 font-bold uppercase tracking-[0.12em] text-[#00e676] hover:bg-[#00e676]/25">
                    Launch Holographic Calibration
                  </button>
                  <label className="flex items-center justify-between border border-[#1a2f36] bg-[#08140d] px-2.5 py-2 text-[9px]">
                    <span>Automatic Adaptive Recalibration</span>
                    <input type="checkbox" checked={settings.autoRecalibrate} onChange={(e) => updateSettings({ autoRecalibrate: e.target.checked })} className="accent-[#00e676]" />
                  </label>
                  <button type="button" onClick={() => updateSettings({ spatialBounds: DEFAULT_AIR_SETTINGS.spatialBounds, thresholds: DEFAULT_AIR_SETTINGS.thresholds })} className="w-full border border-[#24414a] py-1.5 text-[9px] uppercase text-[#cbd5e1] hover:border-[#10b981]">
                    Reset Calibration Defaults
                  </button>
                  <div className="space-y-1">
                    <p className="text-[9px] uppercase text-[#64748b]">Calibration History ({activeProfile.calibrationHistory.length})</p>
                    {activeProfile.calibrationHistory.length === 0 ? (
                      <p className="text-[9px] text-[#64748b]">No completed calibration runs yet.</p>
                    ) : (
                      activeProfile.calibrationHistory.map((h) => (
                        <div key={h.id} className="flex justify-between border border-[#192f36] bg-[#08140d] px-2 py-1 text-[9px]">
                          <span>Score {h.overallDiagnosticScore}/100 ({h.recommendedPreset})</span>
                          <span className="text-[#64748b]">{h.fps} FPS</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* PROFILES */}
              {activeTab === "profiles" && (
                <div className="space-y-2 text-[10px]">
                  <p className="text-[9px] text-[#64748b]">Local non-biometric preference profiles only.</p>
                  <div className="flex gap-1.5">
                    <input value={newProfileName} onChange={(e) => setNewProfileName(e.target.value)} placeholder="New profile name" className="min-w-0 flex-1 border border-[#2b4034] bg-[#070e11] px-2 py-1 text-white" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newProfileName.trim()) return;
                        const p = createProfile(newProfileName, settings);
                        setProfileState((prev) => ({ profiles: [...prev.profiles, p], activeId: p.id }));
                        setNewProfileName("");
                      }}
                      className="border border-[#00e676]/60 bg-[#00e676]/10 px-2.5 text-[#00e676]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {profileState.profiles.map((p) => (
                      <div key={p.id} className={`flex items-center justify-between border px-2 py-1.5 ${p.id === profileState.activeId ? "border-[#00e676]/60 bg-[#00e676]/10" : "border-[#1a2f36] bg-[#08140d]"}`}>
                        <button type="button" onClick={() => setProfileState((prev) => ({ ...prev, activeId: p.id }))} className="truncate text-left font-medium text-white">
                          {p.name}
                        </button>
                        {profileState.profiles.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileState((prev) => {
                                const rest = prev.profiles.filter((x) => x.id !== p.id);
                                return { profiles: rest, activeId: rest[0].id };
                              })
                            }
                            className="text-[#c92a2a] hover:text-white"
                            aria-label={`Delete profile ${p.name}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {!minimized && !expanded && (
          <div onPointerDown={startResize} className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize border-b-2 border-r-2 border-[#10b981]/60" title="Resize" />
        )}
      </section>
    </>
  );
}
