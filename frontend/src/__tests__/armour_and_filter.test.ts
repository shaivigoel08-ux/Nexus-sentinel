import { describe, expect, it } from "vitest";
import { HandLandmarkSmoother, OneEuroFilter1D } from "@/air-command/oneEuroFilter";
import { assessHandFraming } from "@/air-command/armourRenderer";
import type { HandLandmark, TrackedHand } from "@/air-command/types";

function makeHand(cx: number, cy: number, spread: number): HandLandmark[] {
  return Array.from({ length: 21 }, (_, i) => ({
    x: cx + ((i % 5) - 2) * spread * 0.25,
    y: cy + (i === 0 ? spread : i === 9 ? 0 : (Math.floor(i / 5) - 2) * spread * 0.2),
    z: 0,
  }));
}

describe("One Euro Filter & Hand Armour Framing", () => {
  it("reduces high-frequency jitter on a stationary signal", () => {
    const f = new OneEuroFilter1D(1.4, 0.04, 1.0);
    const noisy = [0.5, 0.54, 0.46, 0.53, 0.47, 0.52, 0.48, 0.51, 0.49];
    const smoothed = noisy.map((v, i) => f.filter(v, 1000 + i * 33));
    const rawRange = Math.max(...noisy.slice(2)) - Math.min(...noisy.slice(2));
    const smoothRange = Math.max(...smoothed.slice(2)) - Math.min(...smoothed.slice(2));
    expect(smoothRange).toBeLessThan(rawRange);
  });

  it("smooths Left and Right hands independently without mixing landmarks", () => {
    const smoother = new HandLandmarkSmoother();
    const hands: TrackedHand[] = [
      { handedness: "Left", score: 0.92, landmarks: makeHand(0.25, 0.5, 0.16) },
      { handedness: "Right", score: 0.94, landmarks: makeHand(0.75, 0.5, 0.16) },
    ];
    const out = smoother.smooth(hands, 1000);
    expect(out[0].landmarks[9].x).toBeLessThan(0.4);
    expect(out[1].landmarks[9].x).toBeGreaterThan(0.6);
  });

  it("classifies hand framing distance and edge clipping accurately", () => {
    expect(assessHandFraming(makeHand(0.5, 0.45, 0.18)).code).toBe("optimal");
    expect(assessHandFraming(makeHand(0.5, 0.45, 0.05)).code).toBe("too_far");
    expect(assessHandFraming(makeHand(0.5, 0.4, 0.42)).code).toBe("too_close");
    expect(assessHandFraming(makeHand(0.05, 0.45, 0.16)).code).toBe("edge_clipped");
  });
});
