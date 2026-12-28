import { describe, expect, it } from "vitest";
import {
  AirCommandGestureEngine,
  classifySingleHandPose,
  matchCustomTemplate,
  normalizeHandVector,
} from "@/air-command/gestureEngine";
import { AdaptiveDiagnosticsMonitor } from "@/air-command/diagnostics";
import { createDefaultProfile, createProfile } from "@/air-command/profiles";
import { DEFAULT_AIR_SETTINGS, type HandLandmark } from "@/air-command/types";

function makeBaseHand(offsetX = 0, offsetY = 0): HandLandmark[] {
  const pts: HandLandmark[] = Array.from({ length: 21 }, () => ({ x: 0.5 + offsetX, y: 0.7 + offsetY, z: 0 }));
  pts[0] = { x: 0.5 + offsetX, y: 0.75 + offsetY, z: 0 };
  pts[1] = { x: 0.46 + offsetX, y: 0.7 + offsetY, z: 0 };
  pts[2] = { x: 0.48 + offsetX, y: 0.67 + offsetY, z: 0 };
  pts[3] = { x: 0.52 + offsetX, y: 0.66 + offsetY, z: 0 };
  pts[4] = { x: 0.54 + offsetX, y: 0.66 + offsetY, z: 0 };
  pts[5] = { x: 0.46 + offsetX, y: 0.6 + offsetY, z: 0 };
  pts[6] = { x: 0.46 + offsetX, y: 0.58 + offsetY, z: 0 };
  pts[7] = { x: 0.46 + offsetX, y: 0.62 + offsetY, z: 0 };
  pts[8] = { x: 0.46 + offsetX, y: 0.65 + offsetY, z: 0 };
  pts[9] = { x: 0.5 + offsetX, y: 0.58 + offsetY, z: 0 };
  pts[10] = { x: 0.5 + offsetX, y: 0.56 + offsetY, z: 0 };
  pts[11] = { x: 0.5 + offsetX, y: 0.61 + offsetY, z: 0 };
  pts[12] = { x: 0.5 + offsetX, y: 0.64 + offsetY, z: 0 };
  pts[13] = { x: 0.54 + offsetX, y: 0.6 + offsetY, z: 0 };
  pts[14] = { x: 0.54 + offsetX, y: 0.58 + offsetY, z: 0 };
  pts[15] = { x: 0.54 + offsetX, y: 0.62 + offsetY, z: 0 };
  pts[16] = { x: 0.54 + offsetX, y: 0.65 + offsetY, z: 0 };
  pts[17] = { x: 0.58 + offsetX, y: 0.62 + offsetY, z: 0 };
  pts[18] = { x: 0.58 + offsetX, y: 0.6 + offsetY, z: 0 };
  pts[19] = { x: 0.58 + offsetX, y: 0.64 + offsetY, z: 0 };
  pts[20] = { x: 0.58 + offsetX, y: 0.66 + offsetY, z: 0 };
  return pts;
}

function extendFinger(h: HandLandmark[], base: number, x: number, tipY: number) {
  h[base + 1] = { x, y: tipY + 0.12, z: 0 };
  h[base + 2] = { x, y: tipY + 0.05, z: 0 };
  h[base + 3] = { x, y: tipY, z: 0 };
}

function makeOpenPalm(offsetX = 0, offsetY = 0): HandLandmark[] {
  const h = makeBaseHand(offsetX, offsetY);
  h[3] = { x: 0.39 + offsetX, y: 0.62 + offsetY, z: 0 };
  h[4] = { x: 0.34 + offsetX, y: 0.58 + offsetY, z: 0 };
  extendFinger(h, 5, 0.44 + offsetX, 0.34 + offsetY);
  extendFinger(h, 9, 0.5 + offsetX, 0.3 + offsetY);
  extendFinger(h, 13, 0.56 + offsetX, 0.34 + offsetY);
  extendFinger(h, 17, 0.62 + offsetX, 0.4 + offsetY);
  return h;
}

function makeIndexFinger(): HandLandmark[] {
  const h = makeBaseHand();
  extendFinger(h, 5, 0.46, 0.32);
  return h;
}

function makeTwoFingers(): HandLandmark[] {
  const h = makeBaseHand();
  extendFinger(h, 5, 0.46, 0.32);
  extendFinger(h, 9, 0.5, 0.3);
  return h;
}

function makeThreeFingers(): HandLandmark[] {
  const h = makeBaseHand();
  extendFinger(h, 5, 0.46, 0.32);
  extendFinger(h, 9, 0.5, 0.3);
  extendFinger(h, 13, 0.54, 0.33);
  return h;
}

function makePinch(): HandLandmark[] {
  const h = makeBaseHand();
  h[4] = { x: 0.45, y: 0.48, z: 0 };
  h[8] = { x: 0.46, y: 0.48, z: 0 };
  extendFinger(h, 9, 0.52, 0.34);
  extendFinger(h, 13, 0.57, 0.38);
  return h;
}

function makeOkSign(): HandLandmark[] {
  const h = makeBaseHand();
  h[4] = { x: 0.45, y: 0.48, z: 0 };
  h[8] = { x: 0.46, y: 0.48, z: 0 };
  extendFinger(h, 9, 0.52, 0.32);
  extendFinger(h, 13, 0.57, 0.35);
  extendFinger(h, 17, 0.62, 0.4);
  return h;
}

function makeThumbsUp(): HandLandmark[] {
  const h = makeBaseHand();
  h[3] = { x: 0.43, y: 0.58, z: 0 };
  h[4] = { x: 0.42, y: 0.48, z: 0 };
  return h;
}

function makeThumbsDown(): HandLandmark[] {
  const h = makeBaseHand();
  h[3] = { x: 0.43, y: 0.72, z: 0 };
  h[4] = { x: 0.42, y: 0.84, z: 0 };
  return h;
}

describe("NEXUS // AIR COMMAND full gesture & spatial system", () => {
  it("classifies extended single-hand gesture library accurately", () => {
    expect(classifySingleHandPose(makeOpenPalm()).gesture).toBe("OPEN_PALM");
    expect(classifySingleHandPose(makeBaseHand()).gesture).toBe("CLOSED_FIST");
    expect(classifySingleHandPose(makeIndexFinger()).gesture).toBe("INDEX_FINGER");
    expect(classifySingleHandPose(makeTwoFingers()).gesture).toBe("TWO_FINGERS");
    expect(classifySingleHandPose(makeThreeFingers()).gesture).toBe("THREE_FINGERS");
    expect(classifySingleHandPose(makePinch()).gesture).toBe("PINCH");
    expect(classifySingleHandPose(makeOkSign()).gesture).toBe("OK_SIGN");
    expect(classifySingleHandPose(makeThumbsUp()).gesture).toBe("THUMBS_UP");
    expect(classifySingleHandPose(makeThumbsDown()).gesture).toBe("THUMBS_DOWN");
  });

  it("latches pinch clicks and recognizes double-pinch cleanly", () => {
    const engine = new AirCommandGestureEngine();
    const pinch = makePinch();
    const first = engine.process([pinch], 1000, DEFAULT_AIR_SETTINGS);
    expect(first.triggeredGesture).toBe("PINCH");
    expect(engine.process([pinch], 1100, DEFAULT_AIR_SETTINGS).triggeredGesture).toBeNull();

    // Release and pinch rapidly again within 440ms -> DOUBLE_PINCH
    engine.process([makeOpenPalm()], 1180, DEFAULT_AIR_SETTINGS);
    const second = engine.process([pinch], 1300, DEFAULT_AIR_SETTINGS);
    expect(second.triggeredGesture).toBe("DOUBLE_PINCH");
  });

  it("detects horizontal and vertical swipe navigation", () => {
    const engine = new AirCommandGestureEngine();
    const settings = { ...DEFAULT_AIR_SETTINGS, mirrorCamera: false };
    let trigH: string | null = null;
    [-0.25, -0.15, -0.02, 0.12].forEach((ox, i) => {
      const res = engine.process([makeOpenPalm(ox, 0)], 1000 + i * 80, settings);
      if (res.triggeredGesture) trigH = res.triggeredGesture;
    });
    expect(trigH).toBe("SWIPE_RIGHT");

    engine.reset();
    let trigV: string | null = null;
    [-0.18, -0.06, 0.06, 0.2].forEach((oy, i) => {
      const res = engine.process([makeOpenPalm(0, oy)], 2000 + i * 80, settings);
      if (res.triggeredGesture) trigV = res.triggeredGesture;
    });
    expect(trigV).toBe("SWIPE_DOWN");
  });

  it("detects two-hand spread (zoom in) and open-both-palms spatial mode", () => {
    const engine = new AirCommandGestureEngine();
    const spatial = engine.process([makeOpenPalm(-0.2), makeOpenPalm(0.2)], 1000, DEFAULT_AIR_SETTINGS);
    expect(spatial.triggeredGesture).toBe("OPEN_BOTH_PALMS");

    engine.reset();
    let spreadTrig: string | null = null;
    [0.08, 0.14, 0.22, 0.3].forEach((s, i) => {
      const res = engine.process([makeTwoFingers(), makeTwoFingers()], 2000 + i * 100, DEFAULT_AIR_SETTINGS);
      void s;
      void res;
    });
    engine.reset();
    [0.08, 0.14, 0.22, 0.3].forEach((s, i) => {
      const res = engine.process([makeIndexFinger(), makeIndexFinger()].map((h, idx) =>
        h.map((p) => ({ ...p, x: p.x + (idx === 0 ? -s : s) })),
      ), 3000 + i * 100, DEFAULT_AIR_SETTINGS);
      if (res.triggeredGesture) spreadTrig = res.triggeredGesture;
    });
    expect(spreadTrig).toBe("TWO_HANDS_SPREAD");
  });

  it("matches experimental custom normalized landmark templates locally", () => {
    const palm = makeOpenPalm();
    const vec = normalizeHandVector(palm);
    expect(vec.length).toBe(63);
    const tpl = {
      id: "tpl-1",
      name: "Salute",
      action: "confirm" as const,
      vector: vec,
      sampleCount: 1,
      createdAt: new Date().toISOString(),
    };
    expect(matchCustomTemplate(palm, [tpl])?.name).toBe("Salute");
    expect(matchCustomTemplate(makeBaseHand(), [tpl])).toBeNull();
  });

  it("emits adaptive diagnostic alerts on low lighting", () => {
    const mon = new AdaptiveDiagnosticsMonitor();
    mon.recordFrame({ handCount: 1, confidence: 0.85, cursor: { x: 0.5, y: 0.5 } });
    const res = mon.evaluate({
      brightness: 28,
      fps: 24,
      inferenceMs: 14,
      resolution: "640×480",
      now: Date.now(),
      autoRecalibrate: true,
    });
    expect(res.snapshot.qualityRating).toBe("POOR");
    expect(res.alert?.code).toBe("poor_lighting");
  });

  it("creates non-biometric local gesture profiles cleanly", () => {
    const base = createDefaultProfile();
    const custom = createProfile("Precision Analyst", base.settings);
    expect(custom.name).toBe("Precision Analyst");
    expect(custom.settings.spatialBounds.xMin).toBe(base.settings.spatialBounds.xMin);
  });
});
