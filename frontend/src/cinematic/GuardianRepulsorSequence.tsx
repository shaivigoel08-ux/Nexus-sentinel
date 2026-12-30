"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RotateCcw, Sparkles, Zap } from "lucide-react";
import { isWebGLAvailable } from "./webgl";

type RepulsorState = "standby" | "charging" | "fired";

function FallbackGuardian({
  state,
  charge,
  wireframe,
}: {
  state: RepulsorState;
  charge: number;
  wireframe: boolean;
}) {
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <svg
        viewBox="0 0 280 280"
        className="h-64 w-64"
        aria-label="3D Guardian Repulsor fallback display"
      >
        <circle
          cx="140"
          cy="140"
          r="116"
          fill="none"
          stroke="#39E6FF"
          strokeOpacity="0.35"
          strokeWidth="1.5"
          strokeDasharray="18 10"
          className={state === "charging" ? "nsx-spin-fast" : "nsx-spin-slow"}
          style={{ transformOrigin: "140px 140px" }}
        />
        <circle
          cx="140"
          cy="140"
          r="92"
          fill="none"
          stroke="#39E6FF"
          strokeOpacity="0.55"
          strokeWidth="2.5"
          strokeDasharray="34 18"
          className={state === "charging" ? "nsx-spin-ccw-fast" : "nsx-spin-ccw-med"}
          style={{ transformOrigin: "140px 140px" }}
        />
        <polygon
          points="140,34 218,92 204,200 140,244 76,200 62,92"
          fill={wireframe ? "none" : "rgba(57, 230, 255, 0.12)"}
          stroke="#39E6FF"
          strokeWidth="2"
        />
        <circle
          cx="140"
          cy="140"
          r={24 + charge * 0.22}
          fill={state === "fired" ? "#F3F2FF" : state === "charging" ? "#39E6FF" : "#39E6FF"}
          fillOpacity={0.28 + charge * 0.005}
          stroke={state === "charging" ? "#39E6FF" : "#39E6FF"}
          strokeWidth="2"
        />
        <circle cx="140" cy="140" r="10" fill="#F3F2FF" />
      </svg>
      {state === "fired" && (
        <div className="nsx-shockwave-ring pointer-events-none absolute h-28 w-28 rounded-full border-2 border-[#39E6FF]" />
      )}
    </div>
  );
}

export function GuardianRepulsorSequence() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState(false);
  const [state, setState] = useState<RepulsorState>("standby");
  const [charge, setCharge] = useState(20);
  const [wireframe, setWireframe] = useState(false);
  const [pulseCount, setPulseCount] = useState(0);

  const simRef = useRef({
    state: "standby" as RepulsorState,
    charge: 20,
    wireframe: false,
    pulseFlash: 0,
  });

  useEffect(() => {
    simRef.current.state = state;
    simRef.current.charge = charge;
    simRef.current.wireframe = wireframe;
  }, [state, charge, wireframe]);

  useEffect(() => {
    const supported = isWebGLAvailable();
    const t = window.setTimeout(() => setWebglReady(supported), 0);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!webglReady || !mountRef.current) return;

    const container = mountRef.current;
    const width = container.clientWidth || 560;
    const height = container.clientHeight || 340;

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
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 100);
    camera.position.set(0, 0.4, 5.4);

    // Lighting
    const ambient = new THREE.AmbientLight(0x9be8ff, 0.55);
    scene.add(ambient);
    const keyLight = new THREE.PointLight(0x39e6ff, 28, 20);
    keyLight.position.set(3, 3, 4);
    scene.add(keyLight);
    const rimLight = new THREE.PointLight(0x7545ff, 22, 18);
    rimLight.position.set(-3, -2, 3);
    scene.add(rimLight);

    // Sculptural armored guardian core
    const guardianGroup = new THREE.Group();
    scene.add(guardianGroup);

    const coreGeo = new THREE.IcosahedronGeometry(0.95, 1);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x14172b,
      emissive: 0x39e6ff,
      emissiveIntensity: 0.55,
      metalness: 0.78,
      roughness: 0.25,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    guardianGroup.add(coreMesh);

    const wireGeo = new THREE.IcosahedronGeometry(1.16, 1);
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x39e6ff,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
    });
    const wireMesh = new THREE.Mesh(wireGeo, wireMat);
    guardianGroup.add(wireMesh);

    // Repulsor energy heart
    const heartGeo = new THREE.OctahedronGeometry(0.46, 2);
    const heartMat = new THREE.MeshBasicMaterial({
      color: 0xf3f2ff,
      transparent: true,
      opacity: 0.9,
    });
    const heartMesh = new THREE.Mesh(heartGeo, heartMat);
    guardianGroup.add(heartMesh);

    // Armored gimbal rings
    const ring1Geo = new THREE.TorusGeometry(1.55, 0.045, 16, 72);
    const ring1Mat = new THREE.MeshStandardMaterial({
      color: 0xd34bff,
      emissive: 0x7545ff,
      emissiveIntensity: 0.35,
      metalness: 0.9,
      roughness: 0.2,
    });
    const ring1 = new THREE.Mesh(ring1Geo, ring1Mat);
    guardianGroup.add(ring1);

    const ring2Geo = new THREE.TorusGeometry(1.9, 0.032, 16, 72);
    const ring2Mat = new THREE.MeshStandardMaterial({
      color: 0x7545ff,
      emissive: 0x7545ff,
      emissiveIntensity: 0.55,
      metalness: 0.8,
      roughness: 0.25,
    });
    const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2.rotation.x = Math.PI / 2.6;
    guardianGroup.add(ring2);

    const ring3Geo = new THREE.TorusGeometry(2.22, 0.02, 12, 80);
    const ring3Mat = new THREE.MeshBasicMaterial({
      color: 0x39e6ff,
      transparent: true,
      opacity: 0.48,
    });
    const ring3 = new THREE.Mesh(ring3Geo, ring3Mat);
    ring3.rotation.y = Math.PI / 3;
    guardianGroup.add(ring3);

    // Expanding shockwave ring mesh
    const waveGeo = new THREE.RingGeometry(0.9, 1.05, 64);
    const waveMat = new THREE.MeshBasicMaterial({
      color: 0x7545ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const waveMesh = new THREE.Mesh(waveGeo, waveMat);
    scene.add(waveMesh);

    // Orbital micro-particle shield
    const particleCount = 160;
    const positions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i += 1) {
      const r = 2.0 + Math.random() * 1.1;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x39e6ff,
      size: 0.045,
      transparent: true,
      opacity: 0.72,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || width;
      const h = container.clientHeight || height;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    let lastTime = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const cur = simRef.current;
      const speedMult = cur.state === "charging" ? 3.2 : cur.state === "fired" ? 4.4 : 1;

      coreMesh.rotation.y += dt * 0.45 * speedMult;
      coreMesh.rotation.x += dt * 0.2 * speedMult;
      wireMesh.rotation.y -= dt * 0.32 * speedMult;
      ring1.rotation.z += dt * 0.55 * speedMult;
      ring1.rotation.x += dt * 0.32 * speedMult;
      ring2.rotation.y -= dt * 0.72 * speedMult;
      ring2.rotation.z += dt * 0.25 * speedMult;
      ring3.rotation.x += dt * 0.4 * speedMult;
      particles.rotation.y += dt * 0.14 * speedMult;

      coreMat.wireframe = cur.wireframe;
      coreMat.emissiveIntensity = 0.35 + (cur.charge / 100) * 1.4;
      coreMat.emissive.setHex(cur.state === "charging" ? 0x7545ff : 0x39e6ff);

      const heartScale = 0.85 + (cur.charge / 100) * 0.65 + Math.sin(now * 0.008) * 0.06;
      heartMesh.scale.setScalar(heartScale);
      heartMat.color.setHex(cur.state === "fired" ? 0xffffff : cur.state === "charging" ? 0x7dd3fc : 0xf3f2ff);

      if (cur.pulseFlash > 0) {
        cur.pulseFlash = Math.max(0, cur.pulseFlash - dt * 1.25);
        const s = 1 + (1 - cur.pulseFlash) * 3.8;
        waveMesh.scale.setScalar(s);
        waveMat.opacity = cur.pulseFlash * 0.9;
      } else {
        waveMat.opacity = 0;
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      coreGeo.dispose();
      coreMat.dispose();
      wireGeo.dispose();
      wireMat.dispose();
      heartGeo.dispose();
      heartMat.dispose();
      ring1Geo.dispose();
      ring1Mat.dispose();
      ring2Geo.dispose();
      ring2Mat.dispose();
      ring3Geo.dispose();
      ring3Mat.dispose();
      waveGeo.dispose();
      waveMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [webglReady]);

  // Charge ramp timer
  useEffect(() => {
    if (state !== "charging") return;
    const timer = window.setInterval(() => {
      setCharge((prev) => {
        if (prev >= 100) {
          return 100;
        }
        return Math.min(100, prev + 4);
      });
    }, 65);
    return () => window.clearInterval(timer);
  }, [state]);

  const handleCharge = () => {
    setState("charging");
    if (charge >= 95) setCharge(35);
  };

  const handleFire = () => {
    setState("fired");
    setPulseCount((c) => c + 1);
    simRef.current.pulseFlash = 1;
    setCharge(100);
    window.setTimeout(() => {
      setCharge(25);
      setState("standby");
    }, 950);
  };

  const handleReset = () => {
    setState("standby");
    setCharge(20);
    simRef.current.pulseFlash = 0;
  };

  return (
    <div className="space-y-4">
      <div className="relative h-[340px] w-full overflow-hidden rounded-lg border border-[#252A4A] bg-[radial-gradient(circle_at_center,rgba(57, 230, 255,0.12),#030907_72%)]">
        <div className="nsx-hud-grid pointer-events-none absolute inset-0 opacity-35" />
        {webglReady ? (
          <div ref={mountRef} className="h-full w-full" />
        ) : (
          <FallbackGuardian state={state} charge={charge} wireframe={wireframe} />
        )}

        {/* Corner HUD telemetry */}
        <div className="pointer-events-none absolute left-3.5 top-3 font-mono text-[10px] tracking-[0.16em] text-[#39E6FF]">
          GUARDIAN MK-IX · {state.toUpperCase()}
        </div>
        <div className="pointer-events-none absolute right-3.5 top-3 font-mono text-[10px] tracking-[0.14em] text-[#39E6FF]">
          PULSES: {pulseCount}
        </div>
        <div className="pointer-events-none absolute inset-x-4 bottom-3 flex items-center gap-3 font-mono text-[10px] text-[#9295B5]">
          <span>OUTPUT</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded bg-[#101329]">
            <div
              className="h-full bg-gradient-to-r from-[#39E6FF] to-[#39E6FF] transition-all duration-100"
              style={{ width: `${charge}%` }}
            />
          </div>
          <span className="text-[#F3F2FF]">{charge}%</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleCharge}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#39E6FF]/55 bg-[#39E6FF]/15 px-3.5 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7DD3FC] hover:bg-[#39E6FF]/25"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Charge Core</span>
          </button>
          <button
            type="button"
            onClick={handleFire}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#39E6FF]/65 bg-[#39E6FF]/15 px-3.5 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#39E6FF] hover:bg-[#39E6FF]/25"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>Fire Repulsor</span>
          </button>
          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            className={`rounded-md border px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em] transition ${
              wireframe
                ? "border-[#39E6FF]/60 bg-[#39E6FF]/15 text-[#39E6FF]"
                : "border-[#252A4A] bg-[#14172B] text-[#9295B5] hover:text-[#F3F2FF]"
            }`}
          >
            {wireframe ? "Solid Mesh" : "Wireframe"}
          </button>
        </div>

        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#252A4A] bg-[#14172B] px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em] text-[#9295B5] hover:text-[#F3F2FF]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
}
