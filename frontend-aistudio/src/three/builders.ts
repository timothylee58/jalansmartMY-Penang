import * as THREE from 'three';

export interface DisposableAssetBag {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  textures: THREE.Texture[];
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
    grad.addColorStop(0.55, 'rgba(2, 6, 23, 0.32)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAsphaltTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (ctx && bCtx) {
    ctx.fillStyle = '#1b2230';
    ctx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#707070';
    bCtx.fillRect(0, 0, size, size);

    // Deterministic procedural aggregate grain
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 4200; i += 1) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      const v = Math.floor(22 + rand() * 28);
      ctx.fillStyle = `rgb(${v}, ${v + 5}, ${v + 14})`;
      ctx.fillRect(x, y, 2, 2);

      const bv = Math.floor(90 + rand() * 85);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(x, y, 2, 2);
    }

    // Center dashed lane markings & curb stripes
    ctx.fillStyle = '#eab308';
    for (let y = 16; y < size; y += 84) {
      ctx.fillRect(size / 2 - 4, y, 8, 44);
    }
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(22, 0, 6, size);
    ctx.fillRect(size - 28, 0, 6, size);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 5);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(1, 5);
  bumpMap.anisotropy = maxAnisotropy;

  return { map, bumpMap };
}

export function createGaugeScaleTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 128, 512);

    // Zone color bands along right margin (bottom 0m -> top 3.5m)
    ctx.fillStyle = '#10b981';
    ctx.fillRect(92, 240, 36, 272);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(92, 130, 36, 110);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(92, 0, 36, 130);

    // Metric tick marks
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px monospace';
    for (let i = 0; i <= 14; i += 1) {
      const y = 490 - i * 34;
      const major = i % 2 === 0;
      ctx.fillRect(0, y, major ? 44 : 24, major ? 5 : 3);
      if (major) {
        const meters = (i * 0.25).toFixed(1);
        ctx.fillText(`${meters}m`, 48, y + 7);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export interface Bus3DHandle {
  group: THREE.Group;
  beaconMaterial: THREE.MeshStandardMaterial;
  bodyMaterial: THREE.MeshStandardMaterial;
  wheels: THREE.Mesh[];
}

/**
 * Composite 9-part procedural Rapid Penang civic bus pivoted at bottom-center (y = 0).
 */
export function createRapidPenangBus(
  routeColorHex: number,
  shadowTexture: THREE.Texture,
  bag: DisposableAssetBag,
): Bus3DHandle {
  const group = new THREE.Group();

  // 1. Lower matte chassis skirt (high roughness 0.8)
  const chassisGeo = new THREE.BoxGeometry(1.56, 0.34, 4.15);
  const chassisMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.82,
    metalness: 0.18,
  });
  const chassis = new THREE.Mesh(chassisGeo, chassisMat);
  chassis.position.set(0, 0.44, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  group.add(chassis);

  // 2. Primary beveled extruded body shell (lower roughness 0.34 for painted coachwork)
  const sideProfile = new THREE.Shape();
  sideProfile.moveTo(-2.05, 0);
  sideProfile.lineTo(2.05, 0);
  sideProfile.lineTo(2.14, 0.35);
  sideProfile.lineTo(1.98, 1.38);
  sideProfile.lineTo(-1.98, 1.38);
  sideProfile.lineTo(-2.08, 0.2);
  sideProfile.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(sideProfile, {
    depth: 1.44,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  bodyGeo.center();
  bodyGeo.rotateY(Math.PI / 2);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: routeColorHex,
    roughness: 0.34,
    metalness: 0.24,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.set(0, 1.24, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 3. Glossy tinted wrap-around passenger window band (roughness 0.10, metalness 0.65)
  const glassGeo = new THREE.BoxGeometry(1.6, 0.54, 3.65);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0b1629,
    roughness: 0.1,
    metalness: 0.68,
  });
  const glassBand = new THREE.Mesh(glassGeo, glassMat);
  glassBand.position.set(0, 1.46, 0.08);
  group.add(glassBand);

  // 4. Front panoramic windshield
  const frontGlassGeo = new THREE.BoxGeometry(1.42, 0.68, 0.1);
  const frontGlass = new THREE.Mesh(frontGlassGeo, glassMat);
  frontGlass.position.set(0, 1.45, 2.08);
  frontGlass.rotation.x = -0.11;
  group.add(frontGlass);

  // 5. Roof HVAC unit pod (matte fiberglass roughness 0.68)
  const hvacGeo = new THREE.BoxGeometry(1.06, 0.24, 1.72);
  const hvacMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.68,
    metalness: 0.12,
  });
  const hvac = new THREE.Mesh(hvacGeo, hvacMat);
  hvac.position.set(0, 2.08, -0.2);
  hvac.castShadow = true;
  group.add(hvac);

  // 6. Metallic roof alert beacon & destination visor
  const beaconGeo = new THREE.CylinderGeometry(0.14, 0.18, 0.18, 12);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.85,
    roughness: 0.2,
    metalness: 0.4,
  });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.set(0, 2.12, 1.25);
  group.add(beacon);

  // 7. Twin warm LED headlights + ruby taillights
  const lampGeo = new THREE.BoxGeometry(0.28, 0.14, 0.08);
  const headLampMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfef08a,
    emissiveIntensity: 1.4,
    roughness: 0.15,
  });
  const tailLampMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.1,
    roughness: 0.2,
  });
  for (const x of [-0.52, 0.52]) {
    const head = new THREE.Mesh(lampGeo, headLampMat);
    head.position.set(x, 0.72, 2.14);
    group.add(head);

    const tail = new THREE.Mesh(lampGeo, tailLampMat);
    tail.position.set(x, 0.78, -2.14);
    group.add(tail);
  }

  // 8. 4 Rubber tires (roughness 0.9) + chrome wheel hubs (metalness 0.85, roughness 0.2)
  const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.9,
    metalness: 0.05,
  });

  const hubGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.24, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.22,
    metalness: 0.86,
  });

  const wheels: THREE.Mesh[] = [];
  const wheelCoords: Array<[number, number]> = [
    [-0.78, 1.25],
    [0.78, 1.25],
    [-0.78, -1.25],
    [0.78, -1.25],
  ];
  for (const [wx, wz] of wheelCoords) {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(wx, 0.34, wz);
    tire.castShadow = true;
    const hub = new THREE.Mesh(hubGeo, hubMat);
    tire.add(hub);
    group.add(tire);
    wheels.push(tire);
  }

  // 9. Grounded radial contact shadow disc at y = 0.02
  const shadowGeo = new THREE.PlaneGeometry(2.5, 4.9);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTexture,
    transparent: true,
    depthWrite: false,
    opacity: 0.45,
  });
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.position.y = 0.02;
  group.add(shadow);

  bag.geometries.push(
    chassisGeo,
    bodyGeo,
    glassGeo,
    frontGlassGeo,
    hvacGeo,
    beaconGeo,
    lampGeo,
    tireGeo,
    hubGeo,
    shadowGeo,
  );
  bag.materials.push(
    chassisMat,
    bodyMat,
    glassMat,
    hvacMat,
    beaconMat,
    headLampMat,
    tailLampMat,
    tireMat,
    hubMat,
    shadowMat,
  );

  return { group, beaconMaterial: beaconMat, bodyMaterial: bodyMat, wheels };
}

export interface Tower3DHandle {
  group: THREE.Group;
  beaconMaterial: THREE.MeshStandardMaterial;
  anemometerGroup: THREE.Group;
  levelMarker: THREE.Mesh;
  sonarRing: THREE.Mesh;
  sonarMaterial: THREE.MeshBasicMaterial;
}

/**
 * Composite 10-part JPS Infobanjir Hydrology Telemetry Tower pivoted at bottom-center,
 * featuring animated anemometer spinner, sliding gauge level marker, and ultrasonic scan ring.
 */
export function createHydrologyTower(
  gaugeTexture: THREE.Texture,
  bag: DisposableAssetBag,
): Tower3DHandle {
  const group = new THREE.Group();

  // 1. Concrete river pier plinth (matte roughness 0.88)
  const plinthGeo = new THREE.CylinderGeometry(1.15, 1.38, 1.8, 8);
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.88,
    metalness: 0.05,
  });
  const plinth = new THREE.Mesh(plinthGeo, concreteMat);
  plinth.position.y = 0.9;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // 2. Graduated water-level depth staff (procedural CanvasTexture 0m-3.5m)
  const staffGeo = new THREE.BoxGeometry(0.46, 3.6, 0.14);
  const staffMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: gaugeTexture,
    roughness: 0.42,
    metalness: 0.08,
  });
  const staff = new THREE.Mesh(staffGeo, staffMat);
  staff.position.set(0.95, 1.8, 0.42);
  staff.rotation.y = Math.PI / 5;
  group.add(staff);

  // 2b. Sliding glowing water-level collar marker tracking live telemetry height
  const markerGeo = new THREE.BoxGeometry(0.62, 0.12, 0.24);
  const markerMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.35,
    roughness: 0.25,
    metalness: 0.35,
  });
  const levelMarker = new THREE.Mesh(markerGeo, markerMat);
  levelMarker.position.set(0.95, 1.1, 0.42);
  levelMarker.rotation.y = Math.PI / 5;
  group.add(levelMarker);

  // 3. Galvanized brushed steel mast (high metalness 0.86, low roughness 0.25)
  const mastGeo = new THREE.CylinderGeometry(0.15, 0.2, 5.2, 16);
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.26,
    metalness: 0.86,
  });
  const mast = new THREE.Mesh(mastGeo, steelMat);
  mast.position.y = 4.2;
  mast.castShadow = true;
  group.add(mast);

  // 4. Weatherproof telemetry control cabinet
  const cabinetGeo = new THREE.BoxGeometry(0.92, 1.05, 0.72);
  const cabinetMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.52,
    metalness: 0.22,
  });
  const cabinet = new THREE.Mesh(cabinetGeo, cabinetMat);
  cabinet.position.set(-0.34, 3.1, 0);
  cabinet.castShadow = true;
  group.add(cabinet);

  // 5. Tilted photovoltaic solar array
  const solarGeo = new THREE.BoxGeometry(1.45, 0.08, 1.05);
  const solarMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.16,
    metalness: 0.78,
  });
  const solar = new THREE.Mesh(solarGeo, solarMat);
  solar.position.set(0.1, 5.2, -0.35);
  solar.rotation.x = 0.42;
  solar.castShadow = true;
  group.add(solar);

  // 6. Ultrasonic river sensor cantilever arm + downward emitter housing
  const armGeo = new THREE.BoxGeometry(2.3, 0.14, 0.16);
  const arm = new THREE.Mesh(armGeo, steelMat);
  arm.position.set(1.1, 4.35, 0);
  group.add(arm);

  const sensorHeadGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.26, 12);
  const sensorHead = new THREE.Mesh(sensorHeadGeo, cabinetMat);
  sensorHead.position.set(2.1, 4.18, 0);
  group.add(sensorHead);

  // 6b. Expanding ultrasonic sonar pulse ring descending toward river surface
  const sonarGeo = new THREE.RingGeometry(0.24, 0.36, 24);
  sonarGeo.rotateX(-Math.PI / 2);
  const sonarMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const sonarRing = new THREE.Mesh(sonarGeo, sonarMat);
  sonarRing.position.set(2.1, 3.8, 0);
  group.add(sonarRing);

  // 7. Rotating wind anemometer cross-arm with 3 hemispherical cups
  const anemometerGroup = new THREE.Group();
  anemometerGroup.position.set(-0.92, 6.25, 0);
  const cupGeo = new THREE.SphereGeometry(0.12, 10, 8, 0, Math.PI);
  const spokeGeo = new THREE.BoxGeometry(0.75, 0.04, 0.04);
  for (let i = 0; i < 3; i += 1) {
    const angle = (i * Math.PI * 2) / 3;
    const armHolder = new THREE.Group();
    armHolder.rotation.y = angle;
    const spoke = new THREE.Mesh(spokeGeo, steelMat);
    spoke.position.x = 0.36;
    const cup = new THREE.Mesh(cupGeo, cabinetMat);
    cup.position.x = 0.72;
    armHolder.add(spoke, cup);
    anemometerGroup.add(armHolder);
  }
  const anemBracket = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.08), steelMat);
  anemBracket.position.set(-0.48, 6.1, 0);
  group.add(anemBracket, anemometerGroup);

  // 8. LatheGeometry omni-directional telemetry spire
  const lathePoints = [
    new THREE.Vector2(0.02, 0),
    new THREE.Vector2(0.24, 0.08),
    new THREE.Vector2(0.14, 0.35),
    new THREE.Vector2(0.07, 0.85),
    new THREE.Vector2(0.02, 1.25),
  ];
  const spireGeo = new THREE.LatheGeometry(lathePoints, 16);
  const spire = new THREE.Mesh(spireGeo, steelMat);
  spire.position.y = 6.75;
  group.add(spire);

  // 9. Live hydrological status beacon dome
  const beaconGeo = new THREE.SphereGeometry(0.3, 16, 12);
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 1.6,
    roughness: 0.15,
    metalness: 0.2,
  });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.position.y = 8.1;
  group.add(beacon);

  bag.geometries.push(
    plinthGeo,
    staffGeo,
    markerGeo,
    mastGeo,
    cabinetGeo,
    solarGeo,
    armGeo,
    sensorHeadGeo,
    sonarGeo,
    cupGeo,
    spokeGeo,
    anemBracket.geometry,
    spireGeo,
    beaconGeo,
  );
  bag.materials.push(
    concreteMat,
    staffMat,
    markerMat,
    steelMat,
    cabinetMat,
    solarMat,
    sonarMat,
    beaconMat,
  );

  return {
    group,
    beaconMaterial: beaconMat,
    anemometerGroup,
    levelMarker,
    sonarRing,
    sonarMaterial: sonarMat,
  };
}

/**
 * Composite 4-part George Town Jalan P. Ramlee bridge streetlamp pivoted at bottom-center.
 */
export function createBridgeStreetLamp(
  faceDirection: 1 | -1,
  bag: DisposableAssetBag,
): THREE.Group {
  const group = new THREE.Group();

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.32,
    metalness: 0.78,
  });
  const lampGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfbbf24,
    emissiveIntensity: 1.5,
    roughness: 0.15,
  });

  const baseGeo = new THREE.CylinderGeometry(0.12, 0.16, 0.45, 8);
  const base = new THREE.Mesh(baseGeo, poleMat);
  base.position.y = 0.22;
  group.add(base);

  const mastGeo = new THREE.CylinderGeometry(0.06, 0.08, 3.6, 8);
  const mast = new THREE.Mesh(mastGeo, poleMat);
  mast.position.y = 2.0;
  mast.castShadow = true;
  group.add(mast);

  const armGeo = new THREE.BoxGeometry(0.95, 0.08, 0.08);
  const arm = new THREE.Mesh(armGeo, poleMat);
  arm.position.set(faceDirection * 0.45, 3.74, 0);
  group.add(arm);

  const headGeo = new THREE.BoxGeometry(0.42, 0.1, 0.2);
  const head = new THREE.Mesh(headGeo, lampGlowMat);
  head.position.set(faceDirection * 0.85, 3.67, 0);
  group.add(head);

  bag.geometries.push(baseGeo, mastGeo, armGeo, headGeo);
  bag.materials.push(poleMat, lampGlowMat);

  return group;
}

/**
 * Composite 7-part George Town Penang heritage shophouse block pivoted at bottom-center.
 */
export function createPenangShophouse(
  facadeHex: number,
  bag: DisposableAssetBag,
): THREE.Group {
  const group = new THREE.Group();

  // 1. Five-foot-way colonnade base slab
  const baseGeo = new THREE.BoxGeometry(4.4, 0.26, 4.6);
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.86,
    metalness: 0.06,
  });
  const base = new THREE.Mesh(baseGeo, stoneMat);
  base.position.y = 0.13;
  base.receiveShadow = true;
  group.add(base);

  // 2. Main two-story stucco body
  const bodyGeo = new THREE.BoxGeometry(4.2, 4.4, 4.1);
  const stuccoMat = new THREE.MeshStandardMaterial({
    color: facadeHex,
    roughness: 0.76,
    metalness: 0.06,
  });
  const body = new THREE.Mesh(bodyGeo, stuccoMat);
  body.position.set(0, 2.46, -0.15);
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 3. Recessed five-foot-way arcade pillars
  const pillarGeo = new THREE.BoxGeometry(0.32, 2.1, 0.32);
  for (const px of [-1.82, 0, 1.82]) {
    const pillar = new THREE.Mesh(pillarGeo, stuccoMat);
    pillar.position.set(px, 1.3, 2.04);
    pillar.castShadow = true;
    group.add(pillar);
  }

  // 4. Ornate cornice molding band
  const corniceGeo = new THREE.BoxGeometry(4.48, 0.24, 4.52);
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.45,
    metalness: 0.14,
  });
  const cornice = new THREE.Mesh(corniceGeo, trimMat);
  cornice.position.set(0, 4.72, -0.02);
  group.add(cornice);

  // 5. Pitched terracotta gable roof (ExtrudeGeometry)
  const gable = new THREE.Shape();
  gable.moveTo(-2.3, 0);
  gable.lineTo(2.3, 0);
  gable.lineTo(0, 1.35);
  gable.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(gable, {
    depth: 4.35,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.06,
    bevelSegments: 1,
  });
  roofGeo.center();
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x9a3412,
    roughness: 0.74,
    metalness: 0.08,
  });
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.set(0, 5.48, -0.05);
  roof.castShadow = true;
  group.add(roof);

  // 6. Upper timber louvered shutter windows
  const shutterGeo = new THREE.BoxGeometry(0.76, 1.18, 0.14);
  const shutterMat = new THREE.MeshStandardMaterial({
    color: 0x0f766e,
    roughness: 0.48,
    metalness: 0.15,
  });
  for (const wx of [-1.18, 0, 1.18]) {
    const win = new THREE.Mesh(shutterGeo, shutterMat);
    win.position.set(wx, 3.42, 1.92);
    group.add(win);
  }

  // 7. Warm lit ground-floor shopfront transom glow
  const glowGeo = new THREE.BoxGeometry(3.2, 0.85, 0.1);
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xfde68a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.45,
    roughness: 0.25,
  });
  const shopfront = new THREE.Mesh(glowGeo, glowMat);
  shopfront.position.set(0, 1.25, 1.88);
  group.add(shopfront);

  bag.geometries.push(baseGeo, bodyGeo, pillarGeo, corniceGeo, roofGeo, shutterGeo, glowGeo);
  bag.materials.push(stoneMat, stuccoMat, trimMat, roofMat, shutterMat, glowMat);

  return group;
}
