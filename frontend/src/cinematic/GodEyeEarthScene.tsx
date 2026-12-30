"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";

interface GodEyeEarthSceneProps {
  /** Normalized progress 0..1 across ACT 02 */
  progressRef: React.MutableRefObject<number>;
}

const HUBS: Array<{ lat: number; lon: number; threat?: boolean }> = [
  { lat: 40.7, lon: -74.0 }, // New York
  { lat: 51.5, lon: -0.1 }, // London
  { lat: 50.1, lon: 8.7 }, // Frankfurt
  { lat: 35.7, lon: 139.7 }, // Tokyo
  { lat: 1.35, lon: 103.8 }, // Singapore
  { lat: 19.0, lon: 72.8 }, // Mumbai
  { lat: -33.9, lon: 151.2 }, // Sydney
  { lat: -23.5, lon: -46.6 }, // Sao Paulo
  { lat: -26.2, lon: 28.0, threat: true }, // Johannesburg (marker)
  { lat: 37.8, lon: -122.4 }, // San Francisco
  { lat: 55.7, lon: 37.6, threat: true }, // Eastern Europe node (marker)
  { lat: 39.9, lon: 116.4, threat: true }, // East Asia node (marker)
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

/** Generates a crisp stylized holographic Earth texture (grid + landmass silhouettes) locally. */
function createEarthTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#020b18";
    ctx.fillRect(0, 0, 1024, 512);

    // Subtle lat/lon holo grid
    ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= 1024; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
    for (let y = 0; y <= 512; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1024, y);
      ctx.stroke();
    }

    // Stylized glowing continent blocks (clean holographic look, zero external fetches)
    const blobs: Array<[number, number, number, number]> = [
      [180, 160, 110, 75], // North America
      [255, 290, 62, 95], // South America
      [515, 145, 78, 52], // Europe
      [540, 265, 86, 105], // Africa
      [690, 150, 165, 85], // Asia
      [815, 345, 65, 42], // Australia
      [355, 65, 58, 32], // Greenland
    ];
    for (const [cx, cy, rx, ry] of blobs) {
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(rx, ry));
      grad.addColorStop(0, "rgba(56, 189, 248, 0.55)");
      grad.addColorStop(0.6, "rgba(14, 165, 233, 0.28)");
      grad.addColorStop(1, "rgba(2, 11, 24, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0.15, 0, Math.PI * 2);
      ctx.fill();

      // Dotted continental data points
      ctx.fillStyle = "rgba(125, 211, 252, 0.55)";
      for (let i = 0; i < 45; i += 1) {
        const px = cx + (Math.random() - 0.5) * rx * 1.5;
        const py = cy + (Math.random() - 0.5) * ry * 1.4;
        ctx.fillRect(px, py, 2, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCloudTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 512, 256);
    for (let i = 0; i < 110; i += 1) {
      const x = Math.random() * 512;
      const y = 30 + Math.random() * 196;
      const r = 12 + Math.random() * 34;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, "rgba(186, 230, 253, 0.18)");
      g.addColorStop(1, "rgba(186, 230, 253, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return new THREE.CanvasTexture(canvas);
}

/**
 * Three.js WebGL holographic Earth for PROJECT GOD EYE — ACT 02.
 * Dissolves into 2,400 converging blue particles at the end for ACT 03 handoff.
 */
export function GodEyeEarthScene({ progressRef }: GodEyeEarthSceneProps) {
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
    renderer.setClearColor(0x000208, 1);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x00040e, 0.032);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.6, 8.6);

    scene.add(new THREE.AmbientLight(0x1e3a5f, 0.9));
    const sun = new THREE.DirectionalLight(0x7dd3fc, 2.2);
    sun.position.set(6, 3, 6);
    scene.add(sun);
    const rim = new THREE.PointLight(0x0ea5e9, 3.5, 22, 1.4);
    rim.position.set(-5, -2, -3);
    scene.add(rim);

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const R = 2.05;
    const earthTex = createEarthTexture();
    const cloudTex = createCloudTexture();

    // Earth core sphere
    const earthGeo = new THREE.SphereGeometry(R, 48, 48);
    const earthMat = new THREE.MeshPhongMaterial({
      map: earthTex,
      emissive: new THREE.Color(0x06294c),
      emissiveIntensity: 0.7,
      shininess: 35,
      transparent: true,
      opacity: 0.96,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    globeGroup.add(earthMesh);

    // Subtle holographic wireframe overlay
    const wireGeo = new THREE.SphereGeometry(R + 0.015, 28, 20);
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
    });
    globeGroup.add(new THREE.Mesh(wireGeo, wireMat));

    // Cloud layer
    const cloudGeo = new THREE.SphereGeometry(R + 0.06, 40, 40);
    const cloudMat = new THREE.MeshBasicMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Atmospheric Fresnel glow shell
    const atmoGeo = new THREE.SphereGeometry(R + 0.24, 48, 48);
    const atmoMat = new THREE.ShaderMaterial({
      uniforms: { glowColor: { value: new THREE.Color(0x38bdf8) }, uOpacity: { value: 0.65 } },
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 glowColor;
        uniform float uOpacity;
        varying vec3 vNormal;
        void main() {
          float intensity = pow(0.66 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 3.2);
          gl_FragColor = vec4(glowColor, clamp(intensity, 0.0, 1.0) * uOpacity);
        }
      `,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    globeGroup.add(new THREE.Mesh(atmoGeo, atmoMat));

    // Scanning latitude wave ring
    const scanGeo = new THREE.TorusGeometry(R + 0.08, 0.018, 12, 96);
    const scanMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
    });
    const scanRing = new THREE.Mesh(scanGeo, scanMat);
    scanRing.rotation.x = Math.PI / 2;
    globeGroup.add(scanRing);

    // Global network arcs & intelligence/threat nodes
    const nodeGeo = new THREE.SphereGeometry(0.042, 12, 12);
    const cyanNodeMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.95 });
    const redNodeMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.95 });
    const markerMeshes: THREE.Mesh[] = [];
    const arcMats: THREE.LineBasicMaterial[] = [];

    for (const h of HUBS) {
      const m = new THREE.Mesh(nodeGeo, h.threat ? redNodeMat : cyanNodeMat);
      m.position.copy(latLonToVec3(h.lat, h.lon, R + 0.04));
      globeGroup.add(m);
      markerMeshes.push(m);
    }

    const pairs: Array<[number, number]> = [
      [0, 1], [1, 2], [2, 5], [5, 4], [4, 3], [3, 9],
      [9, 0], [0, 7], [1, 8], [2, 10], [4, 6], [3, 11],
    ];
    for (const [a, b] of pairs) {
      const p1 = latLonToVec3(HUBS[a].lat, HUBS[a].lon, R + 0.03);
      const p2 = latLonToVec3(HUBS[b].lat, HUBS[b].lon, R + 0.03);
      const mid = p1.clone().add(p2).multiplyScalar(0.5).normalize().multiplyScalar(R + 0.75);
      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const pts = curve.getPoints(36);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const isThreat = Boolean(HUBS[a].threat || HUBS[b].threat);
      const mat = new THREE.LineBasicMaterial({
        color: isThreat ? 0xf87171 : 0x38bdf8,
        transparent: true,
        opacity: isThreat ? 0.52 : 0.65,
        blending: THREE.AdditiveBlending,
      });
      arcMats.push(mat);
      globeGroup.add(new THREE.Line(geo, mat));
    }

    // 4 Orbiting Satellites with Trajectories
    const satGroups: Array<{ orbit: THREE.Group; speed: number; sat: THREE.Mesh }> = [];
    const satGeo = new THREE.BoxGeometry(0.14, 0.05, 0.06);
    const satMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    const orbitConfigs = [
      { r: 2.85, tiltX: 0.45, tiltZ: 0.25, speed: 0.48 },
      { r: 3.12, tiltX: -0.62, tiltZ: 0.15, speed: -0.36 },
      { r: 3.35, tiltX: 0.22, tiltZ: -0.78, speed: 0.31 },
      { r: 2.98, tiltX: 1.05, tiltZ: -0.2, speed: -0.42 },
    ];
    const orbitLineMats: THREE.MeshBasicMaterial[] = [];
    for (const cfg of orbitConfigs) {
      const orbit = new THREE.Group();
      orbit.rotation.set(cfg.tiltX, 0, cfg.tiltZ);
      const trackGeo = new THREE.TorusGeometry(cfg.r, 0.008, 8, 96);
      const trackMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
      });
      orbitLineMats.push(trackMat);
      orbit.add(new THREE.Mesh(trackGeo, trackMat));

      const sat = new THREE.Mesh(satGeo, satMat);
      sat.position.set(cfg.r, 0, 0);
      orbit.add(sat);
      scene.add(orbit);
      satGroups.push({ orbit, speed: cfg.speed, sat });
    }

    // 2,400 Dissolve/Converge Particles for ACT 02 -> ACT 03 ending
    const COUNT = 2400;
    const baseDirs = new Float32Array(COUNT * 3);
    const dissolvePos = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i += 1) {
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = R * (0.94 + Math.random() * 0.38);
      const x = r * Math.sin(phi) * Math.cos(theta);
      const y = r * Math.cos(phi);
      const z = r * Math.sin(phi) * Math.sin(theta);
      baseDirs[i * 3] = x;
      baseDirs[i * 3 + 1] = y;
      baseDirs[i * 3 + 2] = z;
      dissolvePos[i * 3] = x;
      dissolvePos[i * 3 + 1] = y;
      dissolvePos[i * 3 + 2] = z;
    }
    const dGeo = new THREE.BufferGeometry();
    const dAttr = new THREE.BufferAttribute(dissolvePos, 3);
    dGeo.setAttribute("position", dAttr);
    const dMat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      size: 0.048,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dissolvePoints = new THREE.Points(dGeo, dMat);
    scene.add(dissolvePoints);

    // Converging Singularity Core Point
    const singGeo = new THREE.SphereGeometry(0.18, 28, 28);
    const singMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0 });
    const singularity = new THREE.Mesh(singGeo, singMat);
    scene.add(singularity);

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

      const materialize = easeOut(clamp(p / 0.22));
      const dissolve = clamp((p - 0.72) / 0.22);
      const converge = easeOut(clamp((p - 0.8) / 0.2));

      // Camera smooth orbital move -> dive into Earth core
      const camZ = 8.6 - materialize * 1.4 - dissolve * 3.8;
      camera.position.set(
        Math.sin(clock * 0.22) * (1 - dissolve) * 1.1,
        0.55 * (1 - dissolve) + Math.cos(clock * 0.18) * 0.2 * (1 - dissolve),
        Math.max(2.6, camZ),
      );
      camera.lookAt(0, 0, 0);

      // Rotate Earth & clouds
      globeGroup.rotation.y = clock * 0.18;
      cloudMesh.rotation.y = clock * 0.24;
      globeGroup.scale.setScalar(0.35 + materialize * 0.65);

      const solidAlpha = Math.max(0, 1 - dissolve * 1.35);
      earthMat.opacity = materialize * 0.96 * solidAlpha;
      wireMat.opacity = materialize * 0.14 * solidAlpha;
      cloudMat.opacity = materialize * 0.58 * solidAlpha;
      atmoMat.uniforms.uOpacity.value = materialize * 0.65 * solidAlpha;
      scanMat.opacity = materialize * 0.75 * solidAlpha;

      // Sweeping latitude scanning wave
      const waveY = Math.sin(clock * 0.95) * (R * 0.92);
      const waveR = Math.sqrt(Math.max(0.01, R * R - waveY * waveY));
      scanRing.position.y = waveY;
      scanRing.scale.setScalar(waveR / R);

      // Pulse nodes & threat markers
      for (let i = 0; i < markerMeshes.length; i += 1) {
        const s = 0.85 + Math.sin(clock * 4 + i * 0.8) * 0.25;
        markerMeshes[i].scale.setScalar(s * solidAlpha);
      }
      for (const m of arcMats) m.opacity = materialize * 0.58 * solidAlpha;
      for (const m of orbitLineMats) m.opacity = materialize * 0.3 * solidAlpha;

      // Advance satellites along orbital paths
      for (const sg of satGroups) {
        sg.orbit.rotation.y += sg.speed * 0.016;
        sg.sat.visible = solidAlpha > 0.08;
      }

      // Dissolve globe into 2,400 blue particles converging into one energy point
      dMat.opacity = dissolve > 0 ? Math.min(1, dissolve * 1.4) : 0;
      if (dissolve > 0) {
        const arr = dAttr.array as Float32Array;
        const spread = 1 + Math.sin(dissolve * Math.PI) * 0.45;
        const factor = (1 - converge) * spread;
        for (let i = 0; i < COUNT; i += 1) {
          const i3 = i * 3;
          arr[i3] = baseDirs[i3] * factor;
          arr[i3 + 1] = baseDirs[i3 + 1] * factor;
          arr[i3 + 2] = baseDirs[i3 + 2] * factor;
        }
        dAttr.needsUpdate = true;
        dissolvePoints.rotation.y = clock * (0.25 + converge * 1.4);
      }

      // Converging singularity point
      singMat.opacity = clamp((converge - 0.35) / 0.5);
      singularity.scale.setScalar(0.2 + converge * 2.4);

      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      earthGeo.dispose();
      earthMat.dispose();
      earthTex.dispose();
      wireGeo.dispose();
      wireMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      cloudTex.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      scanGeo.dispose();
      scanMat.dispose();
      nodeGeo.dispose();
      cyanNodeMat.dispose();
      redNodeMat.dispose();
      satGeo.dispose();
      satMat.dispose();
      dGeo.dispose();
      dMat.dispose();
      singGeo.dispose();
      singMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [progressRef]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" />;
}
