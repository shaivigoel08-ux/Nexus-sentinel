"use client";

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Eye, Layers, ShieldAlert, Sparkles } from "lucide-react";
import type {
  AttackPathOverlay,
  NetworkConnection,
  NetworkNode,
  NetworkZone,
} from "@/types/sentinel";

export interface DigitalTwin3DHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  reset: () => void;
  focusZone: (zoneCode: string) => void;
  focusNode: (nodeId: number) => void;
}

interface DigitalTwin3DProps {
  nodes: NetworkNode[];
  connections: NetworkConnection[];
  zones?: NetworkZone[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  attackPaths?: AttackPathOverlay[];
  highlightPath?: string[];
}

interface ZoneLayoutSpec {
  code: string;
  label: string;
  tierLabel: string;
  center: [number, number, number];
  width: number;
  depth: number;
  accentHex: number;
  columns: number;
  spacingX: number;
  spacingZ: number;
}

const ZONE_LAYOUTS: Record<string, ZoneLayoutSpec> = {
  perimeter: {
    code: "perimeter",
    label: "PERIMETER EDGE",
    tierLabel: "ZONE L1 · DMZ",
    center: [0, 0, -34],
    width: 34,
    depth: 14,
    accentHex: 0x06b6d4,
    columns: 6,
    spacingX: 4.6,
    spacingZ: 4.4,
  },
  "cloud-fabric": {
    code: "cloud-fabric",
    label: "CLOUD FABRIC",
    tierLabel: "ZONE L2 · INGRESS",
    center: [-26, 0, -10],
    width: 24,
    depth: 20,
    accentHex: 0x3b82f6,
    columns: 4,
    spacingX: 4.8,
    spacingZ: 4.6,
  },
  "core-services": {
    code: "core-services",
    label: "CORE COMPUTE",
    tierLabel: "ZONE L3 · SERVICES",
    center: [1, 0, -3],
    width: 28,
    depth: 28,
    accentHex: 0x7545ff,
    columns: 6,
    spacingX: 4.1,
    spacingZ: 4.3,
  },
  "data-vault": {
    code: "data-vault",
    label: "DATA VAULT",
    tierLabel: "ZONE L4 · RESTRICTED",
    center: [29, 0, -8],
    width: 26,
    depth: 24,
    accentHex: 0x318bff,
    columns: 5,
    spacingX: 4.3,
    spacingZ: 4.4,
  },
  workforce: {
    code: "workforce",
    label: "WORKFORCE RING",
    tierLabel: "ZONE L5 · ENDPOINTS",
    center: [0, 0, 29],
    width: 62,
    depth: 22,
    accentHex: 0x64748b,
    columns: 14,
    spacingX: 4.1,
    spacingZ: 4.2,
  },
};

const STATE_PALETTE: Record<
  string,
  { chassis: number; accent: number; emissiveIntensity: number; pulseSpeed: number }
> = {
  healthy: { chassis: 0x162235, accent: 0x14b8a6, emissiveIntensity: 0.75, pulseSpeed: 1.4 },
  suspicious: { chassis: 0x261e14, accent: 0xf59e0b, emissiveIntensity: 1.25, pulseSpeed: 3.4 },
  compromised: { chassis: 0x2c1118, accent: 0xff365f, emissiveIntensity: 1.75, pulseSpeed: 6.2 },
  isolated: { chassis: 0x1f1428, accent: 0xf43f5e, emissiveIntensity: 1.2, pulseSpeed: 2.2 },
  quarantined: { chassis: 0x1d132e, accent: 0xa855f7, emissiveIntensity: 1.35, pulseSpeed: 2.6 },
  recovering: { chassis: 0x112433, accent: 0x7545ff, emissiveIntensity: 1.2, pulseSpeed: 3.0 },
};

const DEFAULT_CAMERA_POS = new THREE.Vector3(0, 38, 62);
const DEFAULT_CAMERA_TARGET = new THREE.Vector3(0, 0, -2);

interface NodeRuntime {
  node: NetworkNode;
  group: THREE.Group;
  position: THREE.Vector3;
  accentMat: THREE.MeshStandardMaterial;
  chassisMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  cageMesh: THREE.Mesh;
  cageMat: THREE.MeshBasicMaterial;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  monitorHalo: THREE.Mesh;
  selectBracket: THREE.Mesh;
  currentAccent: THREE.Color;
  targetAccent: THREE.Color;
  currentChassis: THREE.Color;
  targetChassis: THREE.Color;
  topY: number;
}

interface LinkRuntime {
  conn: NetworkConnection;
  curve: THREE.QuadraticBezierCurve3;
  line: THREE.Line;
  material: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
  isAttackEdge: boolean;
  isBlocked: boolean;
  sourceStatus: string;
}

function makeTextSprite(title: string, subtitle: string, accentHex: number): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(7, 11, 20, 0.88)";
    ctx.strokeStyle = `#${accentHex.toString(16).padStart(6, "0")}88`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(6, 10, 500, 108, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = `#${accentHex.toString(16).padStart(6, "0")}`;
    ctx.font = "600 22px monospace";
    ctx.fillText(subtitle, 28, 46);

    ctx.fillStyle = "#e2edf8";
    ctx.font = "700 32px sans-serif";
    ctx.fillText(title, 28, 88);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(11, 2.75, 1);
  return sprite;
}

/** Maps both Supabase lowercase zone slugs and uppercase/demo aliases cleanly to 3D platforms. */
function resolveZoneKey(rawZone: string | undefined | null): string {
  const z = (rawZone ?? "").trim().toLowerCase();
  if (ZONE_LAYOUTS[z]) return z;
  if (z === "dmz" || z === "edge" || z.includes("perim") || z.includes("firewall")) return "perimeter";
  if (z === "cloud" || z.includes("ingress") || z.includes("fabric")) return "cloud-fabric";
  if (z === "data" || z === "database" || z.includes("vault") || z.includes("restricted") || z.includes("db")) return "data-vault";
  if (z === "corp" || z === "corporate" || z.includes("endpoint") || z.includes("workforce") || z.includes("user")) return "workforce";
  if (z === "core" || z === "app" || z.includes("service") || z.includes("compute") || z.includes("internal")) return "core-services";
  return "core-services";
}

function computeDeterministicPositions(nodes: NetworkNode[]): Map<number, THREE.Vector3> {
  const grouped = new Map<string, NetworkNode[]>();
  for (const n of nodes) {
    const key = resolveZoneKey(n.zone);
    const list = grouped.get(key) ?? [];
    list.push(n);
    grouped.set(key, list);
  }
  const posMap = new Map<number, THREE.Vector3>();
  for (const [zoneCode, list] of grouped.entries()) {
    list.sort((a, b) => a.id - b.id);
    const spec = ZONE_LAYOUTS[zoneCode] ?? ZONE_LAYOUTS["core-services"];
    const cols = Math.max(1, spec.columns);
    const rows = Math.ceil(list.length / cols);
    list.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const rowCount = row === rows - 1 ? list.length - row * cols : cols;
      const xOffset = (col - (rowCount - 1) / 2) * spec.spacingX;
      const zOffset = (row - (rows - 1) / 2) * spec.spacingZ;
      posMap.set(
        node.id,
        new THREE.Vector3(spec.center[0] + xOffset, 0.45, spec.center[2] + zOffset),
      );
    });
  }
  return posMap;
}

function buildAssetMesh(
  nodeType: NetworkNode["node_type"],
  chassisMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  trimMat: THREE.MeshStandardMaterial,
): { meshGroup: THREE.Group; topY: number } {
  const g = new THREE.Group();
  let topY = 2.0;

  if (nodeType === "gateway") {
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.35, 1.5), trimMat);
    base.position.y = 0.175;
    base.castShadow = true;
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.15, 1.15), chassisMat);
    body.position.y = 0.92;
    body.castShadow = true;
    body.receiveShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.16, 1.18), accentMat);
    visor.position.y = 1.25;
    const mastL = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.85, 8), trimMat);
    mastL.position.set(-0.5, 1.85, -0.35);
    const mastR = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.85, 8), trimMat);
    mastR.position.set(0.5, 1.85, -0.35);
    const tipL = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), accentMat);
    tipL.position.set(-0.5, 2.3, -0.35);
    const tipR = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), accentMat);
    tipR.position.set(0.5, 2.3, -0.35);
    g.add(base, body, visor, mastL, mastR, tipL, tipR);
    topY = 2.4;
  } else if (nodeType === "cloud") {
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.15, 0.3, 8), trimMat);
    plinth.position.y = 0.15;
    plinth.castShadow = true;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.2, 8), chassisMat);
    core.position.y = 0.9;
    core.castShadow = true;
    const midBand = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 0.14, 8), accentMat);
    midBand.position.y = 0.95;
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.08, 8, 16), accentMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 1.65;
    g.add(plinth, core, midBand, crown);
    topY = 1.95;
  } else if (nodeType === "database") {
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.25, 16), trimMat);
    plinth.position.y = 0.125;
    plinth.castShadow = true;
    const vault = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.82, 1.75, 16), chassisMat);
    vault.position.y = 1.1;
    vault.castShadow = true;
    vault.receiveShadow = true;
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.055, 8, 20), accentMat);
    ring1.rotation.x = Math.PI / 2;
    ring1.position.y = 0.72;
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.055, 8, 20), accentMat);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 1.52;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.78, 0.22, 6), trimMat);
    cap.position.y = 2.08;
    g.add(plinth, vault, ring1, ring2, cap);
    topY = 2.25;
  } else if (nodeType === "server") {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.2, 1.25), trimMat);
    plinth.position.y = 0.1;
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.12, 2.05, 1.08), chassisMat);
    rack.position.y = 1.22;
    rack.castShadow = true;
    rack.receiveShadow = true;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.7, 1.12), accentMat);
    strip.position.set(0.35, 1.22, 0);
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.09, 1.11), trimMat);
    blade1.position.set(-0.08, 1.65, 0);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.09, 1.11), trimMat);
    blade2.position.set(-0.08, 1.2, 0);
    const blade3 = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.09, 1.11), trimMat);
    blade3.position.set(-0.08, 0.75, 0);
    g.add(plinth, rack, strip, blade1, blade2, blade3);
    topY = 2.3;
  } else {
    // Endpoint workstation / terminal monolith
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.18, 0.85), trimMat);
    base.position.y = 0.09;
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.85, 0.65), chassisMat);
    tower.position.set(-0.15, 0.6, 0);
    tower.castShadow = true;
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.56, 0.08), trimMat);
    screen.position.set(0.08, 0.92, 0.25);
    screen.rotation.x = -0.18;
    const screenGlow = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.44, 0.09), accentMat);
    screenGlow.position.set(0.08, 0.92, 0.25);
    screenGlow.rotation.x = -0.18;
    g.add(base, tower, screen, screenGlow);
    topY = 1.35;
  }

  return { meshGroup: g, topY };
}

export const DigitalTwin3D = forwardRef<DigitalTwin3DHandle, DigitalTwin3DProps>(function DigitalTwin3D(
  { nodes, connections, selectedId, onSelect, attackPaths = [], highlightPath = [] },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglSupported, setWebglSupported] = useState(true);
  const [hoveredNode, setHoveredNode] = useState<{
    node: NetworkNode;
    x: number;
    y: number;
  } | null>(null);
  const [showBoundaries, setShowBoundaries] = useState(true);
  const [showAttackPaths, setShowAttackPaths] = useState(true);
  const [showPackets, setShowPackets] = useState(true);
  const [activeZonePreset, setActiveZonePreset] = useState<string>("overview");

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const sceneRefs = useRef<{
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    tween: {
      active: boolean;
      startPos: THREE.Vector3;
      endPos: THREE.Vector3;
      startTarget: THREE.Vector3;
      endTarget: THREE.Vector3;
      progress: number;
    };
    nodeMap: Map<number, NodeRuntime>;
    boundaryGroup: THREE.Group;
    packetMesh: THREE.InstancedMesh | null;
    linkRuntimes: LinkRuntime[];
    attackGroup: THREE.Group;
  } | null>(null);

  const showBoundariesRef = useRef(showBoundaries);
  showBoundariesRef.current = showBoundaries;
  const showAttackPathsRef = useRef(showAttackPaths);
  showAttackPathsRef.current = showAttackPaths;
  const showPacketsRef = useRef(showPackets);
  showPacketsRef.current = showPackets;

  const focusCamera = (endTarget: THREE.Vector3, endPos: THREE.Vector3) => {
    const refs = sceneRefs.current;
    if (!refs) return;
    refs.tween = {
      active: true,
      startPos: refs.camera.position.clone(),
      endPos,
      startTarget: refs.controls.target.clone(),
      endTarget,
      progress: 0,
    };
  };

  useImperativeHandle(ref, () => ({
    zoomIn: () => {
      const refs = sceneRefs.current;
      if (!refs) return;
      const offset = refs.camera.position.clone().sub(refs.controls.target).multiplyScalar(0.75);
      focusCamera(refs.controls.target.clone(), refs.controls.target.clone().add(offset));
    },
    zoomOut: () => {
      const refs = sceneRefs.current;
      if (!refs) return;
      const offset = refs.camera.position.clone().sub(refs.controls.target).multiplyScalar(1.3);
      focusCamera(refs.controls.target.clone(), refs.controls.target.clone().add(offset));
    },
    fit: () => {
      setActiveZonePreset("overview");
      focusCamera(DEFAULT_CAMERA_TARGET.clone(), DEFAULT_CAMERA_POS.clone());
    },
    reset: () => {
      setActiveZonePreset("overview");
      focusCamera(DEFAULT_CAMERA_TARGET.clone(), DEFAULT_CAMERA_POS.clone());
    },
    focusZone: (zoneCode: string) => {
      setActiveZonePreset(zoneCode);
      if (zoneCode === "overview") {
        focusCamera(DEFAULT_CAMERA_TARGET.clone(), DEFAULT_CAMERA_POS.clone());
        return;
      }
      const spec = ZONE_LAYOUTS[zoneCode];
      if (!spec) return;
      const target = new THREE.Vector3(spec.center[0], 0.5, spec.center[2]);
      const camPos = new THREE.Vector3(spec.center[0] + 6, 21, spec.center[2] + 24);
      focusCamera(target, camPos);
    },
    focusNode: (nodeId: number) => {
      const rt = sceneRefs.current?.nodeMap.get(nodeId);
      if (!rt) return;
      const target = rt.position.clone().add(new THREE.Vector3(0, 1.0, 0));
      const camPos = rt.position.clone().add(new THREE.Vector3(8, 9, 13));
      focusCamera(target, camPos);
    },
  }));

  // Compute node topology signature to decide whether geometry rebuild vs incremental state update is needed
  const topologyStructureKey = useMemo(
    () =>
      nodes
        .map((n) => `${n.id}:${n.node_type}:${n.zone}`)
        .sort()
        .join("|"),
    [nodes],
  );

  // Main Three.js scene setup on topology structure change
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Detect WebGL support cleanly (protects headless JSDOM test environments)
    const testCanvas = document.createElement("canvas");
    const gl = testCanvas.getContext("webgl2") || testCanvas.getContext("webgl");
    if (!gl) {
      setWebglSupported(false);
      return;
    }
    setWebglSupported(true);

    const width = Math.max(container.clientWidth || 800, 320);
    const height = Math.max(container.clientHeight || 560, 420);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05080f);
    scene.fog = new THREE.FogExp2(0x05080f, 0.0085);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.2, 350);
    camera.position.copy(DEFAULT_CAMERA_POS);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
        alpha: false,
      });
    } catch {
      setWebglSupported(false);
      return;
    }

    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.32, 0.42, 0.86);
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(DEFAULT_CAMERA_TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.minDistance = 8;
    controls.maxDistance = 135;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.minPolarAngle = 0.15;

    // Architectural studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0x88e7ff, 0x0a101b, 0.55);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xdff4ff, 1.35);
    keyLight.position.set(28, 54, 34);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 5;
    keyLight.shadow.camera.far = 160;
    keyLight.shadow.camera.left = -55;
    keyLight.shadow.camera.right = 55;
    keyLight.shadow.camera.top = 55;
    keyLight.shadow.camera.bottom = -55;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x0ea5e9, 0.72);
    rimLight.position.set(-40, 26, -42);
    scene.add(rimLight);

    const threatAmbient = new THREE.PointLight(0xff365f, 0, 80, 1.8);
    threatAmbient.position.set(0, 18, 0);
    scene.add(threatAmbient);

    // Subtle dark architectural floor & calibrated grid
    const floorGeo = new THREE.PlaneGeometry(240, 240);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x070b14,
      roughness: 0.92,
      metalness: 0.18,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.05;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(180, 45, 0x1e293b, 0x0e1726);
    grid.position.y = -0.01;
    scene.add(grid);

    // Build 5 Enterprise Segmentation Platforms + Trust Boundary Enclosures
    const boundaryGroup = new THREE.Group();
    scene.add(boundaryGroup);

    const sharedSlabMat = new THREE.MeshStandardMaterial({
      color: 0x0c1320,
      roughness: 0.78,
      metalness: 0.35,
    });
    const sharedTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1f2d42,
      roughness: 0.45,
      metalness: 0.65,
    });

    for (const spec of Object.values(ZONE_LAYOUTS)) {
      const platform = new THREE.Mesh(
        new THREE.BoxGeometry(spec.width, 0.42, spec.depth),
        sharedSlabMat,
      );
      platform.position.set(spec.center[0], 0.21, spec.center[2]);
      platform.receiveShadow = true;
      scene.add(platform);

      // Perimeter etched trust boundary frame
      const hw = spec.width / 2 + 0.4;
      const hd = spec.depth / 2 + 0.4;
      const pts = [
        new THREE.Vector3(-hw, 0.46, -hd),
        new THREE.Vector3(hw, 0.46, -hd),
        new THREE.Vector3(hw, 0.46, hd),
        new THREE.Vector3(-hw, 0.46, hd),
      ];
      const borderGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const borderMat = new THREE.LineBasicMaterial({
        color: spec.accentHex,
        transparent: true,
        opacity: 0.55,
      });
      const borderLoop = new THREE.LineLoop(borderGeo, borderMat);
      borderLoop.position.set(spec.center[0], 0, spec.center[2]);
      boundaryGroup.add(borderLoop);

      // Vertical trust corner bollards
      const bollardGeo = new THREE.BoxGeometry(0.18, 1.3, 0.18);
      const bollardMat = new THREE.MeshStandardMaterial({
        color: spec.accentHex,
        emissive: spec.accentHex,
        emissiveIntensity: 0.65,
      });
      for (const [bx, bz] of [
        [-hw, -hd],
        [hw, -hd],
        [hw, hd],
        [-hw, hd],
      ]) {
        const b = new THREE.Mesh(bollardGeo, bollardMat);
        b.position.set(spec.center[0] + bx, 0.65, spec.center[2] + bz);
        boundaryGroup.add(b);
      }

      const sprite = makeTextSprite(spec.label, spec.tierLabel, spec.accentHex);
      sprite.position.set(spec.center[0], 1.75, spec.center[2] + spec.depth / 2 + 1.5);
      boundaryGroup.add(sprite);
    }

    // Build all network assets
    const positions = computeDeterministicPositions(nodes);
    const nodeMap = new Map<number, NodeRuntime>();
    const pickableMeshes: THREE.Object3D[] = [];
    const ringGeo = new THREE.RingGeometry(1.05, 1.24, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const cageGeo = new THREE.IcosahedronGeometry(1.65, 1);
    const beamGeo = new THREE.CylinderGeometry(0.08, 0.42, 7.5, 12, 1, true);
    const haloGeo = new THREE.TorusGeometry(0.75, 0.04, 8, 24);
    haloGeo.rotateX(Math.PI / 2);
    const bracketGeo = new THREE.RingGeometry(1.38, 1.56, 6);
    bracketGeo.rotateX(-Math.PI / 2);

    for (const node of nodes) {
      const pos = positions.get(node.id) ?? new THREE.Vector3(0, 0.45, 0);
      const pal = STATE_PALETTE[node.status] ?? STATE_PALETTE.healthy;
      const group = new THREE.Group();
      group.position.copy(pos);
      const scale = 0.86 + Math.min(5, Math.max(1, node.criticality)) * 0.065;
      group.scale.setScalar(scale);
      group.userData.nodeId = node.id;

      const chassisMat = new THREE.MeshStandardMaterial({
        color: pal.chassis,
        roughness: 0.42,
        metalness: 0.62,
      });
      const accentMat = new THREE.MeshStandardMaterial({
        color: pal.accent,
        emissive: pal.accent,
        emissiveIntensity: pal.emissiveIntensity,
        roughness: 0.25,
        metalness: 0.4,
      });

      const { meshGroup, topY } = buildAssetMesh(node.node_type, chassisMat, accentMat, sharedTrimMat);
      meshGroup.traverse((child) => {
        child.userData.nodeId = node.id;
        if ((child as THREE.Mesh).isMesh) {
          pickableMeshes.push(child);
        }
      });
      group.add(meshGroup);

      const ringMat = new THREE.MeshBasicMaterial({
        color: pal.accent,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = 0.04;
      group.add(ringMesh);

      const cageMat = new THREE.MeshBasicMaterial({
        color: node.status === "quarantined" ? 0xa855f7 : 0xf43f5e,
        wireframe: true,
        transparent: true,
        opacity: 0.55,
      });
      const cageMesh = new THREE.Mesh(cageGeo, cageMat);
      cageMesh.position.y = topY * 0.52;
      const isContained = node.status === "isolated" || node.status === "quarantined";
      cageMesh.scale.setScalar(isContained ? 1 : 0.001);
      cageMesh.visible = isContained;
      group.add(cageMesh);

      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xff365f,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.y = 3.8;
      beamMesh.visible = node.status === "compromised";
      group.add(beamMesh);

      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.85,
      });
      const monitorHalo = new THREE.Mesh(haloGeo, haloMat);
      monitorHalo.position.y = topY + 0.45;
      monitorHalo.visible = node.monitoring_level === "elevated";
      group.add(monitorHalo);

      const bracketMat = new THREE.MeshBasicMaterial({
        color: 0x67e8f9,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      });
      const selectBracket = new THREE.Mesh(bracketGeo, bracketMat);
      selectBracket.position.y = 0.08;
      selectBracket.visible = false;
      group.add(selectBracket);

      scene.add(group);
      nodeMap.set(node.id, {
        node,
        group,
        position: pos,
        accentMat,
        chassisMat,
        ringMat,
        ringMesh,
        cageMesh,
        cageMat,
        beamMesh,
        beamMat,
        monitorHalo,
        selectBracket,
        currentAccent: new THREE.Color(pal.accent),
        targetAccent: new THREE.Color(pal.accent),
        currentChassis: new THREE.Color(pal.chassis),
        targetChassis: new THREE.Color(pal.chassis),
        topY,
      });
    }

    // Build curved network conduits & instanced packet particles
    const linkRuntimes: LinkRuntime[] = [];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const activeConns = connections.slice(0, 420);

    for (const conn of activeConns) {
      const srcPos = positions.get(conn.source_id);
      const dstPos = positions.get(conn.target_id);
      if (!srcPos || !dstPos) continue;

      const srcNode = nodeById.get(conn.source_id);
      const isBlocked = !conn.active || conn.enforcement_state === "blocked";
      const isAttackEdge =
        srcNode?.status === "compromised" ||
        srcNode?.status === "suspicious" ||
        conn.policy_status === "prohibited";

      const mid = srcPos.clone().add(dstPos).multiplyScalar(0.5);
      const dist = srcPos.distanceTo(dstPos);
      mid.y += Math.min(9.5, 1.4 + dist * 0.14);

      const startPt = srcPos.clone().setY(1.2);
      const endPt = dstPos.clone().setY(1.2);
      const curve = new THREE.QuadraticBezierCurve3(startPt, mid, endPt);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(18));

      let material: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
      if (isBlocked) {
        material = new THREE.LineDashedMaterial({
          color: 0xf43f5e,
          dashSize: 0.7,
          gapSize: 0.5,
          transparent: true,
          opacity: 0.45,
        });
      } else {
        material = new THREE.LineBasicMaterial({
          color: isAttackEdge ? 0xff365f : 0x0ea5e9,
          transparent: true,
          opacity: isAttackEdge ? 0.55 : 0.22,
        });
      }
      const line = new THREE.Line(lineGeo, material);
      if (isBlocked) line.computeLineDistances();
      scene.add(line);

      linkRuntimes.push({
        conn,
        curve,
        line,
        material,
        isAttackEdge,
        isBlocked,
        sourceStatus: srcNode?.status ?? "healthy",
      });
    }

    // Dynamic traveling packets (InstancedMesh for crisp 60fps performance)
    const flowingLinks = linkRuntimes.filter((l) => !l.isBlocked);
    const maxPackets = Math.min(flowingLinks.length, 260);
    let packetMesh: THREE.InstancedMesh | null = null;
    if (maxPackets > 0) {
      const pGeo = new THREE.SphereGeometry(0.14, 8, 8);
      const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      packetMesh = new THREE.InstancedMesh(pGeo, pMat, maxPackets);
      packetMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(packetMesh);
    }

    const attackGroup = new THREE.Group();
    scene.add(attackGroup);

    const tweenState = {
      active: false,
      startPos: DEFAULT_CAMERA_POS.clone(),
      endPos: DEFAULT_CAMERA_POS.clone(),
      startTarget: DEFAULT_CAMERA_TARGET.clone(),
      endTarget: DEFAULT_CAMERA_TARGET.clone(),
      progress: 0,
    };

    sceneRefs.current = {
      camera,
      controls,
      tween: tweenState,
      nodeMap,
      boundaryGroup,
      packetMesh,
      linkRuntimes,
      attackGroup,
    };

    // Cancel camera tween if analyst takes manual control
    const cancelTween = () => {
      if (sceneRefs.current) sceneRefs.current.tween.active = false;
    };
    controls.addEventListener("start", cancelTween);

    // Raycasting for click selection & pointer hover inspection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const getHitNodeId = (clientX: number, clientY: number): number | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);
      if (hits.length > 0 && typeof hits[0].object.userData.nodeId === "number") {
        return hits[0].object.userData.nodeId as number;
      }
      return null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      downX = ev.clientX;
      downY = ev.clientY;
    };

    const onPointerUp = (ev: PointerEvent) => {
      const moved = Math.hypot(ev.clientX - downX, ev.clientY - downY);
      if (moved > 5) return;
      const hitId = getHitNodeId(ev.clientX, ev.clientY);
      if (hitId !== null) {
        onSelectRef.current(hitId);
        const rt = nodeMap.get(hitId);
        if (rt) {
          focusCamera(
            rt.position.clone().add(new THREE.Vector3(0, 1.0, 0)),
            rt.position.clone().add(new THREE.Vector3(8, 9, 13)),
          );
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      const hitId = getHitNodeId(ev.clientX, ev.clientY);
      if (hitId !== null) {
        const rt = nodeMap.get(hitId);
        if (rt) {
          const rect = container.getBoundingClientRect();
          renderer.domElement.style.cursor = "pointer";
          setHoveredNode({
            node: rt.node,
            x: ev.clientX - rect.left,
            y: ev.clientY - rect.top,
          });
          return;
        }
      }
      renderer.domElement.style.cursor = "grab";
      setHoveredNode(null);
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointermove", onPointerMove);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 300);
        const h = Math.max(entry.contentRect.height, 360);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        composer.setSize(w, h);
        bloomPass.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // 60fps animation loop
    let rafId = 0;
    const clock = new THREE.Clock();
    const dummy = new THREE.Object3D();
    const pColor = new THREE.Color();

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;
      const refs = sceneRefs.current;
      if (!refs) return;

      // Smooth cubic camera focus tweening
      if (refs.tween.active) {
        refs.tween.progress = Math.min(1, refs.tween.progress + dt * 1.8);
        const t = 1 - Math.pow(1 - refs.tween.progress, 3);
        camera.position.lerpVectors(refs.tween.startPos, refs.tween.endPos, t);
        controls.target.lerpVectors(refs.tween.startTarget, refs.tween.endTarget, t);
        if (refs.tween.progress >= 1) refs.tween.active = false;
      }

      controls.update();
      refs.boundaryGroup.visible = showBoundariesRef.current;
      refs.attackGroup.visible = showAttackPathsRef.current;

      let compromisedCount = 0;

      // Update asset state transitions cleanly each frame
      for (const rt of refs.nodeMap.values()) {
        rt.currentAccent.lerp(rt.targetAccent, Math.min(1, dt * 6));
        rt.currentChassis.lerp(rt.targetChassis, Math.min(1, dt * 6));
        rt.accentMat.color.copy(rt.currentAccent);
        rt.accentMat.emissive.copy(rt.currentAccent);
        rt.chassisMat.color.copy(rt.currentChassis);
        rt.ringMat.color.copy(rt.currentAccent);

        const pal = STATE_PALETTE[rt.node.status] ?? STATE_PALETTE.healthy;
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * pal.pulseSpeed + rt.node.id * 0.4);

        if (rt.node.status === "compromised") {
          compromisedCount += 1;
          rt.ringMesh.scale.setScalar(1.0 + pulse * 0.35);
          rt.ringMat.opacity = 0.35 + pulse * 0.5;
          rt.beamMesh.visible = true;
          rt.beamMat.opacity = 0.1 + pulse * 0.16;
        } else if (rt.node.status === "suspicious") {
          rt.ringMesh.scale.setScalar(1.0 + pulse * 0.22);
          rt.ringMat.opacity = 0.35 + pulse * 0.4;
          rt.beamMesh.visible = false;
        } else if (rt.node.status === "recovering") {
          rt.ringMesh.scale.setScalar(1.05 + pulse * 0.18);
          rt.ringMesh.position.y = 0.1 + pulse * rt.topY * 0.85;
          rt.ringMat.opacity = 0.6;
          rt.beamMesh.visible = false;
        } else {
          rt.ringMesh.position.y = 0.04;
          rt.ringMesh.scale.setScalar(1.0 + pulse * 0.05);
          rt.ringMat.opacity = 0.35 + pulse * 0.18;
          rt.beamMesh.visible = false;
        }

        const isContained = rt.node.status === "isolated" || rt.node.status === "quarantined";
        if (isContained) {
          rt.cageMesh.visible = true;
          rt.cageMesh.scale.lerp(new THREE.Vector3(1, 1, 1), Math.min(1, dt * 7));
          rt.cageMesh.rotation.y += dt * 0.35;
        } else if (rt.cageMesh.visible) {
          rt.cageMesh.scale.lerp(new THREE.Vector3(0.001, 0.001, 0.001), Math.min(1, dt * 8));
          if (rt.cageMesh.scale.x < 0.03) rt.cageMesh.visible = false;
        }

        if (rt.monitorHalo.visible) {
          rt.monitorHalo.rotation.z += dt * 1.1;
        }
        if (rt.selectBracket.visible) {
          rt.selectBracket.rotation.y += dt * 0.8;
        }
      }

      threatAmbient.intensity = THREE.MathUtils.lerp(
        threatAmbient.intensity,
        compromisedCount > 0 ? Math.min(2.8, compromisedCount * 0.6) : 0,
        Math.min(1, dt * 3),
      );

      // Animate data & attack packets along active conduits
      if (refs.packetMesh) {
        refs.packetMesh.visible = showPacketsRef.current;
        if (showPacketsRef.current && flowingLinks.length > 0) {
          for (let i = 0; i < maxPackets; i += 1) {
            const link = flowingLinks[i];
            const speed = link.isAttackEdge ? 0.52 : 0.24;
            const t = (elapsed * speed + i * 0.173) % 1;
            const pos = link.curve.getPointAt(t);
            const tan = link.curve.getTangentAt(t);
            dummy.position.copy(pos);
            dummy.lookAt(pos.clone().add(tan));
            const s = link.isAttackEdge ? 1.45 : 0.95;
            dummy.scale.set(s, s, s * 2.2);
            dummy.updateMatrix();
            refs.packetMesh.setMatrixAt(i, dummy.matrix);
            pColor.setHex(link.isAttackEdge ? 0xff365f : 0x7545ff);
            refs.packetMesh.setColorAt(i, pColor);
          }
          refs.packetMesh.instanceMatrix.needsUpdate = true;
          if (refs.packetMesh.instanceColor) refs.packetMesh.instanceColor.needsUpdate = true;
        }
      }

      // Subtle pulse on attack-path overlays
      refs.attackGroup.children.forEach((child, idx) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
          mat.opacity = 0.45 + 0.35 * Math.sin(elapsed * 4.5 + idx);
        }
      });

      try {
        composer.render();
      } catch {
        renderer.render(scene, camera);
      }
    };

    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener("start", cancelTween);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      controls.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry?.dispose();
          const m = (obj as THREE.Mesh).material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m?.dispose();
        }
      });
      composer.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topologyStructureKey]);

  // Smooth incremental state synchronization without rebuilding geometry/camera
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const connById = new Map(connections.map((c) => [c.id, c]));
    const nodeStatusById = new Map(nodes.map((n) => [n.id, n.status]));

    for (const node of nodes) {
      const rt = refs.nodeMap.get(node.id);
      if (!rt) continue;
      rt.node = node;
      const pal = STATE_PALETTE[node.status] ?? STATE_PALETTE.healthy;
      rt.targetAccent.setHex(pal.accent);
      rt.targetChassis.setHex(pal.chassis);
      rt.accentMat.emissiveIntensity = pal.emissiveIntensity;
      rt.cageMat.color.setHex(node.status === "quarantined" ? 0xa855f7 : 0xf43f5e);
      rt.monitorHalo.visible = node.monitoring_level === "elevated";
      rt.selectBracket.visible = selectedId === node.id;
    }

    for (const link of refs.linkRuntimes) {
      const updated = connById.get(link.conn.id);
      if (!updated) continue;
      link.conn = updated;
      const srcStatus = nodeStatusById.get(updated.source_id) ?? "healthy";
      link.isBlocked = !updated.active || updated.enforcement_state === "blocked";
      link.isAttackEdge =
        srcStatus === "compromised" ||
        srcStatus === "suspicious" ||
        updated.policy_status === "prohibited";
      link.material.color.setHex(
        link.isBlocked ? 0xf43f5e : link.isAttackEdge ? 0xff365f : 0x0ea5e9,
      );
      link.material.opacity = link.isBlocked ? 0.35 : link.isAttackEdge ? 0.65 : 0.22;
    }
  }, [nodes, connections, selectedId]);

  // Rebuild dynamic 3D attack path highlight tubes when attackPaths or reachability path updates
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.attackGroup.children.length > 0) {
      const child = refs.attackGroup.children.pop();
      if (child && (child as THREE.Mesh).isMesh) {
        (child as THREE.Mesh).geometry?.dispose();
        ((child as THREE.Mesh).material as THREE.Material)?.dispose();
      }
    }

    const codeToPos = new Map<string, THREE.Vector3>();
    for (const rt of refs.nodeMap.values()) {
      codeToPos.set(rt.node.code, rt.position);
    }

    const pathSequences: Array<{ codes: string[]; color: number }> = [];
    if (highlightPath.length >= 2) {
      pathSequences.push({ codes: highlightPath, color: 0x22d3ee });
    }
    for (const ap of attackPaths) {
      if (ap.nodes.length >= 2) {
        pathSequences.push({
          codes: ap.nodes,
          color: ap.severity === "CRITICAL" ? 0xff365f : 0xf59e0b,
        });
      }
    }

    for (const seq of pathSequences) {
      for (let i = 0; i < seq.codes.length - 1; i += 1) {
        const p1 = codeToPos.get(seq.codes[i]);
        const p2 = codeToPos.get(seq.codes[i + 1]);
        if (!p1 || !p2) continue;
        const mid = p1.clone().add(p2).multiplyScalar(0.5);
        mid.y += 4.2;
        const curve = new THREE.QuadraticBezierCurve3(
          p1.clone().setY(1.6),
          mid,
          p2.clone().setY(1.6),
        );
        const tubeGeo = new THREE.TubeGeometry(curve, 20, 0.14, 6, false);
        const tubeMat = new THREE.MeshBasicMaterial({
          color: seq.color,
          transparent: true,
          opacity: 0.72,
        });
        refs.attackGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
      }
    }
  }, [attackPaths, highlightPath]);

  if (!webglSupported) {
    return (
      <div
        data-testid="digital-twin-3d-fallback"
        className="flex h-[560px] w-full flex-col items-center justify-center rounded-xl border border-border/80 bg-void/90 p-6 text-center"
      >
        <p className="font-mono text-xs uppercase tracking-widest text-cyan-glow">
          3D Digital Twin WebGL Viewport Ready ({nodes.length} assets · {connections.length} links)
        </p>
        <p className="mt-2 max-w-md text-xs text-muted">
          WebGL2 rendering context is unavailable in the current environment; switch to 2D Graph view or open in a hardware-accelerated browser for full interactive 3D exploration.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-[580px] w-full overflow-hidden rounded-xl border border-border/80 bg-[#05080f]">
      <div ref={containerRef} className="h-full w-full" aria-label="Interactive 3D Enterprise Digital Twin" />

      {/* Top-left Zone Camera Presets */}
      <div className="pointer-events-auto absolute left-3 top-3 flex flex-wrap gap-1 rounded-lg border border-border/70 bg-void/80 p-1 backdrop-blur-md">
        {[
          { code: "overview", label: "Overview" },
          { code: "perimeter", label: "Perimeter" },
          { code: "cloud-fabric", label: "Cloud" },
          { code: "core-services", label: "Core" },
          { code: "data-vault", label: "Data Vault" },
          { code: "workforce", label: "Workforce" },
        ].map((z) => (
          <button
            key={z.code}
            type="button"
            onClick={() => {
              setActiveZonePreset(z.code);
              if (z.code === "overview") {
                focusCamera(DEFAULT_CAMERA_TARGET.clone(), DEFAULT_CAMERA_POS.clone());
              } else {
                const spec = ZONE_LAYOUTS[z.code];
                if (spec) {
                  focusCamera(
                    new THREE.Vector3(spec.center[0], 0.5, spec.center[2]),
                    new THREE.Vector3(spec.center[0] + 6, 21, spec.center[2] + 24),
                  );
                }
              }
            }}
            className={`rounded px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider transition ${
              activeZonePreset === z.code
                ? "bg-cyan-glow/20 text-cyan-glow"
                : "text-muted hover:text-ice"
            }`}
          >
            {z.label}
          </button>
        ))}
      </div>

      {/* Top-right Visual Layers HUD */}
      <div className="pointer-events-auto absolute right-3 top-3 flex items-center gap-1.5 rounded-lg border border-border/70 bg-void/80 p-1 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setShowBoundaries((v) => !v)}
          className={`flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] transition ${
            showBoundaries ? "bg-cyan-glow/15 text-cyan-glow" : "text-muted hover:text-ice"
          }`}
          title="Toggle Trust Boundaries"
        >
          <Layers className="h-3 w-3" /> Zones
        </button>
        <button
          type="button"
          onClick={() => setShowAttackPaths((v) => !v)}
          className={`flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] transition ${
            showAttackPaths ? "bg-rose-glow/15 text-rose-glow" : "text-muted hover:text-ice"
          }`}
          title="Toggle Attack Path Vectors"
        >
          <ShieldAlert className="h-3 w-3" /> Attack Paths
        </button>
        <button
          type="button"
          onClick={() => setShowPackets((v) => !v)}
          className={`flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] transition ${
            showPackets ? "bg-emerald-glow/15 text-emerald-glow" : "text-muted hover:text-ice"
          }`}
          title="Toggle Data Packet Telemetry"
        >
          <Sparkles className="h-3 w-3" /> Packets
        </button>
      </div>

      {/* Pointer Hover Asset Telemetry Card */}
      {hoveredNode && (
        <div
          className="pointer-events-none absolute z-20 w-56 rounded-lg border border-cyan-glow/40 bg-void/95 p-2.5 shadow-xl backdrop-blur-md"
          style={{
            left: Math.min(hoveredNode.x + 14, 520),
            top: Math.max(12, Math.min(hoveredNode.y - 20, 440)),
          }}
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold text-cyan-glow">
              {hoveredNode.node.code}
            </span>
            <span className="font-mono text-[10px] uppercase text-ice">
              {hoveredNode.node.status}
            </span>
          </div>
          <p className="truncate text-xs font-medium text-ice">{hoveredNode.node.name}</p>
          <div className="mt-1.5 grid grid-cols-2 gap-1 font-mono text-[10px] text-muted">
            <span>IP: {hoveredNode.node.synthetic_ip}</span>
            <span>Risk: {hoveredNode.node.risk_score.toFixed(1)}</span>
            <span>Zone: {hoveredNode.node.zone}</span>
            <span>
              Mon: {hoveredNode.node.monitoring_level === "elevated" ? "ELEVATED" : "STD"}
            </span>
          </div>
        </div>
      )}

      {/* Bottom Legend Bar */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-void/80 px-3 py-1.5 font-mono text-[10px] text-muted backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-glow" /> Healthy
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-glow" /> Suspicious
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-glow" /> Compromised
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-violet-glow" /> Isolated / Quarantined
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-cyan-glow" /> Recovering / Elevated
          </span>
        </div>
        <span className="flex items-center gap-1 text-muted/80">
          <Eye className="h-3 w-3 text-cyan-glow" /> Drag to orbit · Scroll to zoom · Click asset to inspect
        </span>
      </div>
    </div>
  );
});
