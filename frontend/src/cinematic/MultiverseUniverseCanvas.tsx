"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import * as THREE from "three";
import { isWebGLAvailable } from "./webgl";

export interface DimensionConfig {
  id: string;
  label: string;
  subtitle: string;
  primary: number;
  secondary: number;
  accent: number;
  fog: number;
  cameraZ: number;
  cameraY: number;
  portalTilt: number;
  portalPos: [number, number, number];
  planetPos: [number, number, number];
  speed: number;
}

export function getDimensionForPath(pathname: string): DimensionConfig {
  if (pathname.startsWith("/network")) {
    return {
      id: "network",
      label: "COSMIC NETWORK NEXUS",
      subtitle: "Dimension 02 · Interconnected Astral Topology",
      primary: 0x318bff,
      secondary: 0x39e6ff,
      accent: 0x7545ff,
      fog: 0x050918,
      cameraZ: 28,
      cameraY: 2.2,
      portalTilt: 0.42,
      portalPos: [9.5, 2.5, -18],
      planetPos: [-16, -4, -30],
      speed: 1.05,
    };
  }
  if (pathname.startsWith("/intelligence") || pathname.startsWith("/ml-explainability")) {
    return {
      id: "quantum",
      label: "QUANTUM INTELLIGENCE CORE",
      subtitle: "Dimension 03 · Neural Singularity & Model Provenance",
      primary: 0x7545ff,
      secondary: 0xd34bff,
      accent: 0x39e6ff,
      fog: 0x08051a,
      cameraZ: 25,
      cameraY: 0.8,
      portalTilt: -0.35,
      portalPos: [0, 1.5, -16],
      planetPos: [15, -5, -28],
      speed: 1.25,
    };
  }
  if (
    pathname.startsWith("/threat-intel") ||
    pathname.startsWith("/detection") ||
    pathname.startsWith("/incidents") ||
    pathname.startsWith("/response")
  ) {
    return {
      id: "anomaly",
      label: "ANOMALY DETECTION CHAMBER",
      subtitle: "Dimension 04 · Dimensional Perimeter & Containment",
      primary: 0xff365f,
      secondary: 0x7545ff,
      accent: 0x39e6ff,
      fog: 0x0f0512,
      cameraZ: 27,
      cameraY: -0.5,
      portalTilt: 0.25,
      portalPos: [-9, 2.0, -17],
      planetPos: [16, 4.5, -31],
      speed: 1.18,
    };
  }
  if (pathname.startsWith("/simulation")) {
    return {
      id: "timeline",
      label: "PARALLEL REALITIES STUDIO",
      subtitle: "Dimension 05 · Branching Timeline Simulation",
      primary: 0xd34bff,
      secondary: 0x39e6ff,
      accent: 0x7545ff,
      fog: 0x090517,
      cameraZ: 24,
      cameraY: 1.4,
      portalTilt: -0.58,
      portalPos: [7.5, -1.5, -15],
      planetPos: [-15, 5.5, -29],
      speed: 1.42,
    };
  }
  if (
    pathname.startsWith("/reports") ||
    pathname.startsWith("/analytics") ||
    pathname.startsWith("/telemetry") ||
    pathname.startsWith("/audit")
  ) {
    return {
      id: "archive",
      label: "HOLOGRAPHIC ARCHIVE",
      subtitle: "Dimension 06 · Eternal Telemetry & Executive Ledger",
      primary: 0x39e6ff,
      secondary: 0x318bff,
      accent: 0x7545ff,
      fog: 0x050816,
      cameraZ: 31,
      cameraY: 1.0,
      portalTilt: 0.16,
      portalPos: [10.5, 3.0, -21],
      planetPos: [-17, -2.5, -34],
      speed: 0.78,
    };
  }
  return {
    id: "nexus",
    label: "MULTIVERSE COMMAND NEXUS",
    subtitle: "Dimension 01 · Central Interdimensional Hub",
    primary: 0x7545ff,
    secondary: 0x39e6ff,
    accent: 0x318bff,
    fog: 0x070711,
    cameraZ: 28,
    cameraY: 0.6,
    portalTilt: 0.28,
    portalPos: [8.5, 1.5, -17],
    planetPos: [-14, -4.5, -28],
    speed: 1.0,
  };
}

function createGlowSpriteTexture(innerColor: string, midColor: string): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      4,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, innerColor);
    grad.addColorStop(0.32, midColor);
    grad.addColorStop(0.68, "rgba(20, 12, 52, 0.16)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(c);
}

function createPlanetTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (ctx) {
    const base = ctx.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, "#101538");
    base.addColorStop(0.22, "#241d58");
    base.addColorStop(0.42, "#193064");
    base.addColorStop(0.55, "#3d2275");
    base.addColorStop(0.76, "#14244f");
    base.addColorStop(1, "#0b0d24");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // Subtle banded atmospheric turbulence
    for (let y = 0; y < h; y += 3) {
      const alpha = 0.04 + Math.random() * 0.1;
      ctx.fillStyle =
        y % 2 === 0
          ? `rgba(57, 230, 255, ${alpha * 0.55})`
          : `rgba(211, 75, 255, ${alpha * 0.5})`;
      ctx.fillRect(0, y, w, 1 + Math.random() * 3);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createVortexTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    ctx.translate(size / 2, size / 2);
    const rad = ctx.createRadialGradient(0, 0, 2, 0, 0, size / 2);
    rad.addColorStop(0, "rgba(255, 255, 255, 0.92)");
    rad.addColorStop(0.22, "rgba(57, 230, 255, 0.65)");
    rad.addColorStop(0.52, "rgba(117, 69, 255, 0.42)");
    rad.addColorStop(0.8, "rgba(211, 75, 255, 0.14)");
    rad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
    ctx.fill();

    // Swirl spiral arms inside dimensional portal
    for (let arm = 0; arm < 5; arm += 1) {
      ctx.beginPath();
      const offset = (arm / 5) * Math.PI * 2;
      for (let t = 0; t < 38; t += 1) {
        const r = t * 3.1;
        const ang = offset + t * 0.22;
        const x = Math.cos(ang) * r;
        const y = Math.sin(ang) * r;
        if (t === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle =
        arm % 2 === 0
          ? "rgba(57, 230, 255, 0.45)"
          : "rgba(211, 75, 255, 0.35)";
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }
  }
  return new THREE.CanvasTexture(c);
}

/**
 * Full-viewport, non-blocking living 3D Multiverse environment behind the entire app.
 * Adapts smoothly across 6 distinct dimensional identities based on the active route.
 */
export function MultiverseUniverseCanvas({
  animationsEnabled,
}: {
  animationsEnabled: boolean;
}) {
  const pathname = usePathname() || "/";
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState(false);

  const dim = useMemo(() => getDimensionForPath(pathname), [pathname]);
  const targetDimRef = useRef<DimensionConfig>(dim);

  useEffect(() => {
    targetDimRef.current = dim;
  }, [dim]);

  useEffect(() => {
    if (!animationsEnabled) return;
    const supported = isWebGLAvailable();
    const t = window.setTimeout(() => setWebglReady(supported), 0);
    return () => window.clearTimeout(t);
  }, [animationsEnabled]);

  useEffect(() => {
    if (!animationsEnabled || !webglReady || !mountRef.current) return;

    const container = mountRef.current;
    const width = window.innerWidth || 1440;
    const height = window.innerHeight || 900;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      const t = window.setTimeout(() => setWebglReady(false), 0);
      return () => window.clearTimeout(t);
    }

    const isMobile = width < 768;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.75));
    renderer.setSize(width, height);
    renderer.setClearColor(0x070711, 1);

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const fog = new THREE.FogExp2(targetDimRef.current.fog, 0.015);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(52, width / height, 0.5, 180);
    camera.position.set(0, targetDimRef.current.cameraY, targetDimRef.current.cameraZ);

    const disposables: Array<{ dispose: () => void }> = [];

    // Lighting
    const ambient = new THREE.AmbientLight(0x282b5c, 0.9);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(targetDimRef.current.secondary, 2.2);
    keyLight.position.set(16, 12, 18);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(targetDimRef.current.primary, 2.6);
    rimLight.position.set(-22, -8, -12);
    scene.add(rimLight);

    const accentLight = new THREE.PointLight(targetDimRef.current.accent, 22, 65);
    accentLight.position.set(10, 4, -8);
    scene.add(accentLight);

    // 1. MULTI-DEPTH TWINKLING STARFIELD (3,200 stars desktop / 1,600 mobile)
    const starCount = isMobile ? 1600 : 3200;
    const starPos = new Float32Array(starCount * 3);
    const starCol = new Float32Array(starCount * 3);
    const palette = [
      new THREE.Color(0xf3f2ff),
      new THREE.Color(0x39e6ff),
      new THREE.Color(0x7545ff),
      new THREE.Color(0x318bff),
      new THREE.Color(0xd34bff),
    ];
    for (let i = 0; i < starCount; i += 1) {
      const r = 24 + Math.random() * 96;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi) * 0.72;
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta) - 18;
      const c = palette[i % palette.length];
      const bright = 0.45 + Math.random() * 0.55;
      starCol[i * 3] = c.r * bright;
      starCol[i * 3 + 1] = c.g * bright;
      starCol[i * 3 + 2] = c.b * bright;
    }
    const starTex = createGlowSpriteTexture(
      "rgba(255, 255, 255, 1)",
      "rgba(200, 230, 255, 0.45)",
    );
    disposables.push(starTex);

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starCol, 3));
    const starMat = new THREE.PointsMaterial({
      size: isMobile ? 0.56 : 0.48,
      map: starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);
    disposables.push(starGeo, starMat);

    // 2. SPIRAL GALAXY CLUSTER (distant cosmic landmark)
    const galCount = isMobile ? 450 : 1000;
    const galPos = new Float32Array(galCount * 3);
    const galCol = new Float32Array(galCount * 3);
    const galInner = new THREE.Color(0x39e6ff);
    const galOuter = new THREE.Color(0x7545ff);
    const galMag = new THREE.Color(0xd34bff);
    for (let i = 0; i < galCount; i += 1) {
      const arm = i % 3;
      const dist = Math.pow(Math.random(), 0.75) * 14;
      const angle = dist * 0.68 + (arm * Math.PI * 2) / 3 + (Math.random() - 0.5) * 0.55;
      galPos[i * 3] = Math.cos(angle) * dist;
      galPos[i * 3 + 1] = (Math.random() - 0.5) * (1.2 / (1 + dist * 0.18));
      galPos[i * 3 + 2] = Math.sin(angle) * dist;
      const mixColor =
        i % 5 === 0
          ? galMag
          : galInner.clone().lerp(galOuter, Math.min(1, dist / 14));
      galCol[i * 3] = mixColor.r;
      galCol[i * 3 + 1] = mixColor.g;
      galCol[i * 3 + 2] = mixColor.b;
    }
    const galGeo = new THREE.BufferGeometry();
    galGeo.setAttribute("position", new THREE.BufferAttribute(galPos, 3));
    galGeo.setAttribute("color", new THREE.BufferAttribute(galCol, 3));
    const galMat = new THREE.PointsMaterial({
      size: 0.38,
      map: starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const galaxy = new THREE.Points(galGeo, galMat);
    galaxy.position.set(-14, 11, -38);
    galaxy.rotation.set(1.1, 0.3, -0.4);
    scene.add(galaxy);
    disposables.push(galGeo, galMat);

    // 3. VOLUMETRIC-STYLE DEEP-SPACE NEBULA CLOUDS
    const nebTexViolet = createGlowSpriteTexture(
      "rgba(117, 69, 255, 0.42)",
      "rgba(88, 36, 198, 0.18)",
    );
    const nebTexCyan = createGlowSpriteTexture(
      "rgba(57, 230, 255, 0.34)",
      "rgba(49, 139, 255, 0.15)",
    );
    const nebTexMagenta = createGlowSpriteTexture(
      "rgba(211, 75, 255, 0.3)",
      "rgba(117, 69, 255, 0.12)",
    );
    disposables.push(nebTexViolet, nebTexCyan, nebTexMagenta);

    const nebulaGroup = new THREE.Group();
    const nebSpecs: Array<{ pos: [number, number, number]; scale: number; tex: THREE.CanvasTexture }> = [
      { pos: [-18, 6, -34], scale: 36, tex: nebTexViolet },
      { pos: [16, -6, -32], scale: 34, tex: nebTexCyan },
      { pos: [4, 10, -40], scale: 42, tex: nebTexMagenta },
      { pos: [-8, -10, -28], scale: 28, tex: nebTexCyan },
      { pos: [19, 8, -36], scale: 30, tex: nebTexViolet },
    ];
    for (const spec of nebSpecs) {
      const mat = new THREE.SpriteMaterial({
        map: spec.tex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(...spec.pos);
      sprite.scale.set(spec.scale, spec.scale * 0.75, 1);
      nebulaGroup.add(sprite);
      disposables.push(mat);
    }
    scene.add(nebulaGroup);

    // 4. MASSIVE RINGED COSMIC PLANET + ORBITING MOON
    const planetGroup = new THREE.Group();
    planetGroup.position.set(...targetDimRef.current.planetPos);
    scene.add(planetGroup);

    const planetTex = createPlanetTexture();
    const planetGeo = new THREE.SphereGeometry(5.8, 48, 36);
    const planetMat = new THREE.MeshStandardMaterial({
      map: planetTex,
      roughness: 0.72,
      metalness: 0.25,
    });
    const planet = new THREE.Mesh(planetGeo, planetMat);
    planetGroup.add(planet);

    // Subtle atmospheric Fresnel glow shell
    const atmoGeo = new THREE.SphereGeometry(6.25, 36, 28);
    const atmoMat = new THREE.MeshBasicMaterial({
      color: 0x39e6ff,
      transparent: true,
      opacity: 0.14,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
    });
    planetGroup.add(new THREE.Mesh(atmoGeo, atmoMat));

    // Tilted concentric planetary rings
    const pRingGeo = new THREE.RingGeometry(7.6, 11.4, 72);
    const pRingMat = new THREE.MeshBasicMaterial({
      color: 0x7545ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
    });
    const pRing = new THREE.Mesh(pRingGeo, pRingMat);
    pRing.rotation.set(1.22, 0.35, 0.2);
    planetGroup.add(pRing);

    const pRing2Geo = new THREE.TorusGeometry(9.6, 0.06, 8, 96);
    const pRing2Mat = new THREE.MeshBasicMaterial({
      color: 0x39e6ff,
      transparent: true,
      opacity: 0.38,
    });
    const pRing2 = new THREE.Mesh(pRing2Geo, pRing2Mat);
    pRing2.rotation.copy(pRing.rotation);
    planetGroup.add(pRing2);

    // Orbiting moon
    const moonPivot = new THREE.Group();
    planetGroup.add(moonPivot);
    const moonGeo = new THREE.SphereGeometry(1.1, 24, 18);
    const moonMat = new THREE.MeshStandardMaterial({
      color: 0x8b8fb8,
      roughness: 0.85,
      metalness: 0.1,
    });
    const moon = new THREE.Mesh(moonGeo, moonMat);
    moon.position.set(12.2, 2.2, 0);
    moonPivot.add(moon);
    disposables.push(
      planetTex,
      planetGeo,
      planetMat,
      atmoGeo,
      atmoMat,
      pRingGeo,
      pRingMat,
      pRing2Geo,
      pRing2Mat,
      moonGeo,
      moonMat,
    );

    // 5. DIMENSIONAL PORTAL (Rotating glowing rings + swirling vortex interior + particle stream)
    const portalGroup = new THREE.Group();
    portalGroup.position.set(...targetDimRef.current.portalPos);
    scene.add(portalGroup);

    const vortexTex = createVortexTexture();
    const vortexGeo = new THREE.PlaneGeometry(11.5, 11.5);
    const vortexMat = new THREE.MeshBasicMaterial({
      map: vortexTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const vortex = new THREE.Mesh(vortexGeo, vortexMat);
    portalGroup.add(vortex);

    const portalRing1Geo = new THREE.TorusGeometry(5.6, 0.14, 18, 96);
    const portalRing1Mat = new THREE.MeshBasicMaterial({
      color: 0x39e6ff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
    });
    const portalRing1 = new THREE.Mesh(portalRing1Geo, portalRing1Mat);
    portalGroup.add(portalRing1);

    const portalRing2Geo = new THREE.TorusGeometry(6.35, 0.08, 12, 96);
    const portalRing2Mat = new THREE.MeshBasicMaterial({
      color: 0x7545ff,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
    });
    const portalRing2 = new THREE.Mesh(portalRing2Geo, portalRing2Mat);
    portalGroup.add(portalRing2);

    const portalRing3Geo = new THREE.TorusGeometry(7.2, 0.045, 10, 96);
    const portalRing3Mat = new THREE.MeshBasicMaterial({
      color: 0xd34bff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
    });
    const portalRing3 = new THREE.Mesh(portalRing3Geo, portalRing3Mat);
    portalGroup.add(portalRing3);

    // Floating energy streams spiraling into the portal
    const pStreamCount = isMobile ? 160 : 320;
    const pStreamPos = new Float32Array(pStreamCount * 3);
    const pStreamAngles = new Float32Array(pStreamCount);
    const pStreamRadii = new Float32Array(pStreamCount);
    for (let i = 0; i < pStreamCount; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 5.2 + Math.random() * 3.8;
      pStreamAngles[i] = ang;
      pStreamRadii[i] = rad;
      pStreamPos[i * 3] = Math.cos(ang) * rad;
      pStreamPos[i * 3 + 1] = Math.sin(ang) * rad;
      pStreamPos[i * 3 + 2] = (Math.random() - 0.5) * 4.2;
    }
    const pStreamGeo = new THREE.BufferGeometry();
    pStreamGeo.setAttribute("position", new THREE.BufferAttribute(pStreamPos, 3));
    const pStreamMat = new THREE.PointsMaterial({
      color: 0x39e6ff,
      size: 0.28,
      map: starTex,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const portalStream = new THREE.Points(pStreamGeo, pStreamMat);
    portalGroup.add(portalStream);
    disposables.push(
      vortexTex,
      vortexGeo,
      vortexMat,
      portalRing1Geo,
      portalRing1Mat,
      portalRing2Geo,
      portalRing2Mat,
      portalRing3Geo,
      portalRing3Mat,
      pStreamGeo,
      pStreamMat,
    );

    // 6. SACRED GEOMETRIC ORBITAL RINGS floating around command space
    const sacredGroup = new THREE.Group();
    sacredGroup.position.set(0, -1, -18);
    scene.add(sacredGroup);

    const octGeo = new THREE.IcosahedronGeometry(16, 1);
    const octMat = new THREE.MeshBasicMaterial({
      color: 0x7545ff,
      wireframe: true,
      transparent: true,
      opacity: 0.06,
      depthWrite: false,
    });
    const sacredShell = new THREE.Mesh(octGeo, octMat);
    sacredGroup.add(sacredShell);
    disposables.push(octGeo, octMat);

    // Cursor & Scroll parallax
    let pointerX = 0;
    let pointerY = 0;
    let scrollY = 0;
    const onPointerMove = (e: PointerEvent) => {
      pointerX = (e.clientX / window.innerWidth) * 2 - 1;
      pointerY = -(e.clientY / window.innerHeight) * 2 + 1;
    };
    const onScroll = () => {
      scrollY = Math.min(1, window.scrollY / Math.max(1, window.innerHeight));
    };
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const targetFog = new THREE.Color();
    const targetPri = new THREE.Color();
    const targetSec = new THREE.Color();
    const targetAcc = new THREE.Color();
    const targetPortalPos = new THREE.Vector3();
    const targetPlanetPos = new THREE.Vector3();

    // Live superpower state hooks (Time Freeze, Gravity, Rewind, Multiverse Shift, Blast)
    let powerFrozen = false;
    let powerGravity: "normal" | "low" | "reverse" = "normal";
    let powerRewind = false;
    let powerShift: "prime" | "solar" | "astral" | "void" = "prime";
    let blastKick = 0;

    const SHIFT_COLORS: Record<string, { fog: number; p: number; s: number; a: number }> = {
      solar: { fog: 0x160a06, p: 0xf59e0b, s: 0xff365f, a: 0xfcd34d },
      astral: { fog: 0x050b1d, p: 0x318bff, s: 0xe0f7ff, a: 0x39e6ff },
      void: { fog: 0x12051c, p: 0xd34bff, s: 0xf59e0b, a: 0x7545ff },
    };

    const onFreeze = (e: Event) => {
      powerFrozen = Boolean((e as CustomEvent<{ frozen?: boolean }>).detail?.frozen);
    };
    const onGravity = (e: Event) => {
      const m = (e as CustomEvent<{ mode?: "normal" | "low" | "reverse" }>).detail?.mode;
      if (m) powerGravity = m;
    };
    const onRewind = (e: Event) => {
      powerRewind = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active);
    };
    const onShift = (e: Event) => {
      const s = (e as CustomEvent<{ shift?: "prime" | "solar" | "astral" | "void" }>).detail?.shift;
      if (s) powerShift = s;
    };
    const onBlast = (e: Event) => {
      const surge = Boolean((e as CustomEvent<{ surge?: boolean }>).detail?.surge);
      blastKick = surge ? 1.8 : 1.0;
    };
    window.addEventListener("nsx:time-freeze", onFreeze);
    window.addEventListener("nsx:gravity", onGravity);
    window.addEventListener("nsx:rewind-pulse", onRewind);
    window.addEventListener("nsx:multiverse-shift", onShift);
    window.addEventListener("nsx:energy-blast", onBlast);

    let rafId = 0;
    let lastTs = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const d = targetDimRef.current;

      const baseMotion = reducedMotion || powerFrozen ? 0 : powerRewind ? -2.8 : 1;
      const gravMult = powerGravity === "reverse" ? -1.4 : powerGravity === "low" ? 0.55 : 1;
      blastKick = Math.max(0, blastKick - dt * 1.6);
      const motion = baseMotion * (1 + blastKick * 2.2);

      // Smoothly transition atmosphere & lighting across dimensions + Multiverse Shift override
      const override = SHIFT_COLORS[powerShift];
      targetFog.setHex(override ? override.fog : d.fog);
      targetPri.setHex(override ? override.p : d.primary);
      targetSec.setHex(override ? override.s : d.secondary);
      targetAcc.setHex(override ? override.a : d.accent);
      fog.color.lerp(targetFog, dt * 1.8);
      rimLight.color.lerp(targetPri, dt * 1.8);
      keyLight.color.lerp(targetSec, dt * 1.8);
      accentLight.color.lerp(targetAcc, dt * 1.8);
      portalRing1Mat.color.lerp(targetSec, dt * 1.8);
      portalRing2Mat.color.lerp(targetPri, dt * 1.8);
      portalRing3Mat.color.lerp(targetAcc, dt * 1.8);
      pRingMat.color.lerp(targetPri, dt * 1.8);
      atmoMat.color.lerp(targetSec, dt * 1.8);

      targetPortalPos.set(...d.portalPos);
      targetPlanetPos.set(...d.planetPos);
      if (powerGravity === "low") targetPlanetPos.y += 4.2;
      if (powerGravity === "reverse") targetPlanetPos.y = -targetPlanetPos.y;
      portalGroup.position.lerp(targetPortalPos, dt * 1.2);
      planetGroup.position.lerp(targetPlanetPos, dt * 1.1);

      // Subtle living motion
      stars.rotation.y += dt * 0.008 * d.speed * motion;
      stars.rotation.x += dt * 0.002 * d.speed * motion * gravMult;
      galaxy.rotation.y += dt * 0.032 * d.speed * motion;
      nebulaGroup.rotation.z += dt * 0.005 * motion;

      planet.rotation.y += dt * 0.06 * motion;
      pRing.rotation.z += dt * 0.015 * motion;
      moonPivot.rotation.y += dt * 0.14 * d.speed * motion;

      vortex.rotation.z -= dt * 0.45 * d.speed * motion;
      portalRing1.rotation.z += dt * 0.35 * d.speed * motion;
      portalRing2.rotation.z -= dt * 0.25 * d.speed * motion;
      portalRing2.rotation.x = Math.sin(now * 0.0005) * 0.22 * Math.abs(motion);
      portalRing3.rotation.y = Math.cos(now * 0.0004) * 0.32 * Math.abs(motion);
      portalGroup.rotation.y = THREE.MathUtils.lerp(
        portalGroup.rotation.y,
        d.portalTilt + pointerX * 0.14,
        dt * 2.2,
      );
      portalGroup.rotation.x = THREE.MathUtils.lerp(
        portalGroup.rotation.x,
        -pointerY * 0.1,
        dt * 2.2,
      );

      sacredShell.rotation.y -= dt * 0.02 * motion;
      sacredShell.rotation.x += dt * 0.01 * motion;

      // Orbit portal stream particles
      if (motion !== 0) {
        const arr = pStreamGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < pStreamCount; i += 1) {
          pStreamAngles[i] += dt * (0.45 + (i % 5) * 0.12) * d.speed * Math.sign(motion);
          const r = pStreamRadii[i] - Math.sin(now * 0.001 + i) * 0.55 + blastKick * 2.4;
          arr[i * 3] = Math.cos(pStreamAngles[i]) * r;
          arr[i * 3 + 1] = Math.sin(pStreamAngles[i]) * r;
        }
        pStreamGeo.attributes.position.needsUpdate = true;
      }

      // Smooth cursor + scroll parallax camera + gentle blast recoil
      const desiredX = pointerX * 2.1;
      const desiredY = d.cameraY + pointerY * 1.4 - scrollY * 2.4;
      const desiredZ = d.cameraZ - scrollY * 3.0 + blastKick * 1.6;
      camera.position.x = THREE.MathUtils.lerp(camera.position.x, desiredX, dt * 1.8);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, desiredY, dt * 1.8);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, desiredZ, dt * 1.8);
      camera.lookAt(0, 0, -14);

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("nsx:time-freeze", onFreeze);
      window.removeEventListener("nsx:gravity", onGravity);
      window.removeEventListener("nsx:rewind-pulse", onRewind);
      window.removeEventListener("nsx:multiverse-shift", onShift);
      window.removeEventListener("nsx:energy-blast", onBlast);
      disposables.forEach((res) => res.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [animationsEnabled, webglReady]);

  if (!animationsEnabled) return null;

  return (
    <div
      data-testid="nsx-multiverse-universe"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#070711]"
    >
      {webglReady ? (
        <div ref={mountRef} className="h-full w-full" />
      ) : (
        <div
          className="h-full w-full"
          style={{
            background:
              "radial-gradient(ellipse 68% 48% at 22% 18%, rgba(117, 69, 255, 0.25), transparent 62%), radial-gradient(ellipse 56% 42% at 80% 72%, rgba(57, 230, 255, 0.18), transparent 62%), #070711",
          }}
        />
      )}
      {/* Subtle deep-space vignette framing foreground HUD legibility */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 84% 78% at 50% 48%, rgba(7, 7, 17, 0.08) 0%, rgba(7, 7, 17, 0.45) 100%)",
        }}
      />
    </div>
  );
}
