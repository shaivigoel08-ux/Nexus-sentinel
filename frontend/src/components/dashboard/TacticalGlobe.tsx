"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

export interface TacticalGlobeMarker {
  id: string;
  label: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | string;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const ANCHORS: Array<[number, number]> = [
  [38, -96],
  [51, 0],
  [52, 13],
  [35, 139],
  [1, 103],
  [28, 77],
  [-23, -46],
  [37, -122],
  [14, 18],
  [-28, 24],
  [25, 55],
  [55, 37],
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

function FallbackTacticalGlobeSvg({ count }: { count: number }) {
  return (
    <div className="relative flex h-full min-h-[290px] w-full items-center justify-center">
      <svg
        viewBox="0 0 320 300"
        className="h-full max-h-[320px] w-full max-w-[340px]"
        aria-label="Monochrome wireframe threat globe"
      >
        <circle cx="160" cy="150" r="112" fill="#090909" stroke="#6b6b6b" strokeWidth="1" />
        <ellipse cx="160" cy="150" rx="112" ry="38" fill="none" stroke="#454545" strokeWidth="0.7" />
        <ellipse cx="160" cy="150" rx="112" ry="76" fill="none" stroke="#3a3a3a" strokeWidth="0.7" />
        <ellipse cx="160" cy="150" rx="44" ry="112" fill="none" stroke="#454545" strokeWidth="0.7" />
        <ellipse cx="160" cy="150" rx="84" ry="112" fill="none" stroke="#3a3a3a" strokeWidth="0.7" />
        <ellipse
          cx="160"
          cy="150"
          rx="132"
          ry="42"
          transform="rotate(-22 160 150)"
          fill="none"
          stroke="#555555"
          strokeDasharray="3 4"
          strokeWidth="0.8"
        />
        <line x1="48" y1="150" x2="272" y2="150" stroke="#333333" strokeWidth="0.6" />
        <line x1="160" y1="38" x2="160" y2="262" stroke="#333333" strokeWidth="0.6" />
        {/* Target reticles */}
        <path d="M126 112 L132 106 L138 112 L132 118 Z" fill="none" stroke="#cf4a3a" strokeWidth="1.2" />
        <circle cx="132" cy="112" r="2" fill="#cf4a3a" />
        <path d="M188 168 L194 162 L200 168 L194 174 Z" fill="none" stroke="#cf4a3a" strokeWidth="1.2" />
        <circle cx="194" cy="168" r="2" fill="#cf4a3a" />
        <path d="M132 112 Q162 84 194 168" fill="none" stroke="#999999" strokeWidth="0.9" strokeDasharray="2 3" />
      </svg>
      <span className="pointer-events-none absolute bottom-1 font-mono text-[9px] uppercase tracking-[0.14em] text-[#8a8a8a]">
        {count} active vector{count === 1 ? "" : "s"} · wireframe
      </span>
    </div>
  );
}

export function TacticalGlobe({ markers }: { markers: TacticalGlobeMarker[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

  const normalized = useMemo(() => {
    const items = markers.slice(0, 10);
    return items.map((m, idx) => {
      const h = hashSeed(m.id);
      const anchor = ANCHORS[(h + idx) % ANCHORS.length];
      return {
        ...m,
        lat: anchor[0] + ((h % 9) - 4),
        lon: anchor[1] + (((h >> 3) % 11) - 5),
      };
    });
  }, [markers]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer | null = null;
    const markFallback = () => {
      queueMicrotask(() => {
        if (!disposed) setFallback(true);
      });
    };

    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (!gl) {
        markFallback();
        return () => {
          disposed = true;
        };
      }

      const width = Math.max(260, el.clientWidth || 380);
      const height = Math.max(260, el.clientHeight || 340);
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      el.innerHTML = "";
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
      camera.position.set(0, 0.35, 4.15);
      camera.lookAt(0, 0, 0);

      const root = new THREE.Group();
      scene.add(root);

      const R = 1.24;

      // Obsidian matte core sphere
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(R * 0.96, 36, 36),
        new THREE.MeshBasicMaterial({
          color: 0x090909,
          transparent: true,
          opacity: 0.94,
        }),
      );
      root.add(core);

      // Monochrome wireframe graticule
      const wire = new THREE.Mesh(
        new THREE.SphereGeometry(R * 0.985, 20, 14),
        new THREE.MeshBasicMaterial({
          color: 0x525252,
          wireframe: true,
          transparent: true,
          opacity: 0.38,
        }),
      );
      root.add(wire);

      // Dotted continent-style monochrome point cloud
      const pts: number[] = [];
      const totalPts = 1750;
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < totalPts; i += 1) {
        const y = 1 - (i / (totalPts - 1)) * 2;
        const radiusAtY = Math.sqrt(1 - y * y);
        const theta = golden * i;
        const x = Math.cos(theta) * radiusAtY;
        const z = Math.sin(theta) * radiusAtY;
        const wave = Math.sin(x * 3.1 + 0.5) * Math.cos(y * 3.6 - 0.3) + Math.sin(z * 2.7) * 0.65;
        if (wave > -0.14) {
          pts.push(x * R, y * R, z * R);
        }
      }
      const dotGeo = new THREE.BufferGeometry();
      dotGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      root.add(
        new THREE.Points(
          dotGeo,
          new THREE.PointsMaterial({ color: 0xb8b8b8, size: 0.025, transparent: true, opacity: 0.8 }),
        ),
      );

      // Thin crisp orbital measurement ring
      const orbitGeo = new THREE.RingGeometry(1.48, 1.49, 72);
      const orbit = new THREE.Mesh(
        orbitGeo,
        new THREE.MeshBasicMaterial({ color: 0x474747, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
      );
      orbit.rotation.x = Math.PI / 2 + 0.28;
      orbit.rotation.y = -0.35;
      scene.add(orbit);

      // Outer faint halo ring
      const ring2 = new THREE.Mesh(
        new THREE.RingGeometry(1.56, 1.566, 72),
        new THREE.MeshBasicMaterial({ color: 0x2f2f2f, transparent: true, opacity: 0.65, side: THREE.DoubleSide }),
      );
      ring2.rotation.x = Math.PI / 2 + 0.28;
      ring2.rotation.y = -0.35;
      scene.add(ring2);

      // Target markers (terracotta red for active / high / critical)
      const pulseMeshes: THREE.Mesh[] = [];
      const markerVecs: THREE.Vector3[] = [];
      for (const m of normalized) {
        const pos = latLonToVec3(m.lat, m.lon, R * 1.015);
        markerVecs.push(pos);
        const isHot = m.severity === "CRITICAL" || m.severity === "HIGH";
        const color = isHot ? 0xcf4a3a : 0xe5e5e5;

        const pin = new THREE.Mesh(
          new THREE.OctahedronGeometry(isHot ? 0.055 : 0.038, 0),
          new THREE.MeshBasicMaterial({ color }),
        );
        pin.position.copy(pos);
        root.add(pin);

        const halo = new THREE.Mesh(
          new THREE.RingGeometry(isHot ? 0.08 : 0.06, isHot ? 0.1 : 0.075, 4),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, side: THREE.DoubleSide }),
        );
        halo.position.copy(pos);
        halo.lookAt(pos.clone().multiplyScalar(2));
        root.add(halo);
        pulseMeshes.push(halo);
      }

      // Thin dashed-feel geodesic arcs
      for (let i = 0; i < markerVecs.length - 1; i += 1) {
        const a = markerVecs[i];
        const b = markerVecs[(i + 1) % markerVecs.length];
        const mid = a.clone().add(b).multiplyScalar(0.5).normalize().multiplyScalar(R * 1.36);
        const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
        const arcGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(32));
        const arcMat = new THREE.LineBasicMaterial({
          color: i % 2 === 0 ? 0xcf4a3a : 0x9ca3af,
          transparent: true,
          opacity: 0.65,
        });
        root.add(new THREE.Line(arcGeo, arcMat));
      }

      let dragging = false;
      let prevX = 0;
      const onDown = (e: PointerEvent) => {
        dragging = true;
        prevX = e.clientX;
      };
      const onMove = (e: PointerEvent) => {
        if (!dragging) return;
        root.rotation.y += (e.clientX - prevX) * 0.008;
        prevX = e.clientX;
      };
      const onUp = () => {
        dragging = false;
      };
      renderer.domElement.addEventListener("pointerdown", onDown);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);

      const onResize = () => {
        if (!el || !renderer) return;
        const w = Math.max(260, el.clientWidth || 380);
        const h = Math.max(260, el.clientHeight || 340);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      window.addEventListener("resize", onResize);

      let raf = 0;
      let tick = 0;
      const animate = () => {
        raf = requestAnimationFrame(animate);
        tick += 0.025;
        if (!dragging) root.rotation.y += 0.003;
        for (let i = 0; i < pulseMeshes.length; i += 1) {
          const s = 0.85 + Math.sin(tick * 2 + i) * 0.28;
          pulseMeshes[i].scale.setScalar(s);
        }
        renderer?.render(scene, camera);
      };
      animate();

      return () => {
        disposed = true;
        cancelAnimationFrame(raf);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        renderer?.domElement.removeEventListener("pointerdown", onDown);
        renderer?.dispose();
      };
    } catch {
      markFallback();
      renderer?.dispose();
      return () => {
        disposed = true;
      };
    }
  }, [normalized]);

  if (fallback) {
    return <FallbackTacticalGlobeSvg count={normalized.length} />;
  }

  return (
    <div className="relative h-full min-h-[300px] w-full">
      <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      <div className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap border border-[#262626] bg-[#070707]/90 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#8a8a8a]">
        {normalized.length} active vector{normalized.length === 1 ? "" : "s"} · drag to rotate
      </div>
    </div>
  );
}
