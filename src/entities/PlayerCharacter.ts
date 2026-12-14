import * as THREE from 'three';
import {
  bakeSmoothOutlineNormals,
  createGenshinToonMaterial,
  createOutlineMesh,
  type WorldShaderUniforms,
} from '../shaders/GenshinShaders';
import type { GameTextures } from '../assets/TextureLibrary';

export type HeroAnimState =
  | 'idle'
  | 'run'
  | 'jump'
  | 'glide'
  | 'carry'
  | 'crank'
  | 'meditate';

/**
 * Builds a symmetric parametric anime head mesh with tapered chin, gentle cheekbones,
 * subtle brow/nose contour, front-planar UV mapping (zero polar pinching!), and
 * 85% upward-biased spherical normals so Genshin cel-shading sweeps silkily across the face!
 */
function buildSculptedAnimeHeadGeometry(): THREE.BufferGeometry {
  const segU = 28;
  const segV = 22;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv += 1) {
    const v = iv / segV; // 0 = bottom chin, 1 = top crown
    const phi = (v - 0.5) * Math.PI; // -PI/2 .. +PI/2
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    // Taper lower jaw into a refined anime chin, fuller upper cranium
    const chinTaper = v < 0.45 ? 0.56 + 0.44 * Math.pow(v / 0.45, 0.72) : 1.0 + (v - 0.45) * 0.08;
    const cheekFullness = Math.exp(-Math.pow((v - 0.42) / 0.16, 2)) * 0.014;

    for (let iu = 0; iu <= segU; iu += 1) {
      const u = iu / segU; // 0 .. 1 around Y, u=0.5 faces +Z (front of face!)
      const theta = (u - 0.5) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const rx = 0.155 * chinTaper + cheekFullness;
      const ry = 0.172;
      const rz = 0.152 * (v < 0.35 ? 0.72 + 0.28 * (v / 0.35) : 1.0);

      let x = sinT * cosP * rx;
      let y = sinP * ry;
      let z = cosT * cosP * rz;

      // Slight graceful anime chin point & subtle nose bridge forward lift on front face (+Z)
      const frontMask = Math.max(0, cosT);
      if (v < 0.22) {
        z += frontMask * (0.22 - v) * 0.045;
      }
      // Subtle nose ridge contour
      const noseMask = Math.exp(-Math.pow(sinT / 0.14, 2)) * Math.exp(-Math.pow((v - 0.43) / 0.08, 2)) * frontMask;
      z += noseMask * 0.014;

      positions.push(x, y, z);

      // Upward-biased spherical normals (85% smooth sphere + 15% soft up-lift) -> clean Genshin face cel lighting!
      const n = new THREE.Vector3(x, y * 0.9 + 0.03, z * 1.15).normalize();
      normals.push(n.x, n.y, n.z);

      // Front-planar UV projection centered cleanly on anime_face_eyes.png for expressive Genshin eye proportions!
      let fu: number;
      let fv: number;
      if (cosT > 0.14) {
        fu = 0.5 + (x / 0.142) * 0.45;
        fv = 0.53 + (y / 0.148) * 0.45;
      } else {
        fu = 0.06;
        fv = 0.94;
      }
      uvs.push(THREE.MathUtils.clamp(fu, 0.02, 0.98), THREE.MathUtils.clamp(fv, 0.02, 0.98));
    }
  }

  for (let iv = 0; iv < segV; iv += 1) {
    for (let iu = 0; iu < segU; iu += 1) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = (iv + 1) * (segU + 1) + iu;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return bakeSmoothOutlineNormals(geo);
}

/**
 * Builds a tapered curved anime hair crescent-ribbon lock (flat-crescent cross section tapering to fine point).
 * Looks dramatically better than TubeGeometry noodles and supports Kajiya-Kay angel-ring UV highlight!
 */
function buildHairLockGeometry(
  length: number,
  baseWidth: number,
  thickness: number,
  curveBack: number,
  curveOut: number,
): THREE.BufferGeometry {
  const segs = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs; // 0 = root, 1 = sharp anime tip
    const width = baseWidth * Math.sin(Math.pow(1 - t, 0.7) * Math.PI * 0.72 + 0.15) * (1 - t * 0.88);
    const thick = thickness * (1 - t * 0.85);
    const y = -t * length;
    const z = Math.sin(t * Math.PI * 0.85) * curveBack + t * t * curveBack * 0.4;
    const xOff = Math.sin(t * Math.PI * 0.7) * curveOut;

    // 4-point diamond/crescent cross-section (Left, OuterRidge, Right, Inner)
    positions.push(
      xOff - width, y, z,
      xOff, y, z + thick,
      xOff + width, y, z,
      xOff, y, z - thick * 0.45,
    );
    uvs.push(
      0.0, 1 - t,
      0.5, 1 - t,
      1.0, 1 - t,
      0.5, 1 - t,
    );
  }

  for (let i = 0; i < segs; i += 1) {
    const r0 = i * 4;
    const r1 = (i + 1) * 4;
    for (let k = 0; k < 4; k += 1) {
      const kn = (k + 1) % 4;
      indices.push(r0 + k, r0 + kn, r1 + k, r0 + kn, r1 + kn, r1 + k);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return bakeSmoothOutlineNormals(geo);
}

/**
 * Builds a flowing vertex-wind Star-Cloak / Shoulder Mantle that completely conceals shoulder joints
 * and ripples gracefully with wind & player movement!
 */
function buildStarCloakGeometry(): THREE.BufferGeometry {
  // Refined Genshin-style sculpted shoulder capelet (0.34m drop — reveals waist, ornate tunic,
  // golden star-bell & layered pleated skirt instead of hiding body in a long cone!)
  const segU = 20;
  const segV = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv += 1) {
    const v = iv / segV; // 0 = collar, 1 = scalloped shoulder capelet hem
    const y = -v * 0.34;
    const radiusX = 0.165 + v * 0.135;
    const radiusZ = 0.13 + v * 0.12;
    const backSweep = -v * v * 0.11;

    for (let iu = 0; iu <= segU; iu += 1) {
      const u = iu / segU;
      const angle = THREE.MathUtils.lerp(-Math.PI * 0.72, Math.PI * 0.72, u);
      const sx = Math.sin(angle);
      const cz = -Math.cos(angle);
      // Graceful pointed center back tail (Genshin mantle V-drop!)
      const centerTail = Math.pow(Math.max(0, Math.cos(angle)), 2.2) * 0.16 * v;
      const scallop = Math.sin(u * Math.PI * 6) * 0.015 * v;
      positions.push(sx * radiusX, y - centerTail + scallop, cz * radiusZ + backSweep);
      uvs.push(u, 1 - v);
    }
  }

  for (let iv = 0; iv < segV; iv += 1) {
    for (let iu = 0; iu < segU; iu += 1) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = (iv + 1) * (segU + 1) + iu;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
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
 * High-precision Genshin-Inspired Stylized Anime Protagonist: 「旅星者 (Astral Wanderer)」
 * Total height ~1.72m (7-head anime proportion), articulated full rig, blinking face,
 * angel-ring hair + spring ponytail, flowing Star-Cloak, unfurling Star-Sail Glider,
 * and hip Star-Bell with resonant pulse!
 */
export class PlayerCharacter {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly ponytailL = new THREE.Group();
  private readonly ponytailR = new THREE.Group();
  private readonly leftArm = new THREE.Group();
  private readonly rightArm = new THREE.Group();
  private readonly leftLeg = new THREE.Group();
  private readonly rightLeg = new THREE.Group();
  private readonly skirtGroup = new THREE.Group();
  private readonly cloakMesh: THREE.Mesh;
  private readonly cloakBasePos: Float32Array;
  private readonly gliderGroup = new THREE.Group();
  private readonly leftWing = new THREE.Group();
  private readonly rightWing = new THREE.Group();
  private readonly hipBell = new THREE.Group();
  private readonly chimeHalo: THREE.Mesh;
  private readonly faceMat: THREE.MeshLambertMaterial;
  private readonly textures: GameTextures;

  public facingYaw = Math.PI; // Initially faces North (-Z) since local +Z is forward!
  public speedXZ = 0;
  private walkPhase = 0;
  private blinkTimer = 3.2;
  private blinkDur = 0;
  private chimeAnim = 0;
  private gliderOpen = 0;
  private squashY = 1;
  private squashVel = 0;
  private ponytailLagX = 0;
  private ponytailLagZ = 0;
  private readonly swayMaterials: THREE.Material[] = [];

  constructor(shared: WorldShaderUniforms, textures: GameTextures) {
    this.textures = textures;
    this.root.name = 'astral-wanderer';
    this.root.add(this.bodyPivot);

    // Stylized Genshin palette: warm porcelain skin, pearl-lavender silver hair,
    // astral midnight-blue & warm ivory tunic, burnished starlight gold trim!
    const skinMat = createGenshinToonMaterial(shared, {
      color: '#fce5d6',
      shadowTint: '#c99ca8',
      rimColor: '#fff5e4',
      rimStrength: 0.22,
      specularStrength: 0.04,
      isFace: true,
    });
    this.faceMat = createGenshinToonMaterial(shared, {
      color: '#ffffff',
      map: textures.faceOpen,
      shadowTint: '#d0a8b4',
      rimColor: '#fff7ea',
      rimStrength: 0.16,
      specularStrength: 0.0,
      isFace: true,
    });
    const hairMat = createGenshinToonMaterial(shared, {
      color: '#e5ecff',
      shadowTint: '#7888c8',
      rimColor: '#ffffff',
      rimStrength: 0.45,
      hairAngelRing: true,
    });
    const ivoryClothMat = createGenshinToonMaterial(shared, {
      color: '#f5f2eb',
      shadowTint: '#7d8db8',
      rimColor: '#fff6de',
      rimStrength: 0.32,
    });
    const astralNavyMat = createGenshinToonMaterial(shared, {
      color: '#22386c',
      shadowTint: '#141e42',
      rimColor: '#8ad8ff',
      rimStrength: 0.42,
      side: THREE.DoubleSide,
    });
    const tealAccentMat = createGenshinToonMaterial(shared, {
      color: '#3498a8',
      shadowTint: '#1b4f6e',
      rimColor: '#aef6ff',
      rimStrength: 0.4,
    });
    const goldMat = createGenshinToonMaterial(shared, {
      color: '#ecc268',
      shadowTint: '#94692c',
      rimColor: '#fff6c4',
      rimStrength: 0.55,
      specularStrength: 0.65,
      emissive: '#4d3508',
      emissiveIntensity: 0.35,
    });
    const bootMat = createGenshinToonMaterial(shared, {
      color: '#33293f',
      shadowTint: '#1a1524',
      rimColor: '#b9c8ff',
      rimStrength: 0.28,
      specularStrength: 0.35,
    });
    const inkColor = '#4a436b';
    const hairInkColor = '#7d87bd';

    const addPart = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      outlineW = 0.008,
      cast = true,
      customInk?: string,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      if (outlineW > 0) {
        m.add(createOutlineMesh(geo, customInk ?? inkColor, outlineW));
      }
      parent.add(m);
      return m;
    };

    // --- 1. TORSO & TUNIC (centered around y = 1.06m) ---
    this.torsoGroup.position.set(0, 1.04, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Sculpted hourglass anime torso bodice
    const torsoPts = [
      new THREE.Vector2(0.115, -0.16),
      new THREE.Vector2(0.095, -0.02),
      new THREE.Vector2(0.132, 0.14),
      new THREE.Vector2(0.112, 0.25),
      new THREE.Vector2(0.058, 0.29),
    ];
    const torsoGeo = bakeSmoothOutlineNormals(new THREE.LatheGeometry(torsoPts, 20));
    torsoGeo.scale(1.05, 1.0, 0.78);
    addPart(this.torsoGroup, torsoGeo, ivoryClothMat, 0.01);

    // Astral navy embroidered vest & golden star broach on chest
    const vestGeo = bakeSmoothOutlineNormals(new THREE.CylinderGeometry(0.118, 0.102, 0.26, 18, 1, false));
    vestGeo.scale(1.06, 1, 0.8);
    const vest = addPart(this.torsoGroup, vestGeo, astralNavyMat, 0.008);
    vest.position.set(0, 0.09, 0.004);

    // Golden belt & diamond waist buckle
    const beltGeo = bakeSmoothOutlineNormals(new THREE.TorusGeometry(0.115, 0.02, 10, 22));
    beltGeo.scale(1.02, 0.84, 1);
    const belt = addPart(this.torsoGroup, beltGeo, goldMat, 0.006);
    belt.rotation.x = Math.PI / 2;
    belt.position.set(0, -0.11, 0);

    // High collar scarf (ivory + gold clasp)
    const collarGeo = bakeSmoothOutlineNormals(new THREE.TorusGeometry(0.078, 0.028, 10, 20));
    const collar = addPart(this.torsoGroup, collarGeo, ivoryClothMat, 0.008);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.265, 0);

    const gemGeo = new THREE.OctahedronGeometry(0.036, 0);
    const gemMat = createGenshinToonMaterial(shared, {
      color: '#76ebff',
      emissive: '#3cd8ff',
      emissiveIntensity: 1.65,
      rimColor: '#ffffff',
      rimStrength: 0.6,
    });
    const broach = addPart(this.torsoGroup, gemGeo, gemMat, 0.004, false);
    broach.position.set(0, 0.23, 0.105);

    // Flowing Vertex-Wind Star-Cloak (completely hides shoulder seams!)
    const cloakGeo = buildStarCloakGeometry();
    this.cloakBasePos = new Float32Array((cloakGeo.getAttribute('position') as THREE.BufferAttribute).array);
    this.cloakMesh = new THREE.Mesh(cloakGeo, astralNavyMat);
    this.cloakMesh.position.set(0, 0.27, -0.01);
    this.cloakMesh.castShadow = true;
    this.cloakMesh.receiveShadow = true;
    this.torsoGroup.add(this.cloakMesh);

    // Golden cloak hem star trim strip
    const shoulderTrimGeo = new THREE.TorusGeometry(0.195, 0.012, 8, 20, Math.PI * 1.45);
    const shoulderTrim = new THREE.Mesh(shoulderTrimGeo, goldMat);
    shoulderTrim.rotation.set(Math.PI / 2 + 0.18, 0, Math.PI * 0.77);
    shoulderTrim.position.set(0, 0.24, -0.02);
    this.torsoGroup.add(shoulderTrim);

    // --- 2. HIP STAR-BELL & ASTROLABE CHARM (Right hip, glows when pressing F!) ---
    this.hipBell.position.set(-0.155, -0.13, 0.04);
    this.torsoGroup.add(this.hipBell);
    const bellGeo = bakeSmoothOutlineNormals(new THREE.SphereGeometry(0.042, 14, 12));
    addPart(this.hipBell, bellGeo, goldMat, 0.005, false);
    const bellRing = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.008, 8, 20), goldMat);
    bellRing.rotation.x = 0.6;
    this.hipBell.add(bellRing);

    this.chimeHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.14, 28),
      new THREE.MeshBasicMaterial({
        color: '#ffe28a',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.chimeHalo.rotation.x = Math.PI / 2;
    this.hipBell.add(this.chimeHalo);

    // --- 3. FLARED MULTI-PANEL SKIRT ---
    this.skirtGroup.position.set(0, -0.12, 0);
    this.torsoGroup.add(this.skirtGroup);
    const skirtGeo = bakeSmoothOutlineNormals(new THREE.CylinderGeometry(0.115, 0.285, 0.42, 22, 2, true));
    const skirtMain = addPart(this.skirtGroup, skirtGeo, ivoryClothMat, 0.009);
    skirtMain.position.y = -0.2;

    // 4 ornate layered astral-navy & teal overskirt petals (Genshin silhouette signature!)
    for (let i = 0; i < 4; i += 1) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const petalGeo = new THREE.CylinderGeometry(0.122, 0.298, 0.46, 8, 1, true, -0.42, 0.84);
      const petal = new THREE.Mesh(petalGeo, i % 2 === 0 ? astralNavyMat : tealAccentMat);
      petal.rotation.y = ang;
      petal.position.y = -0.215;
      petal.castShadow = true;
      this.skirtGroup.add(petal);
    }

    // --- 4. SCULPTED ANIME HEAD + LAYERED CRESCENT HAIR ---
    const neckGeo = new THREE.CylinderGeometry(0.042, 0.048, 0.09, 12);
    const neck = new THREE.Mesh(neckGeo, skinMat);
    neck.position.set(0, 0.31, 0);
    this.torsoGroup.add(neck);

    this.headGroup.position.set(0, 0.47, 0.01);
    this.torsoGroup.add(this.headGroup);

    const headGeo = buildSculptedAnimeHeadGeometry();
    addPart(this.headGroup, headGeo, this.faceMat, 0.011);

    // Crown anime hair cap stopping cleanly ABOVE forehead so sparkling anime eyes shine 100% unobstructed!
    const hairCapGeo = bakeSmoothOutlineNormals(
      new THREE.SphereGeometry(0.176, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.42),
    );
    hairCapGeo.scale(1.03, 1.06, 1.06);
    const hairCap = addPart(this.headGroup, hairCapGeo, hairMat, 0.007, true, hairInkColor);
    hairCap.position.set(0, 0.022, -0.022);
    hairCap.rotation.x = -0.22;

    // Back-hemisphere voluminous hair shell (covers ONLY sides & back, NEVER front face!)
    const backShellGeo = bakeSmoothOutlineNormals(
      new THREE.SphereGeometry(0.178, 18, 16, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.25, Math.PI * 0.55),
    );
    const backShell = addPart(this.headGroup, backShellGeo, hairMat, 0.006, true, hairInkColor);
    backShell.rotation.y = Math.PI; // orient open face cleanly to +Z!
    backShell.position.set(0, 0.015, -0.015);

    // Back hair layered curtain bob + gilded hair bow
    const backHairGeo = bakeSmoothOutlineNormals(
      new THREE.CylinderGeometry(0.165, 0.198, 0.24, 16, 1, false, Math.PI * 0.58, Math.PI * 0.84),
    );
    const backHair = addPart(this.headGroup, backHairGeo, hairMat, 0.007, true, hairInkColor);
    backHair.position.set(0, -0.055, -0.016);

    // Ornate golden star hair-ribbon bow at crown back!
    const bowCenter = new THREE.Mesh(new THREE.OctahedronGeometry(0.032, 0), goldMat);
    bowCenter.position.set(0, 0.06, -0.175);
    this.headGroup.add(bowCenter);
    for (const side of [-1, 1]) {
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.012, 8, 14), tealAccentMat);
      loop.position.set(side * 0.045, 0.06, -0.175);
      loop.rotation.y = side * 0.35;
      loop.scale.set(1.3, 0.72, 0.6);
      this.headGroup.add(loop);
    }

    // Airy parted anime bangs stopping cleanly ABOVE the sparkling sapphire eyes!
    const bangConfigs = [
      { x: 0.0, z: 0.152, len: 0.072, w: 0.032, rotZ: 0.05, rotY: 0.0 },
      { x: -0.058, z: 0.142, len: 0.088, w: 0.036, rotZ: -0.18, rotY: -0.26 },
      { x: 0.058, z: 0.142, len: 0.088, w: 0.036, rotZ: 0.18, rotY: 0.26 },
      { x: -0.118, z: 0.095, len: 0.25, w: 0.038, rotZ: -0.1, rotY: -0.72 }, // left cheek framing lock
      { x: 0.118, z: 0.095, len: 0.25, w: 0.038, rotZ: 0.1, rotY: 0.72 },   // right cheek framing lock
    ];
    for (const b of bangConfigs) {
      const lockGeo = buildHairLockGeometry(b.len, b.w, 0.022, 0.018, 0);
      const lock = addPart(this.headGroup, lockGeo, hairMat, 0.005, true, hairInkColor);
      lock.position.set(b.x, 0.155, b.z);
      lock.rotation.set(-0.08, b.rotY, b.rotZ);
    }

    // Golden Crescent Star-Hairpin on left temple!
    const hairpin = addPart(this.headGroup, new THREE.OctahedronGeometry(0.028, 0), goldMat, 0.004, false);
    hairpin.position.set(0.135, 0.085, 0.085);
    hairpin.scale.set(0.6, 1.3, 0.45);
    hairpin.rotation.z = -0.4;

    // Flowing Spring-Physics Twin Starlight Hair Tails with soft lavender outline!
    this.ponytailL.position.set(-0.072, 0.05, -0.165);
    this.ponytailR.position.set(0.072, 0.05, -0.165);
    this.headGroup.add(this.ponytailL, this.ponytailR);

    const tailGeoL = buildHairLockGeometry(0.66, 0.078, 0.036, -0.09, -0.05);
    const tailGeoR = buildHairLockGeometry(0.62, 0.074, 0.034, -0.08, 0.05);
    addPart(this.ponytailL, tailGeoL, hairMat, 0.005, true, hairInkColor);
    addPart(this.ponytailR, tailGeoR, hairMat, 0.005, true, hairInkColor);

    // Subtle starry ribbon streamers fluttering down behind her waist!
    for (const side of [-1, 1]) {
      const ribbonGeo = new THREE.PlaneGeometry(0.068, 0.56, 2, 6);
      ribbonGeo.translate(0, -0.28, 0);
      const ribbon = new THREE.Mesh(ribbonGeo, tealAccentMat);
      ribbon.position.set(side * 0.085, -0.08, -0.16);
      ribbon.rotation.set(0.18, 0, side * 0.12);
      this.torsoGroup.add(ribbon);
    }

    // Hair tie ribbons (astral teal + gold)
    const tieGeo = new THREE.TorusGeometry(0.038, 0.012, 8, 14);
    const tieL = new THREE.Mesh(tieGeo, tealAccentMat);
    const tieR = new THREE.Mesh(tieGeo, tealAccentMat);
    this.ponytailL.add(tieL);
    this.ponytailR.add(tieR);

    // --- 5. ARMS WITH FLARED SLEEVE CUFFS ---
    this.leftArm.position.set(0.165, 0.22, 0);
    this.rightArm.position.set(-0.165, 0.22, 0);
    this.torsoGroup.add(this.leftArm, this.rightArm);

    for (const arm of [this.leftArm, this.rightArm]) {
      const upper = addPart(arm, bakeSmoothOutlineNormals(new THREE.CylinderGeometry(0.044, 0.036, 0.25, 12)), ivoryClothMat, 0.007);
      upper.position.y = -0.12;
      const cuff = addPart(arm, bakeSmoothOutlineNormals(new THREE.CylinderGeometry(0.036, 0.068, 0.22, 14)), astralNavyMat, 0.007);
      cuff.position.y = -0.34;
      const goldCuff = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.008, 8, 16), goldMat);
      goldCuff.rotation.x = Math.PI / 2;
      goldCuff.position.y = -0.44;
      arm.add(goldCuff);
      const hand = addPart(arm, bakeSmoothOutlineNormals(new THREE.SphereGeometry(0.036, 10, 10)), skinMat, 0.005);
      hand.position.y = -0.47;
    }

    // --- 6. LEGS & TRAVELER BOOTS ---
    this.leftLeg.position.set(0.082, 0.86, 0);
    this.rightLeg.position.set(-0.082, 0.86, 0);
    this.bodyPivot.add(this.leftLeg, this.rightLeg);

    for (const leg of [this.leftLeg, this.rightLeg]) {
      const thigh = addPart(leg, bakeSmoothOutlineNormals(new THREE.CylinderGeometry(0.056, 0.044, 0.42, 12)), skinMat, 0.007);
      thigh.position.y = -0.21;
      const boot = addPart(leg, bakeSmoothOutlineNormals(new THREE.CylinderGeometry(0.05, 0.04, 0.42, 12)), bootMat, 0.008);
      boot.position.y = -0.61;
      const bootTrim = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.01, 8, 16), goldMat);
      bootTrim.rotation.x = Math.PI / 2;
      bootTrim.position.y = -0.41;
      leg.add(bootTrim);
      const foot = addPart(leg, bakeSmoothOutlineNormals(new THREE.BoxGeometry(0.082, 0.068, 0.16)), bootMat, 0.007);
      foot.position.set(0, -0.825, 0.032);
    }

    // --- 7. UNFURLING STAR-SAIL GLIDER WINGS (Genshin Wind-Glider!) ---
    this.gliderGroup.position.set(0, 0.18, -0.14);
    this.torsoGroup.add(this.gliderGroup);
    this.gliderGroup.add(this.leftWing, this.rightWing);

    const wingMat = new THREE.MeshBasicMaterial({
      color: '#88ebff',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wingInnerMat = new THREE.MeshBasicMaterial({
      color: '#ffe89a',
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.swayMaterials.push(wingMat, wingInnerMat);

    const buildWingShape = (sign: number) => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.bezierCurveTo(sign * 0.45, 0.36, sign * 1.15, 0.42, sign * 1.55, 0.18);
      shape.bezierCurveTo(sign * 1.25, -0.05, sign * 0.92, -0.22, sign * 0.62, -0.34);
      shape.bezierCurveTo(sign * 0.35, -0.18, sign * 0.15, -0.14, 0, -0.18);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape, 16);
      const mesh = new THREE.Mesh(geo, wingMat);
      // Inner golden star feather overlay
      const inner = new THREE.Mesh(geo, wingInnerMat);
      inner.scale.set(0.72, 0.68, 1);
      inner.position.set(sign * 0.04, 0.02, 0.015);
      // Gilded bronze wing spar
      const spar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.008, 1.48, 8), goldMat);
      spar.rotation.z = -sign * (Math.PI * 0.43);
      spar.position.set(sign * 0.72, 0.16, 0.01);
      const g = new THREE.Group();
      g.add(mesh, inner, spar);
      return g;
    };

    this.leftWing.add(buildWingShape(1));
    this.rightWing.add(buildWingShape(-1));
    this.gliderGroup.scale.setScalar(0.001);
    this.gliderGroup.visible = false;
  }

  public triggerChime(): void {
    this.chimeAnim = 1.0;
  }

  public triggerLandingSquash(): void {
    this.squashY = 0.86;
    this.squashVel = 0;
  }

  public triggerJumpStretch(): void {
    this.squashY = 1.14;
    this.squashVel = 0;
  }

  public getHoldAnchorWorld(out = new THREE.Vector3()): THREE.Vector3 {
    // Hold carried Basalt/Pumice cleanly in front of chest along facing direction
    const fx = Math.sin(this.facingYaw);
    const fz = Math.cos(this.facingYaw);
    return out.set(
      this.root.position.x + fx * 0.85,
      this.root.position.y + 1.18,
      this.root.position.z + fz * 0.85,
    );
  }

  public setVisible(vis: boolean): void {
    this.root.visible = vis;
  }

  public update(
    delta: number,
    elapsed: number,
    state: HeroAnimState,
    speedXZ: number,
    turnRate: number,
    verticalVel: number,
  ): void {
    this.speedXZ = speedXZ;
    this.root.rotation.y = this.facingYaw;

    // 1. Natural Anime Blinking
    this.blinkTimer -= delta;
    if (this.blinkTimer <= 0) {
      this.blinkDur = 0.12;
      this.blinkTimer = 3.2 + (Math.sin(elapsed * 1.7) * 0.5 + 0.5) * 2.4;
      this.faceMat.map = this.textures.faceBlink;
      this.faceMat.needsUpdate = true;
    } else if (this.blinkDur > 0) {
      this.blinkDur -= delta;
      if (this.blinkDur <= 0) {
        this.faceMat.map = this.textures.faceOpen;
        this.faceMat.needsUpdate = true;
      }
    }

    // 2. Volume-preserving spring squash & stretch
    const springF = (1.0 - this.squashY) * 140 - this.squashVel * 14;
    this.squashVel += springF * delta;
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * delta, 0.78, 1.22);
    const invXZ = 1 / Math.sqrt(this.squashY);
    this.bodyPivot.scale.set(invXZ, this.squashY, invXZ);

    // 3. Limb & Posture State Machine
    const lerpRate = 1 - Math.exp(-delta * 12);
    let targetBodyY = 0;
    let targetTorsoX = 0;
    let targetTorsoZ = 0;
    let lLegX = 0;
    let rLegX = 0;
    let lArmX = 0;
    let rArmX = 0;
    let lArmZ = 0.14;
    let rArmZ = -0.14;

    if (state === 'run') {
      this.walkPhase += delta * (5.8 + speedXZ * 0.95);
      const s = Math.sin(this.walkPhase);
      const stride = THREE.MathUtils.clamp(speedXZ / 6.8, 0.25, 1.15);
      targetBodyY = Math.abs(Math.cos(this.walkPhase)) * 0.055 * stride;
      targetTorsoX = 0.14 * stride;
      targetTorsoZ = THREE.MathUtils.clamp(-turnRate * 0.12, -0.22, 0.22);
      lLegX = s * 0.72 * stride;
      rLegX = -s * 0.72 * stride;
      lArmX = -s * 0.62 * stride;
      rArmX = s * 0.62 * stride;
    } else if (state === 'jump') {
      targetTorsoX = 0.12;
      lLegX = verticalVel > 0 ? -0.35 : 0.24;
      rLegX = verticalVel > 0 ? 0.28 : -0.18;
      lArmX = -0.55;
      rArmX = -0.55;
      lArmZ = 0.45;
      rArmZ = -0.45;
    } else if (state === 'glide') {
      targetBodyY = Math.sin(elapsed * 3.2) * 0.05;
      targetTorsoX = 0.28;
      targetTorsoZ = THREE.MathUtils.clamp(-turnRate * 0.24, -0.32, 0.32);
      lLegX = -0.28 + Math.sin(elapsed * 2.6) * 0.06;
      rLegX = -0.42 - Math.sin(elapsed * 2.6) * 0.06;
      lArmX = -2.35;
      rArmX = -2.35;
      lArmZ = 0.52;
      rArmZ = -0.52;
    } else if (state === 'carry') {
      if (speedXZ > 0.25) {
        this.walkPhase += delta * (4.6 + speedXZ * 0.85);
        const s = Math.sin(this.walkPhase);
        targetBodyY = Math.abs(Math.cos(this.walkPhase)) * 0.04;
        lLegX = s * 0.55;
        rLegX = -s * 0.55;
      }
      targetTorsoX = -0.05;
      lArmX = -1.25;
      rArmX = -1.25;
      lArmZ = -0.18;
      rArmZ = 0.18;
    } else if (state === 'crank') {
      targetTorsoX = 0.18;
      lArmX = -1.05;
      rArmX = -1.05;
      lArmZ = -0.12;
      rArmZ = 0.12;
    } else if (state === 'meditate') {
      // Serene floating/kneeling star-gazing pose while scrubbing Celestial Time (`Hold T`)!
      targetBodyY = -0.28 + Math.sin(elapsed * 2.4) * 0.055;
      targetTorsoX = -0.06;
      lLegX = -1.1;
      rLegX = -1.1;
      lArmX = -0.68;
      rArmX = -0.68;
      lArmZ = 0.28;
      rArmZ = -0.28;
    } else {
      // Gentle breathing idle
      const breath = Math.sin(elapsed * 2.1);
      targetBodyY = breath * 0.015;
      lArmZ = 0.13 + breath * 0.025;
      rArmZ = -0.13 - breath * 0.025;
    }

    // Chime strike animation overlay
    if (this.chimeAnim > 0) {
      this.chimeAnim = Math.max(0, this.chimeAnim - delta * 2.4);
      const pulse = Math.sin(this.chimeAnim * Math.PI);
      rArmX = THREE.MathUtils.lerp(rArmX, -0.85, pulse);
      rArmZ = THREE.MathUtils.lerp(rArmZ, -0.45, pulse);
      const haloMat = this.chimeHalo.material as THREE.MeshBasicMaterial;
      haloMat.opacity = this.chimeAnim * 0.9;
      this.chimeHalo.scale.setScalar(1.0 + (1 - this.chimeAnim) * 9.5);
    } else {
      (this.chimeHalo.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, targetBodyY, lerpRate);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, targetTorsoX, lerpRate);
    this.torsoGroup.rotation.z = THREE.MathUtils.lerp(this.torsoGroup.rotation.z, targetTorsoZ, lerpRate);
    this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, lLegX, lerpRate);
    this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, rLegX, lerpRate);
    this.leftArm.rotation.x = THREE.MathUtils.lerp(this.leftArm.rotation.x, lArmX, lerpRate);
    this.rightArm.rotation.x = THREE.MathUtils.lerp(this.rightArm.rotation.x, rArmX, lerpRate);
    this.leftArm.rotation.z = THREE.MathUtils.lerp(this.leftArm.rotation.z, lArmZ, lerpRate);
    this.rightArm.rotation.z = THREE.MathUtils.lerp(this.rightArm.rotation.z, rArmZ, lerpRate);

    // 4. Secondary Spring Physics for Twin Ponytails & Vertex-Wind Star-Cloak!
    const desiredTailX = 0.14 + Math.min(0.75, speedXZ * 0.085) + (state === 'glide' ? 0.42 : 0);
    const desiredTailZ = THREE.MathUtils.clamp(-turnRate * 0.16, -0.35, 0.35);
    this.ponytailLagX = THREE.MathUtils.lerp(this.ponytailLagX, desiredTailX, 1 - Math.exp(-delta * 6.5));
    this.ponytailLagZ = THREE.MathUtils.lerp(this.ponytailLagZ, desiredTailZ, 1 - Math.exp(-delta * 5.5));
    const hairWind = Math.sin(elapsed * 3.1) * 0.07;
    this.ponytailL.rotation.set(this.ponytailLagX + hairWind, 0, -0.14 + this.ponytailLagZ);
    this.ponytailR.rotation.set(this.ponytailLagX - hairWind * 0.85, 0, 0.14 + this.ponytailLagZ);

    // Animate Star-Cloak hem vertices dynamically with breeze + run speed
    const posAttr = this.cloakMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const uvAttr = this.cloakMesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const billow = 0.06 + Math.min(0.24, speedXZ * 0.032) + (state === 'glide' ? 0.18 : 0);
    for (let i = 0; i < posAttr.count; i += 1) {
      const v = 1 - uvAttr.getY(i); // 0 collar -> 1 hem
      const u = uvAttr.getX(i);
      const bx = this.cloakBasePos[i * 3];
      const by = this.cloakBasePos[i * 3 + 1];
      const bz = this.cloakBasePos[i * 3 + 2];
      const wave = Math.sin(elapsed * 4.2 + u * 8.0 - v * 5.0) * 0.045 * v * v;
      posAttr.setXYZ(i, bx + wave * 0.6, by + billow * 0.18 * v * v, bz - billow * v * v + wave);
    }
    posAttr.needsUpdate = true;

    // 5. Star-Sail Glider Unfurl Animation
    const targetGlide = state === 'glide' ? 1 : 0;
    this.gliderOpen = THREE.MathUtils.lerp(this.gliderOpen, targetGlide, 1 - Math.exp(-delta * 10));
    this.gliderGroup.visible = this.gliderOpen > 0.03;
    if (this.gliderGroup.visible) {
      this.gliderGroup.scale.setScalar(this.gliderOpen);
      const flutter = Math.sin(elapsed * 7.5) * 0.06;
      this.leftWing.rotation.set(0.18, -0.25 + flutter, 0.12 + flutter * 0.5);
      this.rightWing.rotation.set(0.18, 0.25 - flutter, -0.12 - flutter * 0.5);
    }
  }
}
