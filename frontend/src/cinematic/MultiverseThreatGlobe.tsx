"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Layers, Orbit } from "lucide-react";
import { useSentinel } from "@/contexts/SentinelContext";
import { isWebGLAvailable } from "./webgl";

interface BranchMarker {
  id: string;
  label: string;
  lat: number;
  lon: number;
  severity: string;
}

const DEFAULT_MARKERS: BranchMarker[] = [
  { id: "mv-1", label: "Earth-616 · Ingress Gateway", lat: 41, lon: -74, severity: "HIGH" },
  { id: "mv-2", label: "Earth-838 · Latveria Hub", lat: 48, lon: 17, severity: "CRITICAL" },
  { id: "mv-3", label: "Earth-1999 · Tokyo Relay", lat: 35, lon: 139, severity: "MEDIUM" },
  { id: "mv-4", label: "Earth-902 · Sao Paulo Node", lat: -23, lon: -46, severity: "HIGH" },
  { id: "mv-5", label: "Earth-404 · London Edge", lat: 51, lon: -0.1, severity: "LOW" },
];

function latLonToVec3(lat: number, lon: number, radius: number): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

function severityColor(sev: string): number {
  const s = sev.toUpperCase();
  if (s === "CRITICAL") return 0xff365f;
  if (s === "HIGH") return 0xf59e0b;
  if (s === "MEDIUM") return 0x7545ff;
  return 0x39e6ff;
}

function FallbackMultiverseSvg({ count }: { count: number }) {
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <svg viewBox="0 0 320 260" className="h-64 w-80" aria-label="Multiverse threat globe fallback">
        <ellipse
          cx="160"
          cy="130"
          rx="126"
          ry="44"
          fill="none"
          stroke="#39E6FF"
          strokeOpacity="0.45"
          strokeDasharray="10 6"
          transform="rotate(-16 160 130)"
        />
        <ellipse
          cx="160"
          cy="130"
          rx="116"
          ry="38"
          fill="none"
          stroke="#39E6FF"
          strokeOpacity="0.5"
          transform="rotate(20 160 130)"
        />
        <circle
          cx="160"
          cy="130"
          r="78"
          fill="rgba(57, 230, 255, 0.08)"
          stroke="#39E6FF"
          strokeOpacity="0.7"
          strokeWidth="1.5"
        />
        <ellipse cx="160" cy="130" rx="78" ry="26" fill="none" stroke="#39E6FF" strokeOpacity="0.28" />
        <ellipse cx="160" cy="130" rx="34" ry="78" fill="none" stroke="#39E6FF" strokeOpacity="0.28" />
        <circle cx="122" cy="108" r="5" fill="#FF365F" />
        <circle cx="196" cy="96" r="4.5" fill="#F59E0B" />
        <circle cx="172" cy="156" r="4" fill="#39E6FF" />
        <path
          d="M122 108 Q160 52 196 96"
          fill="none"
          stroke="#FF365F"
          strokeWidth="1.6"
          className="nsx-dash-flow"
        />
        <path
          d="M172 156 Q142 120 122 108"
          fill="none"
          stroke="#39E6FF"
          strokeWidth="1.3"
          className="nsx-dash-flow"
        />
      </svg>
      <span className="pointer-events-none absolute bottom-3 font-mono text-[10px] text-[#39E6FF]">
        {count} active multiverse beacons (2D fallback)
      </span>
    </div>
  );
}

/**
 * Additional Multiverse Threat Globe experience.
 * Separate from existing TacticalGlobe and ThreatGlobe components — zero modifications to them.
 */
export function MultiverseThreatGlobe() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const { liveEvents, globalPosture } = useSentinel();
  const [webglReady, setWebglReady] = useState(false);
  const [showShells, setShowShells] = useState(true);
  const [autoOrbit, setAutoOrbit] = useState(true);

  const optsRef = useRef({ showShells: true, autoOrbit: true });
  useEffect(() => {
    optsRef.current.showShells = showShells;
    optsRef.current.autoOrbit = autoOrbit;
  }, [showShells, autoOrbit]);

  useEffect(() => {
    const supported = isWebGLAvailable();
    const t = window.setTimeout(() => setWebglReady(supported), 0);
    return () => window.clearTimeout(t);
  }, []);

  const markers = useMemo<BranchMarker[]>(() => {
    const fromLive: BranchMarker[] = liveEvents.slice(0, 4).map((ev, idx) => {
      const base = DEFAULT_MARKERS[idx % DEFAULT_MARKERS.length];
      return {
        id: ev.id,
        label: `Live · ${ev.type.toUpperCase()}`,
        lat: base.lat + (idx % 2 === 0 ? 4 : -5),
        lon: base.lon + idx * 8,
        severity: String((ev.data as { severity?: string } | undefined)?.severity ?? "MEDIUM"),
      };
    });
    return [...DEFAULT_MARKERS, ...fromLive].slice(0, 8);
  }, [liveEvents]);

  useEffect(() => {
    if (!webglReady || !mountRef.current) return;
    const container = mountRef.current;
    const width = container.clientWidth || 560;
    const height = container.clientHeight || 350;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      const t = window.setTimeout(() => setWebglReady(false), 0);
      return () => window.clearTimeout(t);
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.6, 5.6);

    const root = new THREE.Group();
    scene.add(root);

    // Core wireframe planetary sphere
    const globeGeo = new THREE.SphereGeometry(1.55, 28, 20);
    const globeMat = new THREE.MeshBasicMaterial({
      color: 0x39e6ff,
      wireframe: true,
      transparent: true,
      opacity: 0.24,
    });
    const globe = new THREE.Mesh(globeGeo, globeMat);
    root.add(globe);

    // Inner obsidian core
    const innerGeo = new THREE.SphereGeometry(1.48, 32, 24);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0x0d1024,
      transparent: true,
      opacity: 0.88,
    });
    root.add(new THREE.Mesh(innerGeo, innerMat));

    // Multiverse orbital timeline shells
    const shellsGroup = new THREE.Group();
    root.add(shellsGroup);

    const shellConfigs = [
      { r: 2.02, color: 0x7545ff, rx: 0.48, rz: -0.25 },
      { r: 2.28, color: 0x39e6ff, rx: -0.35, rz: 0.55 },
      { r: 2.52, color: 0xd34bff, rx: 1.05, rz: 0.18 },
    ];
    const disposables: Array<{ dispose: () => void }> = [globeGeo, globeMat, innerGeo, innerMat];

    shellConfigs.forEach((cfg) => {
      const geo = new THREE.TorusGeometry(cfg.r, 0.012, 8, 96);
      const mat = new THREE.MeshBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: 0.55,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(cfg.rx, 0, cfg.rz);
      shellsGroup.add(mesh);
      disposables.push(geo, mat);
    });

    // Threat beacons & connecting multiverse arcs
    const markerVectors = markers.map((m) => latLonToVec3(m.lat, m.lon, 1.59));
    markerVectors.forEach((pos, idx) => {
      const color = severityColor(markers[idx].severity);
      const bGeo = new THREE.SphereGeometry(0.055, 12, 12);
      const bMat = new THREE.MeshBasicMaterial({ color });
      const beacon = new THREE.Mesh(bGeo, bMat);
      beacon.position.copy(pos);
      root.add(beacon);
      disposables.push(bGeo, bMat);

      if (idx > 0) {
        const start = markerVectors[0];
        const mid = start.clone().add(pos).multiplyScalar(0.5).normalize().multiplyScalar(2.38);
        const curve = new THREE.QuadraticBezierCurve3(start, mid, pos);
        const pts = curve.getPoints(32);
        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const lineMat = new THREE.LineBasicMaterial({
          color,
          transparent: true,
          opacity: 0.65,
        });
        root.add(new THREE.Line(lineGeo, lineMat));
        disposables.push(lineGeo, lineMat);
      }
    });

    // Drag to orbit
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      root.rotation.y += (e.clientX - lastX) * 0.008;
      root.rotation.x = Math.max(-1.0, Math.min(1.0, root.rotation.x + (e.clientY - lastY) * 0.006));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = () => {
      dragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      shellsGroup.visible = optsRef.current.showShells;
      if (optsRef.current.autoOrbit && !dragging) {
        root.rotation.y += 0.0038;
      }
      shellsGroup.rotation.y -= 0.0055;
      renderer.render(scene, camera);
    };
    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    };
  }, [webglReady, markers]);

  return (
    <div className="space-y-4">
      <div className="relative h-[350px] w-full overflow-hidden rounded-lg border border-[#252A4A] bg-[radial-gradient(circle_at_center,rgba(57, 230, 255,0.1),#020806_75%)]">
        <div className="nsx-hud-grid pointer-events-none absolute inset-0 opacity-30" />
        {webglReady ? (
          <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
        ) : (
          <FallbackMultiverseSvg count={markers.length} />
        )}

        <div className="pointer-events-none absolute left-3.5 top-3 font-mono text-[10px] tracking-[0.16em] text-[#39E6FF]">
          MULTIVERSE THREAT GLOBE · DRAG TO ORBIT
        </div>
        <div className="pointer-events-none absolute right-3.5 top-3 font-mono text-[10px] tracking-[0.14em] text-[#39E6FF]">
          POSTURE: {globalPosture?.security_posture ?? "OPTIMAL"}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowShells((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] ${
              showShells
                ? "border-[#39E6FF]/60 bg-[#39E6FF]/15 text-[#7DD3FC]"
                : "border-[#252A4A] bg-[#14172B] text-[#9295B5]"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{showShells ? "Hide Orbital Shells" : "Show Orbital Shells"}</span>
          </button>
          <button
            type="button"
            onClick={() => setAutoOrbit((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.12em] ${
              autoOrbit
                ? "border-[#39E6FF]/60 bg-[#39E6FF]/15 text-[#39E6FF]"
                : "border-[#252A4A] bg-[#14172B] text-[#9295B5]"
            }`}
          >
            <Orbit className="h-3.5 w-3.5" />
            <span>{autoOrbit ? "Auto-Orbit On" : "Auto-Orbit Off"}</span>
          </button>
        </div>
        <div className="flex flex-wrap gap-2 font-mono text-[10px] text-[#9295B5]">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#FF365F]" /> Critical
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> High
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#39E6FF]" /> Medium
          </span>
        </div>
      </div>

      {/* Compact beacon strip */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {markers.slice(0, 4).map((m) => (
          <div
            key={m.id}
            className="rounded border border-[#252A4A] bg-[#0D1024] px-2.5 py-2 font-mono text-[10px]"
          >
            <span className="block truncate font-semibold text-[#F3F2FF]">{m.label}</span>
            <span className="text-[#9295B5]">
              {m.lat.toFixed(1)}°, {m.lon.toFixed(1)}° · {m.severity}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
