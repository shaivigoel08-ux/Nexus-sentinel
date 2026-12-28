import type { AdaptiveAlert, DiagnosticSnapshot } from "./types";

/**
 * Samples average grayscale luminance (0..255) AND frame contrast std-dev locally.
 * Near-zero contrast detects covered lenses or software privacy-shutter graphics
 * (e.g., flat gray screen with a padlock icon) to prevent phantom hand detections.
 * Never uploads, stores, or transmits image data.
 */
export function sampleFrameStats(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
): { brightness: number; contrastStd: number; isLikelyBlocked: boolean } {
  const ctx = scratchCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || video.readyState < 2) {
    return { brightness: 128, contrastStd: 40, isLikelyBlocked: false };
  }
  const w = scratchCanvas.width;
  const h = scratchCanvas.height;
  try {
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const pixels = data.length / 4;
    if (pixels <= 0) return { brightness: 128, contrastStd: 40, isLikelyBlocked: false };

    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      sum += lum;
      sumSq += lum * lum;
    }
    const mean = sum / pixels;
    const variance = Math.max(0, sumSq / pixels - mean * mean);
    const std = Math.sqrt(variance);
    // Flat gray/black privacy shutters (even with a small padlock icon) have std-dev well under 20
    const isLikelyBlocked = std < 20;
    return {
      brightness: Math.round(mean),
      contrastStd: Math.round(std * 10) / 10,
      isLikelyBlocked,
    };
  } catch {
    return { brightness: 128, contrastStd: 40, isLikelyBlocked: false };
  }
}

/** Backwards-compatible wrapper returning perceived luminance (0..255). */
export function sampleFrameBrightness(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
): number {
  return sampleFrameStats(video, scratchCanvas).brightness;
}

export class AdaptiveDiagnosticsMonitor {
  private visibleFrames = 0;
  private totalFrames = 0;
  private interruptions = 0;
  private wasVisible = false;
  private confidenceSamples: number[] = [];
  private cursorSamples: Array<{ x: number; y: number }> = [];
  private lastAlertAt = new Map<string, number>();

  reset() {
    this.visibleFrames = 0;
    this.totalFrames = 0;
    this.interruptions = 0;
    this.wasVisible = false;
    this.confidenceSamples = [];
    this.cursorSamples = [];
    this.lastAlertAt.clear();
  }

  recordFrame(input: {
    handCount: number;
    confidence: number;
    cursor: { x: number; y: number } | null;
  }) {
    this.totalFrames += 1;
    const visible = input.handCount > 0;
    if (visible) {
      this.visibleFrames += 1;
      this.confidenceSamples.push(input.confidence);
      if (this.confidenceSamples.length > 60) this.confidenceSamples.shift();
    } else if (this.wasVisible) {
      this.interruptions += 1;
    }
    this.wasVisible = visible;

    if (input.cursor) {
      this.cursorSamples.push(input.cursor);
      if (this.cursorSamples.length > 24) this.cursorSamples.shift();
    }
  }

  private estimateJitterPx(): number {
    const pts = this.cursorSamples;
    if (pts.length < 4) return 0;
    let total = 0;
    for (let i = 2; i < pts.length; i += 1) {
      const mx = (pts[i - 2].x + pts[i].x) / 2;
      const my = (pts[i - 2].y + pts[i].y) / 2;
      total += Math.hypot(pts[i - 1].x - mx, pts[i - 1].y - my);
    }
    return Math.round((total / (pts.length - 2)) * 1000) / 10;
  }

  evaluate(params: {
    brightness: number;
    fps: number;
    inferenceMs: number;
    resolution: string;
    now: number;
    autoRecalibrate: boolean;
  }): { snapshot: DiagnosticSnapshot; alert: AdaptiveAlert | null; suggestedSmoothingDelta: number } {
    const visibilityPct =
      this.totalFrames > 0 ? Math.round((this.visibleFrames / this.totalFrames) * 100) : 0;
    const avgConfidence =
      this.confidenceSamples.length > 0
        ? this.confidenceSamples.reduce((a, b) => a + b, 0) / this.confidenceSamples.length
        : 0;
    const jitterPx = this.estimateJitterPx();

    const qualityRating: DiagnosticSnapshot["qualityRating"] =
      params.brightness >= 55 && params.fps >= 18 && avgConfidence >= 0.72
        ? "OPTIMAL"
        : params.brightness >= 35 && params.fps >= 10
          ? "FAIR"
          : "POOR";

    const snapshot: DiagnosticSnapshot = {
      brightness: params.brightness,
      fps: params.fps,
      inferenceMs: Math.round(params.inferenceMs * 10) / 10,
      handVisibilityPct: visibilityPct,
      avgConfidence: Math.round(avgConfidence * 100) / 100,
      jitterPx,
      interruptions: this.interruptions,
      resolution: params.resolution,
      qualityRating,
    };

    const emit = (
      code: AdaptiveAlert["code"],
      message: string,
      recommendation: string,
      autoAdjusted = false,
    ): AdaptiveAlert | null => {
      const prev = this.lastAlertAt.get(code) ?? 0;
      if (params.now - prev < 15000) return null;
      this.lastAlertAt.set(code, params.now);
      return {
        id: `${code}-${params.now}`,
        code,
        message,
        recommendation,
        autoAdjusted,
        timestamp: params.now,
      };
    };

    let alert: AdaptiveAlert | null = null;
    let suggestedSmoothingDelta = 0;

    if (params.brightness < 45) {
      alert = emit(
        "poor_lighting",
        `Low ambient lighting detected (luminance ${params.brightness}/255).`,
        "Increase front lighting or move away from bright backlighting.",
      );
    } else if (jitterPx > 14 && this.cursorSamples.length >= 16) {
      suggestedSmoothingDelta = params.autoRecalibrate ? -0.06 : 0;
      alert = emit(
        "excessive_jitter",
        `Elevated cursor jitter detected (${jitterPx}px variance).`,
        params.autoRecalibrate
          ? "Adaptive filter increased smoothing automatically."
          : "Switch to Precision mode or increase smoothing.",
        params.autoRecalibrate,
      );
    } else if (params.fps > 0 && params.fps < 12) {
      alert = emit(
        "low_fps",
        `Tracking frame rate is low (${params.fps} FPS).`,
        "Close heavy background tabs or enable Reduced Motion mode.",
      );
    } else if (this.totalFrames > 45 && visibilityPct < 20) {
      alert = emit(
        "hand_out_of_frame",
        "Hand visibility is low inside the tracking frame.",
        "Center your palm inside the camera viewport at arm's length.",
      );
    }

    return { snapshot, alert, suggestedSmoothingDelta };
  }
}
