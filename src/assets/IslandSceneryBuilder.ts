import * as THREE from 'three';
import {
  createGenshinToonMaterial,
  createGrassMaterial,
  createLeafCanopyMaterial,
  createOceanWaterMaterial,
  createSkyDomeMaterial,
  createTerrainMaterial,
  type WorldShaderUniforms,
} from '../shaders/GenshinShaders';
import type { GameTextures } from './TextureLibrary';
import {
  buildQuantizedTerrain,
  ISLAND_SIZE,
  LANDMARKS,
  sampleSurfaceMaterial,
  sampleTerrainHeight,
  sampleTerrainNormal,
  type QuantizedTerrainData,
} from '../world/IslandHeightmap';
import type { PhysicsWorld } from '../systems/PhysicsWorld';

export interface IslandSceneryResult {
  terrainData: QuantizedTerrainData;
  shadowOccluders: THREE.Object3D[];
  zenithRings: THREE.Group[];
  beaconFlames: Map<string, THREE.Mesh>;
  starMotes: THREE.Points;
  seaMesh: THREE.Mesh;
  skyMesh: THREE.Mesh;
  /** Exact world-space anchors for Law D perspective alignment puzzles */
  perspectiveTargets: {
    d1Anchors: THREE.Vector3[];
    d1IdealEye: THREE.Vector3;
    d2RealAnchors: THREE.Vector3[];
    d2MirrorY: number;
    d2IdealEye: THREE.Vector3;
    d3Anchors: THREE.Vector3[];
    d3IdealEye: THREE.Vector3;
    zenithFinalAnchors: THREE.Vector3[];
    zenithFinalIdealEye: THREE.Vector3;
  };
  mirrorDishCenter: THREE.Vector3;
  mirrorDishRadius: number;
  mirrorDishDais: THREE.Mesh;
  updateAmbient: (delta: number, elapsed: number, zenithEnergized: number, zenithComplete: boolean) => void;
}

/** Helper: set UVs of a Box/Cylinder geometry to sample one horizontal band of `marble_astral_trim.jpg` */
function remapUvBand(geo: THREE.BufferGeometry, vMin: number, vMax: number, uTile = 1): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i += 1) {
    uv.setXY(i, uv.getX(i) * uTile, THREE.MathUtils.lerp(vMin, vMax, uv.getY(i)));
  }
  uv.needsUpdate = true;
  return geo;
}

/** Build a sculpted faceted stylized cliff slab (flat chiseled Genshin rock planes, NOT noisy spheres!) */
function buildFacetedRockGeometry(seed = 1): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Flatten top terrace & stratify sides cleanly
    const n = Math.sin(x * 3.1 + seed * 7.3) * Math.cos(z * 2.7 - seed * 4.1) * 0.16;
    x *= 1.18 + n;
    z *= 1.08 - n * 0.8;
    y = y > 0.35 ? 0.52 + (y - 0.35) * 0.28 : y * 0.82;
    pos.setXYZ(i, x, y, z);
  }
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo; // Crisp faceted rock planes without r184 warning!
  nonIndexed.computeVertexNormals();
  // Planar/box-like UV mapping for crisp cliff strata texture
  const nPos = nonIndexed.getAttribute('position');
  const nNorm = nonIndexed.getAttribute('normal');
  const uvs = new Float32Array(nPos.count * 2);
  for (let i = 0; i < nPos.count; i += 1) {
    const ax = Math.abs(nNorm.getX(i));
    const ay = Math.abs(nNorm.getY(i));
    const az = Math.abs(nNorm.getZ(i));
    if (ay >= ax && ay >= az) {
      uvs[i * 2] = nPos.getX(i) * 0.5 + 0.5;
      uvs[i * 2 + 1] = nPos.getZ(i) * 0.5 + 0.5;
    } else if (ax >= az) {
      uvs[i * 2] = nPos.getZ(i) * 0.5 + 0.5;
      uvs[i * 2 + 1] = nPos.getY(i) * 0.5 + 0.5;
    } else {
      uvs[i * 2] = nPos.getX(i) * 0.5 + 0.5;
      uvs[i * 2 + 1] = nPos.getY(i) * 0.5 + 0.5;
    }
  }
  nonIndexed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return nonIndexed;
}

/** Build a 5-blade curved lush Genshin grass clump (2 segs/blade = 20 tris/clump, super fast!) */
function buildGrassClumpGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const blades = 5;
  const segs = 2;

  for (let b = 0; b < blades; b += 1) {
    const angle = (b / blades) * Math.PI * 2 + (b % 2) * 0.4;
    const rad = 0.07 + (b % 3) * 0.095;
    const ox = Math.cos(angle) * rad;
    const oz = Math.sin(angle) * rad;
    const height = 0.44 + ((b * 37) % 10) * 0.032;
    const lean = 0.16 + (b % 2) * 0.07;
    const halfW = 0.062;
    const tx = -Math.sin(angle);
    const tz = Math.cos(angle);
    const lx = Math.cos(angle);
    const lz = Math.sin(angle);
    const baseVert = positions.length / 3;

    for (let s = 0; s <= segs; s += 1) {
      const t = s / segs;
      const w = halfW * (1 - t * 0.92);
      const bx = ox + lx * lean * t * t;
      const bz = oz + lz * lean * t * t;
      const by = height * t;
      positions.push(bx - tx * w, by, bz - tz * w);
      positions.push(bx + tx * w, by, bz + tz * w);
      uvs.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s += 1) {
      const i0 = baseVert + s * 2;
      indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single fluffy pillowed Genshin tree canopy leaf-card cluster
 * (6 overlapping crossed/angled painted leaf cards from 2x2 atlas with SPHERE-TRANSFERRED normals!).
 */
function buildTreeCanopyClusterGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const puffs = [
    { x: 0, y: 0.65, z: 0, s: 2.35, q: 0, ry: 0.2 },
    { x: 0.85, y: 0.15, z: 0.45, s: 1.95, q: 1, ry: 1.3 },
    { x: -0.92, y: 0.22, z: 0.35, s: 2.05, q: 2, ry: 2.4 },
    { x: 0.2, y: 0.1, z: -0.92, s: 1.95, q: 3, ry: 3.5 },
    { x: -0.35, y: 0.85, z: -0.25, s: 1.75, q: 1, ry: 0.8 },
    { x: 0.55, y: 0.62, z: -0.45, s: 1.7, q: 0, ry: 2.1 },
  ];

  for (const p of puffs) {
    // 2 crossed vertical-tilted cards per puff for rich volumetric look from every orbit angle!
    for (let c = 0; c < 2; c += 1) {
      const ang = p.ry + c * (Math.PI * 0.52);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const hw = p.s * 0.68;
      const hh = p.s * 0.58;
      const u0 = (p.q % 2) * 0.5 + 0.02;
      const u1 = u0 + 0.46;
      const v0 = Math.floor(p.q / 2) * 0.5 + 0.02;
      const v1 = v0 + 0.46;
      const base = positions.length / 3;

      const corners = [
        [-hw, -hh * 0.7, 0, u0, v0],
        [hw, -hh * 0.7, 0, u1, v0],
        [hw, hh * 1.0, 0, u1, v1],
        [-hw, hh * 1.0, 0, u0, v1],
      ];

      for (const [lx, ly, lz, cu, cv] of corners) {
        const wx = p.x + lx * ca - lz * sa;
        const wy = p.y + ly;
        const wz = p.z + lx * sa + lz * ca;
        positions.push(wx, wy, wz);
        // Sphere-transferred normal (+0.45 Y bias) -> smooth painterly anime puff shading!
        const n = new THREE.Vector3(wx, wy + 0.55, wz).normalize();
        normals.push(n.x, n.y, n.z);
        uvs.push(cu, cv);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Constructs the entire seamless open world of 「璃光星屿 (Astral Spire Isle)」:
 * terrain, modular stratified cliffs, sea cave, Zenith Sanctuary + cupola + rings,
 * four scenic biomes, stylized Genshin trees, 22,800 wind-swaying grass blades,
 * sparkling ocean, sky dome, and drifting star motes.
 */
export function buildIslandScenery(
  scene: THREE.Scene,
  shared: WorldShaderUniforms,
  textures: GameTextures,
  physics: PhysicsWorld,
  rng: () => number,
  precomputedTerrain?: QuantizedTerrainData,
): IslandSceneryResult {
  const shadowOccluders: THREE.Object3D[] = [];
  const zenithRings: THREE.Group[] = [];
  const beaconFlames = new Map<string, THREE.Mesh>();

  // 1. Sky Dome
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(320, 36, 24), createSkyDomeMaterial(shared));
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  // 2. Quantized 128x128 Island Terrain (100% shared with Rapier3D trimesh!)
  const terrainData = precomputedTerrain ?? buildQuantizedTerrain();
  shared.uHeightTex.value = terrainData.heightTexture;

  const terrainMat = createTerrainMaterial(shared, textures.grass, textures.cliff, textures.marbleTrim);
  const terrainMesh = new THREE.Mesh(terrainData.geometry, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false; // Hills self-shade via cel ramp; skipping 32k terrain shadow-tris gives huge GPU win!
  terrainMesh.name = 'island-terrain';
  scene.add(terrainMesh);
  shadowOccluders.push(terrainMesh);

  // 3. Ocean & Tidal Lagoon Surface (64x64 grid saves 55% ocean vertex cost while keeping smooth coastal swell)
  const seaGeo = new THREE.PlaneGeometry(460, 460, 64, 64);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMesh = new THREE.Mesh(seaGeo, createOceanWaterMaterial(shared));
  seaMesh.renderOrder = 2;
  scene.add(seaMesh);

  // Shared Genshin Materials for Ruins & Architecture (using marble_astral_trim.jpg!)
  const marbleAshlarMat = createGenshinToonMaterial(shared, {
    color: '#faf8f2',
    map: textures.marbleTrim,
    shadowTint: '#6c7fb8',
    rimColor: '#fff6de',
    rimStrength: 0.34,
    wetBand: true,
  });
  const goldBronzeMat = createGenshinToonMaterial(shared, {
    color: '#e5be67',
    shadowTint: '#7a5926',
    rimColor: '#fff7c8',
    rimStrength: 0.55,
    specularStrength: 0.6,
    emissive: '#382406',
    emissiveIntensity: 0.3,
  });
  const cliffRockMat = createGenshinToonMaterial(shared, {
    color: '#f7f1e6',
    map: textures.cliff,
    shadowTint: '#6a78ad',
    rimColor: '#ffe7c2',
    rimStrength: 0.24,
    wetBand: true,
  });
  const zodiacMat = createGenshinToonMaterial(shared, {
    color: '#ffffff',
    map: textures.zodiacMural,
    shadowTint: '#6d7fb3',
    rimColor: '#fff3cf',
    rimStrength: 0.22,
    wetBand: true,
  });
  const glowCircuitMat = new THREE.MeshBasicMaterial({ color: '#ffd97a' });

  // Helper to spawn marble static box with optional trim band + physics + optical occluder registration
  const addMarbleBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    opts?: { rotY?: number; rotX?: number; rotZ?: number; band?: 'ashlar' | 'frieze' | 'fluted' | 'cornice'; occluder?: boolean; collide?: boolean; parent?: THREE.Object3D },
  ): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const band = opts?.band ?? 'ashlar';
    if (band === 'ashlar') remapUvBand(geo, 0.76, 0.99, Math.max(1, Math.round(w / 3)));
    else if (band === 'frieze') remapUvBand(geo, 0.52, 0.74, Math.max(1, Math.round(w / 3)));
    else if (band === 'fluted') remapUvBand(geo, 0.27, 0.49, 1);
    else remapUvBand(geo, 0.02, 0.24, Math.max(1, Math.round(w / 3)));

    const mesh = new THREE.Mesh(geo, marbleAshlarMat);
    mesh.position.set(x, y, z);
    if (opts?.rotY) mesh.rotation.y = opts.rotY;
    if (opts?.rotX) mesh.rotation.x = opts.rotX;
    if (opts?.rotZ) mesh.rotation.z = opts.rotZ;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    (opts?.parent ?? scene).add(mesh);

    if (opts?.collide !== false) {
      physics.addStaticBox(x, y, z, w * 0.5, h * 0.5, d * 0.5, opts?.rotY ?? 0, opts?.rotX ?? 0, opts?.rotZ ?? 0);
    }
    if (opts?.occluder !== false) shadowOccluders.push(mesh);
    return mesh;
  };

  // Helper to spawn ornate fluted Celestia marble column (base plinth + fluted shaft + gilded capital)
  const addFlutedColumn = (
    x: number,
    baseY: number,
    z: number,
    height: number,
    radius = 0.55,
    collide = true,
  ): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);

    const plinthGeo = remapUvBand(new THREE.BoxGeometry(radius * 2.5, 0.45, radius * 2.5), 0.02, 0.22);
    const plinth = new THREE.Mesh(plinthGeo, marbleAshlarMat);
    plinth.position.y = 0.225;
    plinth.castShadow = true;
    plinth.receiveShadow = true;

    const shaftGeo = remapUvBand(new THREE.CylinderGeometry(radius * 0.88, radius, height - 0.9, 16), 0.26, 0.49, 2);
    const shaft = new THREE.Mesh(shaftGeo, marbleAshlarMat);
    shaft.position.y = 0.45 + (height - 0.9) * 0.5;
    shaft.castShadow = true;
    shaft.receiveShadow = true;

    const capRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.98, 0.08, 8, 18), goldBronzeMat);
    capRing.rotation.x = Math.PI / 2;
    capRing.position.y = height - 0.48;

    const capGeo = remapUvBand(new THREE.BoxGeometry(radius * 2.55, 0.42, radius * 2.55), 0.52, 0.74);
    const cap = new THREE.Mesh(capGeo, marbleAshlarMat);
    cap.position.y = height - 0.21;
    cap.castShadow = true;
    cap.receiveShadow = true;

    g.add(plinth, shaft, capRing, cap);
    scene.add(g);
    shadowOccluders.push(shaft, cap, plinth);
    if (collide) {
      physics.addStaticCylinder(x, baseY + height * 0.5, z, height * 0.5, radius * 1.05);
    }
    return g;
  };

  // ============================================================================
  // 4. OPENING SOUTH SUNDIAL OVERLOOK (z = 46, y = 9.6)
  // ============================================================================
  {
    const sy = LANDMARKS.openingSundial.y;
    const sz = LANDMARKS.openingSundial.z;
    // Inlaid Celestia Astrolabe Floor Disc
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.6, 0.22, 36), zodiacMat);
    disc.position.set(0, sy + 0.04, sz);
    disc.receiveShadow = true;
    scene.add(disc);

    // Gnomon bronze sundial blade casting crisp real-time shadow across the mosaic!
    const gnomonGeo = new THREE.ConeGeometry(0.18, 2.3, 4);
    const gnomon = new THREE.Mesh(gnomonGeo, goldBronzeMat);
    gnomon.position.set(0, sy + 1.15, sz);
    gnomon.rotation.x = -0.32;
    gnomon.castShadow = true;
    scene.add(gnomon);
    shadowOccluders.push(gnomon);

    // Framing ivory marble balustrade & flanking columns pointing North toward Zenith Sanctuary
    addFlutedColumn(-5.8, sy - 0.2, sz - 2.2, 5.2, 0.46);
    addFlutedColumn(5.8, sy - 0.2, sz - 2.2, 5.2, 0.46);
    // Low side marble rails (never blocking center stair vista!)
    addMarbleBox(-4.2, sy + 0.55, sz + 3.2, 3.6, 0.9, 0.45, { band: 'cornice' });
    addMarbleBox(4.2, sy + 0.55, sz + 3.2, 3.6, 0.9, 0.45, { band: 'cornice' });
  }

  // ============================================================================
  // 5. CENTRAL HUB: ZENITH SANCTUARY (天顶圣坛, 0, 1.95, 0)
  // True Sea-Level Courtyard + Isolated Tidal Rock Pool + Shaded Center Vent +
  // Enclosed 2nd-Floor Cupola (Prevents Outside Glide-Bypass!) + 3 Giant Rings!
  // ============================================================================
  {
    const cy = LANDMARKS.zenithCenter.y; // 1.95m
    const upperY = LANDMARKS.zenithUpperDeckY; // 11.2m

    // Grand inlaid Zodiac Mosaic Courtyard Floor with REAL circular cutout over the Tidal Rock Pool (5.0, -3.8)!
    const px = LANDMARKS.zenithPool.x;
    const pz = LANDMARKS.zenithPool.z;
    const mosaicShape = new THREE.Shape();
    mosaicShape.absarc(0, 0, 15.6, 0, Math.PI * 2, false);
    const poolHole = new THREE.Path();
    // Shape is rotated -PI/2 around X -> shape (x, y) maps to world (x, 0, -y)!
    poolHole.absarc(px, -pz, 1.38, 0, Math.PI * 2, true);
    mosaicShape.holes.push(poolHole);
    const mosaicGeo = new THREE.ShapeGeometry(mosaicShape, 48);
    // Normalize Planar UVs cleanly to [0, 1] across the 31.2m medallion
    const mPos = mosaicGeo.getAttribute('position');
    const mUv = new Float32Array(mPos.count * 2);
    for (let i = 0; i < mPos.count; i += 1) {
      mUv[i * 2] = (mPos.getX(i) + 15.6) / 31.2;
      mUv[i * 2 + 1] = (mPos.getY(i) + 15.6) / 31.2;
    }
    mosaicGeo.setAttribute('uv', new THREE.BufferAttribute(mUv, 2));
    const mosaicRing = new THREE.Mesh(mosaicGeo, zodiacMat);
    mosaicRing.rotation.x = -Math.PI / 2;
    mosaicRing.position.set(0, cy + 0.04, 0);
    mosaicRing.receiveShadow = true;
    scene.add(mosaicRing);

    // Carved Stone Rim around Isolated Tidal Rock Pool at (5.0, -3.8)
    const poolRim = new THREE.Mesh(new THREE.TorusGeometry(1.44, 0.24, 10, 28), marbleAshlarMat);
    poolRim.rotation.x = Math.PI / 2;
    poolRim.position.set(px, cy + 0.12, pz);
    poolRim.castShadow = true;
    poolRim.receiveShadow = true;
    scene.add(poolRim);

    // 10 Grand Fluted Columns on radius 11.6m (leaving WIDE sunlit arches on South & East!)
    for (let i = 0; i < 10; i += 1) {
      const ang = (i / 10) * Math.PI * 2 + Math.PI / 10;
      const cx = Math.sin(ang) * 11.6;
      const cz = Math.cos(ang) * 11.6;
      addFlutedColumn(cx, cy - 0.15, cz, upperY - cy, 0.62, true);
    }

    // 2nd-Floor Ring Deck (y = 11.2m) with EXACT central 3.5m vertical skylight chimney hole!
    // Built from 12 trapezoidal ring segments so the central chimney is 100% physically open
    // while outer ring supports walking AND casts crisp permanent shade onto the central Obsidian Vent!
    const deckInnerR = 3.5;
    const deckOuterR = 12.6;
    const deckSegs = 16;
    const deckShape = new THREE.Shape();
    deckShape.absarc(0, 0, deckOuterR, 0, Math.PI * 2, false);
    const chimneyHole = new THREE.Path();
    chimneyHole.absarc(0, 0, deckInnerR, 0, Math.PI * 2, true);
    deckShape.holes.push(chimneyHole);

    const deckGeo = new THREE.ExtrudeGeometry(deckShape, { depth: 0.72, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, curveSegments: 32 });
    deckGeo.rotateX(Math.PI / 2);
    const deckMesh = new THREE.Mesh(deckGeo, marbleAshlarMat);
    deckMesh.position.set(0, upperY + 0.05, 0);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    scene.add(deckMesh);
    shadowOccluders.push(deckMesh);

    // Permanent shade soffit canopy ring specifically guaranteeing the central Obsidian Vent stays in cool shade
    // while Mirror 2 (at x=7.8, z=1.8) has a crystal-clear angled line-of-sight under the deck onto (0, 1.95, 0)!
    const shadeCanopy = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.4, 0.35, 24), marbleAshlarMat);
    shadeCanopy.position.set(0, 21.8, 0);
    shadeCanopy.castShadow = true;
    scene.add(shadeCanopy);
    shadowOccluders.push(shadeCanopy);

    // Static Physics Floor Ring Segments for 2nd-floor deck (leaving center r < 3.4m wide open for thermal ascent!)
    for (let i = 0; i < deckSegs; i += 1) {
      const a = (i / deckSegs) * Math.PI * 2;
      const midR = (deckInnerR + deckOuterR) * 0.5;
      const radialThick = (deckOuterR - deckInnerR) * 0.5;
      const arcW = (2 * Math.PI * midR) / deckSegs * 0.58;
      physics.addStaticBox(
        Math.sin(a) * midR,
        upperY - 0.3,
        Math.cos(a) * midR,
        arcW,
        0.38,
        radialThick,
        a,
      );
    }

    // ENCLOSED 2ND-FLOOR OPENWORK MARBLE CUPOLA / DOME (Prevents outside glide-bypass into 2nd floor!)
    // Offset by half-step (+0.5) so due North (a = PI) forms a GRAND SYMMETRICAL VIEWING ARCHWAY
    // framing the North Broken Arch & Polaris instead of placing a pillar dead-center!
    const cupolaR = 11.4;
    const cupolaH = 9.8;
    for (let i = 0; i < 20; i += 1) {
      const a = ((i + 0.5) / 20) * Math.PI * 2;
      const rx = Math.sin(a) * cupolaR;
      const rz = Math.cos(a) * cupolaR;
      const rib = new THREE.Mesh(
        remapUvBand(new THREE.BoxGeometry(0.56, cupolaH, 0.56), 0.26, 0.49),
        marbleAshlarMat,
      );
      rib.position.set(rx, upperY + cupolaH * 0.5, rz);
      rib.rotation.y = a;
      rib.castShadow = true;
      rib.receiveShadow = true;
      scene.add(rib);
      shadowOccluders.push(rib);

      // Tall slim physics barrier panels bridging every rib gap so players CANNOT glide in from outside hills!
      const nextA = ((i + 1.0) / 20) * Math.PI * 2;
      const chordW = (2 * Math.PI * cupolaR) / 20 * 0.55;
      physics.addStaticBox(
        Math.sin(nextA) * cupolaR,
        upperY + cupolaH * 0.5,
        Math.cos(nextA) * cupolaR,
        chordW,
        cupolaH * 0.5,
        0.38,
        nextA,
      );

      // Curved upper dome ribs converging cleanly toward the gilded crown oculus at y = 22.0m
      if (i % 2 === 0) {
        const archCurve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(rx, upperY + cupolaH - 0.2, rz),
          new THREE.Vector3(rx * 0.68, upperY + cupolaH + 3.4, rz * 0.68),
          new THREE.Vector3(Math.sin(a) * 4.2, 22.0, Math.cos(a) * 4.2),
        );
        const archTube = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 12, 0.34, 8, false), marbleAshlarMat);
        archTube.castShadow = true;
        scene.add(archTube);
        shadowOccluders.push(archTube);
      }
    }

    // Gilded Cupola Cornice & Dome Cap Physics (prevents dropping through dome top!)
    const corniceRing = new THREE.Mesh(new THREE.TorusGeometry(cupolaR, 0.58, 12, 40), goldBronzeMat);
    corniceRing.rotation.x = Math.PI / 2;
    corniceRing.position.y = upperY + cupolaH;
    scene.add(corniceRing);
    physics.addStaticCylinder(0, 22.0, 0, 0.6, 11.8); // Solid dome roof collider!

    // Gilded Sighting Pedestal on 2nd-floor North side (0, 11.2, -7.2) facing North (-Z)!
    const oculusRing = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.085, 10, 28), goldBronzeMat);
    oculusRing.position.set(0, upperY + 1.75, -8.5);
    scene.add(oculusRing);
    const oculusBase = addMarbleBox(0, upperY + 0.45, -8.5, 1.4, 0.9, 0.9, { band: 'frieze', occluder: false });
    oculusBase.receiveShadow = true;

    // THREE COLOSSAL FLOATING GILDED ASTROLABE RINGS orbiting Zenith Sanctuary!
    const ringConfigs = [
      { r: 15.8, tube: 0.44, y: 15.6, tiltX: 0.26, tiltZ: 0.14 },
      { r: 18.8, tube: 0.48, y: 16.4, tiltX: -0.22, tiltZ: 0.28 },
      { r: 21.8, tube: 0.52, y: 17.2, tiltX: 0.16, tiltZ: -0.24 },
    ];
    for (let idx = 0; idx < ringConfigs.length; idx += 1) {
      const cfg = ringConfigs[idx];
      const rg = new THREE.Group();
      rg.position.set(0, cfg.y, 0);
      rg.rotation.set(cfg.tiltX, idx * 1.1, cfg.tiltZ);

      // Ring with deliberate alignment crescent arc & gilded star-beads!
      const arc = new THREE.Mesh(new THREE.TorusGeometry(cfg.r, cfg.tube, 12, 56, Math.PI * 1.84), goldBronzeMat);
      arc.rotation.x = Math.PI / 2;
      arc.castShadow = false;
      rg.add(arc);

      // Luminous inner star-rail stripe
      const innerTrail = new THREE.Mesh(
        new THREE.TorusGeometry(cfg.r - 0.55, 0.11, 8, 56, Math.PI * 1.84),
        new THREE.MeshBasicMaterial({ color: '#ffe594' }),
      );
      innerTrail.rotation.x = Math.PI / 2;
      rg.add(innerTrail);

      // 4 diamond star-nodes spaced along each ring
      for (let k = 0; k < 4; k += 1) {
        const na = (k / 4) * Math.PI * 1.7 + 0.2;
        const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 0), goldBronzeMat);
        star.position.set(Math.cos(na) * cfg.r, 0, Math.sin(na) * cfg.r);
        rg.add(star);
      }

      scene.add(rg);
      zenithRings.push(rg);
    }
  }

  // ============================================================================
  // 6. REGIONAL ARCHITECTURE, MODULAR CLIFFS, SEA CAVE & 4 STAR-BEACONS
  // ============================================================================

  // Helper: Star-Beacon Obelisk (one per region; ignites dramatically when region Twist is solved!)
  const addStarBeacon = (id: string, x: number, z: number) => {
    const by = sampleTerrainHeight(x, z);
    addFlutedColumn(x, by - 0.2, z, 6.2, 0.56, true);
    const brazier = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.65, 0.6, 12), goldBronzeMat);
    brazier.position.set(x, by + 6.25, z);
    scene.add(brazier);

    const flame = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.75, 1),
      new THREE.MeshBasicMaterial({ color: '#45546b' }),
    );
    flame.position.set(x, by + 7.45, z);
    flame.scale.set(0.75, 1.45, 0.75);
    scene.add(flame);
    beaconFlames.set(id, flame);
  };

  // --- REGION 1 (EAST): Sunlit Terraces (Law A) ---
  {
    // A2 Confirm: Carved Marble Shadow Arch shading the left reference Shadow-Lotus!
    const e2y = LANDMARKS.eastConfirm.y;
    addFlutedColumn(39.0, e2y - 0.2, 4.2, 4.2, 0.44);
    addFlutedColumn(43.2, e2y - 0.2, 4.2, 4.2, 0.44);
    // Wide solid roof lintel casting crisp deep shade directly over left Shadow-Lotus (41.0, e2y, 4.2)!
    addMarbleBox(41.1, e2y + 4.25, 4.2, 5.4, 0.9, 3.4, { band: 'frieze' });

    // A3 Twist: Tall 10m Gnomon Obelisk + gleaming inlaid Brass Meridian Channel straight to Shadow-Lotus!
    const e3y = LANDMARKS.eastTwist.y;
    const obX = 41.2;
    const obZ = -12.0;
    const obelisk = new THREE.Mesh(
      remapUvBand(new THREE.CylinderGeometry(0.45, 1.15, 10.8, 4), 0.26, 0.49),
      marbleAshlarMat,
    );
    obelisk.position.set(obX, e3y + 5.2, obZ);
    obelisk.rotation.y = Math.PI / 4;
    obelisk.castShadow = true;
    obelisk.receiveShadow = true;
    scene.add(obelisk);
    shadowOccluders.push(obelisk);
    physics.addStaticBox(obX, e3y + 5.2, obZ, 0.95, 5.2, 0.95);

    const obCap = new THREE.Mesh(new THREE.ConeGeometry(0.64, 1.4, 4), goldBronzeMat);
    obCap.position.set(obX, e3y + 11.2, obZ);
    obCap.rotation.y = Math.PI / 4;
    obCap.castShadow = true;
    scene.add(obCap);
    shadowOccluders.push(obCap);

    // Gleaming inlaid brass meridian sundial groove from Obelisk (41.2, -12.0) due East-Northeast to Shadow-Lotus (50.0, -14.2)!
    const channelLen = Math.hypot(50.0 - obX, -14.2 - obZ);
    const channelAng = Math.atan2(50.0 - obX, -14.2 - obZ);
    const brassChannel = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, channelLen), goldBronzeMat);
    brassChannel.position.set((obX + 50.0) * 0.5, e3y + 0.05, (obZ - 14.2) * 0.5);
    brassChannel.rotation.y = channelAng;
    scene.add(brassChannel);

    addStarBeacon('east', 53.5, -15.5);
  }

  // --- REGION 2 (SOUTHWEST): Aeolian Cliffs & Modular Sea Cave (Law B) ---
  {
    // B2 Confirm: Solid Acoustic-Blocking Marble Wall separating Aeolian Pipe (-40.5, 25.5) from Target Crystal (-48.5, 22.0)!
    const sw2y = LANDMARKS.swConfirm.y;
    addMarbleBox(-44.4, sw2y + 2.4, 23.8, 1.1, 4.8, 7.6, { rotY: 0.38, band: 'ashlar' });
    addMarbleBox(-44.4, sw2y + 4.95, 23.8, 1.35, 0.5, 8.0, { rotY: 0.38, band: 'frieze', collide: false });

    // B3 Twist: REAL MODULAR OVERHANGING SEA CAVE at (-46, 0.15, 7) using faceted cliff slabs!
    const caveRockGeo = buildFacetedRockGeometry(3.7);
    const caveSlabs: [number, number, number, number, number, number, number][] = [
      [-51.8, 3.8, 7.0, 4.2, 5.2, 6.2, 0.2],   // West wall
      [-46.2, 4.5, 1.4, 6.5, 5.5, 3.6, -0.15], // North back wall
      [-40.5, 3.8, 5.2, 3.6, 5.0, 4.2, 0.4],   // East cave flank
      [-46.4, 7.8, 6.5, 7.8, 2.2, 6.8, 0.1],   // Dramatic Overhanging Sea-Cave Roof!
    ];
    for (const [rx, ry, rz, sx, sy, sz, rotY] of caveSlabs) {
      const slab = new THREE.Mesh(caveRockGeo, cliffRockMat);
      slab.position.set(rx, ry, rz);
      slab.scale.set(sx, sy, sz);
      slab.rotation.y = rotY;
      slab.castShadow = true;
      slab.receiveShadow = true;
      scene.add(slab);
      shadowOccluders.push(slab);
      physics.addStaticBox(rx, ry, rz, sx * 0.72, sy * 0.65, sz * 0.72, rotY);
    }

    addStarBeacon('southwest', -50.5, 17.5);
  }

  // --- REGION 3 (NORTHWEST): Jade Tide Basin & Thermal Pergola (Law C) ---
  {
    // C1 Teach: Marble Pergola casting crisp permanent shade over Vent B (-29.5, 3.2, -16.0)
    // right next to sunlit roaring Vent A (-23.2, 3.2, -16.0)!
    const nw1y = LANDMARKS.nwTeach.y;
    addFlutedColumn(-31.8, nw1y - 0.15, -18.0, 4.4, 0.38);
    addFlutedColumn(-27.2, nw1y - 0.15, -18.0, 4.4, 0.38);
    addFlutedColumn(-31.8, nw1y - 0.15, -14.0, 4.4, 0.38);
    addFlutedColumn(-27.2, nw1y - 0.15, -14.0, 4.4, 0.38);
    addMarbleBox(-29.5, nw1y + 4.45, -16.0, 5.8, 0.75, 5.4, { band: 'frieze' });

    // C3 Twist: Tall overhanging cliff wall casting crisp shade onto Canyon Obsidian Vent (-34, 5.4, -44)!
    addMarbleBox(-34.0, 12.6, -40.2, 8.2, 4.2, 3.6, { band: 'ashlar' });
    addFlutedColumn(-37.8, 5.2, -40.2, 6.2, 0.55);
    addFlutedColumn(-30.2, 5.2, -40.2, 6.2, 0.55);

    addStarBeacon('northwest', -44.0, -40.5);
  }

  // --- REGION 4 (NORTH): Broken Horizon Gallery (Law D — Perspective & Reflection) ---
  // Back-projected precision anchors so when standing at each Sighting Aperture looking through
  // Star-Gaze Focus, scattered 3D broken stone fragments SNAP into radiant Star-Rings!
  const d1IdealEye = new THREE.Vector3(26.0, LANDMARKS.northTeach.y + 1.65, -31.8);
  const d1Anchors: THREE.Vector3[] = [];
  {
    const n1y = LANDMARKS.northTeach.y;
    // Physical Stone Sighting Aperture at D1 Teach
    const apRing = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.09, 10, 26), goldBronzeMat);
    apRing.position.set(26.0, n1y + 1.65, -33.2);
    scene.add(apRing);
    addMarbleBox(26.0, n1y + 0.42, -33.2, 1.2, 0.84, 0.7, { band: 'frieze', occluder: false });

    // Two disjoint marble arch halves placed at DIFFERENT depths (z = -38.5 vs z = -43.5),
    // exact perspective-scaled from d1IdealEye so they align into ONE perfect golden circle!
    const centerDir = new THREE.Vector3(0, 0.14, -1).normalize();
    const nearDist = 7.0;
    const farDist = 12.6;
    const baseRadius = 1.65;

    const buildArcHalf = (dist: number, startAng: number, endAng: number) => {
      const scale = dist / nearDist;
      const center = d1IdealEye.clone().addScaledVector(centerDir, dist);
      const r = baseRadius * scale;
      const g = new THREE.Group();
      g.position.copy(center);
      const stoneArc = new THREE.Mesh(new THREE.TorusGeometry(r, 0.24 * scale, 10, 24, endAng - startAng), marbleAshlarMat);
      stoneArc.rotation.z = startAng;
      stoneArc.castShadow = true;
      const goldFiligree = new THREE.Mesh(new THREE.TorusGeometry(r, 0.08 * scale, 8, 24, endAng - startAng), glowCircuitMat);
      goldFiligree.rotation.z = startAng;
      goldFiligree.position.z = 0.22 * scale;
      g.add(stoneArc, goldFiligree);
      scene.add(g);

      // Anchor point at midpoint of arc edge to verify screen-space overlap!
      const midA = (startAng + endAng) * 0.5;
      d1Anchors.push(center.clone().add(new THREE.Vector3(Math.cos(midA) * r, Math.sin(midA) * r, 0)));
    };
    buildArcHalf(nearDist, 0.0, Math.PI);
    buildArcHalf(farDist, Math.PI, Math.PI * 2);
  }

  // D2 Confirm: Mirror Water Dish elevated on a crisp flat circular marble dais (zero slope clipping!)
  const mirrorDishCenter = new THREE.Vector3(10.0, LANDMARKS.northMirrorDish.y + 0.62, -45.5);
  const mirrorDishRadius = 4.15;
  const d2IdealEye = new THREE.Vector3(10.0, LANDMARKS.northMirrorDish.y + 2.05, -40.0);
  const d2RealAnchors: THREE.Vector3[] = [];
  let mirrorDishDais!: THREE.Mesh;
  {
    const n2y = LANDMARKS.northMirrorDish.y + 0.56;
    // Flat elevated marble circular dais supporting the full basin cleanly above surrounding slopes
    mirrorDishDais = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.5, 1.2, 40), marbleAshlarMat);
    mirrorDishDais.position.set(mirrorDishCenter.x, n2y - 0.58, mirrorDishCenter.z);
    mirrorDishDais.receiveShadow = true;
    scene.add(mirrorDishDais);
    physics.addStaticCylinder(mirrorDishCenter.x, n2y - 0.58, mirrorDishCenter.z, 0.6, 5.2);

    // Ornate carved stone basin rim framing the mirror pool
    const dishRim = new THREE.Mesh(new THREE.TorusGeometry(mirrorDishRadius + 0.2, 0.26, 10, 40), marbleAshlarMat);
    dishRim.rotation.x = Math.PI / 2;
    dishRim.position.set(mirrorDishCenter.x, n2y + 0.14, mirrorDishCenter.z);
    scene.add(dishRim);

    // Physical Sighting Aperture on South edge looking slightly down onto the calm mirror dish
    const ap2 = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.08, 10, 24), goldBronzeMat);
    ap2.position.set(10.0, n2y + 1.5, -41.1);
    ap2.rotation.x = 0.25;
    scene.add(ap2);

    // Upper HALF of a gilded celestial arch standing on the North rim of the Mirror Water Dish!
    const archCenter = new THREE.Vector3(10.0, n2y + 0.12, -49.5);
    const upperArch = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.34, 10, 28, Math.PI), marbleAshlarMat);
    upperArch.position.copy(archCenter);
    upperArch.castShadow = true;
    const upperGold = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.11, 8, 28, Math.PI), glowCircuitMat);
    upperGold.position.set(archCenter.x, archCenter.y, archCenter.z + 0.32);
    scene.add(upperArch, upperGold);

    // Center star spire tip
    const tipStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.35, 0), glowCircuitMat);
    tipStar.position.set(10.0, n2y + 2.82, -49.2);
    scene.add(tipStar);

    d2RealAnchors.push(
      new THREE.Vector3(10.0, n2y + 2.78, -49.2),
      new THREE.Vector3(7.4, n2y + 0.25, -49.2),
      new THREE.Vector3(12.6, n2y + 0.25, -49.2),
    );
  }

  // D3 Twist: Grand North Celestial Overlook (0, 18.2, -52) looking South across Zenith Sanctuary!
  const d3IdealEye = new THREE.Vector3(0, LANDMARKS.northOverlook.y + 1.65, -52.5);
  const d3Anchors: THREE.Vector3[] = [];
  {
    const n3y = LANDMARKS.northOverlook.y;
    // Grand Monumental North Arch Frame crowning the northern peak (visible from South Spawn!)
    addFlutedColumn(-4.4, n3y - 0.2, -48.0, 7.4, 0.58);
    addFlutedColumn(4.4, n3y - 0.2, -48.0, 7.4, 0.58);
    const grandArch = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.55, 12, 32, Math.PI), marbleAshlarMat);
    grandArch.position.set(0, n3y + 7.1, -48.0);
    grandArch.castShadow = true;
    scene.add(grandArch);
    const grandGoldArc = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.14, 8, 32, Math.PI), glowCircuitMat);
    grandGoldArc.position.set(0, n3y + 7.1, -47.4);
    scene.add(grandGoldArc);

    // North Sighting Oculus pointing South directly through Zenith Sanctuary!
    const oculusS = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.085, 10, 26), goldBronzeMat);
    oculusS.position.set(0, n3y + 1.65, -51.0);
    scene.add(oculusS);
    d3Anchors.push(
      new THREE.Vector3(0, n3y + 1.65, -51.0),
      new THREE.Vector3(0, 16.4, 0), // Exact center of Zenith Sanctuary's 3 floating rings!
    );

    addStarBeacon('north', -7.2, -51.0);
  }

  // Zenith Final Alignment Target (2nd-floor Resonance Chamber looking North through Grand North Arch to Polaris!)
  const zenithFinalIdealEye = new THREE.Vector3(0, LANDMARKS.zenithUpperDeckY + 1.65, -7.2);
  const zenithFinalAnchors = [
    new THREE.Vector3(0, LANDMARKS.zenithUpperDeckY + 1.75, -8.5), // Sanctuary North Oculus
    new THREE.Vector3(0, LANDMARKS.northOverlook.y + 7.1, -48.0),  // Grand North Arch Crown
    new THREE.Vector3(0, 48.0, -170.0),                            // Luminous Northern Polaris in Sky Dome!
  ];

  // ============================================================================
  // 7. MODULAR FACETED CLIFF SLABS & DISTANT SEA-STACKS (InstancedMesh!)
  // ============================================================================
  {
    const cliffGeo = buildFacetedRockGeometry(1.3);
    const cliffTransforms: { pos: THREE.Vector3; scale: THREE.Vector3; rot: THREE.Euler }[] = [];

    // Sculpted coastal cliff buttresses around island perimeter — STRICTLY clear of ALL landmarks & spawn!
    const keepClear: [number, number, number][] = [
      [0, 54, 18],      // South Spawn & Sundial Overlook
      [0, 0, 22],       // Zenith Sanctuary
      [32, 24, 14],     // East Teach
      [44, 7, 14],      // East Confirm
      [46, -12, 16],    // East Twist
      [-28, 34, 14],    // SW Teach
      [-44, 24, 14],    // SW Confirm
      [-46, 7, 14],     // SW Sea Cave
      [-38, -26, 15],   // NW Basin
      [-34, -44, 14],   // NW Canyon
      [26, -36, 14],    // North Teach
      [10, -45, 14],    // North Mirror Dish
      [0, -52, 16],     // North Overlook
    ];

    for (let i = 0; i < 42; i += 1) {
      const ang = (i / 42) * Math.PI * 2 + (rng() - 0.5) * 0.08;
      if (ang > 3.0 && ang < 3.65) continue;
      const dist = 58 + rng() * 11;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      if (keepClear.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) continue;
      const y = sampleTerrainHeight(x, z);
      if (y < -2.2 || y > 12) continue;
      cliffTransforms.push({
        pos: new THREE.Vector3(x, y - 1.2, z),
        scale: new THREE.Vector3(3.4 + rng() * 3.6, 2.8 + rng() * 3.4, 3.0 + rng() * 3.2),
        rot: new THREE.Euler((rng() - 0.5) * 0.2, rng() * Math.PI * 2, (rng() - 0.5) * 0.2),
      });
    }

    // Scenic distant Genshin horizon sea-stacks firmly rooted deep beneath the ocean (ZERO floating rocks!)
    for (let i = 0; i < 16; i += 1) {
      const ang = (i / 16) * Math.PI * 2 + 0.17;
      const dist = 112 + rng() * 52;
      const sy = 10 + rng() * 15;
      cliffTransforms.push({
        pos: new THREE.Vector3(Math.cos(ang) * dist, -2.5 + sy * 0.25, Math.sin(ang) * dist),
        scale: new THREE.Vector3(8 + rng() * 10, sy, 8 + rng() * 10),
        rot: new THREE.Euler(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.14),
      });
    }

    const cliffInst = new THREE.InstancedMesh(cliffGeo, cliffRockMat, cliffTransforms.length);
    cliffInst.castShadow = false; // Perimeter cliffs don't cast puzzle shadows; skipping cuts shadow-pass load!
    cliffInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    cliffTransforms.forEach((tr, i) => {
      dummy.position.copy(tr.pos);
      dummy.scale.copy(tr.scale);
      dummy.rotation.copy(tr.rot);
      dummy.updateMatrix();
      cliffInst.setMatrixAt(i, dummy.matrix);
    });
    cliffInst.instanceMatrix.needsUpdate = true;
    scene.add(cliffInst);
  }

  // ============================================================================
  // 8. STYLIZED GENSHIN TREES (Curved Trunks + Normal-Transferred Pillowy Leaf Atlas)
  // Carefully placed clear of optical puzzle shadow sweep paths!
  // ============================================================================
  {
    const treePositions: [number, number, number][] = [
      // South Overlook framing trees (creates gorgeous Genshin opening composition!)
      [-10.5, 53.5, 1.18],
      [11.2, 52.0, 1.12],
      [-16.0, 44.5, 1.05],
      [16.5, 42.5, 0.96],
      // East meadow perimeter (safely clear of optical mirrors/obelisks!)
      [24.0, 35.0, 1.1],
      [53.5, 22.0, 1.15],
      [56.0, 4.0, 1.05],
      [57.5, -6.5, 0.98],
      [35.5, -24.5, 1.12],
      // Southwest cliffs
      [-21.0, 46.0, 1.04],
      [-37.5, 42.0, 1.14],
      [-55.0, 31.0, 1.08],
      [-56.0, 18.0, 0.95],
      // Northwest lush jade lagoon pines/oaks
      [-17.5, -23.0, 1.02],
      [-53.5, -25.0, 1.12],
      [-54.5, -39.0, 1.08],
      [-26.0, -52.5, 1.16],
      // North Broken Gallery flanking ridge trees
      [-18.0, -55.0, 1.1],
      [18.5, -52.0, 1.06],
      [36.5, -42.0, 1.15],
      [21.0, -21.0, 0.95],
      [-15.5, 21.5, 0.92],
      [19.5, 25.0, 0.96],
    ];

    const barkMat = createGenshinToonMaterial(shared, {
      color: '#6b4e3d',
      shadowTint: '#3e3348',
      rimColor: '#ffdcb4',
      rimStrength: 0.24,
    });
    const canopyGeo = buildTreeCanopyClusterGeometry();
    const canopyMat = createLeafCanopyMaterial(shared, textures.leafAtlas);
    const validTreePositions = treePositions.filter(([tx, tz]) => sampleTerrainNormal(tx, tz).y > 0.84);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, validTreePositions.length);
    canopyInst.castShadow = false; // Zero interference with optical puzzles + crisp 60 FPS!
    canopyInst.receiveShadow = false;

    const canopyTints = new Float32Array(validTreePositions.length * 3);
    const dummy = new THREE.Object3D();

    validTreePositions.forEach(([tx, tz, scale], i) => {
      const ty = sampleTerrainHeight(tx, tz);
      const leanX = (rng() - 0.5) * 1.1;
      const leanZ = (rng() - 0.5) * 1.1;
      const h = 4.6 * scale;

      // Sculpted organic curved trunk
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.3, 0),
        new THREE.Vector3(leanX * 0.35, h * 0.42, leanZ * 0.35),
        new THREE.Vector3(leanX * 0.85, h * 0.82, leanZ * 0.85),
        new THREE.Vector3(leanX, h, leanZ),
      ]);
      const trunkGeo = new THREE.TubeGeometry(curve, 8, 0.32 * scale, 8, false);
      // Taper trunk radius upward cleanly
      const tPos = trunkGeo.getAttribute('position');
      for (let v = 0; v < tPos.count; v += 1) {
        const py = tPos.getY(v);
        const frac = THREE.MathUtils.clamp(py / h, 0, 1);
        const cPt = curve.getPoint(frac);
        const taper = 1.0 - frac * 0.52;
        tPos.setXYZ(
          v,
          cPt.x + (tPos.getX(v) - cPt.x) * taper,
          py,
          cPt.z + (tPos.getZ(v) - cPt.z) * taper,
        );
      }
      trunkGeo.computeVertexNormals();
      const trunk = new THREE.Mesh(trunkGeo, barkMat);
      trunk.position.set(tx, ty, tz);
      trunk.castShadow = false;
      trunk.receiveShadow = true;
      scene.add(trunk);

      // 2 secondary boughs reaching into canopy
      for (let b = 0; b < 2; b += 1) {
        const ba = rng() * Math.PI * 2;
        const bCurve = new THREE.LineCurve3(
          new THREE.Vector3(leanX * 0.7, h * 0.72, leanZ * 0.7),
          new THREE.Vector3(leanX + Math.cos(ba) * 1.2 * scale, h + 0.35 * scale, leanZ + Math.sin(ba) * 1.2 * scale),
        );
        const bMesh = new THREE.Mesh(new THREE.TubeGeometry(bCurve, 4, 0.14 * scale, 6, false), barkMat);
        bMesh.position.set(tx, ty, tz);
        scene.add(bMesh);
      }

      physics.addStaticCylinder(tx, ty + 1.6, tz, 1.6, 0.38 * scale);

      // Position instanced pillowy painted leaf cluster at crown
      dummy.position.set(tx + leanX, ty + h + 0.1 * scale, tz + leanZ);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.setScalar(1.38 * scale);
      dummy.updateMatrix();
      canopyInst.setMatrixAt(i, dummy.matrix);

      // Subtle Genshin seasonal leaf variation (spring emerald, golden-green, cool jade)
      const tintChoice = i % 3;
      const col = new THREE.Color(
        tintChoice === 0 ? '#d8ffbc' : tintChoice === 1 ? '#fff2b0' : '#b8f7dc',
      );
      canopyTints[i * 3] = col.r;
      canopyTints[i * 3 + 1] = col.g;
      canopyTints[i * 3 + 2] = col.b;
    });

    canopyGeo.setAttribute('aCanopyTint', new THREE.InstancedBufferAttribute(canopyTints, 3));
    canopyInst.instanceMatrix.needsUpdate = true;
    scene.add(canopyInst);
  }

  // ============================================================================
  // 9. GPU-INSTANCED SWAYING GRASS CLUMPS (4 FRUSTUM-CULLED QUADRANTS!) & WILDFLOWERS
  // ============================================================================
  {
    const maxClumps = 2300;
    const baseGrassGeo = buildGrassClumpGeometry();
    const grassMat = createGrassMaterial(shared);

    // Partition grass cleanly into 4 quadrants so GPU frustum culling skips 50-75% of off-screen grass!
    const quadData: { mats: THREE.Matrix4[]; baseC: number[]; tipC: number[] }[] = [
      { mats: [], baseC: [], tipC: [] },
      { mats: [], baseC: [], tipC: [] },
      { mats: [], baseC: [], tipC: [] },
      { mats: [], baseC: [], tipC: [] },
    ];
    const allMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const tmpN = new THREE.Vector3();
    const baseCol = new THREE.Color();
    const tipCol = new THREE.Color();

    let attempts = 0;
    while (allMatrices.length < maxClumps && attempts < 18000) {
      attempts += 1;
      const x = (rng() - 0.5) * (ISLAND_SIZE - 26);
      const z = (rng() - 0.5) * (ISLAND_SIZE - 26);
      const y = sampleTerrainHeight(x, z);
      if (y < 2.65) continue;
      if (sampleSurfaceMaterial(x, z, 0) !== 'grass') continue;
      sampleTerrainNormal(x, z, tmpN);
      if (tmpN.y < 0.82) continue;

      dummy.position.set(x, y - 0.04, z);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      const sc = 0.88 + rng() * 0.65;
      dummy.scale.set(sc, sc * (0.85 + rng() * 0.42), sc);
      dummy.updateMatrix();
      const matCopy = dummy.matrix.clone();
      allMatrices.push(matCopy);

      const qIdx = (x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0);
      const q = quadData[qIdx];
      q.mats.push(matCopy);

      const warmShift = rng();
      baseCol.set('#3d7f46').lerp(new THREE.Color('#2f6e52'), warmShift * 0.45);
      tipCol.set('#9fe05a').lerp(new THREE.Color('#d2eb6c'), warmShift * 0.65);
      q.baseC.push(baseCol.r, baseCol.g, baseCol.b);
      q.tipC.push(tipCol.r, tipCol.g, tipCol.b);
    }

    const quadCenters: [number, number][] = [
      [-34, -34],
      [34, -34],
      [-34, 34],
      [34, 34],
    ];
    quadData.forEach((q, qi) => {
      if (q.mats.length === 0) return;
      const geo = baseGrassGeo.clone();
      geo.setAttribute('aBaseColor', new THREE.InstancedBufferAttribute(new Float32Array(q.baseC), 3));
      geo.setAttribute('aTipColor', new THREE.InstancedBufferAttribute(new Float32Array(q.tipC), 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(quadCenters[qi][0], 8, quadCenters[qi][1]), 52);
      const inst = new THREE.InstancedMesh(geo, grassMat, q.mats.length);
      inst.castShadow = false;
      inst.receiveShadow = false;
      inst.frustumCulled = true;
      for (let i = 0; i < q.mats.length; i += 1) inst.setMatrixAt(i, q.mats[i]);
      inst.instanceMatrix.needsUpdate = true;
      scene.add(inst);
    });

    // 320 Instanced Glowing Sky-Blue, White & Warm-Gold Wildflowers
    const flowerGeo = new THREE.OctahedronGeometry(0.11, 0);
    flowerGeo.scale(1.1, 0.55, 1.1);
    const flowerMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, Math.min(320, allMatrices.length));
    const flowerPalette = [new THREE.Color('#fffef0'), new THREE.Color('#9be7ff'), new THREE.Color('#ffe478')];
    for (let i = 0; i < flowerInst.count; i += 1) {
      const m = allMatrices[(i * 7) % allMatrices.length];
      const pos = new THREE.Vector3().setFromMatrixPosition(m);
      dummy.position.set(pos.x, pos.y + 0.44, pos.z);
      dummy.rotation.set(0, rng() * Math.PI, 0);
      dummy.scale.setScalar(0.8 + rng() * 0.65);
      dummy.updateMatrix();
      flowerInst.setMatrixAt(i, dummy.matrix);
      flowerInst.setColorAt(i, flowerPalette[i % flowerPalette.length]);
    }
    flowerInst.instanceMatrix.needsUpdate = true;
    if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
    scene.add(flowerInst);
  }

  // ============================================================================
  // 10. DRIFTING GOLDEN STAR-MOTES (100% GPU VERTEX-ANIMATED, ZERO CPU UPLOAD!)
  // ============================================================================
  const moteCount = 260;
  const motePos = new Float32Array(moteCount * 3);
  const moteSeed = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i += 1) {
    const x = (rng() - 0.5) * 130;
    const z = (rng() - 0.5) * 130;
    const y = Math.max(1.5, sampleTerrainHeight(x, z)) + 1.2 + rng() * 14;
    motePos[i * 3] = x;
    motePos[i * 3 + 1] = y;
    motePos[i * 3 + 2] = z;
    moteSeed[i] = i * 1.37;
  }

  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 1));
  const starMotes = new THREE.Points(
    moteGeo,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: shared.uTime,
        uZenithAwakened: shared.uZenithAwakened,
      },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime;
        uniform float uZenithAwakened;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.45 + aSeed) * 1.4;
          p.y += sin(uTime * 0.85 + aSeed * 1.7) * 0.65 + uZenithAwakened * 2.2;
          p.z += cos(uTime * 0.4 + aSeed * 1.1) * 1.4;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(24.0 / max(1.0, -mv.z), 2.5, 11.0);
          vAlpha = 0.55 + 0.35 * sin(uTime * 1.8 + aSeed);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d > 1.0) discard;
          float glow = pow(1.0 - d, 2.2);
          gl_FragColor = vec4(1.0, 0.94, 0.72, glow * vAlpha);
        }
      `,
    }),
  );
  scene.add(starMotes);

  const updateAmbient = (delta: number, elapsed: number, zenithEnergized: number, zenithComplete: boolean) => {
    for (let i = 0; i < zenithRings.length; i += 1) {
      const rg = zenithRings[i];
      if (zenithComplete) {
        rg.rotation.y += delta * (0.45 + i * 0.18);
        rg.rotation.x = THREE.MathUtils.lerp(rg.rotation.x, 0.08 * (i - 1), delta * 2);
        rg.rotation.z = THREE.MathUtils.lerp(rg.rotation.z, 0, delta * 2);
      } else if (zenithEnergized >= 0.95) {
        rg.rotation.y = THREE.MathUtils.lerp(rg.rotation.y, 0, 1 - Math.exp(-delta * 2.5));
        rg.rotation.x = THREE.MathUtils.lerp(rg.rotation.x, (i - 1) * 0.14, 1 - Math.exp(-delta * 2.5));
        rg.rotation.z = THREE.MathUtils.lerp(rg.rotation.z, 0, 1 - Math.exp(-delta * 2.5));
      } else {
        const dir = i % 2 === 0 ? 1 : -1;
        rg.rotation.y += delta * (0.08 + i * 0.035) * dir;
      }
    }

    // Pulse ignited regional Star-Beacon flames
    for (const flame of beaconFlames.values()) {
      flame.rotation.y = elapsed * 1.4;
      if (flame.userData.lit) {
        const s = 1.0 + Math.sin(elapsed * 4.5) * 0.12;
        flame.scale.set(0.85 * s, 1.65 * s, 0.85 * s);
      }
    }
  };

  return {
    terrainData,
    shadowOccluders,
    zenithRings,
    beaconFlames,
    starMotes,
    seaMesh,
    skyMesh,
    perspectiveTargets: {
      d1Anchors,
      d1IdealEye,
      d2RealAnchors,
      d2MirrorY: mirrorDishCenter.y,
      d2IdealEye,
      d3Anchors,
      d3IdealEye,
      zenithFinalAnchors,
      zenithFinalIdealEye,
    },
    mirrorDishCenter,
    mirrorDishRadius,
    mirrorDishDais,
    updateAmbient,
  };
}
