"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

export interface GlobeThreatMarker {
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

// Curated synthetic geo anchors solely for visual globe placement of active sandbox records
const ANCHORS: Array<[number, number]> = [
  [38, -96],
  [51, 0],
  [52, 13],
  [35, 139],
  [1, 103],
  [28, 77],
  [-23, -46],
  [37, -122],
  [48, 2],
  [-33, 151],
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

function FallbackGlobeSvg({ count }: { count: number }) {
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <svg viewBox="0 0 260 220" className="h-full max-h-[250px] w-full max-w-[300px]" aria-label="Cyber threat globe">
        <defs>
          <radialGradient id="globeCore" cx="50%" cy="42%" r="52%">
            <stop offset="0%" stopColor="#1e62d0" stopOpacity="0.45" />
            <stop offset="65%" stopColor="#091a3a" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#030816" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="130" cy="186" rx="108" ry="18" fill="none" stroke="#1d6ff2" strokeOpacity="0.45" strokeWidth="1.2" />
        <ellipse cx="130" cy="186" rx="76" ry="11" fill="none" stroke="#39E6FF" strokeOpacity="0.5" strokeWidth="1" />
        <circle cx="130" cy="100" r="76" fill="url(#globeCore)" stroke="#39E6FF" strokeOpacity="0.55" strokeWidth="1.2" />
        <ellipse cx="130" cy="100" rx="76" ry="26" fill="none" stroke="#39E6FF" strokeOpacity="0.22" />
        <ellipse cx="130" cy="100" rx="34" ry="76" fill="none" stroke="#39E6FF" strokeOpacity="0.22" />
        <circle cx="106" cy="84" r="4" fill="#FF365F" />
        <circle cx="154" cy="78" r="3.5" fill="#FF6E8E" />
        <circle cx="138" cy="118" r="3" fill="#f59e0b" />
        <path d="M106 84 Q130 48 154 78" fill="none" stroke="#FF365F" strokeOpacity="0.7" strokeWidth="1.2" />
        <path d="M138 118 Q122 86 106 84" fill="none" stroke="#39E6FF" strokeOpacity="0.6" strokeWidth="1" />
      </svg>
      <span className="pointer-events-none absolute bottom-2 font-mono text-[10px] text-cyan-glow/80">
        {count} active threat marker{count === 1 ? "" : "s"}
      </span>
    </div>
  );
}

export function ThreatGlobe({ markers }: { markers: GlobeThreatMarker[] }) {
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

      const width = Math.max(240, el.clientWidth || 320);
      const height = Math.max(220, el.clientHeight || 260);
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      el.innerHTML = "";
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
      camera.position.set(0, 0.55, 4.3);
      camera.lookAt(0, -0.08, 0);

      const root = new THREE.Group();
      scene.add(root);

      const R = 1.18;

      // Deep glowing core sphere
      const coreGeo = new THREE.SphereGeometry(R * 0.96, 40, 40);
      const coreMat = new THREE.MeshPhongMaterial({
        color: 0x071a3a,
        emissive: 0x0b3a82,
        emissiveIntensity: 0.45,
        shininess: 35,
        transparent: true,
        opacity: 0.88,
      });
      root.add(new THREE.Mesh(coreGeo, coreMat));

      // Wireframe latitude/longitude matrix
      const wireGeo = new THREE.SphereGeometry(R * 0.985, 22, 16);
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x2f80ed,
        wireframe: true,
        transparent: true,
        opacity: 0.16,
      });
      root.add(new THREE.Mesh(wireGeo, wireMat));

      // Dotted globe surface (Fibonacci sphere distribution with clustered continent-like modulation)
      const pts: number[] = [];
      const totalPts = 1400;
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < totalPts; i += 1) {
        const y = 1 - (i / (totalPts - 1)) * 2;
        const radiusAtY = Math.sqrt(1 - y * y);
        const theta = golden * i;
        const x = Math.cos(theta) * radiusAtY;
        const z = Math.sin(theta) * radiusAtY;
        // Subtle deterministic landmass-like clustering
        const wave = Math.sin(x * 3.1 + 0.5) * Math.cos(y * 3.6 - 0.3) + Math.sin(z * 2.7) * 0.65;
        if (wave > -0.18) {
          pts.push(x * R, y * R, z * R);
        }
      }
      const dotGeo = new THREE.BufferGeometry();
      dotGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const dotMat = new THREE.PointsMaterial({
        color: 0x60a5fa,
        size: 0.032,
        transparent: true,
        opacity: 0.85,
      });
      root.add(new THREE.Points(dotGeo, dotMat));

      // Atmospheric Fresnel-like halo ring
      const haloGeo = new THREE.SphereGeometry(R * 1.12, 32, 32);
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x2563eb,
        transparent: true,
        opacity: 0.14,
        side: THREE.BackSide,
      });
      root.add(new THREE.Mesh(haloGeo, haloMat));

      // Orbital pedestal rings below the globe
      const ringGroup = new THREE.Group();
      ringGroup.rotation.x = Math.PI / 2 - 0.12;
      ringGroup.position.y = -1.24;
      const ring1 = new THREE.Mesh(
        new THREE.RingGeometry(1.05, 1.09, 64),
        new THREE.MeshBasicMaterial({ color: 0x7545ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
      );
      const ring2 = new THREE.Mesh(
        new THREE.RingGeometry(1.42, 1.45, 64),
        new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.4, side: THREE.DoubleSide }),
      );
      ringGroup.add(ring1, ring2);
      scene.add(ringGroup);

      // Threat markers & geodesic arcs strictly representing live active items
      const pulseMeshes: THREE.Mesh[] = [];
      const markerVecs: THREE.Vector3[] = [];
      for (const m of normalized) {
        const pos = latLonToVec3(m.lat, m.lon, R * 1.02);
        markerVecs.push(pos);
        const isHot = m.severity === "CRITICAL" || m.severity === "HIGH";
        const color = isHot ? 0xf43f5e : m.severity === "MEDIUM" ? 0xf59e0b : 0x22d3ee;

        const pin = new THREE.Mesh(
          new THREE.SphereGeometry(isHot ? 0.055 : 0.04, 12, 12),
          new THREE.MeshBasicMaterial({ color }),
        );
        pin.position.copy(pos);
        root.add(pin);

        const glow = new THREE.Mesh(
          new THREE.SphereGeometry(isHot ? 0.11 : 0.08, 12, 12),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32 }),
        );
        glow.position.copy(pos);
        root.add(glow);
        pulseMeshes.push(glow);
      }

      // Connect markers with subtle arched trajectories
      for (let i = 0; i < markerVecs.length - 1; i += 1) {
        const a = markerVecs[i];
        const b = markerVecs[(i + 1) % markerVecs.length];
        const mid = a.clone().add(b).multiplyScalar(0.5).normalize().multiplyScalar(R * 1.38);
        const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
        const arcGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(32));
        const arcMat = new THREE.LineBasicMaterial({
          color: i % 2 === 0 ? 0xf43f5e : 0x7545ff,
          transparent: true,
          opacity: 0.65,
        });
        root.add(new THREE.Line(arcGeo, arcMat));
      }

      // Lighting
      scene.add(new THREE.AmbientLight(0x93c5fd, 0.9));
      const key = new THREE.DirectionalLight(0x60a5fa, 1.5);
      key.position.set(4, 3, 4);
      scene.add(key);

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
        const w = Math.max(240, el.clientWidth || 320);
        const h = Math.max(220, el.clientHeight || 260);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      window.addEventListener("resize", onResize);

      let raf = 0;
      let tick = 0;
      const animate = () => {
        raf = requestAnimationFrame(animate);
        tick += 0.03;
        if (!dragging) root.rotation.y += 0.004;
        ring1.rotation.z = tick * 0.15;
        for (let i = 0; i < pulseMeshes.length; i += 1) {
          const s = 0.85 + Math.sin(tick * 2 + i) * 0.35;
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
    return <FallbackGlobeSvg count={normalized.length} />;
  }

  return (
    <div className="relative h-full min-h-[250px] w-full">
      <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      <div className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-[#1e4a8c]/60 bg-[#07142b]/85 px-2.5 py-0.5 font-mono text-[10px] text-[#7dd3fc]">
        {normalized.length} active threat signal{normalized.length === 1 ? "" : "s"} · drag to orbit
      </div>
    </div>
  );
}
