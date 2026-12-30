import { computeHandBBox, palmScale } from "./gestureEngine";
import { FINGERTIP_INDICES, HAND_CONNECTIONS, type ArmourMode, type HandLandmark, type TrackedHand } from "./types";

export interface HandFramingStatus {
  code: "optimal" | "too_close" | "too_far" | "edge_clipped";
  message: string;
}

export function assessHandFraming(hand: HandLandmark[]): HandFramingStatus {
  if (hand.length < 21) return { code: "too_far", message: "Move hand into scanning chamber." };
  const box = computeHandBBox(hand);
  const scale = palmScale(hand);
  const margin = 0.03;

  if (box.xMin < margin || box.xMax > 1 - margin || box.yMin < margin || box.yMax > 1 - margin) {
    return { code: "edge_clipped", message: "Hand is partially outside frame — center your palm." };
  }
  if (scale > 0.36 || box.yMax - box.yMin > 0.85) {
    return { code: "too_close", message: "Hand is too close — move slightly back." };
  }
  if (scale < 0.095) {
    return { code: "too_far", message: "Hand is too far — move closer." };
  }
  return { code: "optimal", message: "Optimal gauntlet alignment." };
}

interface Pt2D {
  x: number;
  y: number;
  z: number;
}

function toCanvas(lm: HandLandmark, w: number, h: number, mirror: boolean): Pt2D {
  return { x: (mirror ? 1 - lm.x : lm.x) * w, y: lm.y * h, z: lm.z };
}

function extendPoint(from: Pt2D, to: Pt2D, extraRatio: number): Pt2D {
  return {
    x: to.x + (to.x - from.x) * extraRatio,
    y: to.y + (to.y - from.y) * extraRatio,
    z: to.z,
  };
}

/**
 * Draws an overlapping dark-silver & gunmetal gothic gauntlet plate
 * extending past both joints so zero skin shows through during articulation.
 */
function drawOverlappingPlate(
  ctx: CanvasRenderingContext2D,
  a: Pt2D,
  b: Pt2D,
  widthA: number,
  widthB: number,
  alpha: number,
  combatHud: boolean,
) {
  const start = extendPoint(b, a, 0.14);
  const end = extendPoint(a, b, 0.14);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 2 || alpha <= 0) return;

  const angle = Math.atan2(dy, dx);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(start.x, start.y);
  ctx.rotate(angle);

  // Angular gothic beveled silver plate
  ctx.beginPath();
  ctx.moveTo(0, -widthA * 0.42);
  ctx.lineTo(len * 0.16, -widthA * 0.56);
  ctx.lineTo(len * 0.84, -widthB * 0.56);
  ctx.lineTo(len, -widthB * 0.4);
  ctx.lineTo(len, widthB * 0.4);
  ctx.lineTo(len * 0.84, widthB * 0.56);
  ctx.lineTo(len * 0.16, widthA * 0.56);
  ctx.lineTo(0, widthA * 0.42);
  ctx.closePath();

  // Heavy brushed dark metallic silver gradient
  const grad = ctx.createLinearGradient(0, -widthA * 0.58, 0, widthA * 0.58);
  grad.addColorStop(0, "#1c2420");
  grad.addColorStop(0.24, "#7f8b84");
  grad.addColorStop(0.48, "#d4ddd7");
  grad.addColorStop(0.74, "#59645e");
  grad.addColorStop(1, "#171e1a");
  ctx.fillStyle = grad;
  ctx.fill();

  // Dark gunmetal bevel border
  ctx.strokeStyle = "#B4B7D6";
  ctx.lineWidth = Math.max(1.1, widthA * 0.065);
  ctx.stroke();

  // Recessed mechanical seam
  ctx.strokeStyle = "rgba(15, 22, 18, 0.8)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(len * 0.5, -widthA * 0.44);
  ctx.lineTo(len * 0.5, widthA * 0.44);
  ctx.stroke();

  // Emerald energy circuit conduit
  ctx.strokeStyle = combatHud ? "rgba(117, 69, 255, 0.96)" : "rgba(49, 139, 255, 0.78)";
  ctx.lineWidth = Math.max(1.1, widthA * 0.075);
  ctx.beginPath();
  ctx.moveTo(len * 0.14, 0);
  ctx.lineTo(len * 0.86, 0);
  ctx.stroke();

  ctx.restore();
}

/**
 * Fully enclosed metallic silver fingertip cap with emerald energy emitter.
 */
function drawFingertipCap(
  ctx: CanvasRenderingContext2D,
  prev: Pt2D,
  tip: Pt2D,
  width: number,
  alpha: number,
  circuitAlpha: number,
) {
  if (alpha <= 0) return;
  const dx = tip.x - prev.x;
  const dy = tip.y - prev.y;
  const angle = Math.atan2(dy, dx);
  const capLen = width * 0.9;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(tip.x, tip.y);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.arc(0, 0, width * 0.52, -Math.PI * 0.55, Math.PI * 0.55, false);
  ctx.lineTo(-capLen * 0.38, width * 0.52);
  ctx.lineTo(-capLen * 0.38, -width * 0.52);
  ctx.closePath();

  const grad = ctx.createRadialGradient(width * 0.1, -width * 0.1, width * 0.08, 0, 0, width * 0.7);
  grad.addColorStop(0, "#dce5df");
  grad.addColorStop(0.55, "#6b7770");
  grad.addColorStop(1, "#252A4A");
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = "#B9BCE0";
  ctx.lineWidth = Math.max(1.1, width * 0.08);
  ctx.stroke();

  // Emerald glowing tip emitter
  if (circuitAlpha > 0) {
    ctx.fillStyle = "#39E6FF";
    ctx.beginPath();
    ctx.ellipse(width * 0.12, 0, width * 0.16, width * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawKnuckleCap(ctx: CanvasRenderingContext2D, p: Pt2D, radius: number, alpha: number) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  const g = ctx.createRadialGradient(p.x - radius * 0.25, p.y - radius * 0.25, radius * 0.12, p.x, p.y, radius);
  g.addColorStop(0, "#E5E6FA");
  g.addColorStop(0.45, "#4b5650");
  g.addColorStop(1, "#121915");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#101329";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.restore();
}

/**
 * Exclusive DOCTOR DOOM — NEXUS SENTINEL full-coverage mechanical gauntlet renderer.
 * Deep silver metallic plates, black gunmetal joints, angular gothic framing,
 * continuous titanium-black undersuit, and central emerald energy reactor.
 */
export function drawMechanicalHandArmour(
  ctx: CanvasRenderingContext2D,
  hands: TrackedHand[] | HandLandmark[][],
  width: number,
  height: number,
  mirror: boolean,
  mode: ArmourMode,
  assemblyProgress = 1,
  timeMs = Date.now(),
) {
  ctx.clearRect(0, 0, width, height);
  if (hands.length === 0) return;

  const prog = Math.max(0, Math.min(1, assemblyProgress));
  const isCombatHud = mode === "combat_hud";
  const pulse = 0.72 + Math.sin(timeMs / 260) * 0.28;

  for (const item of hands) {
    const raw = Array.isArray(item) ? item : item.landmarks;
    const label = Array.isArray(item) ? "" : item.handedness;
    if (raw.length < 21) continue;

    const pts = raw.map((lm) => toCanvas(lm, width, height, mirror));
    const scalePx = Math.max(40, Math.hypot(pts[9].x - pts[0].x, pts[9].y - pts[0].y));

    // ---- Emerald Holographic Wireframe (or early assembly scan) ----
    if (mode === "holographic" || prog < 0.85) {
      ctx.save();
      ctx.globalAlpha = mode === "holographic" ? 0.92 : Math.max(0, 1 - prog * 0.85);
      ctx.strokeStyle = "rgba(49, 139, 255, 0.9)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(pts[a].x, pts[a].y);
        ctx.lineTo(pts[b].x, pts[b].y);
      }
      ctx.stroke();

      for (let i = 0; i < 21; i += 1) {
        const isTip = (FINGERTIP_INDICES as readonly number[]).includes(i);
        ctx.fillStyle = isTip ? "#39E6FF" : "#B4B7D6";
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, isTip ? 4.5 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (mode === "holographic") {
        if (label && label !== "Unknown") {
          ctx.save();
          ctx.fillStyle = "#39E6FF";
          ctx.font = "bold 11px monospace";
          ctx.fillText(`DOOM // ${label.toUpperCase()}`, pts[0].x - 32, pts[0].y + 24);
          ctx.restore();
        }
        continue;
      }
    }

    const palmAlpha = Math.max(0, Math.min(1, (prog - 0.12) / 0.25));
    const fingerAlpha = Math.max(0, Math.min(1, (prog - 0.3) / 0.35));
    const wristAlpha = Math.max(0, Math.min(1, (prog - 0.58) / 0.25));
    const circuitAlpha = Math.max(0, Math.min(1, (prog - 0.72) / 0.25));

    // ---- Layer 1: Continuous Matte-Black Gunmetal Undersuit ----
    if (palmAlpha > 0.25) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (prog - 0.12) / 0.25);
      ctx.fillStyle = "#101329";
      ctx.strokeStyle = "#101329";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      ctx.beginPath();
      [pts[0], pts[1], pts[2], pts[5], pts[9], pts[13], pts[17]].forEach((p, i) =>
        i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y),
      );
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = scalePx * 0.28;
      ctx.stroke();

      const chains = [
        [1, 2, 3, 4],
        [5, 6, 7, 8],
        [9, 10, 11, 12],
        [13, 14, 15, 16],
        [17, 18, 19, 20],
      ];
      for (const c of chains) {
        ctx.beginPath();
        ctx.moveTo(pts[c[0]].x, pts[c[0]].y);
        for (let i = 1; i < c.length; i += 1) ctx.lineTo(pts[c[i]].x, pts[c[i]].y);
        ctx.lineWidth = scalePx * 0.27;
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---- Layer 2: Tapered Dark-Silver Wrist Cuff ----
    if (wristAlpha > 0) {
      const pvX = pts[9].x - pts[0].x;
      const pvY = pts[9].y - pts[0].y;
      const norm = Math.hypot(pvX, pvY) || 1;
      const forearmBack: Pt2D = {
        x: pts[0].x - (pvX / norm) * scalePx * 0.42,
        y: pts[0].y - (pvY / norm) * scalePx * 0.42,
        z: pts[0].z,
      };
      drawOverlappingPlate(ctx, forearmBack, pts[0], scalePx * 0.62, scalePx * 0.56, wristAlpha, false);

      if (circuitAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = circuitAlpha;
        ctx.strokeStyle = "#39E6FF";
        ctx.lineWidth = Math.max(2, scalePx * 0.04);
        const angle = Math.atan2(pvY, pvX);
        ctx.translate(pts[0].x - (pvX / norm) * scalePx * 0.22, pts[0].y - (pvY / norm) * scalePx * 0.22);
        ctx.rotate(angle + Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(-scalePx * 0.2, 0);
        ctx.lineTo(scalePx * 0.2, 0);
        ctx.stroke();
        ctx.restore();
      }
    }

    // ---- Layer 3: Sculpted Silver Palm Carapace & Central Emerald Energy Reactor ----
    if (palmAlpha > 0) {
      const palmPoly = [pts[0], pts[1], pts[2], pts[5], pts[9], pts[13], pts[17]];
      const cx = palmPoly.reduce((s, p) => s + p.x, 0) / palmPoly.length;
      const cy = palmPoly.reduce((s, p) => s + p.y, 0) / palmPoly.length;

      ctx.save();
      ctx.globalAlpha = palmAlpha;
      ctx.beginPath();
      palmPoly.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();

      const pGrad = ctx.createRadialGradient(cx, cy, scalePx * 0.08, cx, cy, scalePx * 0.95);
      pGrad.addColorStop(0, "#cfd9d2");
      pGrad.addColorStop(0.55, "#606c65");
      pGrad.addColorStop(1, "#18201b");
      ctx.fillStyle = pGrad;
      ctx.fill();
      ctx.strokeStyle = "#B9BCE0";
      ctx.lineWidth = Math.max(1.8, scalePx * 0.04);
      ctx.stroke();

      // Reinforced gunmetal knuckle bridge
      ctx.strokeStyle = "#26322b";
      ctx.lineWidth = Math.max(2.4, scalePx * 0.06);
      ctx.beginPath();
      ctx.moveTo(pts[5].x, pts[5].y);
      ctx.lineTo(pts[9].x, pts[9].y);
      ctx.lineTo(pts[13].x, pts[13].y);
      ctx.lineTo(pts[17].x, pts[17].y);
      ctx.stroke();

      // Emerald energy conduits radiating from central reactor
      ctx.strokeStyle = "rgba(49, 139, 255, 0.72)";
      ctx.lineWidth = 1.3;
      for (const idx of [2, 5, 9, 13, 17]) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(pts[idx].x, pts[idx].y);
        ctx.stroke();
      }
      ctx.restore();

      // Central Emerald Energy Reactor
      if (circuitAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = circuitAlpha;
        const coreR = scalePx * 0.19;
        ctx.fillStyle = "rgba(117, 69, 255, 0.2)";
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 1.48, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "#B4B7D6";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 1.2, 0, Math.PI * 2);
        ctx.stroke();

        const cGrad = ctx.createRadialGradient(cx, cy, coreR * 0.08, cx, cy, coreR);
        cGrad.addColorStop(0, "#d8ffe8");
        cGrad.addColorStop(0.45, "#39E6FF");
        cGrad.addColorStop(1, "rgba(49, 139, 255, 0.18)");
        ctx.fillStyle = cGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * (isCombatHud ? 0.94 + pulse * 0.12 : 1), 0, Math.PI * 2);
        ctx.fill();

        if (isCombatHud) {
          ctx.strokeStyle = "rgba(117, 69, 255, 0.85)";
          ctx.lineWidth = 1.4;
          ctx.setLineDash([7, 5]);
          const rot = (timeMs / 850) % (Math.PI * 2);
          ctx.beginPath();
          ctx.arc(cx, cy, coreR * 2.1, rot, rot + Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }

    // ---- Layer 4: Overlapping Metallic Finger Plates & Enclosed Caps ----
    if (fingerAlpha > 0) {
      const fingers: Array<{ joints: [number, number, number, number]; w: number }> = [
        { joints: [1, 2, 3, 4], w: 0.29 },
        { joints: [5, 6, 7, 8], w: 0.26 },
        { joints: [9, 10, 11, 12], w: 0.275 },
        { joints: [13, 14, 15, 16], w: 0.25 },
        { joints: [17, 18, 19, 20], w: 0.22 },
      ];

      for (const f of fingers) {
        const [j0, j1, j2, j3] = f.joints;
        const wb = scalePx * f.w;
        drawOverlappingPlate(ctx, pts[j0], pts[j1], wb, wb * 0.92, fingerAlpha, isCombatHud);
        drawOverlappingPlate(ctx, pts[j1], pts[j2], wb * 0.9, wb * 0.82, fingerAlpha, isCombatHud);
        drawOverlappingPlate(ctx, pts[j2], pts[j3], wb * 0.8, wb * 0.72, fingerAlpha, isCombatHud);
        drawFingertipCap(ctx, pts[j2], pts[j3], wb * 0.74, fingerAlpha, circuitAlpha);
        drawKnuckleCap(ctx, pts[j0], wb * 0.48, fingerAlpha);
        drawKnuckleCap(ctx, pts[j1], wb * 0.36, fingerAlpha);
        drawKnuckleCap(ctx, pts[j2], wb * 0.3, fingerAlpha);
      }
    }

    if (isCombatHud && label && label !== "Unknown") {
      ctx.save();
      ctx.fillStyle = "#39E6FF";
      ctx.font = "bold 10px monospace";
      ctx.fillText(`DOOM GAUNTLET // ${label.toUpperCase()}`, pts[0].x - 46, pts[0].y + 34);
      ctx.restore();
    }
  }
}
