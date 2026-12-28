import type { HandLandmark, TrackedHand } from "./types";

/**
 * One Euro Filter (Casiez et al., 2012) — velocity-adaptive low-pass filter.
 * Minimizes jitter when a hand is stationary while keeping latency low during fast motion.
 */
export class OneEuroFilter1D {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(value: number, timestampMs: number): number {
    if (this.tPrev === null || this.xPrev === null) {
      this.xPrev = value;
      this.tPrev = timestampMs;
      this.dxPrev = 0;
      return value;
    }

    const dt = Math.max(0.004, Math.min(0.25, (timestampMs - this.tPrev) / 1000));
    const dx = (value - this.xPrev) / dt;
    const edx = this.dxPrev + this.alpha(this.dCutoff, dt) * (dx - this.dxPrev);
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const filtered = this.xPrev + this.alpha(cutoff, dt) * (value - this.xPrev);

    this.xPrev = filtered;
    this.dxPrev = edx;
    this.tPrev = timestampMs;
    return filtered;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}

interface HandFilterBank {
  filters: Array<{ x: OneEuroFilter1D; y: OneEuroFilter1D; z: OneEuroFilter1D }>;
  lastSeenMs: number;
}

function createBank(): HandFilterBank {
  return {
    filters: Array.from({ length: 21 }, () => ({
      x: new OneEuroFilter1D(1.5, 0.045, 1.0),
      y: new OneEuroFilter1D(1.5, 0.045, 1.0),
      z: new OneEuroFilter1D(1.2, 0.03, 1.0),
    })),
    lastSeenMs: 0,
  };
}

/**
 * Independent Left/Right/Unknown One Euro landmark smoother.
 * Prevents landmark mixing between hands and resets cleanly after tracking loss (>600ms).
 */
export class HandLandmarkSmoother {
  private banks = new Map<string, HandFilterBank>();

  smooth(hands: TrackedHand[], timestampMs: number): TrackedHand[] {
    const activeKeys = new Set<string>();

    const out = hands.map((hand, idx) => {
      const key =
        hand.handedness !== "Unknown" ? `${hand.handedness}-${idx === 0 ? 0 : hands.slice(0, idx).filter((h) => h.handedness === hand.handedness).length}` : `Unknown-${idx}`;
      activeKeys.add(key);

      let bank = this.banks.get(key);
      if (!bank || timestampMs - bank.lastSeenMs > 600) {
        bank = createBank();
        this.banks.set(key, bank);
      }
      bank.lastSeenMs = timestampMs;

      if (hand.landmarks.length < 21) return hand;

      const smoothed: HandLandmark[] = hand.landmarks.map((lm, i) => ({
        x: bank!.filters[i].x.filter(lm.x, timestampMs),
        y: bank!.filters[i].y.filter(lm.y, timestampMs),
        z: bank!.filters[i].z.filter(lm.z, timestampMs),
      }));

      return { ...hand, landmarks: smoothed };
    });

    // Clean up stale banks
    for (const [k, b] of Array.from(this.banks.entries())) {
      if (!activeKeys.has(k) && timestampMs - b.lastSeenMs > 900) {
        this.banks.delete(k);
      }
    }

    return out;
  }

  reset() {
    this.banks.clear();
  }
}
