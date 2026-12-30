"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";

interface GodEyeReactorSceneProps {
  /** Normalized timeline progress 0..1 across ACT 01 */
  progressRef: React.MutableRefObject<number>;
}

/**
 * Real Three.js WebGL awakening reactor for PROJECT GOD EYE — ACT 01.
 * Features:
 * - Pure black void fading in electrical particle field
 * - Central electric-blue energy pulse expanding into a layered circular reactor
 * - 5 counter-rotating holographic rings & precision tick arcs
 * - 12 metallic mechanical coil brackets with specular PBR reflections
 * - Volumetric scanning beams & additive glow halo
 * - Full resource disposal on unmount
 */
export function GodEyeReactorScene({ progressRef }: GodEyeReactorSceneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x00030a, 0.045);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0, 11.5);

    // Volumetric rim & core lighting
    const coreLight = new THREE.PointLight(0x38bdf8, 0, 26, 1.4);
    coreLight.position.set(0, 0, 1.2);
    scene.add(coreLight);

    const rimLeft = new THREE.PointLight(0x0ea5e9, 2.2, 20, 1.5);
    rimLeft.position.set(-7, 4, 4);
    scene.add(rimLeft);

    const rimRight = new THREE.PointLight(0x6366f1, 1.8, 20, 1.5);
    rimRight.position.set(7, -3, 3);
    scene.add(rimRight);

    const root = new THREE.Group();
    scene.add(root);

    // 1. Electrical Particle Field
    const particleCount = 650;
    const pPos = new Float32Array(particleCount * 3);
    const pSpeed = new Float32Array(particleCount);
    for (let i = 0; i < particleCount; i += 1) {
      const r = 1.8 + Math.random() * 9.5;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI * 0.9;
      pPos[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
      pPos[i * 3 + 1] = Math.sin(phi) * r;
      pPos[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r * 0.55 - 1;
      pSpeed[i] = 0.15 + Math.random() * 0.45;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      size: 0.06,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // 2. Central Energy Pulse & Volumetric Glow Sprite
    const coreGeo = new THREE.SphereGeometry(0.62, 40, 40);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    root.add(coreMesh);

    const haloCanvas = document.createElement("canvas");
    haloCanvas.width = 256;
    haloCanvas.height = 256;
    const hctx = haloCanvas.getContext("2d");
    if (hctx) {
      const g = hctx.createRadialGradient(128, 128, 8, 128, 128, 128);
      g.addColorStop(0, "rgba(224,242,254,0.95)");
      g.addColorStop(0.25, "rgba(56,189,248,0.68)");
      g.addColorStop(0.6, "rgba(14,165,233,0.18)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      hctx.fillStyle = g;
      hctx.fillRect(0, 0, 256, 256);
    }
    const haloTex = new THREE.CanvasTexture(haloCanvas);
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const haloSprite = new THREE.Sprite(haloMat);
    haloSprite.scale.set(4, 4, 1);
    root.add(haloSprite);

    // 3. Concentric Counter-Rotating Holographic Rings
    const ringConfigs = [
      { radius: 1.25, tube: 0.032, color: 0x67e8f9, speed: 0.85, tiltX: 0.08, tiltY: 0.05 },
      { radius: 1.72, tube: 0.022, color: 0x38bdf8, speed: -0.62, tiltX: -0.14, tiltY: 0.1 },
      { radius: 2.25, tube: 0.045, color: 0x0ea5e9, speed: 0.42, tiltX: 0.12, tiltY: -0.1 },
      { radius: 2.86, tube: 0.02, color: 0x60a5fa, speed: -0.31, tiltX: -0.06, tiltY: 0.08 },
      { radius: 3.45, tube: 0.016, color: 0x22d3ee, speed: 0.22, tiltX: 0.04, tiltY: -0.06 },
    ];
    const rings: Array<{ group: THREE.Group; mat: THREE.MeshBasicMaterial; speed: number }> = [];
    for (const cfg of ringConfigs) {
      const grp = new THREE.Group();
      grp.rotation.set(cfg.tiltX, cfg.tiltY, 0);
      const geo = new THREE.TorusGeometry(cfg.radius, cfg.tube, 18, 96);
      const mat = new THREE.MeshBasicMaterial({
        color: cfg.color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      grp.add(mesh);
      root.add(grp);
      rings.push({ group: grp, mat, speed: cfg.speed });
    }

    // 4. Mechanical Metallic Coil Brackets (12 radial armoured segments)
    const mechGroup = new THREE.Group();
    const mechGeo = new THREE.BoxGeometry(0.32, 0.72, 0.18);
    const mechMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.92,
      roughness: 0.24,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.2,
      transparent: true,
      opacity: 0,
    });
    for (let i = 0; i < 12; i += 1) {
      const angle = (Math.PI * 2 * i) / 12;
      const seg = new THREE.Mesh(mechGeo, mechMat);
      seg.position.set(Math.cos(angle) * 2.25, Math.sin(angle) * 2.25, 0.02);
      seg.rotation.z = angle + Math.PI / 2;
      mechGroup.add(seg);
    }
    root.add(mechGroup);

    // 5. Segmented Holographic Arcs & Scanning Beams
    const scanGroup = new THREE.Group();
    const arcMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 4; i += 1) {
      const arcGeo = new THREE.RingGeometry(2.58, 2.74, 24, 1, i * (Math.PI / 2), Math.PI * 0.34);
      scanGroup.add(new THREE.Mesh(arcGeo, arcMat));
    }
    const beamGeo = new THREE.PlaneGeometry(0.08, 7.6);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam1 = new THREE.Mesh(beamGeo, beamMat);
    const beam2 = new THREE.Mesh(beamGeo, beamMat);
    beam2.rotation.z = Math.PI / 2;
    scanGroup.add(beam1, beam2);
    root.add(scanGroup);

    const onResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
    const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

    let raf = 0;
    let clock = 0;
    const animate = () => {
      clock += 0.016;
      const p = clamp(progressRef.current);

      // Phase curves
      const particleFade = easeOut(clamp((p - 0.04) / 0.22));
      const pulseIn = easeOut(clamp((p - 0.1) / 0.24));
      const ringsIn = easeOut(clamp((p - 0.22) / 0.34));
      const mechIn = easeOut(clamp((p - 0.38) / 0.26));
      const scanIn = easeOut(clamp((p - 0.5) / 0.28));
      const surge = clamp((p - 0.8) / 0.2);

      // Subtle camera push-in with surge pullback
      camera.position.z = 11.5 - pulseIn * 2.1 - surge * 0.9;
      camera.position.x = Math.sin(clock * 0.35) * 0.18;
      camera.position.y = Math.cos(clock * 0.28) * 0.12;
      camera.lookAt(0, 0, 0);

      // Electrical particles
      pMat.opacity = particleFade * (0.55 + surge * 0.45);
      particles.rotation.y = clock * 0.06;
      particles.rotation.z = clock * 0.025;

      // Central core pulse
      const pulseScale = 0.05 + pulseIn * (0.95 + Math.sin(clock * 5.2) * 0.06) + surge * 0.7;
      coreMesh.scale.setScalar(pulseScale);
      coreMat.opacity = pulseIn;
      coreLight.intensity = pulseIn * 6.5 + surge * 18;

      // Volumetric halo
      const haloSize = 1.2 + pulseIn * 5.2 + surge * 9.5;
      haloSprite.scale.set(haloSize, haloSize, 1);
      haloMat.opacity = pulseIn * 0.85 + surge * 0.15;

      // Counter-rotating holographic rings
      for (let i = 0; i < rings.length; i += 1) {
        const ringDelay = clamp((ringsIn - i * 0.12) / 0.45);
        rings[i].mat.opacity = ringDelay * (0.72 + surge * 0.28);
        rings[i].group.scale.setScalar(0.35 + ringDelay * 0.65);
        rings[i].group.rotation.z += rings[i].speed * 0.016 * (1 + surge * 2.4);
      }

      // Metallic coil brackets locking inward
      mechMat.opacity = mechIn * 0.95;
      mechMat.emissiveIntensity = 0.18 + mechIn * 0.35 + surge * 1.4;
      mechGroup.scale.setScalar(1.38 - mechIn * 0.38);
      mechGroup.rotation.z = -clock * 0.16;

      // Scanning beams & arcs
      arcMat.opacity = scanIn * (0.62 + surge * 0.35);
      beamMat.opacity = scanIn * (0.14 + Math.sin(clock * 8) * 0.04 + surge * 0.22);
      scanGroup.rotation.z = clock * (0.55 + surge * 1.8);

      // Subtle global tilt for cinematic parallax
      root.rotation.x = Math.sin(clock * 0.4) * 0.12 * (1 - surge);
      root.rotation.y = Math.cos(clock * 0.32) * 0.16 * (1 - surge);

      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      pGeo.dispose();
      pMat.dispose();
      coreGeo.dispose();
      coreMat.dispose();
      haloTex.dispose();
      haloMat.dispose();
      mechGeo.dispose();
      mechMat.dispose();
      arcMat.dispose();
      beamGeo.dispose();
      beamMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [progressRef]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" />;
}
