import type {
  AirCommandSettings,
  CustomGestureTemplate,
  GestureActionId,
  GestureFrameResult,
  GestureType,
  HandBBox,
  HandLandmark,
  HandSummary,
  TrackedHand,
} from "./types";

function dist2D(a: HandLandmark, b: HandLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function palmCenter(hand: HandLandmark[]): HandLandmark {
  const wrist = hand[0];
  const indexMcp = hand[5];
  const middleMcp = hand[9];
  const pinkyMcp = hand[17];
  return {
    x: (wrist.x + indexMcp.x + middleMcp.x + pinkyMcp.x) / 4,
    y: (wrist.y + indexMcp.y + middleMcp.y + pinkyMcp.y) / 4,
    z: (wrist.z + indexMcp.z + middleMcp.z + pinkyMcp.z) / 4,
  };
}

export function palmScale(hand: HandLandmark[]): number {
  return Math.max(0.05, dist2D(hand[0], hand[9]));
}

export function computeHandBBox(hand: HandLandmark[]): HandBBox {
  let xMin = 1;
  let yMin = 1;
  let xMax = 0;
  let yMax = 0;
  for (const p of hand) {
    if (p.x < xMin) xMin = p.x;
    if (p.y < yMin) yMin = p.y;
    if (p.x > xMax) xMax = p.x;
    if (p.y > yMax) yMax = p.y;
  }
  return { xMin: clamp01(xMin), yMin: clamp01(yMin), xMax: clamp01(xMax), yMax: clamp01(yMax) };
}

export function computePalmAngleDeg(hand: HandLandmark[]): number {
  const wrist = hand[0];
  const middleMcp = hand[9];
  return Math.round((Math.atan2(middleMcp.y - wrist.y, middleMcp.x - wrist.x) * 180) / Math.PI);
}

/**
 * Normalizes a 21-landmark hand pose into a wrist-relative unit vector
 * for lightweight, non-video, experimental local template matching.
 */
export function normalizeHandVector(hand: HandLandmark[]): number[] {
  if (hand.length < 21) return [];
  const wrist = hand[0];
  const scale = palmScale(hand);
  const vec: number[] = [];
  let normSq = 0;
  for (let i = 0; i < 21; i += 1) {
    const dx = (hand[i].x - wrist.x) / scale;
    const dy = (hand[i].y - wrist.y) / scale;
    const dz = (hand[i].z - wrist.z) / scale;
    vec.push(dx, dy, dz);
    normSq += dx * dx + dy * dy + dz * dz;
  }
  const norm = Math.sqrt(normSq) || 1;
  return vec.map((v) => v / norm);
}

export function matchCustomTemplate(
  hand: HandLandmark[],
  templates: CustomGestureTemplate[],
  minSimilarity = 0.94,
): CustomGestureTemplate | null {
  if (templates.length === 0 || hand.length < 21) return null;
  const v = normalizeHandVector(hand);
  let best: CustomGestureTemplate | null = null;
  let bestSim = minSimilarity;
  for (const tpl of templates) {
    if (tpl.vector.length !== v.length) continue;
    let dot = 0;
    for (let i = 0; i < v.length; i += 1) {
      dot += v[i] * tpl.vector[i];
    }
    if (dot > bestSim) {
      bestSim = dot;
      best = tpl;
    }
  }
  return best;
}

export interface FingerStates {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
  thumbDirection: "up" | "down" | "neutral";
}

export function getFingerStates(hand: HandLandmark[]): FingerStates {
  const wrist = hand[0];
  const scale = palmScale(hand);

  const isExtended = (tipIdx: number, pipIdx: number, mcpIdx: number): boolean => {
    const tipDist = dist2D(hand[tipIdx], wrist);
    const pipDist = dist2D(hand[pipIdx], wrist);
    const mcpDist = dist2D(hand[mcpIdx], wrist);
    return tipDist > pipDist * 1.12 && tipDist > mcpDist * 1.28;
  };

  const index = isExtended(8, 6, 5);
  const middle = isExtended(12, 10, 9);
  const ring = isExtended(16, 14, 13);
  const pinky = isExtended(20, 18, 17);

  const thumbTip = hand[4];
  const thumbIp = hand[3];
  const thumbMcp = hand[2];
  const thumbSpread = dist2D(thumbTip, hand[17]) > dist2D(thumbIp, hand[17]) * 1.08;
  const thumbLen = dist2D(thumbTip, wrist) > dist2D(thumbMcp, wrist) * 1.15;
  const thumb = thumbSpread || thumbLen;

  const dy = thumbTip.y - thumbMcp.y;
  let thumbDirection: "up" | "down" | "neutral" = "neutral";
  if (dy < -scale * 0.42) thumbDirection = "up";
  else if (dy > scale * 0.42) thumbDirection = "down";

  return { thumb, index, middle, ring, pinky, thumbDirection };
}

export function classifySingleHandPose(
  hand: HandLandmark[],
  sensitivity = 1.0,
  pinchRatioBase = 0.38,
): { gesture: GestureType; confidence: number; pinchRatio: number } {
  if (hand.length < 21) {
    return { gesture: "NONE", confidence: 0, pinchRatio: 1 };
  }

  const scale = palmScale(hand);
  const pinchDist = dist2D(hand[4], hand[8]);
  const pinchRatio = pinchDist / scale;
  const pinchThreshold = pinchRatioBase * Math.min(1.45, Math.max(0.65, sensitivity));

  const f = getFingerStates(hand);
  const extendedCount = [f.index, f.middle, f.ring, f.pinky].filter(Boolean).length;
  const otherExtendedCount = [f.middle, f.ring, f.pinky].filter(Boolean).length;

  // 1. Thumbs Up / Down (all 4 fingers curled, thumb strongly vertical)
  if (f.thumb && extendedCount === 0 && f.thumbDirection !== "neutral") {
    return {
      gesture: f.thumbDirection === "up" ? "THUMBS_UP" : "THUMBS_DOWN",
      confidence: 0.9,
      pinchRatio,
    };
  }

  // 2. OK Sign (thumb + index tips touch tightly while middle, ring, pinky are all extended)
  if (pinchRatio < pinchThreshold && otherExtendedCount === 3) {
    return {
      gesture: "OK_SIGN",
      confidence: Math.max(0.78, clamp01(1 - pinchRatio / (pinchThreshold * 1.4))),
      pinchRatio,
    };
  }

  // 3. Pinch (guard against closed fist where all tips curl tightly near thumb)
  if (pinchRatio < pinchThreshold && (otherExtendedCount >= 1 || pinchRatio < 0.22)) {
    const confidence = clamp01(1 - pinchRatio / (pinchThreshold * 1.35));
    return { gesture: "PINCH", confidence: Math.max(0.72, confidence), pinchRatio };
  }

  // 4. Closed Fist
  if (extendedCount === 0) {
    return { gesture: "CLOSED_FIST", confidence: 0.92, pinchRatio };
  }

  // 5. Index Finger (cursor control)
  if (f.index && !f.middle && !f.ring && !f.pinky) {
    return { gesture: "INDEX_FINGER", confidence: 0.91, pinchRatio };
  }

  // 6. Two Fingers (navigation mode)
  if (f.index && f.middle && !f.ring && !f.pinky) {
    return { gesture: "TWO_FINGERS", confidence: 0.89, pinchRatio };
  }

  // 7. Three Fingers (scroll mode)
  if (f.index && f.middle && f.ring && !f.pinky) {
    return { gesture: "THREE_FINGERS", confidence: 0.88, pinchRatio };
  }

  // 8. Open Palm
  if (extendedCount >= 4 && f.thumb) {
    return { gesture: "OPEN_PALM", confidence: 0.94, pinchRatio };
  }
  if (extendedCount === 4) {
    return { gesture: "OPEN_PALM", confidence: 0.84, pinchRatio };
  }

  return { gesture: "NONE", confidence: 0.35, pinchRatio };
}

interface WristSample {
  x: number;
  y: number;
  t: number;
}

export class AirCommandGestureEngine {
  private cursorX = 0.5;
  private cursorY = 0.5;
  private hasCursor = false;
  private cursorFrozen = false;
  private spatialModeActive = false;
  private pinchLatched = false;
  private lastPinchClickAt = -Infinity;
  private lastScrollY: number | null = null;
  private lastTwoHandAngle: number | null = null;
  private lastActionAt = new Map<GestureType, number>();
  private wristHistory: WristSample[] = [];
  private steadyHistory: WristSample[] = [];
  private twoHandHistory: Array<{ dist: number; t: number }> = [];
  private poseBuffer: Array<{ gesture: GestureType; t: number }> = [];

  reset() {
    this.hasCursor = false;
    this.cursorFrozen = false;
    this.spatialModeActive = false;
    this.pinchLatched = false;
    this.lastPinchClickAt = -Infinity;
    this.lastScrollY = null;
    this.lastTwoHandAngle = null;
    this.wristHistory = [];
    this.steadyHistory = [];
    this.twoHandHistory = [];
    this.poseBuffer = [];
    this.lastActionAt.clear();
  }

  private mapWithBounds(
    rawX: number,
    rawY: number,
    settings: AirCommandSettings,
  ): { x: number; y: number } {
    const b = settings.spatialBounds;
    const spanX = Math.max(0.15, b.xMax - b.xMin);
    const spanY = Math.max(0.15, b.yMax - b.yMin);
    const nx = ((rawX - b.xMin) / spanX - 0.5) * settings.sensitivityX + 0.5;
    const ny = ((rawY - b.yMin) / spanY - 0.5) * settings.sensitivityY + 0.5;
    return { x: clamp01(nx), y: clamp01(ny) };
  }

  private resolveAction(
    gesture: GestureType,
    confidence: number,
    now: number,
    settings: AirCommandSettings,
    ignoreGlobalGap = false,
  ): GestureActionId | null {
    if (gesture === "NONE") return null;
    const cfg = settings.gestureMappings[gesture];
    if (!cfg || !cfg.enabled || cfg.action === "none") return null;
    if (confidence < cfg.minConfidence) return null;

    const cooldown = Math.max(cfg.cooldownMs, settings.cooldownMs * 0.5);
    const prev = this.lastActionAt.get(gesture) ?? -Infinity;
    if (now - prev < cooldown) return null;

    if (!ignoreGlobalGap && gesture !== "PINCH" && gesture !== "DOUBLE_PINCH") {
      const anyRecent = Math.max(0, ...Array.from(this.lastActionAt.values()));
      if (now - anyRecent < Math.min(420, cooldown * 0.55)) return null;
    }

    this.lastActionAt.set(gesture, now);
    return cfg.action;
  }

  processTrackedHands(
    tracked: TrackedHand[],
    now: number,
    settings: AirCommandSettings,
  ): GestureFrameResult {
    // Filter by handedness preference when specified
    const filtered =
      settings.handednessMode === "auto"
        ? tracked
        : tracked.filter((h) => {
            if (h.handedness === "Unknown") return true;
            return settings.handednessMode === "left"
              ? h.handedness === "Left"
              : h.handedness === "Right";
          });
    const activeHands = filtered.length > 0 ? filtered : tracked;
    const handCount = activeHands.length;

    if (handCount === 0) {
      this.wristHistory = [];
      this.steadyHistory = [];
      this.twoHandHistory = [];
      this.poseBuffer = [];
      this.pinchLatched = false;
      this.lastScrollY = null;
      this.lastTwoHandAngle = null;
      return {
        gesture: "NONE",
        confidence: 0,
        cursor: null,
        cursorFrozen: this.cursorFrozen,
        pinchActive: false,
        spatialModeActive: this.spatialModeActive,
        triggeredAction: null,
        triggeredGesture: null,
        rotationDeltaDeg: 0,
        scrollDeltaY: 0,
        handCount: 0,
        handsSummary: [],
        velocity: 0,
        customMatchName: null,
      };
    }

    const sens = Math.min(2, Math.max(0.5, settings.sensitivity));
    const handsSummary: HandSummary[] = activeHands.map((h) => {
      const pose = classifySingleHandPose(h.landmarks, sens, settings.thresholds.pinchRatio);
      return {
        handedness: h.handedness,
        score: h.score,
        palmAngleDeg: computePalmAngleDeg(h.landmarks),
        bbox: computeHandBBox(h.landmarks),
        gesture: pose.gesture,
      };
    });

    // ---- Two-hand spatial gestures ----
    if (settings.interactionMode === "two_hand" && handCount >= 2) {
      const c1 = palmCenter(activeHands[0].landmarks);
      const c2 = palmCenter(activeHands[1].landmarks);
      const p1 = handsSummary[0].gesture;
      const p2 = handsSummary[1].gesture;
      const span = dist2D(c1, c2);
      const lineAngleDeg = (Math.atan2(c2.y - c1.y, c2.x - c1.x) * 180) / Math.PI;

      // Two-hand pinch -> object manipulation
      if (p1 === "PINCH" && p2 === "PINCH") {
        const action = this.resolveAction("TWO_HAND_PINCH", 0.9, now, settings);
        if (action) {
          return {
            gesture: "TWO_HAND_PINCH",
            confidence: 0.9,
            cursor: this.hasCursor ? { x: this.cursorX, y: this.cursorY } : null,
            cursorFrozen: this.cursorFrozen,
            pinchActive: true,
            spatialModeActive: true,
            triggeredAction: action,
            triggeredGesture: "TWO_HAND_PINCH",
            rotationDeltaDeg: 0,
            scrollDeltaY: 0,
            handCount,
            handsSummary,
            velocity: 0,
            customMatchName: null,
          };
        }
      }

      // Open both palms -> advanced spatial mode
      if (p1 === "OPEN_PALM" && p2 === "OPEN_PALM") {
        const action = this.resolveAction("OPEN_BOTH_PALMS", 0.92, now, settings);
        if (action) {
          this.spatialModeActive = !this.spatialModeActive;
          return {
            gesture: "OPEN_BOTH_PALMS",
            confidence: 0.92,
            cursor: this.hasCursor ? { x: this.cursorX, y: this.cursorY } : null,
            cursorFrozen: this.cursorFrozen,
            pinchActive: false,
            spatialModeActive: this.spatialModeActive,
            triggeredAction: action,
            triggeredGesture: "OPEN_BOTH_PALMS",
            rotationDeltaDeg: 0,
            scrollDeltaY: 0,
            handCount,
            handsSummary,
            velocity: 0,
            customMatchName: null,
          };
        }
      }

      // Wrist rotation delta between both palms
      let rotationDeltaDeg = 0;
      if (this.lastTwoHandAngle !== null) {
        let delta = lineAngleDeg - this.lastTwoHandAngle;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        if (Math.abs(delta) > 4.5 && Math.abs(delta) < 40) {
          rotationDeltaDeg = Math.round(delta);
        }
      }
      this.lastTwoHandAngle = lineAngleDeg;
      if (rotationDeltaDeg !== 0) {
        const action = this.resolveAction("ROTATE_BOTH_WRISTS", 0.85, now, settings, true);
        if (action) {
          return {
            gesture: "ROTATE_BOTH_WRISTS",
            confidence: 0.85,
            cursor: this.hasCursor ? { x: this.cursorX, y: this.cursorY } : null,
            cursorFrozen: this.cursorFrozen,
            pinchActive: false,
            spatialModeActive: this.spatialModeActive,
            triggeredAction: action,
            triggeredGesture: "ROTATE_BOTH_WRISTS",
            rotationDeltaDeg,
            scrollDeltaY: 0,
            handCount,
            handsSummary,
            velocity: 0,
            customMatchName: null,
          };
        }
      }

      // Hands moving apart / together -> zoom in / out
      this.twoHandHistory.push({ dist: span, t: now });
      this.twoHandHistory = this.twoHandHistory.filter((s) => now - s.t <= 500);
      if (this.twoHandHistory.length >= 4) {
        const delta = span - this.twoHandHistory[0].dist;
        const spreadThresh = settings.thresholds.spreadDelta / sens;
        if (delta > spreadThresh) {
          const action = this.resolveAction("TWO_HANDS_SPREAD", clamp01(0.75 + Math.abs(delta)), now, settings);
          if (action) {
            this.twoHandHistory = [];
            return {
              gesture: "TWO_HANDS_SPREAD",
              confidence: clamp01(0.75 + Math.abs(delta)),
              cursor: null,
              cursorFrozen: this.cursorFrozen,
              pinchActive: false,
              spatialModeActive: this.spatialModeActive,
              triggeredAction: action,
              triggeredGesture: "TWO_HANDS_SPREAD",
              rotationDeltaDeg: 0,
              scrollDeltaY: 0,
              handCount,
              handsSummary,
              velocity: 0,
              customMatchName: null,
            };
          }
        }
        if (delta < -spreadThresh) {
          const action = this.resolveAction("TWO_HANDS_TOGETHER", clamp01(0.75 + Math.abs(delta)), now, settings);
          if (action) {
            this.twoHandHistory = [];
            return {
              gesture: "TWO_HANDS_TOGETHER",
              confidence: clamp01(0.75 + Math.abs(delta)),
              cursor: null,
              cursorFrozen: this.cursorFrozen,
              pinchActive: false,
              spatialModeActive: this.spatialModeActive,
              triggeredAction: action,
              triggeredGesture: "TWO_HANDS_TOGETHER",
              rotationDeltaDeg: 0,
              scrollDeltaY: 0,
              handCount,
              handsSummary,
              velocity: 0,
              customMatchName: null,
            };
          }
        }
      }
    } else {
      this.twoHandHistory = [];
      this.lastTwoHandAngle = null;
    }

    // ---- Primary single hand tracking ----
    const primary = activeHands[0].landmarks;
    const center = palmCenter(primary);
    const screenX = settings.mirrorCamera ? 1 - center.x : center.x;

    this.wristHistory.push({ x: screenX, y: center.y, t: now });
    this.wristHistory = this.wristHistory.filter((s) => now - s.t <= 360);

    const pose = classifySingleHandPose(primary, sens, settings.thresholds.pinchRatio);
    const customMatch = matchCustomTemplate(primary, settings.customTemplates);

    // Velocity estimation
    let velocity = 0;
    if (this.wristHistory.length >= 2) {
      const oldest = this.wristHistory[0];
      const dtSec = Math.max(0.05, (now - oldest.t) / 1000);
      velocity = Math.hypot(screenX - oldest.x, center.y - oldest.y) / dtSec;
    }

    // Cursor positioning with spatial bounds, dead-zone & adaptive acceleration
    const indexTip = primary[8];
    const rawTipX = settings.mirrorCamera ? 1 - indexTip.x : indexTip.x;
    const mapped = this.mapWithBounds(rawTipX, indexTip.y, settings);

    let cursor: { x: number; y: number } | null = null;
    if (!this.cursorFrozen && (pose.gesture === "INDEX_FINGER" || pose.gesture === "PINCH" || pose.gesture === "OK_SIGN")) {
      if (!this.hasCursor) {
        this.cursorX = mapped.x;
        this.cursorY = mapped.y;
        this.hasCursor = true;
      } else {
        const dx = mapped.x - this.cursorX;
        const dy = mapped.y - this.cursorY;
        const mag = Math.hypot(dx, dy);
        if (mag > settings.deadZone) {
          const accelBoost = Math.min(1.5, 1 + Math.max(0, mag - 0.05) * (settings.acceleration - 0.7));
          const alpha = Math.min(0.82, Math.max(0.1, settings.cursorSmoothing * accelBoost));
          this.cursorX = clamp01(this.cursorX + dx * alpha);
          this.cursorY = clamp01(this.cursorY + dy * alpha);
        }
      }
      cursor = { x: this.cursorX, y: this.cursorY };
    } else if (this.hasCursor) {
      cursor = { x: this.cursorX, y: this.cursorY };
    }

    // Three-finger vertical scroll delta
    let scrollDeltaY = 0;
    if (pose.gesture === "THREE_FINGERS") {
      if (this.lastScrollY !== null) {
        const dy = center.y - this.lastScrollY;
        if (Math.abs(dy) > 0.008) {
          scrollDeltaY = Math.round(dy * 900 * sens);
        }
      }
      this.lastScrollY = center.y;
    } else {
      this.lastScrollY = null;
    }

    // Hold palm steady -> freeze/unfreeze virtual cursor
    if (pose.gesture === "OPEN_PALM") {
      this.steadyHistory.push({ x: screenX, y: center.y, t: now });
      this.steadyHistory = this.steadyHistory.filter((s) => now - s.t <= 950);
      if (this.steadyHistory.length >= 6) {
        const xs = this.steadyHistory.map((s) => s.x);
        const ys = this.steadyHistory.map((s) => s.y);
        const spread = Math.max(
          Math.max(...xs) - Math.min(...xs),
          Math.max(...ys) - Math.min(...ys),
        );
        if (spread < settings.thresholds.steadyVariance * 3) {
          const action = this.resolveAction("HOLD_PALM_STEADY", 0.9, now, settings);
          if (action) {
            this.cursorFrozen = !this.cursorFrozen;
            this.steadyHistory = [];
            return {
              gesture: "HOLD_PALM_STEADY",
              confidence: 0.9,
              cursor,
              cursorFrozen: this.cursorFrozen,
              pinchActive: false,
              spatialModeActive: this.spatialModeActive,
              triggeredAction: action,
              triggeredGesture: "HOLD_PALM_STEADY",
              rotationDeltaDeg: 0,
              scrollDeltaY: 0,
              handCount,
              handsSummary,
              velocity,
              customMatchName: null,
            };
          }
        }
      }
    } else {
      this.steadyHistory = [];
    }

    // Swipes (horizontal & vertical)
    if (pose.gesture !== "PINCH" && pose.gesture !== "OK_SIGN" && this.wristHistory.length >= 4) {
      const oldest = this.wristHistory[0];
      const dx = screenX - oldest.x;
      const dy = center.y - oldest.y;
      const dt = Math.max(80, now - oldest.t);
      const vx = dx / (dt / 1000);
      const vy = dy / (dt / 1000);
      const distThresh = settings.thresholds.swipeDistance / sens;
      const velThresh = settings.thresholds.swipeVelocity / sens;

      if (Math.abs(dx) > distThresh && Math.abs(vx) > velThresh && Math.abs(dy) < 0.18) {
        const sg: GestureType = dx > 0 ? "SWIPE_RIGHT" : "SWIPE_LEFT";
        const action = this.resolveAction(sg, clamp01(0.72 + Math.min(0.25, Math.abs(dx))), now, settings);
        if (action) {
          this.wristHistory = [];
          return {
            gesture: sg,
            confidence: clamp01(0.72 + Math.min(0.25, Math.abs(dx))),
            cursor,
            cursorFrozen: this.cursorFrozen,
            pinchActive: false,
            spatialModeActive: this.spatialModeActive,
            triggeredAction: action,
            triggeredGesture: sg,
            rotationDeltaDeg: 0,
            scrollDeltaY: 0,
            handCount,
            handsSummary,
            velocity,
            customMatchName: null,
          };
        }
      }

      if (Math.abs(dy) > distThresh && Math.abs(vy) > velThresh && Math.abs(dx) < 0.16) {
        const sg: GestureType = dy > 0 ? "SWIPE_DOWN" : "SWIPE_UP";
        const action = this.resolveAction(sg, clamp01(0.72 + Math.min(0.25, Math.abs(dy))), now, settings);
        if (action) {
          this.wristHistory = [];
          return {
            gesture: sg,
            confidence: clamp01(0.72 + Math.min(0.25, Math.abs(dy))),
            cursor,
            cursorFrozen: this.cursorFrozen,
            pinchActive: false,
            spatialModeActive: this.spatialModeActive,
            triggeredAction: action,
            triggeredGesture: sg,
            rotationDeltaDeg: 0,
            scrollDeltaY: sg === "SWIPE_DOWN" ? 360 : -360,
            handCount,
            handsSummary,
            velocity,
            customMatchName: null,
          };
        }
      }
    }

    // Pinch + Double Pinch hysteresis
    let triggeredAction: GestureActionId | null = null;
    let triggeredGesture: GestureType | null = null;
    const isPinching = pose.gesture === "PINCH";

    if (isPinching && !this.pinchLatched) {
      this.pinchLatched = true;
      const sinceLastPinch = now - this.lastPinchClickAt;
      if (sinceLastPinch > 90 && sinceLastPinch < 440) {
        const dblAction = this.resolveAction("DOUBLE_PINCH", pose.confidence, now, settings, true);
        if (dblAction) {
          triggeredAction = dblAction;
          triggeredGesture = "DOUBLE_PINCH";
          this.lastPinchClickAt = -Infinity;
        }
      } else {
        const clickAction = this.resolveAction("PINCH", pose.confidence, now, settings, true);
        if (clickAction) {
          triggeredAction = clickAction;
          triggeredGesture = "PINCH";
          this.lastPinchClickAt = now;
        }
      }
    } else if (!isPinching && pose.pinchRatio > settings.thresholds.pinchRatio * sens * 1.25) {
      this.pinchLatched = false;
    }

    // Temporal stabilization (4 consecutive matching frames)
    this.poseBuffer.push({ gesture: pose.gesture, t: now });
    if (this.poseBuffer.length > 5) this.poseBuffer.shift();
    const stablePose =
      this.poseBuffer.length >= 4 &&
      this.poseBuffer.slice(-4).every((s) => s.gesture === pose.gesture)
        ? pose.gesture
        : "NONE";

    if (
      !triggeredAction &&
      (stablePose === "OPEN_PALM" ||
        stablePose === "CLOSED_FIST" ||
        stablePose === "THUMBS_UP" ||
        stablePose === "THUMBS_DOWN" ||
        stablePose === "OK_SIGN" ||
        stablePose === "TWO_FINGERS")
    ) {
      const a = this.resolveAction(stablePose, pose.confidence, now, settings);
      if (a) {
        triggeredAction = a;
        triggeredGesture = stablePose;
      }
    }

    return {
      gesture: pose.gesture,
      confidence: pose.confidence,
      cursor,
      cursorFrozen: this.cursorFrozen,
      pinchActive: isPinching,
      spatialModeActive: this.spatialModeActive,
      triggeredAction,
      triggeredGesture,
      rotationDeltaDeg: 0,
      scrollDeltaY,
      handCount,
      handsSummary,
      velocity,
      customMatchName: customMatch?.name ?? null,
    };
  }

  /** Convenience wrapper for single/multi raw landmark arrays (used by tests & legacy callers). */
  process(
    hands: HandLandmark[][],
    now: number,
    settings: AirCommandSettings,
  ): GestureFrameResult {
    return this.processTrackedHands(
      hands.map((landmarks) => ({ landmarks, handedness: "Unknown", score: 1 })),
      now,
      settings,
    );
  }
}
