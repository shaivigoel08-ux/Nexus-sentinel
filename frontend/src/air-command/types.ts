export interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

export type HandednessLabel = "Left" | "Right" | "Unknown";

export interface TrackedHand {
  landmarks: HandLandmark[];
  handedness: HandednessLabel;
  score: number;
}

export type GestureType =
  | "NONE"
  | "OPEN_PALM"
  | "CLOSED_FIST"
  | "INDEX_FINGER"
  | "PINCH"
  | "DOUBLE_PINCH"
  | "TWO_FINGERS"
  | "THREE_FINGERS"
  | "THUMBS_UP"
  | "THUMBS_DOWN"
  | "SWIPE_LEFT"
  | "SWIPE_RIGHT"
  | "SWIPE_UP"
  | "SWIPE_DOWN"
  | "OK_SIGN"
  | "OPEN_BOTH_PALMS"
  | "TWO_HAND_PINCH"
  | "TWO_HANDS_SPREAD"
  | "TWO_HANDS_TOGETHER"
  | "ROTATE_BOTH_WRISTS"
  | "HOLD_PALM_STEADY";

export type GestureActionId =
  | "none"
  | "activate_mode"
  | "pause_mode"
  | "cursor_move"
  | "click"
  | "double_click"
  | "navigate_mode"
  | "scroll_mode"
  | "confirm"
  | "cancel"
  | "prev_module"
  | "next_module"
  | "scroll_up"
  | "scroll_down"
  | "activate_selected"
  | "spatial_mode"
  | "manipulate_object"
  | "zoom_in"
  | "zoom_out"
  | "rotate_3d"
  | "freeze_cursor";

export type TrackingPreset = "precision" | "balanced" | "fast";
export type InteractionMode = "one_hand" | "two_hand";
export type HandednessMode = "auto" | "left" | "right";
export type ArmourMode = "holographic" | "mechanical" | "combat_hud";

export type CameraStatus =
  | "off"
  | "requesting"
  | "initializing_model"
  | "active"
  | "denied"
  | "error"
  | "disconnected";

export interface SpatialBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface PersonalizedThresholds {
  pinchRatio: number;
  swipeDistance: number;
  swipeVelocity: number;
  spreadDelta: number;
  steadyVariance: number;
  calibratedAt: string | null;
}

export interface GestureConfig {
  enabled: boolean;
  action: GestureActionId;
  minConfidence: number;
  holdMs: number;
  cooldownMs: number;
}

export interface CustomGestureTemplate {
  id: string;
  name: string;
  action: GestureActionId;
  /** Normalized wrist-relative flattened 21-landmark unit vector (no raw video stored). */
  vector: number[];
  sampleCount: number;
  createdAt: string;
}

export interface AirCommandSettings {
  preset: TrackingPreset;
  sensitivityX: number; // 0.5 .. 2.2
  sensitivityY: number; // 0.5 .. 2.2
  sensitivity: number; // global gesture sensitivity 0.5 .. 2.0
  acceleration: number; // 0.8 .. 1.8
  cursorSmoothing: number; // 0.12 .. 0.72
  deadZone: number; // 0.001 .. 0.015
  cooldownMs: number; // 300 .. 1800
  mirrorCamera: boolean;
  highContrastCursor: boolean;
  reducedMotion: boolean;
  autoRecalibrate: boolean;
  interactionMode: InteractionMode;
  handednessMode: HandednessMode;
  armourEnabled: boolean;
  armourMode: ArmourMode;
  spatialBounds: SpatialBounds;
  thresholds: PersonalizedThresholds;
  gestureMappings: Record<Exclude<GestureType, "NONE">, GestureConfig>;
  customTemplates: CustomGestureTemplate[];
}

export interface AirCommandModule {
  href: string;
  label: string;
  code: string;
}

export const AIR_COMMAND_MODULES: AirCommandModule[] = [
  { href: "/", label: "Command Center", code: "01" },
  { href: "/threat-intel", label: "Threat Intelligence", code: "02" },
  { href: "/network", label: "Network Visualization", code: "03" },
  { href: "/analytics", label: "Security Analytics", code: "04" },
  { href: "/incidents", label: "Incident Management", code: "05" },
  { href: "/intelligence", label: "AI Intelligence", code: "06" },
  { href: "/telemetry", label: "Telemetry", code: "07" },
  { href: "/simulation", label: "Simulation Control", code: "08" },
  { href: "/detection", label: "Threat Detection", code: "09" },
  { href: "/reports", label: "Security Reports", code: "10" },
  { href: "/response", label: "SOAR / Response", code: "11" },
  { href: "/ml-explainability", label: "ML Explainability", code: "12" },
  { href: "/audit", label: "Audit & Ledger", code: "13" },
];

export const GESTURE_LABELS: Record<GestureType, { name: string; defaultAction: GestureActionId; description: string }> = {
  NONE: { name: "STANDBY", defaultAction: "none", description: "No gesture detected" },
  OPEN_PALM: { name: "OPEN PALM", defaultAction: "activate_mode", description: "Activate gesture mode" },
  CLOSED_FIST: { name: "CLOSED FIST", defaultAction: "pause_mode", description: "Pause interaction" },
  INDEX_FINGER: { name: "INDEX FINGER", defaultAction: "cursor_move", description: "Control virtual cursor" },
  PINCH: { name: "PINCH", defaultAction: "click", description: "Click / select element" },
  DOUBLE_PINCH: { name: "DOUBLE PINCH", defaultAction: "double_click", description: "Double click element" },
  TWO_FINGERS: { name: "TWO FINGERS", defaultAction: "navigate_mode", description: "Navigation mode" },
  THREE_FINGERS: { name: "THREE FINGERS", defaultAction: "scroll_mode", description: "Scroll mode" },
  THUMBS_UP: { name: "THUMBS UP", defaultAction: "confirm", description: "Confirm / enable" },
  THUMBS_DOWN: { name: "THUMBS DOWN", defaultAction: "cancel", description: "Cancel / pause" },
  SWIPE_LEFT: { name: "SWIPE LEFT", defaultAction: "prev_module", description: "Previous module" },
  SWIPE_RIGHT: { name: "SWIPE RIGHT", defaultAction: "next_module", description: "Next module" },
  SWIPE_UP: { name: "SWIPE UP", defaultAction: "scroll_up", description: "Scroll page up" },
  SWIPE_DOWN: { name: "SWIPE DOWN", defaultAction: "scroll_down", description: "Scroll page down" },
  OK_SIGN: { name: "OK SIGN", defaultAction: "activate_selected", description: "Activate selected element" },
  OPEN_BOTH_PALMS: { name: "OPEN BOTH PALMS", defaultAction: "spatial_mode", description: "Toggle advanced spatial mode" },
  TWO_HAND_PINCH: { name: "TWO-HAND PINCH", defaultAction: "manipulate_object", description: "Object manipulation" },
  TWO_HANDS_SPREAD: { name: "HANDS APART", defaultAction: "zoom_in", description: "Zoom in / expand 3D view" },
  TWO_HANDS_TOGETHER: { name: "HANDS TOGETHER", defaultAction: "zoom_out", description: "Zoom out / minimize 3D view" },
  ROTATE_BOTH_WRISTS: { name: "ROTATE WRISTS", defaultAction: "rotate_3d", description: "Rotate supported 3D object" },
  HOLD_PALM_STEADY: { name: "HOLD PALM STEADY", defaultAction: "freeze_cursor", description: "Freeze virtual cursor" },
};

export const PRESET_CONFIGS: Record<
  TrackingPreset,
  { label: string; smoothing: number; sensitivityX: number; sensitivityY: number; deadZone: number; acceleration: number }
> = {
  precision: { label: "Precision", smoothing: 0.18, sensitivityX: 0.9, sensitivityY: 0.9, deadZone: 0.006, acceleration: 0.95 },
  balanced: { label: "Balanced", smoothing: 0.34, sensitivityX: 1.15, sensitivityY: 1.15, deadZone: 0.004, acceleration: 1.15 },
  fast: { label: "Fast", smoothing: 0.56, sensitivityX: 1.5, sensitivityY: 1.4, deadZone: 0.002, acceleration: 1.45 },
};

export const DEFAULT_THRESHOLDS: PersonalizedThresholds = {
  pinchRatio: 0.38,
  swipeDistance: 0.2,
  swipeVelocity: 0.58,
  spreadDelta: 0.13,
  steadyVariance: 0.008,
  calibratedAt: null,
};

export function createDefaultGestureMappings(): Record<Exclude<GestureType, "NONE">, GestureConfig> {
  const keys = Object.keys(GESTURE_LABELS).filter((k) => k !== "NONE") as Array<Exclude<GestureType, "NONE">>;
  const out = {} as Record<Exclude<GestureType, "NONE">, GestureConfig>;
  for (const k of keys) {
    out[k] = {
      enabled: true,
      action: GESTURE_LABELS[k].defaultAction,
      minConfidence: k === "PINCH" || k === "DOUBLE_PINCH" ? 0.68 : 0.6,
      holdMs: k === "HOLD_PALM_STEADY" ? 750 : 120,
      cooldownMs: k === "PINCH" ? 450 : 800,
    };
  }
  return out;
}

export const DEFAULT_AIR_SETTINGS: AirCommandSettings = {
  preset: "balanced",
  sensitivityX: 1.15,
  sensitivityY: 1.15,
  sensitivity: 1.0,
  acceleration: 1.15,
  cursorSmoothing: 0.34,
  deadZone: 0.004,
  cooldownMs: 750,
  mirrorCamera: true,
  highContrastCursor: false,
  reducedMotion: false,
  autoRecalibrate: true,
  interactionMode: "two_hand",
  handednessMode: "auto",
  armourEnabled: true,
  armourMode: "mechanical",
  spatialBounds: { xMin: 0.08, xMax: 0.92, yMin: 0.1, yMax: 0.9 },
  thresholds: { ...DEFAULT_THRESHOLDS },
  gestureMappings: createDefaultGestureMappings(),
  customTemplates: [],
};

export interface HandBBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

export interface HandSummary {
  handedness: HandednessLabel;
  score: number;
  palmAngleDeg: number;
  bbox: HandBBox;
  gesture: GestureType;
}

export interface GestureFrameResult {
  gesture: GestureType;
  confidence: number;
  cursor: { x: number; y: number } | null;
  cursorFrozen: boolean;
  pinchActive: boolean;
  spatialModeActive: boolean;
  triggeredAction: GestureActionId | null;
  triggeredGesture: GestureType | null;
  rotationDeltaDeg: number;
  scrollDeltaY: number;
  handCount: number;
  handsSummary: HandSummary[];
  velocity: number;
  customMatchName: string | null;
}

export interface DiagnosticSnapshot {
  brightness: number; // 0..255 sampled locally
  fps: number;
  inferenceMs: number;
  handVisibilityPct: number;
  avgConfidence: number;
  jitterPx: number;
  interruptions: number;
  resolution: string;
  qualityRating: "OPTIMAL" | "FAIR" | "POOR";
}

export interface AdaptiveAlert {
  id: string;
  code: "poor_lighting" | "hand_out_of_frame" | "excessive_jitter" | "low_fps" | "repeated_pinch_errors";
  message: string;
  recommendation: string;
  autoAdjusted: boolean;
  timestamp: number;
}

export interface CalibrationResult {
  id: string;
  timestamp: string;
  overallDiagnosticScore: number; // 0..100 measured diagnostic score (NOT scientifically validated accuracy)
  trackingQuality: number;
  cursorAccuracy: number;
  fps: number;
  brightness: number;
  recommendedPreset: TrackingPreset;
  thresholds: PersonalizedThresholds;
  spatialBounds: SpatialBounds;
}

export interface GestureProfile {
  id: string;
  name: string;
  updatedAt: string;
  settings: AirCommandSettings;
  calibrationHistory: CalibrationResult[];
}

export interface GestureToast {
  id: number;
  gesture: GestureType;
  label: string;
  detail: string;
  timestamp: number;
}

export const HAND_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

export const FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;
