"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { geoGraticule, geoOrthographic, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { FeatureCollection, Geometry } from "geojson";
import worldAtlas from "world-atlas/countries-110m.json";

export interface TacticalGlobeMarker {
  id: string;
  label: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | string;
}

const topology = worldAtlas as unknown as Topology<{
  countries: GeometryCollection;
}>;
const countriesGeo: FeatureCollection<Geometry> = feature(
  topology,
  topology.objects.countries,
);
const graticule = geoGraticule().step([20, 20])();

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

// Synthetic visual anchors centered across the Americas, Atlantic, Europe, and Africa
const ANCHORS: Array<[number, number]> = [
  [-98, 39], // North America
  [-52, -12], // South America
  [18, 4], // Central Africa
  [-3, 51], // UK
  [13, 52], // Central Europe
  [-74, 41], // US East
  [-46, -23], // Sao Paulo
  [28, -26], // South Africa
  [37, 55], // Eastern Europe
  [-122, 37], // US West
];

function shortestAngleDelta(from: number, to: number): number {
  let diff = ((to - from + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

function formatCoord(val: number, pos: string, neg: string): string {
  return `${Math.abs(val).toFixed(1)}°${val >= 0 ? pos : neg}`;
}

export function TacticalGlobe({ markers }: { markers: TacticalGlobeMarker[] }) {
  const BASE_R = 152;
  const ZOOM_R = 328; // ~2.16x crisp regional inspection zoom
  const W = 520;
  const H = 390;
  const CX = W / 2;
  const CY = H / 2 + 4;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [rotation, setRotation] = useState<[number, number]>([64, -14]);
  const [scale, setScale] = useState<number>(BASE_R);
  const [zoomFocus, setZoomFocus] = useState<{ lon: number; lat: number } | null>(null);

  const stateRef = useRef<{ rotation: [number, number]; scale: number }>({
    rotation: [64, -14],
    scale: BASE_R,
  });
  const animRef = useRef<{
    active: boolean;
    startTs: number;
    duration: number;
    fromRot: [number, number];
    toRot: [number, number];
    fromScale: number;
    toScale: number;
  } | null>(null);

  const draggingRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    rot: [number, number];
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    rot: [64, -14],
  });
  const idleRef = useRef(true);

  useEffect(() => {
    stateRef.current = { rotation, scale };
  }, [rotation, scale]);

  // Low-overhead loop: ~18fps during slow idle orbit (3x less CPU), instant 60fps during drag/zoom
  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();
    let lastOrbitCommit = 0;
    const degPerSecond = 12;

    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - lastTs));
      lastTs = now;

      const anim = animRef.current;
      if (anim && anim.active) {
        const t = Math.min(1, (now - anim.startTs) / anim.duration);
        const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
        const nextLon = anim.fromRot[0] + shortestAngleDelta(anim.fromRot[0], anim.toRot[0]) * eased;
        const nextLat = anim.fromRot[1] + (anim.toRot[1] - anim.fromRot[1]) * eased;
        const nextScale = anim.fromScale + (anim.toScale - anim.fromScale) * eased;
        setRotation([nextLon, nextLat]);
        setScale(nextScale);
        if (t >= 1) {
          anim.active = false;
        }
      } else if (
        idleRef.current &&
        !draggingRef.current.active &&
        stateRef.current.scale <= BASE_R + 1 &&
        now - lastOrbitCommit >= 55
      ) {
        const stepDt = lastOrbitCommit === 0 ? dt : Math.min(120, now - lastOrbitCommit);
        lastOrbitCommit = now;
        setRotation(([lon, lat]) => [(lon + (degPerSecond * stepDt) / 1000) % 360, lat]);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const projection = useMemo(
    () =>
      geoOrthographic()
        .scale(scale)
        .translate([CX, CY])
        .rotate([rotation[0], rotation[1], 0])
        .clipAngle(90),
    [rotation, scale, CX, CY],
  );

  const pathGen = useMemo(() => geoPath(projection), [projection]);
  const graticulePath = useMemo(() => pathGen(graticule) ?? "", [pathGen]);
  const countryPaths = useMemo(
    () =>
      countriesGeo.features.map((f, i) => ({
        key: String(f.id ?? i),
        d: pathGen(f) ?? "",
      })),
    [pathGen],
  );

  const projectedMarkers = useMemo(() => {
    return markers.slice(0, 10).map((m, idx) => {
      const h = hashSeed(m.id);
      const anchor = ANCHORS[(h + idx) % ANCHORS.length];
      const lon = anchor[0] + ((h % 7) - 3);
      const lat = anchor[1] + (((h >> 3) % 7) - 3);
      const pt = projection([lon, lat]);
      return {
        ...m,
        lon,
        lat,
        x: pt?.[0] ?? null,
        y: pt?.[1] ?? null,
      };
    });
  }, [markers, projection]);

  const isZoomed = zoomFocus !== null || scale > BASE_R + 15;
  const zoomFactor = (scale / BASE_R).toFixed(1);

  const leftAnchor = projection([-96, 39]);
  const rightAnchor = projection([-48, -14]);

  const resetView = () => {
    setZoomFocus(null);
    idleRef.current = true;
    animRef.current = {
      active: true,
      startTs: performance.now(),
      duration: 620,
      fromRot: stateRef.current.rotation,
      toRot: [64, -14],
      fromScale: stateRef.current.scale,
      toScale: BASE_R,
    };
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (zoomFocus !== null || stateRef.current.scale > BASE_R + 10)) {
        resetView();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomFocus]);

  const zoomToPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());

    // Ignore clicks outside the globe disc
    const dx = svgPt.x - CX;
    const dy = svgPt.y - CY;
    if (Math.hypot(dx, dy) > scale) return;

    const inverted = projection.invert?.([svgPt.x, svgPt.y]);
    if (!inverted) return;
    const [lon, lat] = inverted;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;

    // If user clicks near the center while already zoomed, smoothly zoom back out
    if (zoomFocus && Math.hypot(dx, dy) < 42 && stateRef.current.scale > BASE_R + 80) {
      resetView();
      return;
    }

    const clampedLat = Math.max(-60, Math.min(60, lat));
    setZoomFocus({ lon, lat: clampedLat });
    idleRef.current = false;
    animRef.current = {
      active: true,
      startTs: performance.now(),
      duration: 650,
      fromRot: stateRef.current.rotation,
      toRot: [-lon, -clampedLat],
      fromScale: stateRef.current.scale,
      toScale: ZOOM_R,
    };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    idleRef.current = false;
    if (animRef.current) animRef.current.active = false;
    draggingRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      rot: rotation,
    };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current.active) return;
    const dx = e.clientX - draggingRef.current.startX;
    const dy = e.clientY - draggingRef.current.startY;
    if (Math.hypot(dx, dy) > 5) {
      draggingRef.current.moved = true;
    }
    const sensitivity = Math.max(0.14, 0.35 * (BASE_R / scale));
    const nextLat = Math.max(-60, Math.min(60, draggingRef.current.rot[1] - dy * sensitivity));
    setRotation([draggingRef.current.rot[0] + dx * sensitivity, nextLat]);
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const wasClick = draggingRef.current.active && !draggingRef.current.moved;
    draggingRef.current.active = false;
    if (wasClick) {
      zoomToPoint(e.clientX, e.clientY);
      return;
    }
    if (!isZoomed) {
      window.setTimeout(() => {
        if (!zoomFocus) idleRef.current = true;
      }, 1200);
    }
  };

  return (
    <div className="relative flex h-full min-h-[340px] w-full items-center justify-center select-none">
      {/* Zoom HUD Reset Control */}
      {isZoomed && (
        <div className="absolute right-1 top-1 z-10 flex items-center gap-1.5">
          {zoomFocus && (
            <span className="border border-[#2b2b2b] bg-[#0a0a0a]/95 px-2 py-0.5 font-mono text-[9px] text-[#FF365F] tabular">
              {formatCoord(zoomFocus.lat, "N", "S")} · {formatCoord(zoomFocus.lon, "E", "W")} · {zoomFactor}×
            </span>
          )}
          <button
            type="button"
            onClick={resetView}
            className="border border-[#FF365F]/70 bg-[#140c0b]/95 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-white transition-colors hover:bg-[#FF365F]/25"
          >
            Reset View ×
          </button>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="h-full max-h-[380px] w-full cursor-pointer active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          draggingRef.current.active = false;
        }}
        aria-label="Monochrome cartographic wireframe globe"
      >
        <defs>
          <clipPath id="tactical-globe-clip">
            <rect x="0" y="0" width={W} height={H} />
          </clipPath>
        </defs>

        <g clipPath="url(#tactical-globe-clip)">
          {/* Back half of tilted dashed elliptical orbit ring (fades smoothly when zoomed) */}
          <g transform={`rotate(-43 ${CX} ${CY})`} opacity={isZoomed ? 0.2 : 0.72}>
            <ellipse
              cx={CX}
              cy={CY}
              rx={scale * 1.38}
              ry={scale * 0.44}
              fill="none"
              stroke="#5a5a5a"
              strokeWidth="0.95"
              strokeDasharray="4 6"
            />
          </g>

          {/* Deep-space cosmic sphere base */}
          <circle cx={CX} cy={CY} r={scale} fill="#070711" stroke="#7545FF" strokeOpacity="0.6" strokeWidth="1.15" />

          {/* Graticule wireframe lines */}
          <path d={graticulePath} fill="none" stroke="#252A4A" strokeWidth={isZoomed ? 0.55 : 0.65} />

          {/* Real Natural Earth countries & coastlines */}
          <g>
            {countryPaths.map((c) =>
              c.d ? (
                <path
                  key={c.key}
                  d={c.d}
                  fill="#141936"
                  stroke={isZoomed ? "#7545FF" : "#4E5694"}
                  strokeWidth={isZoomed ? 0.7 : 0.52}
                  strokeLinejoin="round"
                />
              ) : null,
            )}
          </g>

          {/* Crisp outer rim highlight */}
          <circle cx={CX} cy={CY} r={scale} fill="none" stroke="#39E6FF" strokeOpacity="0.55" strokeWidth="1.05" />

          {/* Focused crosshair reticle at exact clicked coordinates when zoomed */}
          {zoomFocus && (
            <g className="pointer-events-none">
              <circle cx={CX} cy={CY} r="14" fill="none" stroke="#39E6FF" strokeWidth="1" opacity="0.85" />
              <circle cx={CX} cy={CY} r="2.2" fill="#39E6FF" />
              <line x1={CX - 22} y1={CY} x2={CX - 8} y2={CY} stroke="#39E6FF" strokeWidth="0.85" />
              <line x1={CX + 8} y1={CY} x2={CX + 22} y2={CY} stroke="#39E6FF" strokeWidth="0.85" />
              <line x1={CX} y1={CY - 22} x2={CX} y2={CY - 8} stroke="#39E6FF" strokeWidth="0.85" />
              <line x1={CX} y1={CY + 8} x2={CX} y2={CY + 22} stroke="#39E6FF" strokeWidth="0.85" />
            </g>
          )}

          {/* Active live threat markers (crimson strictly for critical/high, emerald for normal) */}
          {projectedMarkers.map((m) => {
            if (m.x === null || m.y === null) return null;
            const isHot = m.severity === "CRITICAL" || m.severity === "HIGH";
            return (
              <g key={m.id}>
                <circle
                  cx={m.x}
                  cy={m.y}
                  r={isHot ? (isZoomed ? 4.4 : 3.2) : isZoomed ? 2.8 : 2.1}
                  fill={isHot ? "#FF365F" : "#39E6FF"}
                  opacity={isHot ? 0.95 : 0.82}
                />
                {isHot && (
                  <circle
                    cx={m.x}
                    cy={m.y}
                    r="6.2"
                    fill="none"
                    stroke="#FF365F"
                    strokeWidth="0.75"
                    opacity="0.65"
                  >
                    <animate attributeName="r" values="4.2;9.5;4.2" dur="2.2s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.9;0.15;0.9" dur="2.2s" repeatCount="indefinite" />
                  </circle>
                )}
              </g>
            );
          })}

          {/* Angled leader lines shown in global overview mode */}
          {!isZoomed && leftAnchor && (
            <g>
              <polyline
                points={`${leftAnchor[0]},${leftAnchor[1]} ${CX - 142},${CY - 122} ${CX - 235},${CY - 122}`}
                fill="none"
                stroke="#9a9a9a"
                strokeWidth="0.9"
              />
              <circle cx={CX - 235} cy={CY - 122} r="2.6" fill="#39E6FF" />
            </g>
          )}

          {!isZoomed && rightAnchor && (
            <g>
              <polyline
                points={`${rightAnchor[0]},${rightAnchor[1]} ${CX + 132},${CY + 116} ${CX + 235},${CY + 116}`}
                fill="none"
                stroke="#9a9a9a"
                strokeWidth="0.9"
              />
              <circle cx={CX + 235} cy={CY + 116} r="2.6" fill="#39E6FF" />
            </g>
          )}

          {/* Front animated dashed arc along the tilted orbit ring */}
          {!isZoomed && (
            <g transform={`rotate(-43 ${CX} ${CY})`}>
              <path
                d={`M ${CX - scale * 1.38} ${CY} A ${scale * 1.38} ${scale * 0.44} 0 0 0 ${CX + scale * 1.38} ${CY}`}
                fill="none"
                stroke="#318BFF"
                strokeWidth="0.95"
                strokeDasharray="4 6"
              >
                <animate attributeName="stroke-dashoffset" values="0;-20" dur="1.8s" repeatCount="indefinite" />
              </path>
            </g>
          )}
        </g>
      </svg>

      <div className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 whitespace-nowrap border border-[#252A4A] bg-[#070711]/90 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#9295B5]">
        {isZoomed
          ? "Zoomed view · drag to pan · click center or Esc to reset"
          : `${markers.length} active vector${markers.length === 1 ? "" : "s"} · click region to zoom · drag to orbit`}
      </div>
    </div>
  );
}
