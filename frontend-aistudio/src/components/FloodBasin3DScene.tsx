import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Eye, Pause, Play, RotateCcw } from 'lucide-react';
import type { BusVehicle, HydrologyStation, ScenarioType } from '../types/telemetry.ts';
import { computeFloodIntensity, getBusRegion, isBusMoving } from '../utils/telemetry.ts';
import {
  createAsphaltTextures,
  createBridgeStreetLamp,
  createContactShadowTexture,
  createGaugeScaleTexture,
  createHydrologyTower,
  createPenangShophouse,
  createRapidPenangBus,
  type Bus3DHandle,
  type DisposableAssetBag,
  type Tower3DHandle,
} from '../three/builders.ts';

interface FloodBasin3DSceneProps {
  buses: BusVehicle[];
  stations: HydrologyStation[];
  impactedBusIds: string[];
  activeScenario: ScenarioType;
  detourActive: boolean;
}

type CameraPresetKey = 'overview' | 'gauge' | 'detour';

const CAMERA_PRESETS: Record<
  CameraPresetKey,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  overview: { label: 'Overview', pos: [18.5, 13.8, 20.5], target: [0.5, 1.9, -0.5] },
  gauge: { label: 'JPS Gauge', pos: [-7.2, 5.2, 5.4], target: [-2.4, 2.8, -3.9] },
  detour: { label: 'Viaduct', pos: [-16.0, 12.2, 16.5], target: [-1.0, 3.0, -0.5] },
};

// Reusable pre-allocated math objects (zero GC in render loop)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _curvePos = new THREE.Vector3();
const _curveTan = new THREE.Vector3();
const _lookAtPt = new THREE.Vector3();
const _dummyObj = new THREE.Object3D();
const _tempColor = new THREE.Color();
const _targetBgColor = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) {
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Computes road surface elevation along Jalan P. Ramlee (Z-axis) with a smooth
 * elevated bridge crown over the Sungai Pinang channel so rising floodwater laps
 * cleanly against the bridge piers instead of clipping through the deck or buses.
 */
function roadDeckSurfaceY(z: number): number {
  const absZ = Math.abs(z);
  const flatY = 1.32;
  const crownY = 1.88;
  if (absZ <= 4.1) {
    return crownY;
  }
  if (absZ >= 9.6) {
    return flatY;
  }
  const t = (absZ - 4.1) / (9.6 - 4.1);
  // Smoothstep ramp from bridge crown down to embankment approach
  const smooth = t * t * (3 - 2 * t);
  return crownY + (flatY - crownY) * smooth;
}

function roadDeckPitch(z: number, dir: 1 | -1): number {
  const eps = 0.25;
  const yAhead = roadDeckSurfaceY(z + dir * eps);
  const yBehind = roadDeckSurfaceY(z - dir * eps);
  return -Math.atan2(yAhead - yBehind, eps * 2);
}

/**
 * Picks 4 representative Penang Island / impacted buses from the live fleet
 * so the 3D basin shows realistic corridor activity instead of arbitrary stationary entries.
 */
function pickRepresentativeCorridorBuses(
  buses: BusVehicle[],
  impactedSet: Set<string>,
): BusVehicle[] {
  if (buses.length === 0) {
    return [];
  }
  const scored = buses.map((bus) => {
    let score = 0;
    if (impactedSet.has(bus.vehicle_id) || bus.is_impacted) score += 100;
    if (getBusRegion(bus) === 'island') score += 40;
    if (isBusMoving(bus)) score += 25;
    if (/^(301|302|401E|101|201|202|204)$/i.test(bus.route)) score += 15;
    return { bus, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4).map((s) => s.bus);
}

export function FloodBasin3DScene({
  buses,
  stations,
  impactedBusIds,
  activeScenario,
  detourActive,
}: FloodBasin3DSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPresetKey>('overview');
  const [showDetourArc, setShowDetourArc] = useState(true);
  const [motionPaused, setMotionPaused] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  const primaryStation =
    stations.find((s) => s.station_key === 'SG_PINANG') ?? stations[0];
  const waterLevelM = primaryStation?.water_level_m ?? 1.18;
  const dangerThresholdM = primaryStation?.danger_threshold_m ?? 2.6;
  const rainfallMmHr = primaryStation?.rainfall_mm_hr ?? 2;
  const intensity = computeFloodIntensity(waterLevelM, dangerThresholdM);

  const liveStateRef = useRef({
    buses,
    impactedBusIds,
    waterLevelM,
    dangerThresholdM,
    rainfallMmHr,
    intensityColor: intensity.color,
    stationStatus: primaryStation?.status ?? 'NORMAL',
    detourActive,
    showDetourArc,
    activeScenario,
    motionPaused,
  });
  liveStateRef.current = {
    buses,
    impactedBusIds,
    waterLevelM,
    dangerThresholdM,
    rainfallMmHr,
    intensityColor: intensity.color,
    stationStatus: primaryStation?.status ?? 'NORMAL',
    detourActive,
    showDetourArc,
    activeScenario,
    motionPaused,
  };

  const presetGoalRef = useRef<{
    active: boolean;
    pos: [number, number, number];
    target: [number, number, number];
  }>({
    active: false,
    pos: CAMERA_PRESETS.overview.pos,
    target: CAMERA_PRESETS.overview.target,
  });

  const handleSelectPreset = (key: CameraPresetKey) => {
    setActivePreset(key);
    presetGoalRef.current = {
      active: true,
      pos: CAMERA_PRESETS[key].pos,
      target: CAMERA_PRESETS[key].target,
    };
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) {
      return;
    }

    const isSoftwareGl = detectSoftwareGl();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    const horizonColor = new THREE.Color(0x0b1222);
    scene.background = horizonColor;
    const fog = new THREE.FogExp2(0x0b1222, 0.0135);
    scene.fog = fog;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.2, 220);
    camera.position.set(...CAMERA_PRESETS.overview.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.overview.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.minDistance = 7;
    controls.maxDistance = 54;
    controls.addEventListener('start', () => {
      presetGoalRef.current.active = false;
    });
    controls.update();

    // Studio warm/cool 3-point lighting rig (1 shadow-casting key light)
    const keyLight = new THREE.DirectionalLight(0xffe6c4, 2.3);
    keyLight.position.set(18, 28, 16);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -26;
    keyLight.shadow.camera.right = 26;
    keyLight.shadow.camera.top = 26;
    keyLight.shadow.camera.bottom = -26;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 72;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const hemiFill = new THREE.HemisphereLight(0x7aa8e8, 0x162033, 0.88);
    scene.add(hemiFill);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-20, 14, -18);
    scene.add(rimLight);

    const bag: DisposableAssetBag = { geometries: [], materials: [], textures: [] };
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const shadowTex = createContactShadowTexture();
    const asphalt = createAsphaltTextures(maxAniso);
    const gaugeTex = createGaugeScaleTexture(maxAniso);
    bag.textures.push(shadowTex, asphalt.map, asphalt.bumpMap, gaugeTex);

    // 1. Extended outdoor terrain plain fading naturally into horizon fog
    const terrainGeo = new THREE.PlaneGeometry(180, 180);
    terrainGeo.rotateX(-Math.PI / 2);
    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0x0f1828,
      roughness: 0.92,
      metalness: 0.04,
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.position.y = -0.35;
    terrain.receiveShadow = true;
    scene.add(terrain);
    bag.geometries.push(terrainGeo);
    bag.materials.push(terrainMat);

    // 2. Stepped concrete river channel embankments framing Sungai Pinang (z = -4.2 to +4.2)
    const bankGeo = new THREE.BoxGeometry(46, 1.56, 16);
    const bankMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.86,
      metalness: 0.08,
    });
    const northBank = new THREE.Mesh(bankGeo, bankMat);
    northBank.position.set(0, 0.42, -12.2);
    northBank.receiveShadow = true;
    scene.add(northBank);

    const southBank = new THREE.Mesh(bankGeo, bankMat);
    southBank.position.set(0, 0.42, 12.2);
    southBank.receiveShadow = true;
    scene.add(southBank);

    // Riverwall coping ledges stopping cleanly at the Jalan P. Ramlee bridge abutments
    const westCopingGeo = new THREE.BoxGeometry(22.8, 0.24, 0.65);
    const eastCopingGeo = new THREE.BoxGeometry(16.6, 0.24, 0.65);
    const copingMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.72,
      metalness: 0.16,
    });
    for (const cz of [-4.25, 4.25]) {
      const westCoping = new THREE.Mesh(westCopingGeo, copingMat);
      westCoping.position.set(-11.6, 1.24, cz);
      westCoping.receiveShadow = true;
      westCoping.castShadow = true;
      scene.add(westCoping);

      const eastCoping = new THREE.Mesh(eastCopingGeo, copingMat);
      eastCoping.position.set(14.7, 1.24, cz);
      eastCoping.receiveShadow = true;
      eastCoping.castShadow = true;
      scene.add(eastCoping);
    }
    bag.geometries.push(bankGeo, westCopingGeo, eastCopingGeo);
    bag.materials.push(bankMat, copingMat);

    // 3. Elevated Jalan P. Ramlee arched bridge deck (segmented plane following roadDeckSurfaceY)
    const roadSegsZ = 48;
    const roadGeo = new THREE.PlaneGeometry(6.4, 34, 4, roadSegsZ);
    roadGeo.rotateX(-Math.PI / 2);
    const roadPos = roadGeo.attributes.position;
    for (let i = 0; i < roadPos.count; i += 1) {
      const z = roadPos.getZ(i);
      roadPos.setY(i, roadDeckSurfaceY(z));
    }
    roadGeo.computeVertexNormals();

    const roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: asphalt.map,
      bumpMap: asphalt.bumpMap,
      bumpScale: 0.04,
      roughness: 0.62,
      metalness: 0.12,
    });
    const roadDeck = new THREE.Mesh(roadGeo, roadMat);
    roadDeck.position.set(3.2, 0.01, 0);
    roadDeck.receiveShadow = true;
    scene.add(roadDeck);

    // Bridge structural deck underside girder & 4 cylindrical concrete riverbed piers
    const girderGeo = new THREE.BoxGeometry(6.5, 0.34, 11.2);
    const girderMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.78,
      metalness: 0.18,
    });
    const bridgeGirder = new THREE.Mesh(girderGeo, girderMat);
    bridgeGirder.position.set(3.2, 1.69, 0);
    bridgeGirder.castShadow = true;
    bridgeGirder.receiveShadow = true;
    scene.add(bridgeGirder);

    const pierGeo = new THREE.CylinderGeometry(0.42, 0.52, 2.2, 12);
    for (const px of [0.85, 5.55]) {
      for (const pz of [-2.4, 2.4]) {
        const pier = new THREE.Mesh(pierGeo, girderMat);
        pier.position.set(px, 0.62, pz);
        pier.castShadow = true;
        pier.receiveShadow = true;
        scene.add(pier);
      }
    }

    // Bridge concrete guard rails sitting cleanly on the elevated bridge crown
    const railGeo = new THREE.BoxGeometry(0.26, 0.54, 9.2);
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.68,
      metalness: 0.24,
    });
    for (const rx of [0.12, 6.28]) {
      const rail = new THREE.Mesh(railGeo, railMat);
      rail.position.set(rx, 2.16, 0);
      rail.castShadow = true;
      scene.add(rail);
    }

    // 4 composite bridge streetlamps flanking Jalan P. Ramlee bridge
    const lampSpecs: Array<[number, number, 1 | -1]> = [
      [0.05, -4.0, 1],
      [0.05, 4.0, 1],
      [6.35, -4.0, -1],
      [6.35, 4.0, -1],
    ];
    for (const [lx, lz, dir] of lampSpecs) {
      const lamp = createBridgeStreetLamp(dir, bag);
      lamp.position.set(lx, roadDeckSurfaceY(lz), lz);
      scene.add(lamp);
    }
    bag.geometries.push(roadGeo, girderGeo, pierGeo, railGeo);
    bag.materials.push(roadMat, girderMat, railMat);

    // 4. Procedural Sungai Pinang river surface with multi-wave PBR shader + animated foam crests
    const waterUniforms = {
      uTime: { value: 0 },
      uWaveAmp: { value: 0.06 },
      uFlowSpeed: { value: 1.6 },
      uFoamStrength: { value: 0.25 },
    };
    const waterGeo = new THREE.PlaneGeometry(46, 8.2, 56, 18);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0d9488,
      roughness: 0.16,
      metalness: 0.42,
      transparent: true,
      opacity: 0.9,
    });
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = waterUniforms.uTime;
      shader.uniforms.uWaveAmp = waterUniforms.uWaveAmp;
      shader.uniforms.uFlowSpeed = waterUniforms.uFlowSpeed;
      shader.uniforms.uFoamStrength = waterUniforms.uFoamStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform float uWaveAmp;
           uniform float uFlowSpeed;
           varying float vWaveHeight;
           varying vec2 vRiverPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float flowPhase = transformed.x * 0.52 - uTime * uFlowSpeed;
           float w1 = sin(flowPhase) * uWaveAmp;
           float w2 = cos(transformed.z * 0.85 + transformed.x * 0.22 - uTime * (uFlowSpeed * 0.78)) * (uWaveAmp * 0.65);
           float w3 = sin(transformed.x * 1.35 - transformed.z * 1.1 - uTime * (uFlowSpeed * 1.35)) * (uWaveAmp * 0.3);
           float totalWave = w1 + w2 + w3;
           transformed.y += totalWave;
           vWaveHeight = totalWave / max(uWaveAmp, 0.01);
           vRiverPos = vec2(transformed.x, transformed.z);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform float uFlowSpeed;
           uniform float uFoamStrength;
           varying float vWaveHeight;
           varying vec2 vRiverPos;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float bankFoam = smoothstep(3.15, 4.05, abs(vRiverPos.y));
           float streak = sin(vRiverPos.x * 1.4 - uTime * (uFlowSpeed * 1.6) + sin(vRiverPos.y * 2.1)) * 0.5 + 0.5;
           float crestFoam = smoothstep(0.48, 1.18, vWaveHeight) * streak * uFoamStrength;
           float foamMask = clamp(crestFoam + bankFoam * (0.28 + uFoamStrength * 0.35), 0.0, 0.75);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.96, 0.98), foamMask);`,
        );
    };
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.set(0, 0.35, 0);
    waterMesh.receiveShadow = true;
    scene.add(waterMesh);
    bag.geometries.push(waterGeo);
    bag.materials.push(waterMat);

    // 4b. Animated downstream water current foam streaks (28 InstancedMesh ribbons)
    const streakCount = 28;
    const streakGeo = new THREE.PlaneGeometry(2.1, 0.14);
    streakGeo.rotateX(-Math.PI / 2);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const streakInst = new THREE.InstancedMesh(streakGeo, streakMat, streakCount);
    streakInst.frustumCulled = false;
    const streakSeeds = Array.from({ length: streakCount }, (_, i) => ({
      x: -20 + ((i * 3.17) % 40),
      z: -3.2 + ((i * 1.31) % 6.4),
      speedMult: 0.8 + ((i * 17) % 45) / 100,
      scaleX: 0.7 + ((i * 23) % 80) / 100,
    }));
    scene.add(streakInst);
    bag.geometries.push(streakGeo);
    bag.materials.push(streakMat);

    // 5. Composite JPS Infobanjir Hydrology Tower landmark on north riverbank pier
    const tower: Tower3DHandle = createHydrologyTower(gaugeTex, bag);
    tower.group.position.set(-2.4, 0.15, -4.1);
    scene.add(tower.group);

    // 6. George Town Penang Heritage Shophouses framed cleanly along embankments
    //    (kept clear of foreground camera sightlines so the bridge & buses are 100% unobstructed)
    const shophouseSpecs: Array<[number, number, number, number]> = [
      [-11.2, 1.2, -10.4, 0x334155],
      [-6.4, 1.2, -10.4, 0x3b4d63],
      [10.2, 1.2, -10.4, 0x2d3f54],
      [14.9, 1.2, -10.4, 0x38495e],
      [-11.4, 1.2, 10.6, 0x364152],
    ];
    for (const [sx, sy, sz, hex] of shophouseSpecs) {
      const house = createPenangShophouse(hex, bag);
      house.position.set(sx, sy, sz);
      house.rotation.y = sz > 0 ? Math.PI : 0;
      scene.add(house);
    }

    // 7. InstancedMesh riverside rain trees with smooth canopies and tropical wind sway
    const treeCount = 20;
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 1.6, 7);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x451a03,
      roughness: 0.9,
      metalness: 0.02,
    });
    const canopyGeo = new THREE.IcosahedronGeometry(1.06, 2);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.04,
    });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
    trunkInst.castShadow = !isSoftwareGl;
    canopyInst.castShadow = !isSoftwareGl;
    canopyInst.frustumCulled = false;

    const treePalette = [0x14532d, 0x166534, 0x15803d, 0x0f766e];
    const treeSpecs: Array<{ x: number; z: number; scale: number; phase: number }> = [];
    for (let i = 0; i < treeCount; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const idx = Math.floor(i / 2);
      // Keep road corridor (x: -1.4..7.8) and foreground-right camera sightline clear
      let x = -16.8 + idx * 3.2;
      if (x > -1.8 && x < 8.4) {
        x += 10.6;
      }
      const z = side * (6.4 + (i % 3) * 1.2);
      const scale = 0.82 + ((i * 19) % 26) / 100;
      treeSpecs.push({ x, z, scale, phase: i * 0.73 });

      _dummyObj.position.set(x, 1.2 + 0.8 * scale, z);
      _dummyObj.scale.set(scale, scale, scale);
      _dummyObj.rotation.set(0, i * 0.7, 0);
      _dummyObj.updateMatrix();
      trunkInst.setMatrixAt(i, _dummyObj.matrix);

      _dummyObj.position.set(x, 1.2 + 2.1 * scale, z);
      _dummyObj.scale.set(scale * 1.15, scale * 0.88, scale * 1.15);
      _dummyObj.updateMatrix();
      canopyInst.setMatrixAt(i, _dummyObj.matrix);

      _tempColor.setHex(treePalette[i % treePalette.length]);
      canopyInst.setColorAt(i, _tempColor);
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    if (canopyInst.instanceColor) {
      canopyInst.instanceColor.needsUpdate = true;
    }
    trunkInst.computeBoundingSphere();
    canopyInst.computeBoundingSphere();
    scene.add(trunkInst, canopyInst);
    bag.geometries.push(trunkGeo, canopyGeo);
    bag.materials.push(trunkMat, canopyMat);

    // 8. Engineered Elevated OSRM Safe Detour Bypass Viaduct (wide flat roadway deck + emerald LED rails + piers)
    const detourCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.85, 1.36, 14.4),
      new THREE.Vector3(-4.4, 2.75, 8.6),
      new THREE.Vector3(-8.4, 3.35, 0),
      new THREE.Vector3(-4.4, 2.75, -8.6),
      new THREE.Vector3(1.85, 1.36, -14.4),
    ]);

    const viaductGroup = new THREE.Group();
    viaductGroup.visible = false;

    // Build wide curved roadway ribbon (width 2.35m) with horizontal cross-sections so bus tires sit flush
    const ribbonSegs = 56;
    const halfWidth = 1.18;
    const deckPositions: number[] = [];
    const deckIndices: number[] = [];
    const leftRailPts: THREE.Vector3[] = [];
    const rightRailPts: THREE.Vector3[] = [];
    const upVec = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i <= ribbonSegs; i += 1) {
      const u = i / ribbonSegs;
      const pt = detourCurve.getPointAt(u);
      const tan = detourCurve.getTangentAt(u).normalize();
      const side = new THREE.Vector3().crossVectors(tan, upVec).normalize();

      const leftPt = pt.clone().addScaledVector(side, -halfWidth);
      const rightPt = pt.clone().addScaledVector(side, halfWidth);

      deckPositions.push(leftPt.x, leftPt.y, leftPt.z);
      deckPositions.push(rightPt.x, rightPt.y, rightPt.z);

      leftRailPts.push(leftPt.clone().add(new THREE.Vector3(0, 0.24, 0)));
      rightRailPts.push(rightPt.clone().add(new THREE.Vector3(0, 0.24, 0)));

      if (i < ribbonSegs) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        deckIndices.push(a, b, c, b, d, c);
      }
    }

    const viaductDeckGeo = new THREE.BufferGeometry();
    viaductDeckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPositions, 3));
    viaductDeckGeo.setIndex(deckIndices);
    viaductDeckGeo.computeVertexNormals();
    const viaductDeckMat = new THREE.MeshStandardMaterial({
      color: 0x064e3b,
      emissive: 0x065f46,
      emissiveIntensity: 0.35,
      roughness: 0.48,
      metalness: 0.25,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    });
    const viaductDeck = new THREE.Mesh(viaductDeckGeo, viaductDeckMat);
    viaductDeck.receiveShadow = true;
    viaductGroup.add(viaductDeck);

    // Glowing emerald left & right viaduct safety rails
    const leftRailGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(leftRailPts), 52, 0.08, 8, false);
    const rightRailGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rightRailPts), 52, 0.08, 8, false);
    const detourMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.35,
    });
    viaductGroup.add(new THREE.Mesh(leftRailGeo, detourMat), new THREE.Mesh(rightRailGeo, detourMat));

    // Concrete viaduct support columns grounded cleanly to the basin floor
    const vPierGeo = new THREE.CylinderGeometry(0.28, 0.36, 1, 10);
    const vPierMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.8,
      metalness: 0.15,
    });
    for (const u of [0.25, 0.5, 0.75]) {
      const pt = detourCurve.getPointAt(u);
      const colHeight = pt.y + 0.3;
      const col = new THREE.Mesh(vPierGeo, vPierMat);
      col.scale.set(1, colHeight, 1);
      col.position.set(pt.x, -0.3 + colHeight / 2, pt.z);
      viaductGroup.add(col);
    }
    scene.add(viaductGroup);

    const orbCount = 12;
    const orbGeo = new THREE.SphereGeometry(0.18, 10, 8);
    const orbMat = new THREE.MeshBasicMaterial({
      color: 0x86efac,
      transparent: true,
      opacity: 0.95,
    });
    const detourOrbs = new THREE.InstancedMesh(orbGeo, orbMat, orbCount);
    detourOrbs.visible = false;
    detourOrbs.frustumCulled = false;
    scene.add(detourOrbs);
    bag.geometries.push(viaductDeckGeo, leftRailGeo, rightRailGeo, vPierGeo, orbGeo);
    bag.materials.push(viaductDeckMat, detourMat, vPierMat, orbMat);

    // 9. InstancedMesh Tropical Monsoon Rain System (220 slanted rain streaks)
    const rainCount = 220;
    const rainGeo = new THREE.BoxGeometry(0.035, 1.15, 0.035);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const rainInst = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
    rainInst.visible = false;
    rainInst.frustumCulled = false;
    const rainDrops = Array.from({ length: rainCount }, (_, i) => ({
      x: -22 + ((i * 7.31) % 44),
      y: 1 + ((i * 3.87) % 19),
      z: -18 + ((i * 5.43) % 36),
      speed: 17 + ((i * 13) % 10),
    }));
    scene.add(rainInst);
    bag.geometries.push(rainGeo);
    bag.materials.push(rainMat);

    // 10. Composite Rapid Penang Buses on Jalan P. Ramlee corridor (collision-free spacing!)
    const busColors = [0xf8fafc, 0xe2e8f0, 0xf1f5f9, 0xdbeafe];
    interface BusLaneRuntime {
      x: number;
      dir: 1 | -1;
      z: number;
      speed: number;
      detourU: number;
      bobPhase: number;
    }
    const busRuntimes: BusLaneRuntime[] = [
      { x: 1.85, dir: -1, z: 9.5, speed: 2.0, detourU: 0.08, bobPhase: 0.0 },
      { x: 4.55, dir: 1, z: -9.5, speed: 2.1, detourU: 0.35, bobPhase: 1.4 },
      { x: 1.85, dir: -1, z: -4.2, speed: 1.8, detourU: 0.62, bobPhase: 2.8 },
      { x: 4.55, dir: 1, z: 4.2, speed: 1.9, detourU: 0.85, bobPhase: 4.1 },
    ];
    const busHandles: Bus3DHandle[] = busRuntimes.map((rt, idx) => {
      const handle = createRapidPenangBus(busColors[idx % busColors.length], shadowTex, bag);
      handle.group.position.set(rt.x, roadDeckSurfaceY(rt.z), rt.z);
      handle.group.rotation.y = rt.dir > 0 ? 0 : Math.PI;
      scene.add(handle.group);
      return handle;
    });

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let simTime = 0;
    let currentRainOpacity = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) {
        return;
      }
      const now = performance.now();
      const rawDt = Math.min(0.08, (now - lastTime) / 1000);
      lastTime = now;

      const state = liveStateRef.current;
      const dt = state.motionPaused ? 0 : rawDt;
      simTime += dt;

      // 1. Live water level, wave dynamics, and storm mood atmosphere
      const ratio = state.waterLevelM / Math.max(0.5, state.dangerThresholdM);
      // Cap at y = 1.44 so rising floodwater laps dramatically up against bridge girders (y=1.69)
      // and piers without ever clipping through the road deck or bus wheels!
      const targetWaterY = THREE.MathUtils.clamp(0.18 + ratio * 1.12, 0.22, 1.44);
      waterMesh.position.y = THREE.MathUtils.damp(waterMesh.position.y, targetWaterY, 3.0, rawDt);

      const flowSpeed = 1.55 + Math.min(1.4, ratio) * 2.1;
      waterUniforms.uTime.value = simTime;
      waterUniforms.uFlowSpeed.value = THREE.MathUtils.damp(
        waterUniforms.uFlowSpeed.value,
        flowSpeed,
        2.5,
        rawDt,
      );
      waterUniforms.uWaveAmp.value = THREE.MathUtils.damp(
        waterUniforms.uWaveAmp.value,
        0.045 + Math.min(1.3, ratio) * 0.085,
        2.8,
        rawDt,
      );
      waterUniforms.uFoamStrength.value = THREE.MathUtils.damp(
        waterUniforms.uFoamStrength.value,
        0.22 + Math.min(1.2, ratio) * 0.55,
        2.5,
        rawDt,
      );

      // Tint water smoothly toward flood intensity color
      _tempColor.set(state.intensityColor);
      waterMat.color.lerp(_tempColor, 1 - Math.exp(-3.2 * rawDt));

      // Shift horizon & lighting slightly more dramatic during storm/flood
      const targetBgHex =
        state.activeScenario === 'FLASH_FLOOD_DANGER'
          ? 0x09111f
          : state.activeScenario === 'HEAVY_RAIN'
            ? 0x0a1324
            : 0x0b1222;
      _targetBgColor.setHex(targetBgHex);
      horizonColor.lerp(_targetBgColor, 1 - Math.exp(-2.2 * rawDt));
      fog.color.copy(horizonColor);
      keyLight.intensity = THREE.MathUtils.damp(
        keyLight.intensity,
        state.activeScenario === 'FLASH_FLOOD_DANGER' ? 1.85 : 2.3,
        2.2,
        rawDt,
      );

      // 2. Downstream water current foam streaks
      const streakVel = 2.4 + Math.min(1.4, ratio) * 3.8;
      streakMat.opacity = 0.28 + Math.min(1.0, ratio) * 0.32;
      for (let i = 0; i < streakCount; i += 1) {
        const s = streakSeeds[i];
        s.x += streakVel * s.speedMult * dt;
        if (s.x > 21) s.x = -21;
        const bobY = waterMesh.position.y + 0.055 + Math.sin(simTime * 2.6 + i) * 0.025;
        _dummyObj.position.set(s.x, bobY, s.z);
        _dummyObj.rotation.set(0, 0, 0);
        _dummyObj.scale.set(s.scaleX * (1 + ratio * 0.35), 1, 1);
        _dummyObj.updateMatrix();
        streakInst.setMatrixAt(i, _dummyObj.matrix);
      }
      streakInst.instanceMatrix.needsUpdate = true;

      // 3. JPS Hydrology Tower live motion: rotating anemometer, sliding water marker, sonar pulse, beacon
      const windSpin =
        state.activeScenario === 'FLASH_FLOOD_DANGER'
          ? 7.2
          : state.activeScenario === 'HEAVY_RAIN'
            ? 4.4
            : 1.8;
      tower.anemometerGroup.rotation.y += windSpin * dt;

      const targetMarkerY = THREE.MathUtils.clamp(
        0.25 + (state.waterLevelM / 3.5) * 3.2,
        0.35,
        3.55,
      );
      tower.levelMarker.position.y = THREE.MathUtils.damp(
        tower.levelMarker.position.y,
        targetMarkerY,
        4.0,
        rawDt,
      );

      // Descending ultrasonic sonar ring from cantilever head down to water surface
      const sonarPhase = (simTime * 0.72) % 1;
      const topSonarY = 3.95;
      const bottomSonarY = Math.max(0.25, waterMesh.position.y - tower.group.position.y + 0.08);
      tower.sonarRing.position.y = topSonarY + (bottomSonarY - topSonarY) * sonarPhase;
      const sonarScale = 0.5 + sonarPhase * 2.4;
      tower.sonarRing.scale.set(sonarScale, sonarScale, sonarScale);
      tower.sonarMaterial.opacity = (1 - sonarPhase) * 0.65;

      const beaconHex =
        state.stationStatus === 'DANGER'
          ? 0xef4444
          : state.stationStatus === 'WARNING'
            ? 0xf59e0b
            : 0x10b981;
      tower.beaconMaterial.color.setHex(beaconHex);
      tower.beaconMaterial.emissive.setHex(beaconHex);
      const pulseHz =
        state.stationStatus === 'DANGER' ? 6.5 : state.stationStatus === 'WARNING' ? 3.5 : 1.5;
      tower.beaconMaterial.emissiveIntensity = 1.2 + Math.sin(simTime * pulseHz) * 0.65;

      // 4. Gentle wind sway on riverside rain-tree canopies
      const windAmp =
        state.activeScenario === 'FLASH_FLOOD_DANGER'
          ? 0.14
          : state.activeScenario === 'HEAVY_RAIN'
            ? 0.08
            : 0.03;
      const windFreq = state.activeScenario === 'FLASH_FLOOD_DANGER' ? 3.4 : 1.8;
      for (let i = 0; i < treeCount; i += 1) {
        const ts = treeSpecs[i];
        const sway = Math.sin(simTime * windFreq + ts.phase) * windAmp;
        _dummyObj.position.set(ts.x + sway * 0.7, 1.2 + 2.12 * ts.scale, ts.z);
        _dummyObj.rotation.set(sway * 0.4, ts.phase, -sway * 0.65);
        _dummyObj.scale.set(ts.scale * 1.15, ts.scale * 0.88, ts.scale * 1.15);
        _dummyObj.updateMatrix();
        canopyInst.setMatrixAt(i, _dummyObj.matrix);
      }
      canopyInst.instanceMatrix.needsUpdate = true;

      // 5. Tropical Monsoon Rain Particles
      const targetRainOpacity =
        state.activeScenario === 'FLASH_FLOOD_DANGER'
          ? 0.56
          : state.activeScenario === 'HEAVY_RAIN' || state.rainfallMmHr >= 18
            ? 0.34
            : 0;
      currentRainOpacity = THREE.MathUtils.damp(currentRainOpacity, targetRainOpacity, 3.0, rawDt);
      rainMat.opacity = currentRainOpacity;
      rainInst.visible = currentRainOpacity > 0.02;
      if (rainInst.visible) {
        const windDriftX = state.activeScenario === 'FLASH_FLOOD_DANGER' ? 4.8 : 2.2;
        for (let i = 0; i < rainCount; i += 1) {
          const drop = rainDrops[i];
          drop.y -= drop.speed * dt;
          drop.x += windDriftX * dt;
          if (drop.y < 0.5) {
            drop.y = 18 + (i % 5);
            drop.x = -22 + ((i * 7.31 + simTime * 3) % 44);
          }
          if (drop.x > 22) drop.x = -22;
          _dummyObj.position.set(drop.x, drop.y, drop.z);
          _dummyObj.rotation.set(0, 0, -0.22);
          _dummyObj.scale.set(1, 1, 1);
          _dummyObj.updateMatrix();
          rainInst.setMatrixAt(i, _dummyObj.matrix);
        }
        rainInst.instanceMatrix.needsUpdate = true;
      }

      // 6. Green OSRM Detour Viaduct + Animated Emerald Flow Orbs
      const showDetour = state.detourActive && state.showDetourArc;
      viaductGroup.visible = showDetour;
      detourOrbs.visible = showDetour;
      if (showDetour) {
        detourMat.emissiveIntensity = 1.15 + Math.sin(simTime * 3.8) * 0.35;
        for (let i = 0; i < orbCount; i += 1) {
          const u = ((i / orbCount) + simTime * 0.16) % 1;
          detourCurve.getPointAt(u, _curvePos);
          _dummyObj.position.set(_curvePos.x, _curvePos.y + 0.16, _curvePos.z);
          const pulse = 0.85 + Math.sin(simTime * 5 + i) * 0.2;
          _dummyObj.scale.set(pulse, pulse, pulse);
          _dummyObj.rotation.set(0, 0, 0);
          _dummyObj.updateMatrix();
          detourOrbs.setMatrixAt(i, _dummyObj.matrix);
        }
        detourOrbs.instanceMatrix.needsUpdate = true;
      }

      // 7. Collision-free Rapid Penang Bus Kinematics + Live Detour Viaduct Traversal
      const impactedSet = new Set(state.impactedBusIds);
      const selectedBuses = pickRepresentativeCorridorBuses(state.buses, impactedSet);
      const minHeadway = 7.4;

      busHandles.forEach((handle, idx) => {
        const bus = selectedBuses[idx];
        const rt = busRuntimes[idx];
        if (!bus) {
          handle.group.visible = false;
          return;
        }
        handle.group.visible = true;
        const moving = isBusMoving(bus);
        const impacted = impactedSet.has(bus.vehicle_id) || Boolean(bus.is_impacted);

        // Realistic clamped corridor velocity (prevents raw GTFS-RT >150 km/h spikes from teleporting buses)
        const clampedKmh = moving ? THREE.MathUtils.clamp(bus.speed_kmh, 18, 54) : 0;
        let desiredSpeed = moving ? (clampedKmh / 36) * 2.15 : 0;

        // Route 2 buses smoothly across the wide elevated bypass viaduct while keeping 2 on main bridge corridor
        const useDetourRoute = showDetour && (idx === 0 || idx === 2);

        if (useDetourRoute) {
          const arcSpeed = Math.max(0.08, (desiredSpeed / 28) * 1.05);
          rt.detourU = (rt.detourU + arcSpeed * dt) % 1;
          detourCurve.getPointAt(rt.detourU, _curvePos);
          detourCurve.getTangentAt(rt.detourU, _curveTan);
          handle.group.position.set(_curvePos.x, _curvePos.y + 0.03, _curvePos.z);
          _lookAtPt.copy(handle.group.position).add(_curveTan);
          handle.group.lookAt(_lookAtPt);
          for (const w of handle.wheels) {
            w.rotation.x += arcSpeed * 38 * dt;
          }
        } else {
          // Enforce strict same-lane headway spacing so two buses NEVER clip or pass through each other
          for (let j = 0; j < busRuntimes.length; j += 1) {
            if (j === idx || busRuntimes[j].dir !== rt.dir) {
              continue;
            }
            // Distance ahead along travel direction (wrapping across [-15, 15])
            let aheadDist = (busRuntimes[j].z - rt.z) * rt.dir;
            if (aheadDist <= 0) {
              aheadDist += 30;
            }
            if (aheadDist < minHeadway) {
              desiredSpeed = 0;
            } else if (aheadDist < minHeadway + 3.2) {
              desiredSpeed *= (aheadDist - minHeadway) / 3.2;
            }
          }

          rt.speed = THREE.MathUtils.damp(rt.speed, desiredSpeed, 4.5, rawDt);
          rt.z += rt.dir * rt.speed * dt;
          if (rt.z > 15.0) rt.z = -15.0;
          if (rt.z < -15.0) rt.z = 15.0;

          const surfaceY = roadDeckSurfaceY(rt.z);
          const suspensionHeave =
            rt.speed > 0.15 ? Math.sin(simTime * 9.5 + rt.bobPhase) * 0.018 : 0;
          handle.group.position.set(rt.x, surfaceY + suspensionHeave, rt.z);
          handle.group.rotation.set(
            roadDeckPitch(rt.z, rt.dir),
            rt.dir > 0 ? 0 : Math.PI,
            0,
          );

          // Fix: local +Z already faces travel direction after rotation.y, so wheels ALWAYS spin +X forward!
          for (const w of handle.wheels) {
            w.rotation.x += rt.speed * dt * 2.4;
          }
        }

        const busBeaconHex = useDetourRoute
          ? 0x22c55e
          : impacted
            ? 0xef4444
            : moving
              ? 0x10b981
              : 0xf59e0b;
        handle.beaconMaterial.color.setHex(busBeaconHex);
        handle.beaconMaterial.emissive.setHex(busBeaconHex);
        handle.beaconMaterial.emissiveIntensity = impacted
          ? 1.1 + Math.sin(simTime * 7.5 + idx) * 0.6
          : 0.9;
        handle.bodyMaterial.color.setHex(
          useDetourRoute
            ? 0xd1fae5
            : impacted
              ? 0xfca5a5
              : busColors[idx % busColors.length],
        );
      });

      // 8. Smooth damped camera preset transitions
      if (presetGoalRef.current.active) {
        _targetPos.set(...presetGoalRef.current.pos);
        _targetLook.set(...presetGoalRef.current.target);
        const alpha = 1 - Math.exp(-5.0 * rawDt);
        camera.position.lerp(_targetPos, alpha);
        controls.target.lerp(_targetLook, alpha);
        if (
          camera.position.distanceTo(_targetPos) < 0.08 &&
          controls.target.distanceTo(_targetLook) < 0.08
        ) {
          presetGoalRef.current.active = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) {
        return;
      }
      const nextW = Math.max(container.clientWidth, 320);
      const nextH = Math.max(container.clientHeight, 320);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      controls.dispose();
      envTarget.dispose();
      for (const g of bag.geometries) g.dispose();
      for (const m of bag.materials) m.dispose();
      for (const t of bag.textures) t.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      data-testid="flood-basin-3d-viewport"
      className="relative flex-1 min-h-[380px] overflow-hidden rounded-xl border border-slate-800/90 bg-[#0b1222]"
    >
      {/* Isolated WebGL canvas mount outside React HUD overlays */}
      <div ref={mountRef} className="h-full w-full min-h-[380px]" />

      {/* Minimal Top-Left Scene Spec Badge (solid rgba, zero backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded-lg border border-slate-700/80 bg-[#0f172a]/92 px-3 py-2">
        <div className="text-xs font-semibold text-slate-100">
          Sungai Pinang 3D Flood Basin Twin
        </div>
        <div className="mt-0.5 font-mono text-[11px] text-slate-300 tabular-nums">
          Level {waterLevelM.toFixed(2)}m / {dangerThresholdM.toFixed(1)}m · {intensity.percentage}%{' '}
          ({primaryStation?.status ?? 'NORMAL'}) · Rain {rainfallMmHr.toFixed(0)}mm/h
        </div>
      </div>

      {contextLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/90 text-xs text-slate-200">
          WebGL rendering context paused — restoring 3D basin…
        </div>
      )}

      {/* Collapsible Unified Bottom Control Dock (solid rgba, zero backdrop-filter, zero pulsating dots) */}
      <div className="pointer-events-auto absolute bottom-3 left-1/2 z-10 flex max-w-[94%] -translate-x-1/2 flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((prev) => !prev)}
          aria-expanded={!dockCollapsed}
          className="inline-flex items-center gap-1 rounded-t-lg border border-b-0 border-slate-700/90 bg-[#0f172a]/94 px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-white"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
              Hide Controls
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-1 rounded-xl border border-slate-700/90 bg-[#0f172a]/94 px-2.5 py-1.5 shadow-xl sm:flex-nowrap">
            {(Object.keys(CAMERA_PRESETS) as CameraPresetKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => handleSelectPreset(key)}
                aria-pressed={activePreset === key}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  activePreset === key
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white'
                }`}
              >
                {CAMERA_PRESETS[key].label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setShowDetourArc((prev) => !prev)}
              aria-pressed={showDetourArc}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                showDetourArc
                  ? 'border border-emerald-500/50 bg-emerald-950/80 text-emerald-300'
                  : 'bg-slate-800/90 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="h-3 w-3" aria-hidden="true" />
              Detour
            </button>

            <button
              type="button"
              onClick={() => setMotionPaused((prev) => !prev)}
              aria-pressed={motionPaused}
              aria-label={motionPaused ? 'Resume 3D animation' : 'Pause 3D animation'}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                motionPaused
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {motionPaused ? (
                <>
                  <Play className="h-3 w-3" aria-hidden="true" />
                  Play
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" />
                  Motion
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSelectPreset('overview')}
              aria-label="Reset 3D camera"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
