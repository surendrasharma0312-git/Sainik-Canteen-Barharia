import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, RotateCcw, X } from 'lucide-react';

export type ShowcaseModelId = 'scooter' | 'mixer' | 'kettle';
type FinishId = 'emerald' | 'titanium' | 'ivory';
type CameraPresetId = 'hero' | 'front' | 'top' | 'detail';

interface Canteen3DShowcaseProps {
  isOpen: boolean;
  initialModel?: ShowcaseModelId;
  onClose: () => void;
}

const FINISH_PALETTES: Record<
  FinishId,
  { label: string; primary: number; accent: number; swatch: string }
> = {
  emerald: {
    label: 'Sainik Emerald',
    primary: 0x15803d,
    accent: 0xd97706,
    swatch: '#15803d',
  },
  titanium: {
    label: 'Brushed Steel',
    primary: 0x475569,
    accent: 0x15803d,
    swatch: '#475569',
  },
  ivory: {
    label: 'Canteen Ivory',
    primary: 0xe2e8f0,
    accent: 0x15803d,
    swatch: '#cbd5e1',
  },
};

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  hero: { label: '3/4 Studio', pos: [4.2, 2.5, 4.4], target: [0, 0.95, 0] },
  front: { label: 'Front', pos: [0.1, 1.5, 5.2], target: [0, 0.9, 0] },
  top: { label: 'Overhead', pos: [0.2, 5.4, 2.2], target: [0, 0.6, 0] },
  detail: { label: 'Close-Up', pos: [2.2, 1.45, 2.3], target: [0, 1.05, 0] },
};

const MODEL_META: Record<
  ShowcaseModelId,
  { title: string; subtitle: string; spec: string }
> = {
  scooter: {
    title: 'Barharia Express Delivery Scooter',
    subtitle: 'Insulated 45-Min Dispatch Fleet Unit',
    spec: '10-Part Procedural Assembly · Local Delivery Hub',
  },
  mixer: {
    title: 'Premier 500W Mixer Grinder',
    subtitle: '3-Jar Heavy-Duty Kitchen Appliance',
    spec: '8-Part Procedural Assembly · Brushed Steel + Polycarbonate',
  },
  kettle: {
    title: 'Stainless Electric Kettle 1.5L',
    subtitle: '1500W Rapid Boil Canteen Essential',
    spec: '7-Part Procedural Assembly · Lathe Body + Tube Handle',
  },
};

// Module-scoped scratch objects (zero GC in render loop)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.55)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.22)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCrateLabelTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#15803d';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#86efac';
    ctx.lineWidth = 8;
    ctx.strokeRect(18, 18, 476, 220);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SAINIK CANTEEN', 256, 118);
    ctx.fillStyle = '#dcfce7';
    ctx.font = '600 26px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('BARHARIA · SIWAN EXPRESS', 256, 168);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createDialTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(128, 128, 122, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 6;
    ctx.stroke();

    const labels = ['P', '0', '1', '2', '3'];
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    labels.forEach((lbl, idx) => {
      const ang = -Math.PI * 0.75 + idx * (Math.PI * 0.375);
      const x = 128 + Math.cos(ang) * 86;
      const y = 128 + Math.sin(ang) * 86;
      ctx.fillText(lbl, x, y);
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createBrushedMetalRoughnessMap(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#555555';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 2) {
      const shade = 65 + Math.floor(Math.sin(y * 0.7) * 20 + (y % 5) * 4);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(0, y, 256, 1);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

interface ExplodablePart {
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  explodeOffset: THREE.Vector3;
}

function buildDeliveryScooter(
  primaryMat: THREE.MeshPhysicalMaterial,
  accentMat: THREE.MeshStandardMaterial,
  chromeMat: THREE.MeshPhysicalMaterial,
  rubberMat: THREE.MeshStandardMaterial,
  seatMat: THREE.MeshStandardMaterial,
  crateLabelMat: THREE.MeshStandardMaterial,
  emissiveHeadlightMat: THREE.MeshStandardMaterial,
  tailLightMat: THREE.MeshStandardMaterial,
): { group: THREE.Group; parts: ExplodablePart[] } {
  const group = new THREE.Group();
  const parts: ExplodablePart[] = [];
  const addPart = (obj: THREE.Object3D, offset: [number, number, number]) => {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    group.add(obj);
    parts.push({
      object: obj,
      basePos: obj.position.clone(),
      explodeOffset: new THREE.Vector3(...offset),
    });
  };

  // 1 & 2. Front & Rear Composite Wheels (Tire + Chrome Rim + Hub)
  const makeWheel = (xPos: number) => {
    const w = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.11, 16, 28), rubberMat);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 20), chromeMat);
    rim.rotation.x = Math.PI / 2;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.19, 14), accentMat);
    hub.rotation.x = Math.PI / 2;
    w.add(tire, rim, hub);
    w.position.set(xPos, 0.43, 0);
    return w;
  };
  addPart(makeWheel(1.05), [0.35, -0.05, 0]);
  addPart(makeWheel(-1.05), [-0.35, -0.05, 0]);

  // 3. Sculpted Lower Deck & Chassis
  const deckShape = new THREE.Shape();
  deckShape.moveTo(-1.15, 0);
  deckShape.lineTo(0.85, 0);
  deckShape.quadraticCurveTo(1.22, 0.04, 1.18, 0.34);
  deckShape.lineTo(0.5, 0.32);
  deckShape.lineTo(-1.1, 0.32);
  deckShape.closePath();
  const deckGeo = new THREE.ExtrudeGeometry(deckShape, {
    depth: 0.64,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 3,
  });
  deckGeo.center();
  const deck = new THREE.Mesh(deckGeo, primaryMat);
  deck.position.set(0.02, 0.56, 0);
  addPart(deck, [0, 0, 0]);

  // 4. Front Apron / Leg Shield
  const apron = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.92, 0.64), primaryMat);
  apron.position.set(0.84, 1.06, 0);
  apron.rotation.z = 0.2;
  addPart(apron, [0.4, 0.25, 0]);

  // 5. Handlebar Stem + Curved Tube Handlebar + Grips
  const handleGroup = new THREE.Group();
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.42, 16), chromeMat);
  stem.position.set(0, 0.15, 0);
  const barCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.35, -0.44),
    new THREE.Vector3(0.06, 0.37, -0.18),
    new THREE.Vector3(0.08, 0.38, 0),
    new THREE.Vector3(0.06, 0.37, 0.18),
    new THREE.Vector3(0, 0.35, 0.44),
  ]);
  const bar = new THREE.Mesh(new THREE.TubeGeometry(barCurve, 24, 0.03, 12, false), chromeMat);
  const gripL = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.18, 12), rubberMat);
  gripL.rotation.x = Math.PI / 2;
  gripL.position.set(0, 0.35, -0.4);
  const gripR = gripL.clone();
  gripR.position.z = 0.4;
  handleGroup.add(stem, bar, gripL, gripR);
  handleGroup.position.set(0.76, 1.38, 0);
  addPart(handleGroup, [0.25, 0.55, 0]);

  // 6. Round Headlamp Assembly
  const lampGroup = new THREE.Group();
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.18, 20), chromeMat);
  housing.rotation.z = Math.PI / 2;
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 20), emissiveHeadlightMat);
  lens.rotation.z = Math.PI / 2;
  lens.position.x = 0.09;
  lampGroup.add(housing, lens);
  lampGroup.position.set(0.96, 1.56, 0);
  addPart(lampGroup, [0.55, 0.45, 0]);

  // 7. Contoured Rider Seat
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.18, 0.46), seatMat);
  seat.position.set(-0.18, 1.04, 0);
  addPart(seat, [-0.08, 0.45, 0]);

  // 8. Rear Steel Cargo Rack
  const rack = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.06, 0.62), chromeMat);
  rack.position.set(-1.05, 0.96, 0);
  addPart(rack, [-0.35, 0.28, 0]);

  // 9. Insulated Sainik Canteen Delivery Crate (Branded Side Panels + Lid)
  const crateGroup = new THREE.Group();
  const crateMaterials = [
    primaryMat,
    primaryMat,
    primaryMat,
    primaryMat,
    crateLabelMat,
    crateLabelMat,
  ];
  const crateBody = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.68, 0.64), crateMaterials);
  const crateLid = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.09, 0.68), accentMat);
  crateLid.position.y = 0.37;
  const latch = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.06), chromeMat);
  latch.position.set(0, 0.32, 0.34);
  crateGroup.add(crateBody, crateLid, latch);
  crateGroup.position.set(-1.05, 1.35, 0);
  addPart(crateGroup, [-0.55, 0.72, 0]);

  // 10. Rear Taillight & Center Kickstand
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.24), tailLightMat);
  tail.position.set(-1.44, 0.84, 0);
  addPart(tail, [-0.45, 0.15, 0]);

  return { group, parts };
}

function buildMixerGrinder(
  primaryMat: THREE.MeshPhysicalMaterial,
  accentMat: THREE.MeshStandardMaterial,
  chromeMat: THREE.MeshPhysicalMaterial,
  rubberMat: THREE.MeshStandardMaterial,
  glassMat: THREE.MeshPhysicalMaterial,
  dialMat: THREE.MeshStandardMaterial,
): { group: THREE.Group; parts: ExplodablePart[] } {
  const group = new THREE.Group();
  const parts: ExplodablePart[] = [];
  const addPart = (obj: THREE.Object3D, offset: [number, number, number]) => {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    group.add(obj);
    parts.push({
      object: obj,
      basePos: obj.position.clone(),
      explodeOffset: new THREE.Vector3(...offset),
    });
  };

  // 1. 4 Anti-Slip Rubber Feet
  const feetGroup = new THREE.Group();
  const footGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.08, 16);
  [
    [-0.55, 0.04, -0.45],
    [0.55, 0.04, -0.45],
    [-0.55, 0.04, 0.45],
    [0.55, 0.04, 0.45],
  ].forEach(([x, y, z]) => {
    const f = new THREE.Mesh(footGeo, rubberMat);
    f.position.set(x, y, z);
    feetGroup.add(f);
  });
  addPart(feetGroup, [0, -0.22, 0]);

  // 2. Sculpted Motor Base (Lathe Profile)
  const basePoints = [
    new THREE.Vector2(0.01, 0.0),
    new THREE.Vector2(0.84, 0.0),
    new THREE.Vector2(0.88, 0.12),
    new THREE.Vector2(0.82, 0.72),
    new THREE.Vector2(0.68, 0.92),
    new THREE.Vector2(0.52, 0.96),
    new THREE.Vector2(0.01, 0.96),
  ];
  const baseMesh = new THREE.Mesh(new THREE.LatheGeometry(basePoints, 32), primaryMat);
  baseMesh.position.set(0, 0.08, 0);
  addPart(baseMesh, [0, 0, 0]);

  // 3. Speed Control Rotary Knob & Dial Face
  const dialGroup = new THREE.Group();
  const dialFace = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 24), dialMat);
  dialFace.rotation.x = Math.PI / 2;
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.12, 20), chromeMat);
  knob.rotation.x = Math.PI / 2;
  knob.position.z = 0.06;
  const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.1, 0.04), accentMat);
  indicator.position.set(0, 0.04, 0.12);
  dialGroup.add(dialFace, knob, indicator);
  dialGroup.position.set(0, 0.5, 0.85);
  addPart(dialGroup, [0, 0, 0.48]);

  // 4. Motor Coupler Socket Ring
  const coupler = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.16, 24), rubberMat);
  coupler.position.set(0, 1.08, 0);
  addPart(coupler, [0, 0.22, 0]);

  // 5. Brushed Stainless 1.5L Main Jar (LatheGeometry)
  const jarPoints = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.46, 0),
    new THREE.Vector2(0.54, 0.16),
    new THREE.Vector2(0.6, 0.98),
    new THREE.Vector2(0.64, 1.06),
    new THREE.Vector2(0.58, 1.06),
    new THREE.Vector2(0.54, 0.18),
    new THREE.Vector2(0.01, 0.12),
  ];
  const jar = new THREE.Mesh(new THREE.LatheGeometry(jarPoints, 36), chromeMat);
  jar.position.set(0, 1.15, 0);
  addPart(jar, [0, 0.52, 0]);

  // 6. Stainless Twin-Blade Rotor inside Jar
  const bladeGroup = new THREE.Group();
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 14), chromeMat);
  const bladeA = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.02, 0.1), chromeMat);
  bladeA.rotation.z = 0.18;
  const bladeB = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.72), chromeMat);
  bladeB.rotation.x = -0.18;
  bladeGroup.add(hub, bladeA, bladeB);
  bladeGroup.position.set(0, 1.38, 0);
  addPart(bladeGroup, [0, 0.38, 0]);

  // 7. Ergonomic Curved Jar Handle (TubeGeometry)
  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.58, 2.02, 0),
    new THREE.Vector3(0.95, 1.94, 0),
    new THREE.Vector3(0.96, 1.52, 0),
    new THREE.Vector3(0.54, 1.38, 0),
  ]);
  const handle = new THREE.Mesh(new THREE.TubeGeometry(handleCurve, 24, 0.055, 14, false), rubberMat);
  addPart(handle, [0.42, 0.52, 0]);

  // 8. Clear Polycarbonate Dome Lid + Center Measuring Cap
  const lidGroup = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.61, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.46),
    glassMat,
  );
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.61, 0.035, 12, 32), accentMat);
  rim.rotation.x = Math.PI / 2;
  const centerCap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.14, 20), primaryMat);
  centerCap.position.y = 0.56;
  lidGroup.add(dome, rim, centerCap);
  lidGroup.position.set(0, 2.21, 0);
  addPart(lidGroup, [0, 1.05, 0]);

  return { group, parts };
}

function buildElectricKettle(
  primaryMat: THREE.MeshPhysicalMaterial,
  accentMat: THREE.MeshStandardMaterial,
  chromeMat: THREE.MeshPhysicalMaterial,
  rubberMat: THREE.MeshStandardMaterial,
  glassMat: THREE.MeshPhysicalMaterial,
): { group: THREE.Group; parts: ExplodablePart[] } {
  const group = new THREE.Group();
  const parts: ExplodablePart[] = [];
  const addPart = (obj: THREE.Object3D, offset: [number, number, number]) => {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    group.add(obj);
    parts.push({
      object: obj,
      basePos: obj.position.clone(),
      explodeOffset: new THREE.Vector3(...offset),
    });
  };

  // 1. 360-Degree Power Dock Base
  const dock = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.84, 0.18, 32), rubberMat);
  dock.position.set(0, 0.09, 0);
  addPart(dock, [0, -0.2, 0]);

  // 2. Lower Accent Trim Collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.76, 0.18, 32), primaryMat);
  collar.position.set(0, 0.27, 0);
  addPart(collar, [0, 0.08, 0]);

  // 3. Brushed Stainless Kettle Vessel (LatheGeometry)
  const bodyPoints = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.72, 0),
    new THREE.Vector2(0.74, 0.35),
    new THREE.Vector2(0.65, 1.25),
    new THREE.Vector2(0.58, 1.62),
    new THREE.Vector2(0.54, 1.62),
    new THREE.Vector2(0.62, 0.12),
    new THREE.Vector2(0.01, 0.08),
  ];
  const body = new THREE.Mesh(new THREE.LatheGeometry(bodyPoints, 36), chromeMat);
  body.position.set(0, 0.36, 0);
  addPart(body, [0, 0.35, 0]);

  // 4. Precision Pouring Spout
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.19, 0.42, 16), chromeMat);
  spout.position.set(-0.66, 1.72, 0);
  spout.rotation.z = 0.72;
  addPart(spout, [-0.4, 0.48, 0]);

  // 5. Curved Thermal Handle (TubeGeometry) + Power Switch
  const handleGroup = new THREE.Group();
  const hCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.56, 1.82, 0),
    new THREE.Vector3(1.06, 1.74, 0),
    new THREE.Vector3(1.12, 1.15, 0),
    new THREE.Vector3(0.72, 0.56, 0),
  ]);
  const hTube = new THREE.Mesh(new THREE.TubeGeometry(hCurve, 26, 0.072, 16, false), rubberMat);
  const sw = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.1), accentMat);
  sw.position.set(0.95, 1.8, 0);
  handleGroup.add(hTube, sw);
  addPart(handleGroup, [0.46, 0.38, 0]);

  // 6. Water Level Gauge Window
  const gauge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.92, 0.16), glassMat);
  gauge.position.set(0, 1.16, 0.67);
  addPart(gauge, [0, 0.35, 0.35]);

  // 7. Hinged Lid with Release Button
  const lidGroup = new THREE.Group();
  const lidDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.59, 0.12, 32), primaryMat);
  const lidCap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.05, 28), chromeMat);
  lidCap.position.y = 0.08;
  const releaseBtn = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.14), accentMat);
  releaseBtn.position.set(0.35, 0.08, 0);
  lidGroup.add(lidDisk, lidCap, releaseBtn);
  lidGroup.position.set(0, 2.02, 0);
  addPart(lidGroup, [0, 0.95, 0]);

  return { group, parts };
}

export function Canteen3DShowcase({
  isOpen,
  initialModel = 'scooter',
  onClose,
}: Canteen3DShowcaseProps) {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const [selectedModel, setSelectedModel] = useState<ShowcaseModelId>(initialModel);
  const [selectedFinish, setSelectedFinish] = useState<FinishId>('emerald');
  const [explodeAmount, setExplodeAmount] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('hero');
  const [dockCollapsed, setDockCollapsed] = useState(false);

  // Refs synced to the imperative WebGL engine (zero React re-mount of canvas!)
  const stateRef = useRef({
    model: initialModel,
    finish: 'emerald' as FinishId,
    explodeTarget: 0,
    explodeCurrent: 0,
    cameraPreset: 'hero' as CameraPresetId,
    cameraAnimating: false,
  });
  const triggerRebuildRef = useRef<(() => void) | null>(null);
  const triggerRenderRef = useRef<(() => void) | null>(null);
  const triggerCameraRef = useRef<((preset: CameraPresetId) => void) | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setSelectedModel(initialModel);
    stateRef.current.model = initialModel;
    triggerRebuildRef.current?.();
  }, [initialModel]);

  useEffect(() => {
    if (!isOpen || !canvasMountRef.current) return;
    const container = canvasMountRef.current;
    container.innerHTML = '';

    // Software WebGL detection from GPU renderer string (never user-agent)
    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    const bgHex = 0xeff5f1;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 10, 26);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    camera.position.set(...CAMERA_PRESETS.hero.pos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // Studio RoomEnvironment reflection map on every device
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    // Balanced warm/cool studio lighting (1 shadow caster with tight frustum)
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x94a3b8, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.85);
    keyLight.position.set(4.5, 7.2, 4.8);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 18;
    keyLight.shadow.camera.left = -3.5;
    keyLight.shadow.camera.right = 3.5;
    keyLight.shadow.camera.top = 3.5;
    keyLight.shadow.camera.bottom = -3.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xd1fae5, 0.75);
    rimLight.position.set(-4.2, 3.6, -4.5);
    scene.add(rimLight);

    // Studio floor + soft radial contact shadow plane (offset >= 0.02 to prevent Z-fighting)
    const floorGeo = new THREE.CircleGeometry(14, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xe6efe9,
      roughness: 0.88,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    scene.add(floor);

    const contactTex = createContactShadowTexture();
    const contactPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 3.8),
      new THREE.MeshBasicMaterial({
        map: contactTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.55,
      }),
    );
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = 0.005;
    scene.add(contactPlane);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.0;
    controls.maxDistance = 10.5;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.target.set(...CAMERA_PRESETS.hero.target);

    // Cancel scripted camera transition when user interacts manually
    controls.addEventListener('start', () => {
      stateRef.current.cameraAnimating = false;
    });

    // Shared procedural PBR textures & materials
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const brushedRoughMap = createBrushedMetalRoughnessMap();
    const crateLabelTex = createCrateLabelTexture(maxAniso);
    const dialTex = createDialTexture(maxAniso);

    const primaryMat = new THREE.MeshPhysicalMaterial({
      color: FINISH_PALETTES[stateRef.current.finish].primary,
      roughness: 0.34,
      metalness: 0.18,
      clearcoat: 0.75,
      clearcoatRoughness: 0.18,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: FINISH_PALETTES[stateRef.current.finish].accent,
      roughness: 0.42,
      metalness: 0.25,
    });
    const chromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      metalness: 0.92,
      roughness: 0.22,
      roughnessMap: brushedRoughMap,
      clearcoat: 0.3,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.88,
      metalness: 0.04,
    });
    const seatMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.78,
      metalness: 0.05,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.08,
      metalness: 0.02,
      transmission: isSoftwareGl ? 0 : 0.9,
      transparent: true,
      opacity: isSoftwareGl ? 0.38 : 1.0,
      ior: 1.5,
      thickness: 0.3,
      depthWrite: false,
    });
    const crateLabelMat = new THREE.MeshStandardMaterial({
      map: crateLabelTex,
      roughness: 0.45,
      metalness: 0.08,
    });
    const dialMat = new THREE.MeshStandardMaterial({
      map: dialTex,
      roughness: 0.35,
      metalness: 0.2,
    });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xfde68a,
      emissiveIntensity: 0.85,
      roughness: 0.15,
    });
    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0xef4444,
      emissiveIntensity: 0.7,
      roughness: 0.25,
    });

    const subjectRoot = new THREE.Group();
    scene.add(subjectRoot);
    let activeParts: ExplodablePart[] = [];

    const clearSubject = () => {
      subjectRoot.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          (child as THREE.Mesh).geometry.dispose();
        }
      });
      subjectRoot.clear();
      activeParts = [];
    };

    const buildCurrentModel = () => {
      clearSubject();
      const palette = FINISH_PALETTES[stateRef.current.finish];
      primaryMat.color.setHex(palette.primary);
      accentMat.color.setHex(palette.accent);

      const built =
        stateRef.current.model === 'mixer'
          ? buildMixerGrinder(primaryMat, accentMat, chromeMat, rubberMat, glassMat, dialMat)
          : stateRef.current.model === 'kettle'
            ? buildElectricKettle(primaryMat, accentMat, chromeMat, rubberMat, glassMat)
            : buildDeliveryScooter(
                primaryMat,
                accentMat,
                chromeMat,
                rubberMat,
                seatMat,
                crateLabelMat,
                headlightMat,
                tailLightMat,
              );

      subjectRoot.add(built.group);
      activeParts = built.parts;
      // Apply current explode factor immediately
      const factor = stateRef.current.explodeCurrent;
      for (const p of activeParts) {
        p.object.position.copy(p.basePos).addScaledVector(p.explodeOffset, factor);
      }
    };

    buildCurrentModel();
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Coalesced on-demand rendering + software WebGL pacing (afterDraw)
    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        let needsMoreFrames = false;

        // Smooth exponential damping for exploded-view separation
        const explodeDiff = Math.abs(
          stateRef.current.explodeTarget - stateRef.current.explodeCurrent,
        );
        if (explodeDiff > 0.002) {
          const alpha = 1 - Math.exp(-10 * dt);
          stateRef.current.explodeCurrent +=
            (stateRef.current.explodeTarget - stateRef.current.explodeCurrent) * alpha;
          for (const p of activeParts) {
            p.object.position
              .copy(p.basePos)
              .addScaledVector(p.explodeOffset, stateRef.current.explodeCurrent);
          }
          needsMoreFrames = true;
        } else if (explodeDiff > 0) {
          stateRef.current.explodeCurrent = stateRef.current.explodeTarget;
          for (const p of activeParts) {
            p.object.position
              .copy(p.basePos)
              .addScaledVector(p.explodeOffset, stateRef.current.explodeCurrent);
          }
        }

        // Smooth exponential damping for camera preset transitions
        if (stateRef.current.cameraAnimating) {
          const preset = CAMERA_PRESETS[stateRef.current.cameraPreset];
          _targetPos.set(...preset.pos);
          _targetLook.set(...preset.target);
          const camAlpha = 1 - Math.exp(-7 * dt);
          camera.position.lerp(_targetPos, camAlpha);
          controls.target.lerp(_targetLook, camAlpha);
          if (
            camera.position.distanceTo(_targetPos) < 0.02 &&
            controls.target.distanceTo(_targetLook) < 0.02
          ) {
            camera.position.copy(_targetPos);
            controls.target.copy(_targetLook);
            stateRef.current.cameraAnimating = false;
          } else {
            needsMoreFrames = true;
          }
        }

        const dampingActive = controls.update();
        if (dampingActive && !isSoftwareGl) {
          needsMoreFrames = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMoreFrames) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', requestRender);

    triggerRebuildRef.current = () => {
      buildCurrentModel();
      requestRender();
    };
    triggerRenderRef.current = requestRender;
    triggerCameraRef.current = (preset: CameraPresetId) => {
      stateRef.current.cameraPreset = preset;
      stateRef.current.cameraAnimating = true;
      requestRender();
    };

    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'h' || e.key === 'H') setDockCollapsed((c) => !c);
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKey);

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKey);
      controls.dispose();
      clearSubject();
      floorGeo.dispose();
      floorMat.dispose();
      contactPlane.geometry.dispose();
      (contactPlane.material as THREE.Material).dispose();
      contactTex.dispose();
      brushedRoughMap.dispose();
      crateLabelTex.dispose();
      dialTex.dispose();
      primaryMat.dispose();
      accentMat.dispose();
      chromeMat.dispose();
      rubberMat.dispose();
      seatMat.dispose();
      glassMat.dispose();
      crateLabelMat.dispose();
      dialMat.dispose();
      headlightMat.dispose();
      tailLightMat.dispose();
      envRT.dispose();
      renderer.dispose();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const meta = MODEL_META[selectedModel];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#eff5f1] w-screen h-screen overflow-hidden select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Sainik Canteen 3D Product Showcase"
    >
      {/* Isolated WebGL Canvas Container (100% unobstructed center viewport) */}
      <div ref={canvasMountRef} className="w-full h-full" />

      {/* Minimal Top-Left Title Badge + Close Button (solid/rgba surface, NO backdrop-filter over WebGL) */}
      <div className="fixed top-4 left-4 right-4 flex items-start justify-between pointer-events-none">
        <div className="pointer-events-auto rounded-xl bg-white/95 border border-slate-200 px-4 py-2.5 shadow-sm max-w-xs sm:max-w-md">
          <p className="text-[11px] font-semibold text-emerald-800">{meta.spec}</p>
          <h2 className="text-sm sm:text-base font-bold text-slate-900 mt-0.5">
            {meta.title}
          </h2>
          <p className="text-xs text-slate-600">{meta.subtitle}</p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="pointer-events-auto min-h-[44px] min-w-[44px] rounded-xl bg-white/95 border border-slate-200 text-slate-800 hover:bg-slate-100 flex items-center justify-center shadow-sm transition-colors"
          aria-label="Close 3D showcase"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Unified Collapsible Bottom Control Dock (Zero viewport occlusion, <=15% height, solid rgba surface) */}
      <div
        className="fixed bottom-4 left-1/2 -translate-x-1/2 w-[94vw] max-w-[920px] flex flex-col items-center pointer-events-none"
      >
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="pointer-events-auto mb-1.5 px-3.5 py-1.5 rounded-lg bg-white/95 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-slate-900 inline-flex items-center gap-1.5 shadow-xs"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Show Controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide Controls</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full rounded-2xl bg-white/95 border border-slate-200 shadow-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            {/* Model Selector */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {(
                [
                  { id: 'scooter', label: 'Delivery Scooter' },
                  { id: 'mixer', label: 'Mixer Grinder' },
                  { id: 'kettle', label: 'Electric Kettle' },
                ] as Array<{ id: ShowcaseModelId; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedModel(m.id);
                    stateRef.current.model = m.id;
                    triggerRebuildRef.current?.();
                  }}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    selectedModel === m.id
                      ? 'bg-emerald-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Exploded View Slider */}
            <div className="flex items-center gap-2 min-w-[150px]">
              <label
                htmlFor="explode-slider"
                className="text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                Explode
              </label>
              <input
                id="explode-slider"
                type="range"
                min={0}
                max={100}
                value={explodeAmount}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setExplodeAmount(v);
                  stateRef.current.explodeTarget = v / 100;
                  triggerRenderRef.current?.();
                }}
                className="w-24 accent-emerald-700"
              />
              <span className="text-[11px] font-mono text-slate-500 tabular-nums w-8">
                {explodeAmount}%
              </span>
            </div>

            {/* Finish Swatches */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Finish</span>
              <div className="flex items-center gap-1.5">
                {(Object.keys(FINISH_PALETTES) as FinishId[]).map((fid) => {
                  const pal = FINISH_PALETTES[fid];
                  return (
                    <button
                      key={fid}
                      type="button"
                      onClick={() => {
                        setSelectedFinish(fid);
                        stateRef.current.finish = fid;
                        triggerRebuildRef.current?.();
                      }}
                      title={pal.label}
                      aria-label={`Finish: ${pal.label}`}
                      className={`w-7 h-7 rounded-full border-2 transition-transform ${
                        selectedFinish === fid
                          ? 'border-slate-900 scale-110'
                          : 'border-slate-300'
                      }`}
                      style={{ backgroundColor: pal.swatch }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Camera Presets */}
            <div className="flex items-center gap-1">
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => {
                    setCameraPreset(pid);
                    triggerCameraRef.current?.(pid);
                  }}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                    cameraPreset === pid
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {CAMERA_PRESETS[pid].label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setExplodeAmount(0);
                  stateRef.current.explodeTarget = 0;
                  setCameraPreset('hero');
                  triggerCameraRef.current?.('hero');
                }}
                className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 flex items-center justify-center"
                aria-label="Reset 3D view"
                title="Reset View"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
