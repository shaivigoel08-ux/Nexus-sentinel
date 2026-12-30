"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export interface PalmScreenCoord {
  x: number;
  y: number;
  ready: boolean;
}

/**
 * High-resolution procedural micro-scratch, brushed-grain, and panel seam PBR maps.
 */
function createMetalMaps() {
  const size = 512;
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d");

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext("2d");

  if (bCtx && rCtx) {
    bCtx.fillStyle = "#808080";
    bCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = "#3c3c3c";
    rCtx.fillRect(0, 0, size, size);

    // Fine directional brushed metal micro-grain
    for (let y = 0; y < size; y += 1) {
      const v = 118 + Math.floor(Math.random() * 20);
      bCtx.fillStyle = `rgb(${v},${v},${v})`;
      bCtx.fillRect(0, y, size, 1);

      if (y % 2 === 0) {
        const rv = 42 + Math.floor(Math.random() * 26);
        rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.35)`;
        rCtx.fillRect(0, y, size, 2);
      }
    }

    // Subtle surface micro-scratches & wear
    for (let i = 0; i < 220; i += 1) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const len = 10 + Math.random() * 54;
      const ang = (Math.random() - 0.5) * Math.PI;
      bCtx.strokeStyle = i % 2 === 0 ? "rgba(195,195,195,0.22)" : "rgba(50,50,50,0.28)";
      bCtx.lineWidth = 0.6 + Math.random() * 0.6;
      bCtx.beginPath();
      bCtx.moveTo(x, y);
      bCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      bCtx.stroke();
    }

    // Clean recessed aerospace panel seam grid
    bCtx.strokeStyle = "rgba(18,18,18,0.52)";
    bCtx.lineWidth = 1.4;
    for (const pos of [128, 256, 384]) {
      bCtx.beginPath();
      bCtx.moveTo(0, pos);
      bCtx.lineTo(size, pos);
      bCtx.stroke();
    }
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);

  return { bumpMap, roughnessMap };
}

function extrudeCurved(
  pts: Array<[number, number]>,
  depth: number,
  bevelSize = 0.014,
  bevelThickness = 0.014,
): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) {
    s.lineTo(pts[i][0], pts[i][1]);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSegments: 5,
    steps: 1,
    bevelSize,
    bevelThickness,
  });
  geo.center();
  return geo;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Sleek, anatomically contoured Mark 85-inspired PBR 3D Armored Guardian.
 * Uses RoomEnvironment IBL reflections, high-threshold UnrealBloomPass so ONLY
 * HDR emissives (eyes, circular arc reactor, repulsor) bloom cleanly, and
 * crisp dark-studio lighting so crimson & gold alloy stays sharp and glossy.
 */
export function PhotorealGuardianCanvas({
  onPalmProjected,
  onSceneTick,
  onFallback,
}: {
  onPalmProjected: (coord: PalmScreenCoord) => void;
  onSceneTick?: (elapsedMs: number) => void;
  onFallback: () => void;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const cbRef = useRef({ onPalmProjected, onSceneTick, onFallback });

  useEffect(() => {
    cbRef.current = { onPalmProjected, onSceneTick, onFallback };
  }, [onPalmProjected, onSceneTick, onFallback]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || window.innerWidth || 1280;
    const height = container.clientHeight || window.innerHeight || 720;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      cbRef.current.onFallback();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.setClearColor(0x000000, 1);

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    scene.fog = new THREE.FogExp2(0x000000, 0.1);

    // Cinematic 50mm-equivalent telephoto lens — realistic human heroic proportions
    const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 40);
    camera.position.set(0, 0.22, 4.35);
    camera.lookAt(0, 0.18, 0);

    // Studio IBL environment map for authentic metallic mirror reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;

    // High-threshold HDR bloom so metal plates stay RAZOR SHARP and ONLY emissives glow
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.32,
      0.34,
      1.12,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    const { bumpMap, roughnessMap } = createMetalMaps();

    // Rich dark candy-apple metallic crimson & burnished gold titanium PBR materials
    const crimsonMat = new THREE.MeshPhysicalMaterial({
      color: 0x6f0711,
      metalness: 0.94,
      roughness: 0.2,
      roughnessMap,
      bumpMap,
      bumpScale: 0.008,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.25,
    });

    const crimsonDeepMat = new THREE.MeshPhysicalMaterial({
      color: 0x3a0308,
      metalness: 0.9,
      roughness: 0.26,
      roughnessMap,
      bumpMap,
      bumpScale: 0.01,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.0,
    });

    const goldMat = new THREE.MeshPhysicalMaterial({
      color: 0xbc8c22,
      metalness: 0.97,
      roughness: 0.18,
      roughnessMap,
      bumpMap,
      bumpScale: 0.006,
      clearcoat: 0.92,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.35,
    });

    const gunmetalMat = new THREE.MeshStandardMaterial({
      color: 0x161b22,
      metalness: 0.88,
      roughness: 0.34,
      bumpMap,
      bumpScale: 0.012,
      envMapIntensity: 0.85,
    });

    // HDR Emissive materials (pushed > 1.12 so ONLY these bloom!)
    const eyeEmissiveMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.85, 0.95, 1.0),
      toneMapped: false,
    });
    const arcEmissiveMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.8, 0.95, 1.0),
      toneMapped: false,
    });
    const repulsorEmissiveMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.0, 0.0, 0.0),
      toneMapped: false,
    });

    // Dramatic dark-studio 3-point + rim cinema lighting
    const ambient = new THREE.AmbientLight(0x0b1018, 0.04);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffe8c8, 0);
    keyLight.position.set(2.8, 3.6, 2.8);
    scene.add(keyLight);

    const coolRim = new THREE.DirectionalLight(0x7dd3fc, 0);
    coolRim.position.set(-3.4, 2.2, -1.8);
    scene.add(coolRim);

    const redRim = new THREE.DirectionalLight(0xef4444, 0);
    redRim.position.set(3.2, 0.8, -2.2);
    scene.add(redRim);

    const fillBottom = new THREE.DirectionalLight(0x1e3a5f, 0);
    fillBottom.position.set(0, -2.4, 2.0);
    scene.add(fillBottom);

    const arcLight = new THREE.PointLight(0x7dd3fc, 0, 1.8, 2.2);
    arcLight.position.set(0, 0.14, 0.44);
    scene.add(arcLight);

    const repulsorLight = new THREE.PointLight(0xbde8ff, 0, 3.6, 2);
    scene.add(repulsorLight);

    // ================= ANATOMICALLY CONTOURED ARMORED GUARDIAN =================
    const hero = new THREE.Group();
    scene.add(hero);

    // 1. Continuous Lathe-Contoured Armored Torso (athletic V-taper, zero boxy slabs!)
    const torsoProfile = [
      new THREE.Vector2(0.01, -0.78),
      new THREE.Vector2(0.28, -0.74),
      new THREE.Vector2(0.31, -0.52),
      new THREE.Vector2(0.34, -0.28),
      new THREE.Vector2(0.42, -0.04),
      new THREE.Vector2(0.49, 0.2),
      new THREE.Vector2(0.44, 0.36),
      new THREE.Vector2(0.24, 0.44),
      new THREE.Vector2(0.14, 0.46),
    ];
    const torsoShell = new THREE.Mesh(
      new THREE.LatheGeometry(torsoProfile, 48),
      crimsonMat,
    );
    torsoShell.scale.set(1.16, 1, 0.64);
    hero.add(torsoShell);

    // Subtle contoured gold abdominal chevrons hugging the torso curve (radially offset to prevent z-fighting)
    const abSegs = [
      { y: -0.22, rTop: 0.365, rBot: 0.345, h: 0.095, mat: crimsonDeepMat },
      { y: -0.34, rTop: 0.348, rBot: 0.33, h: 0.088, mat: goldMat },
      { y: -0.46, rTop: 0.334, rBot: 0.324, h: 0.088, mat: crimsonDeepMat },
      { y: -0.58, rTop: 0.328, rBot: 0.312, h: 0.095, mat: goldMat },
    ];
    for (const seg of abSegs) {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(seg.rTop, seg.rBot, seg.h, 40, 1, false, -0.78, 1.56),
        seg.mat,
      );
      band.scale.set(1.17, 1, 0.72);
      band.position.y = seg.y;
      hero.add(band);
    }

    // Gunmetal oblique waist armor wrapping sides cleanly (no sticking-out cubes!)
    for (const side of [-1, 1]) {
      const flank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.28, 0.46, 20, 1, false, side > 0 ? 0.8 : -2.1, 1.3),
        gunmetalMat,
      );
      flank.scale.set(1.13, 1, 0.63);
      flank.position.y = -0.34;
      hero.add(flank);
    }

    // Sculpted layered upper chest pectoral carapace (contoured curves)
    for (const side of [-1, 1]) {
      const pec = new THREE.Mesh(
        extrudeCurved(
          [
            [0.05 * side, 0.12],
            [0.39 * side, 0.16],
            [0.43 * side, 0.0],
            [0.31 * side, -0.14],
            [0.09 * side, -0.11],
          ],
          0.075,
          0.026,
          0.026,
        ),
        crimsonMat,
      );
      pec.position.set(side * 0.23, 0.16, 0.23);
      pec.rotation.set(-0.14, side * 0.34, -side * 0.05);
      hero.add(pec);

      // Gold clavicle trim hugging shoulder line
      const clavicle = new THREE.Mesh(
        extrudeCurved(
          [
            [0.08 * side, 0.05],
            [0.34 * side, 0.085],
            [0.36 * side, -0.02],
            [0.1 * side, -0.04],
          ],
          0.05,
          0.014,
          0.014,
        ),
        goldMat,
      );
      clavicle.position.set(side * 0.24, 0.37, 0.15);
      clavicle.rotation.set(0.38, side * 0.32, -side * 0.12);
      hero.add(clavicle);
    }

    // 2. Recessed Circular Chest Arc Reactor (precision titanium bezel + inner turbine)
    const reactor = new THREE.Group();
    reactor.position.set(0, 0.14, 0.305);
    reactor.rotation.x = -0.08;
    hero.add(reactor);

    reactor.add(
      new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.016, 20, 56), goldMat),
    );
    const outerSteel = new THREE.Mesh(
      new THREE.TorusGeometry(0.088, 0.01, 16, 48),
      gunmetalMat,
    );
    outerSteel.position.z = 0.004;
    reactor.add(outerSteel);

    const cavity = new THREE.Mesh(
      new THREE.CylinderGeometry(0.098, 0.098, 0.036, 40),
      gunmetalMat,
    );
    cavity.rotation.x = Math.PI / 2;
    cavity.position.z = -0.012;
    reactor.add(cavity);

    const coreRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.068, 0.009, 14, 48),
      arcEmissiveMat,
    );
    coreRing.position.z = 0.008;
    reactor.add(coreRing);

    const coreDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.042, 0.018, 36),
      arcEmissiveMat,
    );
    coreDisc.rotation.x = Math.PI / 2;
    coreDisc.position.z = 0.008;
    reactor.add(coreDisc);

    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.026, 0.016), gunmetalMat);
      fin.position.set(Math.cos(a) * 0.068, Math.sin(a) * 0.068, 0.012);
      fin.rotation.z = a + Math.PI / 2;
      reactor.add(fin);
    }

    // 3. Muscular Armored Neck & Hydraulic Pistons
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.145, 0.24, 28),
      gunmetalMat,
    );
    neck.position.set(0, 0.48, -0.01);
    hero.add(neck);

    for (const side of [-1, 1]) {
      const collarMuscle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.032, 0.21, 12),
        crimsonDeepMat,
      );
      collarMuscle.position.set(side * 0.105, 0.46, 0.045);
      collarMuscle.rotation.z = -side * 0.3;
      collarMuscle.rotation.x = 0.22;
      hero.add(collarMuscle);
    }

    // 4. Tightly Contoured Sleek Mark 85-Inspired Helmet
    const head = new THREE.Group();
    head.position.set(0, 0.72, 0.03);
    hero.add(head);

    const skullProfile = [
      new THREE.Vector2(0.01, -0.2),
      new THREE.Vector2(0.102, -0.16),
      new THREE.Vector2(0.132, -0.04),
      new THREE.Vector2(0.152, 0.07),
      new THREE.Vector2(0.138, 0.17),
      new THREE.Vector2(0.075, 0.22),
      new THREE.Vector2(0.01, 0.23),
    ];
    const cranium = new THREE.Mesh(
      new THREE.LatheGeometry(skullProfile, 48),
      crimsonMat,
    );
    cranium.scale.set(0.95, 1.02, 1.12);
    head.add(cranium);

    // Tightly contoured sculpted gold faceplate
    const mask = new THREE.Mesh(
      extrudeCurved(
        [
          [-0.068, 0.14],
          [-0.025, 0.125],
          [0.025, 0.125],
          [0.068, 0.14],
          [0.105, 0.08],
          [0.098, -0.03],
          [0.075, -0.125],
          [0.036, -0.165],
          [-0.036, -0.165],
          [-0.075, -0.125],
          [-0.098, -0.03],
          [-0.105, 0.08],
        ],
        0.046,
        0.018,
        0.022,
      ),
      goldMat,
    );
    mask.position.set(0, -0.004, 0.126);
    mask.rotation.x = 0.05;
    head.add(mask);

    // Recessed fierce crimson brow ridge
    const brow = new THREE.Mesh(
      new THREE.BoxGeometry(0.19, 0.022, 0.04),
      crimsonMat,
    );
    brow.position.set(0, 0.058, 0.158);
    brow.rotation.x = 0.16;
    head.add(brow);

    // Subtle ear mechanical hubs
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(
        new THREE.CylinderGeometry(0.056, 0.056, 0.028, 24),
        gunmetalMat,
      );
      ear.rotation.z = Math.PI / 2;
      ear.position.set(side * 0.145, 0.01, -0.005);
      head.add(ear);

      const earGold = new THREE.Mesh(
        new THREE.CylinderGeometry(0.034, 0.034, 0.034, 20),
        goldMat,
      );
      earGold.rotation.z = Math.PI / 2;
      earGold.position.set(side * 0.148, 0.01, -0.005);
      head.add(earGold);

      // Fierce narrow optic socket + icy blue-white eye slit
      const socket = new THREE.Mesh(
        new THREE.BoxGeometry(0.058, 0.02, 0.02),
        gunmetalMat,
      );
      socket.position.set(side * 0.048, 0.024, 0.166);
      socket.rotation.z = -side * 0.16;
      head.add(socket);

      const eye = new THREE.Mesh(
        new THREE.BoxGeometry(0.048, 0.012, 0.016),
        eyeEmissiveMat,
      );
      eye.position.set(side * 0.048, 0.024, 0.174);
      eye.rotation.z = -side * 0.16;
      head.add(eye);
    }

    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.009, 0.016), gunmetalMat);
    mouth.position.set(0, -0.105, 0.172);
    head.add(mouth);

    // 5. Sleek Integrated Shoulder Pauldrons
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.56, 0.25, 0.0);
      hero.add(shoulder);

      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.185, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.58),
        crimsonMat,
      );
      cap.scale.set(1.06, 0.92, 1.0);
      cap.rotation.z = -side * 0.95;
      shoulder.add(cap);

      const trim = new THREE.Mesh(
        new THREE.TorusGeometry(0.165, 0.014, 12, 32, Math.PI * 0.95),
        goldMat,
      );
      trim.rotation.set(0.2, Math.PI / 2, -side * 0.45);
      trim.position.set(side * 0.02, 0.02, 0);
      shoulder.add(trim);
    }

    // 6. COMPLETE LEFT ARM (upper + elbow + forearm + armored fist!)
    const leftArm = new THREE.Group();
    leftArm.position.set(-0.6, 0.18, 0.0);
    leftArm.rotation.z = -0.12;
    hero.add(leftArm);

    const lBicep = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.088, 0.46, 24),
      goldMat,
    );
    lBicep.position.y = -0.23;
    leftArm.add(lBicep);

    const lElbow = new THREE.Mesh(new THREE.SphereGeometry(0.088, 20, 16), gunmetalMat);
    lElbow.position.y = -0.47;
    leftArm.add(lElbow);

    const lForearm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.092, 0.074, 0.46, 26),
      crimsonMat,
    );
    lForearm.position.set(0.02, -0.7, 0.04);
    lForearm.rotation.x = -0.16;
    leftArm.add(lForearm);

    const lFist = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.15, 0.11), crimsonDeepMat);
    lFist.position.set(0.02, -0.96, 0.08);
    leftArm.add(lFist);

    // 7. COMPLETE ARTICULATED RIGHT ARM (Raises straight toward camera in Scene 3!)
    const rightShoulder = new THREE.Group();
    rightShoulder.position.set(0.6, 0.18, 0.02);
    hero.add(rightShoulder);

    const rBicep = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.088, 0.46, 26),
      goldMat,
    );
    rBicep.position.y = -0.23;
    rightShoulder.add(rBicep);

    const rElbowPivot = new THREE.Group();
    rElbowPivot.position.y = -0.47;
    rightShoulder.add(rElbowPivot);

    rElbowPivot.add(new THREE.Mesh(new THREE.SphereGeometry(0.088, 22, 18), gunmetalMat));

    const rForearm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.094, 0.076, 0.46, 28),
      crimsonMat,
    );
    rForearm.position.y = -0.23;
    rElbowPivot.add(rForearm);

    const rWrist = new THREE.Mesh(
      new THREE.CylinderGeometry(0.082, 0.078, 0.06, 24),
      goldMat,
    );
    rWrist.position.y = -0.44;
    rElbowPivot.add(rWrist);

    const hand = new THREE.Group();
    hand.position.set(0, -0.5, 0.01);
    rElbowPivot.add(hand);

    const palmBody = new THREE.Mesh(
      extrudeCurved(
        [
          [-0.072, 0.074],
          [0.072, 0.074],
          [0.082, -0.036],
          [0.058, -0.078],
          [-0.058, -0.078],
          [-0.082, -0.036],
        ],
        0.038,
        0.014,
        0.014,
      ),
      crimsonMat,
    );
    hand.add(palmBody);

    const palmGold = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.066, 0.018, 28),
      goldMat,
    );
    palmGold.rotation.x = Math.PI / 2;
    palmGold.position.z = 0.025;
    hand.add(palmGold);

    const repRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.04, 0.007, 16, 36),
      gunmetalMat,
    );
    repRing.position.z = 0.036;
    hand.add(repRing);

    const palmEmitter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.031, 0.031, 0.014, 32),
      repulsorEmissiveMat,
    );
    palmEmitter.rotation.x = Math.PI / 2;
    palmEmitter.position.z = 0.036;
    hand.add(palmEmitter);

    // 5 Articulated Multi-Phalanx Mechanical Fingers
    const fingers: Array<{ base: THREE.Group; mid: THREE.Group; openRot: number }> = [];
    const fSpecs = [
      { x: -0.075, y: -0.012, rotZ: 0.88, len: [0.05, 0.04], thumb: true },
      { x: -0.054, y: 0.078, rotZ: 0.14, len: [0.058, 0.046], thumb: false },
      { x: -0.016, y: 0.086, rotZ: 0.02, len: [0.066, 0.052], thumb: false },
      { x: 0.024, y: 0.082, rotZ: -0.08, len: [0.06, 0.048], thumb: false },
      { x: 0.058, y: 0.064, rotZ: -0.22, len: [0.048, 0.038], thumb: false },
    ];
    for (const cfg of fSpecs) {
      const fBase = new THREE.Group();
      fBase.position.set(cfg.x, cfg.y, 0.004);
      fBase.rotation.z = cfg.rotZ;
      hand.add(fBase);

      const seg1 = new THREE.Mesh(new THREE.BoxGeometry(0.025, cfg.len[0], 0.022), crimsonMat);
      seg1.position.y = cfg.len[0] / 2;
      fBase.add(seg1);

      const fMid = new THREE.Group();
      fMid.position.y = cfg.len[0];
      fBase.add(fMid);

      const seg2 = new THREE.Mesh(new THREE.BoxGeometry(0.021, cfg.len[1], 0.019), goldMat);
      seg2.position.y = cfg.len[1] / 2;
      fMid.add(seg2);

      fingers.push({ base: fBase, mid: fMid, openRot: cfg.thumb ? -0.14 : -0.04 });
    }

    // Fine atmospheric dust motes
    const moteCount = 130;
    const motePos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i += 1) {
      motePos[i * 3] = (Math.random() - 0.5) * 6.0;
      motePos[i * 3 + 1] = (Math.random() - 0.5) * 3.8;
      motePos[i * 3 + 2] = -1.6 + Math.random() * 3.8;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xbae6fd,
      size: 0.014,
      transparent: true,
      opacity: 0.32,
    });
    const motes = new THREE.Points(moteGeo, moteMat);
    scene.add(motes);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
    };
    window.addEventListener("resize", onResize);

    // Initialize timeline clock on the FIRST rendered WebGL frame so Scene 1 is ALWAYS true black
    let startTime: number | null = null;
    const tmpVec = new THREE.Vector3();
    let rafId = 0;

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      if (startTime === null) startTime = now;
      const t = now - startTime;
      cbRef.current.onSceneTick?.(t);

      // Exact 5-scene progression
      const fadeIn = smoothstep(850, 2450, t);
      const eyesOn = smoothstep(1450, 2250, t);
      const reactorOn = smoothstep(1600, 2450, t);
      const armLift = smoothstep(2600, 4000, t);
      const charge = smoothstep(3250, 4600, t);
      const burst = smoothstep(4550, 5600, t);

      // Crisp dark-studio lighting (metal plates NEVER wash out!)
      ambient.intensity = 0.02 + fadeIn * 0.08;
      keyLight.intensity = fadeIn * 2.1;
      coolRim.intensity = fadeIn * 2.6 + charge * 0.9;
      redRim.intensity = fadeIn * 1.4;
      fillBottom.intensity = fadeIn * 0.55;

      // Emissives pushed above bloom threshold (1.12) ONLY when ignited
      eyeEmissiveMat.color.setRGB(
        eyesOn * (1.55 + burst * 1.2),
        eyesOn * (2.05 + burst * 1.2),
        eyesOn * (2.45 + burst * 1.3),
      );
      arcEmissiveMat.color.setRGB(
        reactorOn * (1.6 + burst * 1.5),
        reactorOn * (2.25 + burst * 1.5),
        reactorOn * (2.65 + burst * 1.5),
      );
      arcLight.intensity = reactorOn * 2.6;

      repulsorEmissiveMat.color.setRGB(
        charge * 3.8 + burst * 12,
        charge * 4.5 + burst * 12,
        charge * 5.2 + burst * 12,
      );
      repulsorLight.intensity = charge * 5.5 + burst * 20;

      // Keep bloom TIGHT during Scenes 2-3, only expanding on Scene 4 blast
      bloomPass.strength = 0.24 + reactorOn * 0.14 + charge * 0.22 + burst * 1.6;
      bloomPass.threshold = 1.12 - burst * 0.45;

      // Subtle heroic camera dolly
      hero.rotation.y = Math.sin(t * 0.0005) * 0.03 - armLift * 0.12;
      hero.position.y = -0.02 + Math.sin(t * 0.0011) * 0.01;
      camera.position.z = 4.35 - fadeIn * 0.22 - armLift * 0.48 - burst * 0.25;
      camera.position.x = armLift * 0.12;
      camera.lookAt(armLift * 0.1, 0.18 + armLift * 0.04, 0);

      // Right arm raises horizontally forward toward camera; wrist pitches +90° so OPEN PALM & 5 fingers face viewer directly!
      rightShoulder.rotation.set(-armLift * 1.48, armLift * 0.14, 0.1 + armLift * 0.06);
      rElbowPivot.rotation.set(-armLift * 0.08, 0, 0.04 - armLift * 0.04);
      hand.rotation.set(armLift * (Math.PI / 2), -armLift * 0.08, 0);

      const curl = 1 - armLift;
      for (const fp of fingers) {
        fp.base.rotation.x = curl * 0.85 + fp.openRot;
        fp.mid.rotation.x = curl * 0.95;
      }

      // Sync light & project exact 3D palm pixel coordinates
      palmEmitter.getWorldPosition(tmpVec);
      repulsorLight.position.copy(tmpVec);
      repulsorLight.position.z += 0.18;

      const proj = tmpVec.clone().project(camera);
      const rect = renderer.domElement.getBoundingClientRect();
      cbRef.current.onPalmProjected({
        x: rect.left + (proj.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-proj.y * 0.5 + 0.5) * rect.height,
        ready: true,
      });

      motes.rotation.y = t * 0.00004;
      moteMat.opacity = Math.min(0.5, 0.12 + fadeIn * 0.36);

      composer.render();
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      bumpMap.dispose();
      roughnessMap.dispose();
      envTarget.dispose();
      roomEnv.dispose();
      pmrem.dispose();
      crimsonMat.dispose();
      crimsonDeepMat.dispose();
      goldMat.dispose();
      gunmetalMat.dispose();
      eyeEmissiveMat.dispose();
      arcEmissiveMat.dispose();
      repulsorEmissiveMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      composer.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={mountRef} className="absolute inset-0 h-full w-full" />;
}
