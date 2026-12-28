"use client";

import React, { useEffect, useRef } from "react";
import {
  FINGERTIP_INDICES,
  GESTURE_LABELS,
  HAND_CONNECTIONS,
  type GestureToast,
  type GestureType,
  type HandLandmark,
  type SpatialBounds,
  type TrackedHand,
} from "./types";

/**
 * Draws neon-green hand skeleton, cyan landmark connection lines,
 * glowing fingertip indicators, optional bounding box & handedness tag.
 */
export function drawHandSkeleton(
  ctx: CanvasRenderingContext2D,
  hands: TrackedHand[] | HandLandmark[][],
  width: number,
  height: number,
  mirror: boolean,
  showBBox = false,
) {
  ctx.clearRect(0, 0, width, height);
  if (hands.length === 0) return;

  for (const item of hands) {
    const hand = Array.isArray(item) ? item : item.landmarks;
    const label = Array.isArray(item) ? "" : item.handedness;
    if (hand.length < 21) continue;

    // Optional bounding box & handedness label
    if (showBBox) {
      let xMin = width;
      let yMin = height;
      let xMax = 0;
      let yMax = 0;
      for (const p of hand) {
        const px = (mirror ? 1 - p.x : p.x) * width;
        const py = p.y * height;
        if (px < xMin) xMin = px;
        if (py < yMin) yMin = py;
        if (px > xMax) xMax = px;
        if (py > yMax) yMax = py;
      }
      ctx.save();
      ctx.strokeStyle = "rgba(0, 229, 255, 0.45)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(xMin - 8, yMin - 8, xMax - xMin + 16, yMax - yMin + 16);
      if (label && label !== "Unknown") {
        ctx.fillStyle = "#00ff88";
        ctx.font = "bold 11px monospace";
        ctx.fillText(label.toUpperCase(), Math.max(4, xMin - 6), Math.max(12, yMin - 12));
      }
      ctx.restore();
    }

    // Electric cyan landmark connection lines
    ctx.save();
    ctx.strokeStyle = "rgba(0, 229, 255, 0.85)";
    ctx.lineWidth = 2;
    ctx.shadowColor = "rgba(0, 229, 255, 0.7)";
    ctx.shadowBlur = 7;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = hand[a];
      const pb = hand[b];
      ctx.moveTo((mirror ? 1 - pa.x : pa.x) * width, pa.y * height);
      ctx.lineTo((mirror ? 1 - pb.x : pb.x) * width, pb.y * height);
    }
    ctx.stroke();
    ctx.restore();

    // Neon green hand landmarks & glowing fingertips
    ctx.save();
    for (let i = 0; i < hand.length; i += 1) {
      const p = hand[i];
      const x = (mirror ? 1 - p.x : p.x) * width;
      const y = p.y * height;
      const isTip = (FINGERTIP_INDICES as readonly number[]).includes(i);

      ctx.shadowColor = "#00ff88";
      ctx.shadowBlur = isTip ? 14 : 6;
      ctx.fillStyle = "#00ff88";
      ctx.beginPath();
      ctx.arc(x, y, isTip ? 5 : 3, 0, Math.PI * 2);
      ctx.fill();

      if (isTip) {
        ctx.strokeStyle = "rgba(0, 229, 255, 0.85)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

export interface OverlayRuntimeState {
  cursor: { x: number; y: number } | null;
  pinchActive: boolean;
  cursorFrozen: boolean;
  navActive: boolean;
  spatialModeActive: boolean;
  highContrast: boolean;
  reducedMotion: boolean;
  bounds: SpatialBounds | null;
  lastPulse: { x: number; y: number; ts: number; gesture: GestureType } | null;
}

export function HolographicCursorOverlay({
  runtimeRef,
  active,
  toast,
}: {
  runtimeRef: React.MutableRefObject<OverlayRuntimeState>;
  active: boolean;
  toast: GestureToast | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trailRef = useRef<Array<{ x: number; y: number; ts: number }>>([]);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    let raf = 0;
    const render = (now: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      const st = runtimeRef.current;
      const nowMs = Date.now();

      // Subtle interaction zone frame when spatial mode is active
      if (st.spatialModeActive && st.bounds) {
        ctx.save();
        ctx.strokeStyle = "rgba(0, 229, 255, 0.28)";
        ctx.lineWidth = 1;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(
          st.bounds.xMin * w,
          st.bounds.yMin * h,
          (st.bounds.xMax - st.bounds.xMin) * w,
          (st.bounds.yMax - st.bounds.yMin) * h,
        );
        ctx.restore();
      }

      if (st.cursor && !st.reducedMotion) {
        trailRef.current.push({ x: st.cursor.x * w, y: st.cursor.y * h, ts: now });
      }
      trailRef.current = trailRef.current.filter((p) => now - p.ts < 320);

      // Animated cyan-to-green cursor trail
      const trail = trailRef.current;
      if (!st.reducedMotion && trail.length >= 2) {
        ctx.save();
        for (let i = 1; i < trail.length; i += 1) {
          const prev = trail[i - 1];
          const curr = trail[i];
          const age = (now - curr.ts) / 320;
          const alpha = Math.max(0, 1 - age) * (st.highContrast ? 0.85 : 0.55);
          ctx.strokeStyle = st.pinchActive
            ? `rgba(0, 255, 136, ${alpha})`
            : st.cursorFrozen
              ? `rgba(250, 204, 21, ${alpha})`
              : `rgba(0, 229, 255, ${alpha})`;
          ctx.lineWidth = Math.max(1, (1 - age) * 4);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Expanding click/gesture ripple
      if (st.lastPulse && !st.reducedMotion) {
        const elapsed = nowMs - st.lastPulse.ts;
        if (elapsed < 650) {
          const p = elapsed / 650;
          ctx.save();
          ctx.strokeStyle = `rgba(0, 255, 136, ${(1 - p) * 0.88})`;
          ctx.lineWidth = 2;
          ctx.shadowColor = "#00ff88";
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(st.lastPulse.x * w, st.lastPulse.y * h, 14 + p * 48, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      // Holographic virtual cursor
      if (st.cursor) {
        const cx = st.cursor.x * w;
        const cy = st.cursor.y * h;
        const color = st.highContrast
          ? "#ffffff"
          : st.pinchActive
            ? "#00ff88"
            : st.cursorFrozen
              ? "#facc15"
              : st.navActive
                ? "#00e5ff"
                : "#94a3b8";

        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = st.reducedMotion ? 0 : st.pinchActive ? 18 : 12;
        ctx.strokeStyle = color;
        ctx.lineWidth = st.highContrast ? 2.6 : st.pinchActive ? 2.2 : 1.5;

        const r = st.pinchActive ? 11 : st.highContrast ? 18 : 15;
        if (!st.reducedMotion) {
          ctx.setLineDash([5, 4]);
          const spin = st.cursorFrozen ? 0 : (now / 600) % (Math.PI * 2);
          ctx.beginPath();
          ctx.arc(cx, cy, r, spin, spin + Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Crosshair ticks
        ctx.beginPath();
        ctx.moveTo(cx - 22, cy);
        ctx.lineTo(cx - 9, cy);
        ctx.moveTo(cx + 9, cy);
        ctx.lineTo(cx + 22, cy);
        ctx.moveTo(cx, cy - 22);
        ctx.lineTo(cx, cy - 9);
        ctx.moveTo(cx, cy + 9);
        ctx.lineTo(cx, cy + 22);
        ctx.stroke();

        ctx.fillStyle = st.pinchActive ? "#00ff88" : st.cursorFrozen ? "#facc15" : "#e6fffb";
        ctx.beginPath();
        ctx.arc(cx, cy, st.pinchActive ? 4.5 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [active, runtimeRef]);

  if (!active) return null;

  return (
    <>
      <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-[90]" aria-hidden="true" />
      {toast && (
        <div
          key={toast.id}
          className="pointer-events-none fixed left-1/2 top-16 z-[95] -translate-x-1/2 border border-[#00e5ff]/60 bg-[#050a0c]/92 px-4 py-2 font-mono backdrop-blur-md shadow-[0_0_24px_rgba(0,229,255,0.2)]"
        >
          <div className="flex items-center gap-2.5">
            <span className="h-2 w-2 rounded-full bg-[#00ff88] shadow-[0_0_8px_#00ff88]" />
            <span className="text-[11px] font-bold tracking-[0.14em] text-[#00ff88]">
              {GESTURE_LABELS[toast.gesture].name}
            </span>
            <span className="text-[10px] text-[#cbd5e1]">{toast.detail}</span>
          </div>
        </div>
      )}
    </>
  );
}
