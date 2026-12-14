import * as THREE from 'three';

export const ISLAND_SIZE = 164; // world extends [-82, +82] on X and Z
export const TERRAIN_SEGMENTS = 128; // 128x128 shared by Three.js BufferGeometry AND Rapier trimesh!

export type SurfaceMaterial = 'grass' | 'sand' | 'rock' | 'marble' | 'water';

export interface PlateauDef {
  id: string;
  x: number;
  z: number;
  radius: number;
  blend: number;
  height: number;
  surface?: SurfaceMaterial;
}

export interface RampDef {
  x0: number;
  z0: number;
  h0: number;
  x1: number;
  z1: number;
  h1: number;
  width: number;
  blend: number;
}

/**
 * Exact authored landmarks & walkable plateaus of Astral Spire Isle (璃光星屿).
 * Every puzzle pedestal, mirror, rock cradle, and sightline rests on these exact coordinates.
 */
export const LANDMARKS = {
  southSpawn: new THREE.Vector3(0, 9.6, 56),
  openingSundial: new THREE.Vector3(0, 9.6, 46),
  zenithCenter: new THREE.Vector3(0, 1.95, 0),
  zenithPool: new THREE.Vector3(5.0, 0.2, -3.8),
  zenithUpperDeckY: 11.2,

  // Region 1 (East): Sunlit Terraces — Law A (Optics & Shadow)
  eastTeach: new THREE.Vector3(32, 4.6, 24),
  eastConfirm: new THREE.Vector3(44, 8.8, 7),
  eastTwist: new THREE.Vector3(46, 14.2, -12),

  // Region 2 (Southwest): Aeolian Cliffs — Law B (Acoustics & Water-Pitch)
  swTeach: new THREE.Vector3(-28, 6.2, 34),
  swConfirm: new THREE.Vector3(-44, 9.4, 24),
  swSeaCave: new THREE.Vector3(-46, 0.15, 7),

  // Region 3 (Northwest): Jade Tide Basin — Law C (Buoyancy, Tides & Thermals)
  nwTeach: new THREE.Vector3(-26, 3.2, -16),
  nwBasin: new THREE.Vector3(-38, -0.2, -26),
  nwLedge: new THREE.Vector3(-45, 4.3, -34),
  nwCanyonVent: new THREE.Vector3(-34, 5.4, -44),
  nwMirrorRim: new THREE.Vector3(-24, 7.6, -34),

  // Region 4 (North): Broken Horizon Gallery — Law D (Perspective & Reflection)
  northTeach: new THREE.Vector3(26, 14.5, -36),
  northMirrorDish: new THREE.Vector3(10, 15.0, -45),
  northOverlook: new THREE.Vector3(0, 18.2, -52),
} as const;

const PLATEAUS: PlateauDef[] = [
  // Central Zenith Sanctuary true tidal courtyard (y = 1.95m, outer lagoon floor at y = -0.3m)
  { id: 'central-lagoon', x: 0, z: 0, radius: 24, blend: 9, height: -0.35, surface: 'sand' },
  { id: 'zenith-plaza', x: 0, z: 0, radius: 16.8, blend: 2.2, height: 1.95, surface: 'marble' },

  // South Pier & Opening Sundial Overlook
  { id: 'south-pier', x: 0, z: 53, radius: 12.5, blend: 8.5, height: 9.6, surface: 'grass' },

  // East: Sunlit Terraces (3 stepping tiers)
  { id: 'east-teach', x: 32, z: 24, radius: 10.5, blend: 6.5, height: 4.6, surface: 'grass' },
  { id: 'east-confirm', x: 44, z: 7, radius: 10.5, blend: 6.5, height: 8.8, surface: 'grass' },
  { id: 'east-twist', x: 46, z: -12, radius: 11.5, blend: 7.5, height: 14.2, surface: 'marble' },

  // Southwest: Aeolian Cliffs & Tidal Sea Cave
  { id: 'sw-teach', x: -28, z: 34, radius: 10.0, blend: 6.5, height: 6.2, surface: 'grass' },
  { id: 'sw-confirm', x: -44, z: 24, radius: 10.5, blend: 6.5, height: 9.4, surface: 'grass' },
  { id: 'sw-seacave', x: -46, z: 7, radius: 8.8, blend: 5.0, height: 0.15, surface: 'sand' },

  // Northwest: Jade Tide Basin & Thermal Canyon
  { id: 'nw-teach', x: -26, z: -16, radius: 9.5, blend: 5.5, height: 3.2, surface: 'grass' },
  { id: 'nw-basin', x: -38, z: -26, radius: 9.2, blend: 4.5, height: -0.25, surface: 'sand' },
  { id: 'nw-ledge', x: -46, z: -36, radius: 6.5, blend: 3.2, height: 4.3, surface: 'grass' },
  { id: 'nw-mirror-rim', x: -23, z: -34, radius: 6.8, blend: 4.5, height: 7.6, surface: 'grass' },
  { id: 'nw-canyon-vent', x: -34, z: -44, radius: 6.5, blend: 4.2, height: 5.4, surface: 'rock' },

  // North: Broken Horizon Gallery (grand northern ridge!)
  { id: 'north-west-landing', x: -16, z: -48, radius: 7.5, blend: 5.5, height: 15.2, surface: 'grass' },
  { id: 'north-teach', x: 26, z: -36, radius: 10.0, blend: 6.5, height: 14.5, surface: 'marble' },
  { id: 'north-mirror-dish', x: 10, z: -45, radius: 10.8, blend: 4.5, height: 15.0, surface: 'marble' },
  { id: 'north-overlook', x: 0, z: -52, radius: 8.5, blend: 4.8, height: 18.2, surface: 'marble' },
];

const RAMPS: RampDef[] = [
  // South Overlook -> Zenith Causeway
  { x0: 0, z0: 42, h0: 9.5, x1: 0, z1: 15, h1: 2.0, width: 4.6, blend: 4.0 },
  // South Overlook -> East Teach
  { x0: 10, z0: 45, h0: 9.2, x1: 27, z1: 28, h1: 4.7, width: 4.0, blend: 4.0 },
  // Zenith -> East Teach
  { x0: 14, z0: 6, h0: 2.0, x1: 26, z1: 20, h1: 4.6, width: 3.6, blend: 3.8 },
  // East Teach -> East Confirm
  { x0: 36, z0: 19, h0: 4.7, x1: 42, z1: 12, h1: 8.8, width: 3.8, blend: 3.8 },
  // East Confirm -> East Twist
  { x0: 45, z0: 1, h0: 8.8, x1: 46, z1: -6, h1: 14.2, width: 3.8, blend: 3.8 },
  // East Twist -> North Teach (seamless cliff skywalk!)
  { x0: 41, z0: -20, h0: 14.2, x1: 31, z1: -32, h1: 14.5, width: 3.8, blend: 4.0 },

  // South Overlook -> SW Teach
  { x0: -10, z0: 46, h0: 9.2, x1: -24, z1: 37, h1: 6.2, width: 4.0, blend: 4.0 },
  // Zenith -> SW Teach
  { x0: -14, z0: 8, h0: 2.0, x1: -24, z1: 26, h1: 6.1, width: 3.5, blend: 3.8 },
  // SW Teach -> SW Confirm
  { x0: -33, z0: 31, h0: 6.2, x1: -40, z1: 26, h1: 9.4, width: 3.8, blend: 3.8 },
  // SW Confirm -> SW Sea Cave gentle coastal descent
  { x0: -45, z0: 17, h0: 9.0, x1: -46, z1: 11, h1: 0.4, width: 3.6, blend: 3.5 },
  // Zenith -> NW Teach
  { x0: -12, z0: -8, h0: 2.0, x1: -22, z1: -14, h1: 3.2, width: 4.0, blend: 3.8 },
  // SW Sea Cave -> NW Teach shoreline path
  { x0: -39, z0: 3, h0: 0.4, x1: -29, z1: -11, h1: 3.2, width: 3.8, blend: 4.0 },
  // NW Teach -> NW Mirror Rim
  { x0: -25, z0: -21, h0: 3.3, x1: -23, z1: -30, h1: 7.6, width: 3.6, blend: 3.6 },
  // NW Ledge -> NW Canyon Vent
  { x0: -43, z0: -38, h0: 4.4, x1: -37, z1: -42, h1: 5.4, width: 3.4, blend: 3.2 },
  // North West Landing -> North Overlook
  { x0: -12, z0: -49, h0: 15.2, x1: -4, z1: -52, h1: 18.2, width: 4.0, blend: 3.8 },
  // North Teach -> North Mirror Dish -> North Overlook
  { x0: 21, z0: -39, h0: 14.5, x1: 14, z1: -44, h1: 15.0, width: 4.0, blend: 3.8 },
  { x0: 6, z0: -47, h0: 15.1, x1: 3, z1: -51, h1: 18.2, width: 4.0, blend: 3.8 },
];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Deterministic fast 2D value noise for painterly organic landform undulation */
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i += 1) {
    sum += (valueNoise2D(x * freq, z * freq) * 2 - 1) * amp;
    freq *= 2.05;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Single authoritative terrain height function for the entire island.
 * Both Three.js BufferGeometry and Rapier3D trimesh collider are constructed from
 * the exact same quantized grid sampled from this function -> 100% bitwise parity!
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);

  // Base island envelope: dramatic crescent-ring ridge surrounding central lagoon, dropping to deep sea outside r=66
  const outerFalloff = 1.0 - smoothstep(50, 72, r);
  const ridgeBand = Math.exp(-Math.pow((r - 45) / 18, 2));
  const northBias = smoothstep(-5, -55, z) * 9.5;
  const eastBias = smoothstep(5, 50, x) * 4.2;

  // Crisp terraced Genshin hill undulation
  const organic = fbm2D(x * 0.032, z * 0.032, 3) * 3.8 + fbm2D(x * 0.09, z * 0.09, 2) * 0.9;
  let h = -5.8 + outerFalloff * (7.2 + ridgeBand * 8.5 + northBias + eastBias + organic);

  // Sculpt open western tidal inlet channel feeding central lagoon + NW basin
  const westChannelDist = Math.abs(z + 8 + Math.sin(x * 0.07) * 5);
  if (x < -8 && x > -68) {
    const inletMask = (1 - smoothstep(4, 14, westChannelDist)) * smoothstep(-66, -48, x);
    h = THREE.MathUtils.lerp(h, -1.6, inletMask * 0.72);
  }

  // Blend in authored plateaus smoothly (preserving exact puzzle heights!)
  for (const p of PLATEAUS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.radius + p.blend) {
      const w = 1.0 - smoothstep(p.radius, p.radius + p.blend, d);
      h = THREE.MathUtils.lerp(h, p.height, w);
    }
  }

  // Carve smooth walkable connecting ramps between regions
  for (const rm of RAMPS) {
    const dx = rm.x1 - rm.x0;
    const dz = rm.z1 - rm.z0;
    const lenSq = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - rm.x0) * dx + (z - rm.z0) * dz) / lenSq));
    const px = rm.x0 + dx * t;
    const pz = rm.z0 + dz * t;
    const dist = Math.hypot(x - px, z - pz);
    if (dist < rm.width + rm.blend) {
      const w = 1.0 - smoothstep(rm.width, rm.width + rm.blend, dist);
      const targetH = THREE.MathUtils.lerp(rm.h0, rm.h1, smoothstep(0, 1, t));
      h = THREE.MathUtils.lerp(h, targetH, w * 0.92);
    }
  }

  // Carve Zenith Sanctuary's recessed circular Tidal Rock Pool at (5.0, -3.8)
  // Pool floor = 0.20m, rim lip = 2.00m flush with courtyard (1.95m)!
  const poolDist = Math.hypot(x - LANDMARKS.zenithPool.x, z - LANDMARKS.zenithPool.z);
  if (poolDist < 2.2) {
    const poolCut = 1.0 - smoothstep(1.15, 1.85, poolDist);
    h = THREE.MathUtils.lerp(h, 0.2, poolCut);
  }

  // Keep deep sea perimeter cleanly below -5.5m
  if (r > 71) {
    const deep = smoothstep(71, 82, r);
    h = THREE.MathUtils.lerp(h, -6.5, deep);
  }

  return h;
}

/** Sample analytical terrain normal (fast central difference) */
export function sampleTerrainNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.6;
  const hL = sampleTerrainHeight(x - eps, z);
  const hR = sampleTerrainHeight(x + eps, z);
  const hD = sampleTerrainHeight(x, z - eps);
  const hU = sampleTerrainHeight(x, z + eps);
  return out.set(hL - hR, 2 * eps, hD - hU).normalize();
}

/** Classify surface material for footsteps, grass placement, and terrain shading */
export function sampleSurfaceMaterial(x: number, z: number, tideHeight = 0): SurfaceMaterial {
  const h = sampleTerrainHeight(x, z);
  if (h < tideHeight + 0.08) return 'water';

  // Marble plazas
  if (Math.hypot(x, z) < 15.2) return 'marble';
  if (Math.hypot(x - LANDMARKS.openingSundial.x, z - LANDMARKS.openingSundial.z) < 5.5) return 'marble';
  if (Math.hypot(x - LANDMARKS.eastTwist.x, z - LANDMARKS.eastTwist.z) < 10.5) return 'marble';
  if (Math.hypot(x - LANDMARKS.northTeach.x, z - LANDMARKS.northTeach.z) < 9.5) return 'marble';
  if (Math.hypot(x - LANDMARKS.northMirrorDish.x, z - LANDMARKS.northMirrorDish.z) < 9.2) return 'marble';
  if (Math.hypot(x - LANDMARKS.northOverlook.x, z - LANDMARKS.northOverlook.z) < 9.2) return 'marble';

  const n = sampleTerrainNormal(x, z);
  if (n.y < 0.78) return 'rock';
  if (h < 2.55) return 'sand';
  return 'grass';
}

export interface QuantizedTerrainData {
  geometry: THREE.BufferGeometry;
  vertices: Float32Array;
  indices: Uint32Array;
  heightTexture: THREE.DataTexture;
  shoreSdfTexture: THREE.DataTexture;
}

/**
 * Generates ONE quantized 128x128 mesh shared between Three.js and Rapier3D trimesh,
 * plus baked Heightmap & Shore-SDF DataTextures for zero-extra-pass depth-colored water & foam!
 */
export function buildQuantizedTerrain(): QuantizedTerrainData {
  const seg = TERRAIN_SEGMENTS;
  const vertsPerSide = seg + 1;
  const vertCount = vertsPerSide * vertsPerSide;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  // Vertex attribute `aSplat`: x=grass, y=sand, z=rock, w=marble
  const splats = new Float32Array(vertCount * 4);

  const half = ISLAND_SIZE * 0.5;
  const step = ISLAND_SIZE / seg;
  const tmpNormal = new THREE.Vector3();

  // Also bake 256x256 height + shore SDF texture for OceanWaterShader
  const texSize = 256;
  const heightTexData = new Float32Array(texSize * texSize * 4);

  let idx = 0;
  for (let iz = 0; iz <= seg; iz += 1) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= seg; ix += 1) {
      const x = -half + ix * step;
      const y = sampleTerrainHeight(x, z);
      sampleTerrainNormal(x, z, tmpNormal);

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      normals[idx * 3] = tmpNormal.x;
      normals[idx * 3 + 1] = tmpNormal.y;
      normals[idx * 3 + 2] = tmpNormal.z;

      uvs[idx * 2] = (x + half) / ISLAND_SIZE;
      uvs[idx * 2 + 1] = (z + half) / ISLAND_SIZE;

      // Compute smooth splat weights (grass, sand, rock, marble)
      const rockW = smoothstep(0.84, 0.62, tmpNormal.y);
      const sandW = (1.0 - smoothstep(1.2, 3.3, y)) * (1.0 - rockW * 0.7);
      let marbleW = 0;
      const marbleCenters: [number, number, number][] = [
        [0, 0, 14.5],
        [LANDMARKS.openingSundial.x, LANDMARKS.openingSundial.z, 5.2],
        [LANDMARKS.eastTwist.x, LANDMARKS.eastTwist.z, 9.8],
        [LANDMARKS.northTeach.x, LANDMARKS.northTeach.z, 8.8],
        [LANDMARKS.northMirrorDish.x, LANDMARKS.northMirrorDish.z, 8.5],
        [LANDMARKS.northOverlook.x, LANDMARKS.northOverlook.z, 8.5],
      ];
      for (const [mx, mz, mr] of marbleCenters) {
        const d = Math.hypot(x - mx, z - mz);
        marbleW = Math.max(marbleW, 1.0 - smoothstep(mr - 1.4, mr + 0.8, d));
      }
      // Keep Zenith rock pool interior sandy/stone, not flat white marble
      const poolD = Math.hypot(x - LANDMARKS.zenithPool.x, z - LANDMARKS.zenithPool.z);
      if (poolD < 1.8) marbleW *= smoothstep(1.0, 1.8, poolD);

      const grassW = Math.max(0, 1.0 - rockW - sandW - marbleW);
      const wSum = grassW + sandW + rockW + marbleW + 0.0001;

      splats[idx * 4] = grassW / wSum;
      splats[idx * 4 + 1] = sandW / wSum;
      splats[idx * 4 + 2] = rockW / wSum;
      splats[idx * 4 + 3] = marbleW / wSum;

      idx += 1;
    }
  }

  const indices = new Uint32Array(seg * seg * 6);
  let ptr = 0;
  for (let iz = 0; iz < seg; iz += 1) {
    for (let ix = 0; ix < seg; ix += 1) {
      const a = iz * vertsPerSide + ix;
      const b = a + 1;
      const c = (iz + 1) * vertsPerSide + ix;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aSplat', new THREE.BufferAttribute(splats, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();

  // Fill 256x256 height + gradient texture for water depth & shore foam shader
  for (let tz = 0; tz < texSize; tz += 1) {
    const z = -half + (tz / (texSize - 1)) * ISLAND_SIZE;
    for (let tx = 0; tx < texSize; tx += 1) {
      const x = -half + (tx / (texSize - 1)) * ISLAND_SIZE;
      const y = sampleTerrainHeight(x, z);
      const n = sampleTerrainNormal(x, z, tmpNormal);
      const p = (tz * texSize + tx) * 4;
      // Encode height normalized in [0, 1] across [-8, +24]
      heightTexData[p] = THREE.MathUtils.clamp((y + 8) / 32, 0, 1);
      heightTexData[p + 1] = n.y;
      heightTexData[p + 2] = THREE.MathUtils.clamp(Math.hypot(x, z) / half, 0, 1);
      heightTexData[p + 3] = 1.0;
    }
  }

  const heightTexture = new THREE.DataTexture(heightTexData, texSize, texSize, THREE.RGBAFormat, THREE.FloatType);
  heightTexture.wrapS = THREE.ClampToEdgeWrapping;
  heightTexture.wrapT = THREE.ClampToEdgeWrapping;
  heightTexture.magFilter = THREE.LinearFilter;
  heightTexture.minFilter = THREE.LinearFilter;
  heightTexture.needsUpdate = true;

  return {
    geometry,
    vertices: positions,
    indices,
    heightTexture,
    shoreSdfTexture: heightTexture,
  };
}
