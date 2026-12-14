import * as THREE from 'three';
import {
  bakeSmoothOutlineNormals,
  createGenshinToonMaterial,
  createOutlineMesh,
  type WorldShaderUniforms,
} from '../shaders/GenshinShaders';
import { LANDMARKS, sampleTerrainHeight } from '../world/IslandHeightmap';
import type { CelestialState } from '../world/CelestialClock';
import type { PhysicsPropHandle, PhysicsWorld } from '../systems/PhysicsWorld';
import type { IslandSceneryResult } from '../assets/IslandSceneryBuilder';

export type PitchLevel = 1 | 2 | 3; // 1 = A4 (Low), 2 = E5 (Mid), 3 = A5 (High)

export interface PuzzleAudioCallbacks {
  onMirrorHum?: (id: string, active: boolean) => void;
  onCrystalActivate?: (id: string, pitch?: PitchLevel) => void;
  onLotusToggle?: (id: string, blooming: boolean, hostileBeam?: boolean) => void;
  onPipeRing?: (id: string, normalizedPitch: number, snappedLevel: PitchLevel | null, pos: THREE.Vector3) => void;
  onCrystalCallBack?: (pitch: PitchLevel, pos: THREE.Vector3) => void;
  onVentToggle?: (id: string, active: boolean) => void;
  onAlignmentPulse?: (id: string, solved: boolean) => void;
  onBeaconLit?: (region: 'east' | 'southwest' | 'northwest' | 'north') => void;
  onZenithHarmonized?: () => void;
  onZenithAwakened?: () => void;
  onPropSplash?: (pos: THREE.Vector3, heavy: boolean) => void;
  onPropRecall?: (pos: THREE.Vector3) => void;
}

export interface CarryPropVisual {
  handle: PhysicsPropHandle;
  mesh: THREE.Mesh;
  cradlePos: THREE.Vector3;
  cradleRing: THREE.Mesh;
  wasSubmerged: boolean;
}

export interface RotatableMechanism {
  id: string;
  kind: 'mirror' | 'echo-shield';
  root: THREE.Group;
  headPivot: THREE.Group;
  position: THREE.Vector3;
  yaw: number;
  /** Calibrated pitch tilt so 1-axis Yaw aiming hits targets cleanly without 2-axis frustration! */
  pitchTilt: number;
  /** Optional target yaw for subtle magnetic angular detent (±2.5 deg) */
  detentYaws: number[];
  isLitBySun: boolean;
  beamMesh?: THREE.Mesh;
  splashDisc?: THREE.Mesh;
  beamOrigin: THREE.Vector3;
  beamDir: THREE.Vector3;
  beamHitPos: THREE.Vector3;
  beamHitDist: number;
}

export interface SunAmberEntity {
  id: string;
  position: THREE.Vector3;
  mesh: THREE.Mesh;
  halo: THREE.Mesh;
  charge: number;
  active: boolean;
  needsMirrorOnly?: boolean;
}

export interface ShadowLotusEntity {
  id: string;
  position: THREE.Vector3;
  root: THREE.Group;
  petals: THREE.Mesh[];
  coreMesh: THREE.Mesh;
  bloom: number;
  active: boolean;
  recoilTimer: number;
  isReference?: boolean;
}

export interface ObsidianVentEntity {
  id: string;
  position: THREE.Vector3;
  radius: number;
  liftHeight: number;
  mesh: THREE.Mesh;
  glowCore: THREE.Mesh;
  ribbons: THREE.Mesh[];
  heat: number;
  active: boolean;
  /** Permanent shortcut vents unlocked after solving a region */
  alwaysOn?: boolean;
}

export interface ResonancePipeEntity {
  id: string;
  position: THREE.Vector3;
  root: THREE.Group;
  waterColumn?: THREE.Mesh;
  basePitchLevel: PitchLevel;
  /** Continuous water-tuned pitch in [0, 1]: 0=A4 (1), 0.5=E5 (2), 1=A5 (3) */
  currentNormalizedPitch: number;
  snappedLevel: PitchLevel | null;
  waterMode: 'fixed' | 'ocean-tide' | 'zenith-pool';
  ringVisuals: THREE.Mesh[];
  glowFactor: number;
  aeolianContinuous?: boolean;
  /** For Zenith Pillar 3 simultaneous lock: stays resonating briefly/continuously once struck at A5! */
  resonanceHoldTimer: number;
}

export interface ResonantCrystalEntity {
  id: string;
  position: THREE.Vector3;
  targetPitch: PitchLevel;
  mesh: THREE.Mesh;
  bands: THREE.Mesh[];
  solved: boolean;
  shimmer: number;
  /** If true, requires routed echo wave (cannot be hit directly across blocking wall) */
  blockedDirectFrom?: THREE.Vector3;
}

export interface AcousticWaveRing {
  mesh: THREE.Mesh;
  origin: THREE.Vector3;
  age: number;
  maxAge: number;
  maxRadius: number;
  pitchLevel: PitchLevel;
  color: THREE.Color;
}

export interface InteractionPrompt {
  key: 'E' | 'F' | 'Q' | 'T';
  label: string;
  worldPos: THREE.Vector3;
}

export interface PuzzleSummary {
  beacons: { east: boolean; southwest: boolean; northwest: boolean; north: boolean };
  eastSteps: { teach: boolean; confirm: boolean; twist: boolean };
  swSteps: { teach: boolean; confirm: boolean; twist: boolean };
  nwSteps: { teach: boolean; confirm: boolean; twist: boolean };
  northSteps: { teach: boolean; confirm: boolean; twist: boolean };
  zenith: {
    pillar1Sun: boolean;
    pillar2Shadow: boolean;
    pillar3Pipe: boolean;
    ventLit: boolean;
    poolWaterY: number;
    ringsHarmonized: boolean;
    awakened: boolean;
  };
  activeAlignmentScore: number;
  activeAlignmentId: string | null;
}

/**
 * Systemic Physical-Laws Puzzle World for 「璃光星屿」:
 * - Zero fake progression gates! Zenith Sanctuary is 100% solvable at 0:00 via pure physical laws.
 * - Real 5-point area-disc sunlight/shadow raycasting (including player body shadow & carried props!)
 * - Deterministic Archimedes water displacement inside Zenith's isolated circular tidal rock pool
 * - Vertically slotted Helmholtz resonance pipes with visual ring bands + harmonic gravity wells
 * - Camera-projected NDC perspective alignment for all Law D & Zenith Finale sightings
 */
export class PuzzleWorld {
  public readonly props: CarryPropVisual[] = [];
  public readonly mechanisms: RotatableMechanism[] = [];
  public readonly sunAmbers: SunAmberEntity[] = [];
  public readonly shadowLotuses: ShadowLotusEntity[] = [];
  public readonly obsidianVents: ObsidianVentEntity[] = [];
  public readonly pipes: ResonancePipeEntity[] = [];
  public readonly resonantCrystals: ResonantCrystalEntity[] = [];
  private readonly waveRings: AcousticWaveRing[] = [];

  // Dynamic mechanical bridges/pillars raised by Teach/Confirm micro-discoveries
  private eastBridgeMesh!: THREE.Mesh;
  private eastBridgeRaised = false;
  private nwDockMesh!: THREE.Mesh;
  private nwPlatePressed = false;
  private zenithPoolWaterMesh!: THREE.Mesh;
  public zenithPoolWaterY = 0.9;

  // Regional & Endgame status
  public readonly summary: PuzzleSummary = {
    beacons: { east: false, southwest: false, northwest: false, north: false },
    eastSteps: { teach: false, confirm: false, twist: false },
    swSteps: { teach: false, confirm: false, twist: false },
    nwSteps: { teach: false, confirm: false, twist: false },
    northSteps: { teach: false, confirm: false, twist: false },
    zenith: {
      pillar1Sun: false,
      pillar2Shadow: false,
      pillar3Pipe: false,
      ventLit: false,
      poolWaterY: 0.9,
      ringsHarmonized: false,
      awakened: false,
    },
    activeAlignmentScore: 0,
    activeAlignmentId: null,
  };

  public carriedProp: CarryPropVisual | null = null;
  public activeMechanism: RotatableMechanism | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly opticalOccluders: THREE.Object3D[] = [];
  private readonly playerShadowProxy: THREE.Mesh;
  private readonly dropPreviewRing: THREE.Mesh;
  private aeolianRippleTimer = 0;

  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly shared: WorldShaderUniforms,
    private readonly physics: PhysicsWorld,
    private readonly scenery: IslandSceneryResult,
    public callbacks: PuzzleAudioCallbacks = {},
  ) {
    // Seed optical occluder list from terrain & marble structures
    this.opticalOccluders.push(...scenery.shadowOccluders);

    // Invisible player torso cylinder proxy so walking in front of a Shadow-Lotus casts REAL body shadow!
    this.playerShadowProxy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 1.7, 8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    scene.add(this.playerShadowProxy);
    this.opticalOccluders.push(this.playerShadowProxy);

    // Subtle ground drop-preview ring when carrying a stone
    this.dropPreviewRing = new THREE.Mesh(
      new THREE.RingGeometry(0.44, 0.56, 28),
      new THREE.MeshBasicMaterial({ color: '#ffe594', side: THREE.DoubleSide, transparent: true, opacity: 0.78 }),
    );
    this.dropPreviewRing.rotation.x = -Math.PI / 2;
    this.dropPreviewRing.visible = false;
    scene.add(this.dropPreviewRing);

    this.buildAllEntities();
  }

  private buildAllEntities(): void {
    const goldMat = createGenshinToonMaterial(this.shared, {
      color: '#e5be67',
      shadowTint: '#7a5926',
      rimColor: '#fff8cf',
      rimStrength: 0.55,
      specularStrength: 0.65,
    });
    const basaltMat = createGenshinToonMaterial(this.shared, {
      color: '#2d3447',
      shadowTint: '#161b29',
      rimColor: '#98c4ff',
      rimStrength: 0.36,
      wetBand: true,
    });
    const pumiceMat = createGenshinToonMaterial(this.shared, {
      color: '#f2ead6',
      shadowTint: '#8e96b5',
      rimColor: '#fff6d8',
      rimStrength: 0.38,
      wetBand: true,
    });
    const stonePipeMat = createGenshinToonMaterial(this.shared, {
      color: '#dedad0',
      shadowTint: '#6d7fb2',
      rimColor: '#fff2d2',
      rimStrength: 0.35,
      wetBand: true,
    });

    // Helper: spawn Basalt / Pumice carved standing monoliths + glowing Home Cradle (zero softlocks!)
    const addCarryProp = (id: string, kind: 'basalt' | 'pumice', x: number, y: number, z: number) => {
      const halfXZ = 0.44;
      const halfY = 0.72; // 1.44m tall carved astral monolith casts crisp intuitive shade even at mid-morning!
      const home = new THREE.Vector3(x, y, z);
      const handle = this.physics.addDynamicProp(id, kind, home, halfXZ, halfY);

      // Sculpted beveled astral monolith (Basalt = dark chamfered obelisk; Pumice = ivory porous buoyant stele)
      const geo = bakeSmoothOutlineNormals(
        kind === 'basalt'
          ? new THREE.BoxGeometry(halfXZ * 2, halfY * 2, halfXZ * 2, 2, 2, 2)
          : new THREE.CylinderGeometry(halfXZ * 0.96, halfXZ * 1.06, halfY * 2, 8),
      );
      const mesh = new THREE.Mesh(geo, kind === 'basalt' ? basaltMat : pumiceMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.position.set(x, y + halfY, z);
      mesh.add(createOutlineMesh(geo, kind === 'basalt' ? '#121726' : '#5e5648', 0.015));

      // Subtle inlaid density rune band (Basalt = heavy warm gold; Pumice = buoyant luminous cyan)
      const emblem = new THREE.Mesh(
        new THREE.TorusGeometry(halfXZ * 0.82, 0.04, 8, 18),
        new THREE.MeshBasicMaterial({ color: kind === 'basalt' ? '#ffb75e' : '#7aefff' }),
      );
      emblem.rotation.x = Math.PI / 2;
      emblem.position.y = halfY * 0.38;
      mesh.add(emblem);
      this.scene.add(mesh);
      this.opticalOccluders.push(mesh); // Both Basalt & Pumice cast REAL puzzle shadows!

      // Glowing Home Stone Cradle pad (press F here anytime to recall lost stone!)
      const cradleRing = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 0.72, 24),
        new THREE.MeshBasicMaterial({
          color: kind === 'basalt' ? '#f5b864' : '#76e6ff',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.65,
        }),
      );
      cradleRing.rotation.x = -Math.PI / 2;
      cradleRing.position.set(x, y + 0.05, z);
      this.scene.add(cradleRing);

      this.props.push({ handle, mesh, cradlePos: home, cradleRing, wasSubmerged: false });
    };

    // Helper: spawn 1-Axis Rotatable Bronze Mirror or Marble Echo Shield
    const addMechanism = (
      id: string,
      kind: 'mirror' | 'echo-shield',
      x: number,
      y: number,
      z: number,
      initialYaw: number,
      pitchTilt: number,
      detentYaws: number[],
    ) => {
      const root = new THREE.Group();
      root.position.set(x, y, z);

      // Carved pedestal + rotating handwheel crank
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.68, 1.05, 14), stonePipeMat);
      ped.position.y = 0.525;
      ped.castShadow = true;
      ped.receiveShadow = true;
      root.add(ped);

      const headPivot = new THREE.Group();
      headPivot.position.y = 1.48;
      headPivot.rotation.y = initialYaw;
      root.add(headPivot);

      if (kind === 'mirror') {
        const frameGeo = bakeSmoothOutlineNormals(new THREE.TorusGeometry(0.82, 0.1, 10, 26));
        const frame = new THREE.Mesh(frameGeo, goldMat);
        frame.rotation.x = pitchTilt;
        frame.add(createOutlineMesh(frameGeo, '#3b2810', 0.015));

        const glass = new THREE.Mesh(
          new THREE.CircleGeometry(0.76, 26),
          new THREE.MeshBasicMaterial({ color: '#fff8d4', side: THREE.DoubleSide }),
        );
        glass.rotation.x = pitchTilt;
        glass.position.z = 0.02;

        // Brass aiming crank wheel behind frame
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 8, 16), goldMat);
        wheel.position.set(0, -0.35, -0.42);
        headPivot.add(frame, glass, wheel);

        // Volumetric golden sunlight beam cylinder (aligned along +Z, scaled dynamically!)
        const beamGeo = new THREE.CylinderGeometry(0.14, 0.24, 1, 12, 1, true);
        beamGeo.translate(0, 0.5, 0);
        beamGeo.rotateX(Math.PI / 2);
        const beamMat = new THREE.MeshBasicMaterial({
          color: '#ffe078',
          transparent: true,
          opacity: 0.68,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const beamMesh = new THREE.Mesh(beamGeo, beamMat);
        beamMesh.visible = false;
        this.scene.add(beamMesh);

        // Luminous ground/wall light-pool splash disc at exact beam hit point!
        const splashDisc = new THREE.Mesh(
          new THREE.CircleGeometry(0.95, 24),
          new THREE.MeshBasicMaterial({
            color: '#fff1a8',
            transparent: true,
            opacity: 0.85,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          }),
        );
        splashDisc.visible = false;
        this.scene.add(splashDisc);

        this.mechanisms.push({
          id,
          kind,
          root,
          headPivot,
          position: new THREE.Vector3(x, y, z),
          yaw: initialYaw,
          pitchTilt,
          detentYaws,
          isLitBySun: false,
          beamMesh,
          splashDisc,
          beamOrigin: new THREE.Vector3(x, y + 1.48, z),
          beamDir: new THREE.Vector3(0, 0, 1),
          beamHitPos: new THREE.Vector3(),
          beamHitDist: 0,
        });
      } else {
        // Parabolic Curved Marble Echo Shield
        const dishGeo = bakeSmoothOutlineNormals(
          new THREE.CylinderGeometry(1.15, 1.15, 1.7, 16, 1, true, -Math.PI * 0.35, Math.PI * 0.7),
        );
        const dish = new THREE.Mesh(dishGeo, stonePipeMat);
        dish.add(createOutlineMesh(dishGeo, '#2f3854', 0.016));
        const trim = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.055, 8, 18), goldMat);
        trim.position.z = 0.82;
        headPivot.add(dish, trim);

        this.mechanisms.push({
          id,
          kind,
          root,
          headPivot,
          position: new THREE.Vector3(x, y, z),
          yaw: initialYaw,
          pitchTilt: 0,
          detentYaws,
          isLitBySun: false,
          beamOrigin: new THREE.Vector3(x, y + 1.48, z),
          beamDir: new THREE.Vector3(0, 0, 1),
          beamHitPos: new THREE.Vector3(),
          beamHitDist: 0,
        });
      }

      this.scene.add(root);
      this.physics.addStaticCylinder(x, y + 0.9, z, 0.9, 0.65);
    };

    // Helper: Sun-Amber Crystal (charges ONLY when lit by sunlight/mirror beam!)
    const addSunAmber = (id: string, x: number, y: number, z: number, needsMirrorOnly = false) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.75, 0.65, 8), stonePipeMat);
      base.position.y = 0.325;
      base.castShadow = true;
      g.add(base);

      const crystalGeo = bakeSmoothOutlineNormals(new THREE.OctahedronGeometry(0.68, 0));
      crystalGeo.scale(0.85, 1.55, 0.85);
      const crystalMat = createGenshinToonMaterial(this.shared, {
        color: '#8f6b32',
        emissive: '#ffb838',
        emissiveIntensity: 0.12,
        rimColor: '#fff5b8',
        rimStrength: 0.55,
      });
      const mesh = new THREE.Mesh(crystalGeo, crystalMat);
      mesh.position.y = 1.65;
      mesh.castShadow = true;
      mesh.add(createOutlineMesh(crystalGeo, '#422c0c', 0.015));
      g.add(mesh);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.95, 0.055, 8, 24),
        new THREE.MeshBasicMaterial({ color: '#ffdf75', transparent: true, opacity: 0.15 }),
      );
      halo.position.y = 1.65;
      g.add(halo);

      this.scene.add(g);
      this.physics.addStaticCylinder(x, y + 1.1, z, 1.1, 0.68);
      this.sunAmbers.push({
        id,
        position: new THREE.Vector3(x, y + 1.65, z),
        mesh,
        halo,
        charge: 0,
        active: false,
        needsMirrorOnly,
      });
    };

    // Helper: Shadow-Lotus (blooms silver-indigo ONLY in shade; recoils violently from harsh sun/mirror beams!)
    const addShadowLotus = (id: string, x: number, y: number, z: number, isReference = false) => {
      const root = new THREE.Group();
      root.position.set(x, y, z);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.82, 0.36, 12), stonePipeMat);
      base.position.y = 0.18;
      root.add(base);

      const petalMat = createGenshinToonMaterial(this.shared, {
        color: '#8ba4ff',
        shadowTint: '#4457a6',
        emissive: '#5d8fff',
        emissiveIntensity: 0.25,
        rimColor: '#d9ecff',
        rimStrength: 0.55,
      });
      const petals: THREE.Mesh[] = [];
      for (let i = 0; i < 6; i += 1) {
        const ang = (i / 6) * Math.PI * 2;
        const pGeo = new THREE.ConeGeometry(0.32, 1.05, 5);
        pGeo.translate(0, 0.52, 0);
        const p = new THREE.Mesh(pGeo, petalMat);
        p.position.set(Math.cos(ang) * 0.24, 0.35, Math.sin(ang) * 0.24);
        p.rotation.y = -ang + Math.PI / 2;
        p.rotation.x = 0.22; // 0.22 = tightly clenched, 1.08 = wide open bloom!
        root.add(p);
        petals.push(p);
      }

      const coreMat = new THREE.MeshBasicMaterial({ color: '#9ee8ff' });
      const coreMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 1), coreMat);
      coreMesh.position.y = 0.72;
      root.add(coreMesh);

      this.scene.add(root);
      this.shadowLotuses.push({
        id,
        position: new THREE.Vector3(x, y + 0.36, z),
        root,
        petals,
        coreMesh,
        bloom: isReference ? 1 : 0,
        active: isReference,
        recoilTimer: 0,
        isReference,
      });
    };

    // Helper: Obsidian Thermal Vent (roars with golden rising updraft ONLY when sunlight heats its dark rock!)
    const addObsidianVent = (
      id: string,
      x: number,
      y: number,
      z: number,
      radius: number,
      liftHeight: number,
      alwaysOn = false,
    ) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);

      const craterGeo = new THREE.TorusGeometry(radius * 0.65, 0.34, 8, 18);
      craterGeo.rotateX(Math.PI / 2);
      const craterMat = createGenshinToonMaterial(this.shared, {
        color: '#22222c',
        shadowTint: '#11111a',
        emissive: '#ff6e1a',
        emissiveIntensity: alwaysOn ? 1.4 : 0.02,
        rimColor: '#ffaa55',
        rimStrength: 0.3,
      });
      const mesh = new THREE.Mesh(craterGeo, craterMat);
      mesh.position.y = 0.14;
      g.add(mesh);

      const glowCore = new THREE.Mesh(
        new THREE.CircleGeometry(radius * 0.56, 20),
        new THREE.MeshBasicMaterial({
          color: alwaysOn ? '#ff9d3b' : '#1b1d24',
          side: THREE.DoubleSide,
        }),
      );
      glowCore.rotation.x = -Math.PI / 2;
      glowCore.position.y = 0.12;
      g.add(glowCore);

      // Rising translucent wind-draft ribbons visualizing lift height!
      const ribbons: THREE.Mesh[] = [];
      for (let i = 0; i < 4; i += 1) {
        const rGeo = new THREE.CylinderGeometry(radius * 0.55, radius * 0.38, 1.35, 16, 1, true);
        const rMat = new THREE.MeshBasicMaterial({
          color: '#d9fbff',
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const rMesh = new THREE.Mesh(rGeo, rMat);
        rMesh.position.y = (i / 4) * liftHeight;
        g.add(rMesh);
        ribbons.push(rMesh);
      }

      this.scene.add(g);
      this.obsidianVents.push({
        id,
        position: new THREE.Vector3(x, y, z),
        radius,
        liftHeight,
        mesh,
        glowCore,
        ribbons,
        heat: alwaysOn ? 1 : 0,
        active: alwaysOn,
        alwaysOn,
      });
    };

    // Helper: Vertically Slotted Fluted Resonance Pipe (100% real air-column Helmholtz acoustics!)
    const addResonancePipe = (
      id: string,
      x: number,
      y: number,
      z: number,
      baseLevel: PitchLevel,
      waterMode: 'fixed' | 'ocean-tide' | 'zenith-pool',
      aeolianContinuous = false,
    ) => {
      const root = new THREE.Group();
      root.position.set(x, y, z);

      // Physical pipe height visually encodes pitch: Tall = Low (1), Medium = Mid (2), Short = High (3)!
      const height = waterMode === 'fixed' ? (baseLevel === 1 ? 3.4 : baseLevel === 2 ? 2.4 : 1.55) : 3.2;

      // Two slotted semicircular stone walls leaving a CLEAR FRONT VERTICAL SLOT so players SEE water rise inside!
      const wallL = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.48, height, 12, 1, false, Math.PI * 0.18, Math.PI * 0.72),
        stonePipeMat,
      );
      const wallR = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.48, height, 12, 1, false, Math.PI * 1.1, Math.PI * 0.72),
        stonePipeMat,
      );
      wallL.position.y = height * 0.5;
      wallR.position.y = height * 0.5;
      wallL.castShadow = true;
      wallR.castShadow = true;
      root.add(wallL, wallR);

      // Gilded crown ring
      const crown = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.065, 8, 22), goldMat);
      crown.rotation.x = Math.PI / 2;
      crown.position.y = height;
      root.add(crown);

      // Redundant Visual Pitch Signifier: 1, 2, or 3 glowing carved harmonic bands!
      const ringVisuals: THREE.Mesh[] = [];
      for (let i = 0; i < 3; i += 1) {
        const band = new THREE.Mesh(
          new THREE.TorusGeometry(0.51, 0.04, 8, 20),
          new THREE.MeshBasicMaterial({ color: '#7eefff' }),
        );
        band.rotation.x = Math.PI / 2;
        band.position.y = height - 0.35 - i * 0.28;
        band.visible = i < baseLevel;
        root.add(band);
        ringVisuals.push(band);
      }

      // Luminous internal turquoise water meniscus column for tidal & Zenith rock-pool pipes!
      let waterColumn: THREE.Mesh | undefined;
      if (waterMode !== 'fixed') {
        const wGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.0, 14);
        wGeo.translate(0, 0.5, 0);
        waterColumn = new THREE.Mesh(
          wGeo,
          new THREE.MeshBasicMaterial({
            color: '#4de8dd',
            transparent: true,
            opacity: 0.82,
          }),
        );
        waterColumn.scale.y = 0.5;
        root.add(waterColumn);
      }

      this.scene.add(root);
      this.physics.addStaticCylinder(x, y + height * 0.5, z, height * 0.5, 0.52);

      const initNorm = baseLevel === 1 ? 0.0 : baseLevel === 2 ? 0.5 : 1.0;
      this.pipes.push({
        id,
        position: new THREE.Vector3(x, y, z),
        root,
        waterColumn,
        basePitchLevel: baseLevel,
        currentNormalizedPitch: initNorm,
        snappedLevel: baseLevel,
        waterMode,
        ringVisuals,
        glowFactor: 0,
        aeolianContinuous,
        resonanceHoldTimer: 0,
      });
    };

    // Helper: Resonant Target Crystal (visually shows 1/2/3 harmonic rings & sings back on F!)
    const addResonantCrystal = (
      id: string,
      x: number,
      y: number,
      z: number,
      targetPitch: PitchLevel,
      blockedDirectFrom?: THREE.Vector3,
    ) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);

      const cGeo = bakeSmoothOutlineNormals(new THREE.OctahedronGeometry(0.75, 0));
      cGeo.scale(0.8, 1.65, 0.8);
      const cMat = createGenshinToonMaterial(this.shared, {
        color: '#4674a8',
        emissive: '#4eeeff',
        emissiveIntensity: 0.22,
        rimColor: '#d4fbff',
        rimStrength: 0.6,
      });
      const mesh = new THREE.Mesh(cGeo, cMat);
      mesh.position.y = 1.85;
      mesh.add(createOutlineMesh(cGeo, '#182b47', 0.015));
      g.add(mesh);

      const bands: THREE.Mesh[] = [];
      for (let i = 0; i < targetPitch; i += 1) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.95 + i * 0.14, 0.045, 8, 26),
          new THREE.MeshBasicMaterial({ color: '#7eeeff' }),
        );
        ring.rotation.x = Math.PI / 2 + (i - 1) * 0.16;
        ring.position.y = 1.55 + i * 0.3;
        g.add(ring);
        bands.push(ring);
      }

      this.scene.add(g);
      this.resonantCrystals.push({
        id,
        position: new THREE.Vector3(x, y + 1.85, z),
        targetPitch,
        mesh,
        bands,
        solved: false,
        shimmer: 0,
        blockedDirectFrom,
      });
    };

    // =========================================================================
    // PLACEMENT OF ALL ENTITIES ACROSS THE SEAMLESS ISLAND
    // =========================================================================

    // --- 1. ZENITH SANCTUARY (0:00 Knowledge-Lock Hub!) ---
    const zy = LANDMARKS.zenithCenter.y; // 1.95m
    // Mirror 1 sits on the SUNLIT outer South-West marble apron (-7.2, 1.95, 12.6, r=14.5m > 12.6m eaves!)
    // centered cleanly in the wide SW arch (328 deg) beaming straight onto Pillar 1 Sun-Amber (-5.2, 1.95, -4.2)!
    const zM1TargetYaw = Math.atan2(-5.2 - -7.2, -4.2 - 12.6);
    addMechanism('m-zenith-1', 'mirror', -7.2, zy, 12.6, zM1TargetYaw + 0.45, 0.0, [zM1TargetYaw]);
    addSunAmber('amber-zenith', -5.2, zy, -4.2, true);

    // Pillar 2: Shadow-Lotus sits on the SUNLIT outer South marble apron (0, 1.95, 14.0, r=14.0m > 12.6m eaves!)
    // Clenched tight in direct morning sun until shaded by Zenith Pumice (cradle at -3.8, 1.95, 13.8)!
    addShadowLotus('lotus-zenith', 0.0, zy, 14.0);
    addCarryProp('zenith-pumice', 'pumice', -3.8, zy, 13.8);

    // Pillar 3: Isolated Circular Tidal Rock Pool at (5.0, 0.2, -3.8) + Basalt stone at (7.5, 1.95, 6.4)
    addResonancePipe('pipe-zenith', LANDMARKS.zenithPool.x, LANDMARKS.zenithPool.y, LANDMARKS.zenithPool.z, 1, 'zenith-pool');
    addCarryProp('zenith-basalt', 'basalt', 7.5, zy, 6.4);

    // Visual water disc inside Zenith's isolated circular tidal rock pool (rises dynamically via Archimedes!)
    this.zenithPoolWaterMesh = new THREE.Mesh(
      new THREE.CircleGeometry(1.36, 32),
      new THREE.MeshBasicMaterial({
        color: '#34d8d4',
        transparent: true,
        opacity: 0.86,
        side: THREE.DoubleSide,
      }),
    );
    this.zenithPoolWaterMesh.rotation.x = -Math.PI / 2;
    this.zenithPoolWaterMesh.position.set(LANDMARKS.zenithPool.x, 0.9, LANDMARKS.zenithPool.z);
    this.scene.add(this.zenithPoolWaterMesh);

    // Mirror 2 sits on the SUNLIT outer East marble apron (13.6, 1.95, 3.2, r=14.0m > 12.6m eaves!)
    // beaming golden sunlight straight inward onto the shaded center Obsidian Vent (0, 1.95, 0)!
    const zM2TargetYaw = Math.atan2(0 - 13.6, 0 - 3.2);
    addMechanism('m-zenith-2', 'mirror', 13.6, zy, 3.2, zM2TargetYaw - 0.55, 0.095, [zM2TargetYaw]);
    addObsidianVent('vent-zenith', 0.0, zy, 0.0, 2.4, 12.6, false);

    // --- 2. EAST REGION: SUNLIT TERRACES (Law A) ---
    const e1y = LANDMARKS.eastTeach.y;
    const e1TargetYaw = Math.atan2(35.8 - 28.4, 21.8 - 25.4);
    addMechanism('m-east-teach', 'mirror', 28.4, e1y, 25.4, e1TargetYaw + 0.28, 0.0, [e1TargetYaw]); // Pre-aimed ~16° off!
    addSunAmber('amber-east-teach', 35.8, e1y, 21.8, true);

    // Luminous marble step-bridge raised when East Teach ignites!
    this.eastBridgeMesh = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 0.45, 5.2),
      createGenshinToonMaterial(this.shared, { color: '#fff4d4', emissive: '#ffcf66', emissiveIntensity: 0.45 }),
    );
    this.eastBridgeMesh.position.set(38.0, e1y - 1.5, 16.5);
    this.eastBridgeMesh.rotation.y = 0.55;
    this.scene.add(this.eastBridgeMesh);

    // A2 Confirm: Reference Shadow-Lotus under stone arch + Sun-Exposed Shadow-Lotus + Pumice prop!
    const e2y = LANDMARKS.eastConfirm.y;
    addShadowLotus('lotus-east-ref', 41.0, e2y, 4.2, true);
    addShadowLotus('lotus-east-confirm', 45.8, e2y, 6.8, false);
    addCarryProp('east-pumice', 'pumice', 39.2, e2y, 10.6);

    // A3 Twist: Low-sun Obelisk shadow along brass channel to Shadow-Lotus (50, -14.2) + Mirror -> Sun-Amber (43.5, -17.5)!
    const e3y = LANDMARKS.eastTwist.y;
    const e3TargetYaw = Math.atan2(43.5 - 48.5, -17.5 - -7.5);
    addMechanism('m-east-twist', 'mirror', 48.5, e3y, -7.5, e3TargetYaw + 0.45, 0.0, [e3TargetYaw]);
    addSunAmber('amber-east-twist', 43.5, e3y, -17.5, true);
    addShadowLotus('lotus-east-twist', 50.0, e3y, -14.2, false);

    // --- 3. SOUTHWEST REGION: AEOLIAN CLIFFS & SEA CAVE (Law B) ---
    const sw1y = LANDMARKS.swTeach.y;
    addResonancePipe('pipe-sw-low', -24.8, sw1y, 34.8, 1, 'fixed');
    addResonancePipe('pipe-sw-mid', -27.8, sw1y, 35.6, 2, 'fixed');
    addResonancePipe('pipe-sw-high', -30.8, sw1y, 34.8, 3, 'fixed');
    addResonantCrystal('crystal-sw-teach', -27.8, sw1y, 29.8, 2);

    // B2 Confirm: Continuous Aeolian Wind Pipe + Solid Blocking Wall + Rotatable Echo Shield -> Crystal!
    const sw2y = LANDMARKS.swConfirm.y;
    addResonancePipe('pipe-sw-aeolian', -40.5, sw2y, 25.5, 2, 'fixed', true);
    const swEchoYaw = Math.atan2(-48.5 - -42.0, 22.0 - 29.8);
    addMechanism('echo-sw-confirm', 'echo-shield', -42.0, sw2y, 29.8, swEchoYaw + 0.52, 0, [swEchoYaw]);
    addResonantCrystal('crystal-sw-confirm', -48.5, sw2y, 22.0, 2, new THREE.Vector3(-40.5, sw2y, 25.5));

    // B3 Twist: Sea Cave Tidal Slotted Pipe (fills to A5 at High Tide!) + High-Pitch Crystal!
    const sw3y = LANDMARKS.swSeaCave.y;
    addResonancePipe('pipe-sw-seacave', -46.0, sw3y, 7.2, 1, 'ocean-tide');
    addResonantCrystal('crystal-sw-twist', -45.5, sw3y + 1.8, 3.6, 3);

    // --- 4. NORTHWEST REGION: JADE TIDE BASIN & THERMALS (Law C) ---
    const nw1y = LANDMARKS.nwTeach.y;
    // C1 Teach: Side-by-side Dual Obsidian Vents (Vent A roaring in sun, Vent B cold & dead under pergola shade!)
    addObsidianVent('vent-nw-sun', -23.2, nw1y, -16.0, 2.2, 9.5, false);
    addObsidianVent('vent-nw-shade', -29.5, nw1y, -16.0, 2.2, 9.5, false);

    // C2 Confirm: Underwater Pressure Plate (-38, -0.2, -26) + Basalt & Pumice props + Dock Pillar!
    const plateMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.25, 0.22, 20),
      createGenshinToonMaterial(this.shared, { color: '#58c7d4', emissive: '#38e8ff', emissiveIntensity: 0.35 }),
    );
    plateMesh.position.set(-38.0, -0.15, -26.0);
    this.scene.add(plateMesh);
    addCarryProp('nw-basalt', 'basalt', -33.5, 0.3, -24.5);
    addCarryProp('nw-pumice', 'pumice', -41.5, 0.4, -30.5);

    this.nwDockMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(1.8, 2.0, 3.6, 14),
      stonePipeMat,
    );
    this.nwDockMesh.position.set(-42.5, 0.1, -33.5);
    this.scene.add(this.nwDockMesh);

    // C3 Twist: Mirror on Sunlit Rim (-24, 7.6, -34) -> Shaded Canyon Obsidian Vent (-34, 5.4, -44)!
    const nwMirrorYaw = Math.atan2(-34.0 - -24.0, -44.0 - -34.0);
    addMechanism('m-nw-canyon', 'mirror', -24.0, LANDMARKS.nwMirrorRim.y, -34.0, nwMirrorYaw - 0.42, 0.22, [nwMirrorYaw]);
    addObsidianVent('vent-nw-canyon', -34.0, LANDMARKS.nwCanyonVent.y, -44.0, 2.6, 13.5, false);
  }

  /** Returns local water elevation for buoyancy: uses Zenith's isolated rock pool water inside the pool! */
  public getLocalWaterY(x: number, z: number, oceanTideY: number): number {
    const dPool = Math.hypot(x - LANDMARKS.zenithPool.x, z - LANDMARKS.zenithPool.z);
    if (dPool < 1.55) {
      return this.zenithPoolWaterY;
    }
    return oceanTideY;
  }

  /**
   * 5-point area-disc raycast testing direct sunlight visibility (matching renderer `< 4°` sun cutoff!).
   */
  private sampleDirectSunlight(targetPos: THREE.Vector3, celestial: CelestialState, ignoreObj?: THREE.Object3D): number {
    if (!celestial.hasDirectSun) return 0;
    const sunDir = celestial.sunDirection;
    const offsets = [
      [0, 0, 0],
      [0.18, 0, 0],
      [-0.18, 0, 0],
      [0, 0, 0.18],
      [0, 0, -0.18],
    ];
    let litCount = 0;
    for (const [ox, oy, oz] of offsets) {
      this.tmpVecA.set(targetPos.x + ox, targetPos.y + oy + 0.04, targetPos.z + oz);
      this.raycaster.set(this.tmpVecA, sunDir);
      this.raycaster.near = 0.02;
      this.raycaster.far = 95;
      const hits = this.raycaster.intersectObjects(this.opticalOccluders, false);
      let blocked = false;
      for (const h of hits) {
        if (ignoreObj && h.object === ignoreObj) continue;
        blocked = true;
        break;
      }
      if (!blocked) litCount += 1;
    }
    return litCount / offsets.length;
  }

  /**
   * Main frame update: syncs dynamic physics props, evaluates Archimedes water displacement,
   * real-time sunlight/mirror optics, thermal updrafts, acoustic wave rings, and Witness NDC alignments!
   */
  public update(
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerHoldPos: THREE.Vector3,
    celestial: CelestialState,
    camera: THREE.PerspectiveCamera,
    isGazing: boolean,
  ): { thermalLift: number; thermalCenterPull: THREE.Vector3; mirrorDishGlow: number } {
    // 1. Update player shadow proxy position (casts real body shadow on Shadow-Lotuses!)
    this.playerShadowProxy.position.set(playerPos.x, playerPos.y + 0.85, playerPos.z);
    this.playerShadowProxy.updateMatrixWorld();

    // 2. Sync carryable physics props & home cradle visuals
    let poolDisplacedVolume = 0;
    let plateWeighed = false;
    for (const pv of this.props) {
      if (pv.handle.carried) {
        // Wall-clearance pull-in when carrying near stone walls
        this.tmpVecB.subVectors(playerHoldPos, this.tmpVecC.set(playerPos.x, playerPos.y + 1.18, playerPos.z));
        const wantDist = this.tmpVecB.length();
        const dir = this.tmpVecB.normalize();
        const hit = this.physics.raycastWorld(this.tmpVecC, dir, wantDist + 0.35);
        const safeDist = hit !== null ? Math.max(0.45, hit - 0.42) : wantDist;
        this.tmpVecA.copy(this.tmpVecC).addScaledVector(dir, safeDist);
        this.physics.moveCarriedProp(pv.handle, this.tmpVecA);
      }

      const t = pv.handle.body.translation();
      pv.mesh.position.set(t.x, t.y, t.z);
      pv.mesh.updateMatrixWorld();

      // Splash audio cue on water entry
      const nowSub = pv.handle.submergedFrac > 0.25 && !pv.handle.carried;
      if (nowSub && !pv.wasSubmerged) {
        this.callbacks.onPropSplash?.(pv.mesh.position, pv.handle.kind === 'basalt');
      }
      pv.wasSubmerged = nowSub;

      // Pulse home cradle ring subtly when stone is away
      const distHome = pv.mesh.position.distanceTo(pv.cradlePos);
      (pv.cradleRing.material as THREE.MeshBasicMaterial).opacity = distHome > 2.0 ? 0.55 + 0.25 * Math.sin(elapsed * 3) : 0.22;

      // Check Archimedes displacement inside Zenith's Isolated Tidal Rock Pool `(5.0, -3.8)`!
      if (!pv.handle.carried) {
        const dPool = Math.hypot(t.x - LANDMARKS.zenithPool.x, t.z - LANDMARKS.zenithPool.z);
        if (dPool < 1.38 && t.y < 2.2) {
          // Real physical submerged fraction: Basalt (density 2.8) sinks 100%, Pumice (0.45) floats ~45%!
          const effSub = pv.handle.kind === 'basalt' ? 1.0 : 0.38;
          poolDisplacedVolume += pv.handle.volume * effSub;
        }

        // Check NW Underwater Pressure Plate `(-38, -0.15, -26)` — ONLY sinking Basalt stays pinned down!
        const dPlate = Math.hypot(t.x - -38.0, t.z - -26.0);
        if (dPlate < 1.35 && t.y < 0.55 && pv.handle.kind === 'basalt') {
          plateWeighed = true;
        }
      }
    }

    // 3. Deterministic Archimedes Water Level in Zenith's Isolated Circular Tidal Rock Pool!
    // At Daytime Low Tide (tide < 1.85m), pool is isolated from ocean holding 0.90m residual water.
    // Dropping heavy Basalt (vol ~0.73 m³) across effective area 0.85 m² raises water +0.86m -> 1.76m!
    const poolBaseY = celestial.tideHeight > 1.85 ? Math.min(2.05, celestial.tideHeight) : 0.9;
    const targetPoolY = THREE.MathUtils.clamp(poolBaseY + poolDisplacedVolume / 0.86, 0.9, 1.94);
    this.zenithPoolWaterY = THREE.MathUtils.lerp(this.zenithPoolWaterY, targetPoolY, 1 - Math.exp(-delta * 6));
    this.zenithPoolWaterMesh.position.y = this.zenithPoolWaterY;
    this.summary.zenith.poolWaterY = this.zenithPoolWaterY;

    // Show drop preview ring while carrying
    if (this.carriedProp) {
      const dropPos = this.computeSafeDropPos(playerPos, playerHoldPos);
      this.dropPreviewRing.position.set(dropPos.x, dropPos.y - this.carriedProp.handle.halfSize + 0.04, dropPos.z);
      this.dropPreviewRing.visible = true;
    } else {
      this.dropPreviewRing.visible = false;
    }

    // 4. NW Underwater Pressure Plate Dock Feedback
    if (plateWeighed && !this.nwPlatePressed) {
      this.nwPlatePressed = true;
      this.summary.nwSteps.confirm = true;
      this.callbacks.onCrystalActivate?.('plate-nw-underwater', 2);
    }
    const targetDockY = this.nwPlatePressed ? 2.4 : 0.1;
    this.nwDockMesh.position.y = THREE.MathUtils.lerp(this.nwDockMesh.position.y, targetDockY, 1 - Math.exp(-delta * 3));

    // 5. Evaluate All Bronze Mirrors & Cast Real Beams!
    const mirrorHitsOnAmbers = new Set<string>();
    const mirrorHitsOnVents = new Set<string>();
    const mirrorHitsOnLotuses = new Set<string>();

    for (const m of this.mechanisms) {
      m.headPivot.rotation.y = m.yaw;
      if (m.kind !== 'mirror' || !m.beamMesh || !m.splashDisc) continue;

      const sunVis = this.sampleDirectSunlight(m.beamOrigin, celestial);
      m.isLitBySun = sunVis > 0.35;

      if (!m.isLitBySun) {
        m.beamMesh.visible = false;
        m.splashDisc.visible = false;
        continue;
      }

      // Compute outgoing beam direction from mirror 1-axis Yaw + calibrated Pitch tilt
      const cosP = Math.cos(m.pitchTilt);
      m.beamDir.set(Math.sin(m.yaw) * cosP, -Math.sin(m.pitchTilt), Math.cos(m.yaw) * cosP).normalize();

      // Raycast beam against world geometry
      this.raycaster.set(m.beamOrigin, m.beamDir);
      this.raycaster.near = 0.5;
      this.raycaster.far = 36;
      const hits = this.raycaster.intersectObjects(this.opticalOccluders, false);
      let beamLen = hits.length > 0 ? hits[0].distance : 32;

      // Test beam proximity against Sun-Ambers, Obsidian Vents, and Shadow-Lotuses!
      const testBeamTarget = (targetPos: THREE.Vector3, radius: number): number | null => {
        this.tmpVecA.subVectors(targetPos, m.beamOrigin);
        const proj = this.tmpVecA.dot(m.beamDir);
        if (proj < 0.8 || proj > beamLen + 1.0) return null;
        this.tmpVecB.copy(m.beamOrigin).addScaledVector(m.beamDir, proj);
        return this.tmpVecB.distanceTo(targetPos) <= radius ? proj : null;
      };

      for (const a of this.sunAmbers) {
        const d = testBeamTarget(a.position, 1.35);
        if (d !== null) {
          beamLen = Math.min(beamLen, d);
          mirrorHitsOnAmbers.add(a.id);
        }
      }
      for (const v of this.obsidianVents) {
        const d = testBeamTarget(this.tmpVecC.set(v.position.x, v.position.y + 0.35, v.position.z), v.radius * 0.85);
        if (d !== null) {
          beamLen = Math.min(beamLen, d);
          mirrorHitsOnVents.add(v.id);
        }
      }
      for (const l of this.shadowLotuses) {
        const d = testBeamTarget(l.position, 1.15);
        if (d !== null) {
          beamLen = Math.min(beamLen, d);
          mirrorHitsOnLotuses.add(l.id);
        }
      }

      m.beamHitDist = beamLen;
      m.beamHitPos.copy(m.beamOrigin).addScaledVector(m.beamDir, beamLen);

      m.beamMesh.visible = true;
      m.beamMesh.position.copy(m.beamOrigin);
      m.beamMesh.lookAt(m.beamHitPos);
      m.beamMesh.scale.set(1, 1, beamLen);

      m.splashDisc.visible = true;
      m.splashDisc.position.copy(m.beamHitPos).addScaledVector(m.beamDir, -0.15);
      m.splashDisc.lookAt(m.beamOrigin);
      const pulse = 0.92 + 0.14 * Math.sin(elapsed * 5.2);
      m.splashDisc.scale.setScalar(pulse);
    }

    // 6. Update Sun-Amber Crystals (Hysteresis charge!)
    for (const a of this.sunAmbers) {
      const litByMirror = mirrorHitsOnAmbers.has(a.id);
      const litDirect = a.needsMirrorOnly ? false : this.sampleDirectSunlight(a.position, celestial) > 0.55;
      const lit = litByMirror || litDirect;
      a.charge = THREE.MathUtils.clamp(a.charge + (lit ? delta * 1.8 : -delta * 1.2), 0, 1);
      const wasActive = a.active;
      if (!a.active && a.charge >= 0.72) {
        a.active = true;
        this.callbacks.onCrystalActivate?.(a.id, 3);
      } else if (a.active && a.charge <= 0.32) {
        a.active = false;
      }

      const mat = a.mesh.material as THREE.MeshLambertMaterial;
      mat.emissiveIntensity = 0.12 + a.charge * 2.5;
      a.mesh.rotation.y += delta * (0.4 + a.charge * 2.0);
      a.halo.rotation.z = elapsed * (0.5 + a.charge * 1.8);
      (a.halo.material as THREE.MeshBasicMaterial).opacity = 0.12 + a.charge * 0.85;

      if (!wasActive && a.active && a.id === 'amber-east-teach' && !this.eastBridgeRaised) {
        this.eastBridgeRaised = true;
        this.summary.eastSteps.teach = true;
        this.physics.addStaticBox(38.0, LANDMARKS.eastTeach.y + 1.1, 16.5, 1.7, 0.28, 2.6, 0.55);
      }
    }
    if (this.eastBridgeRaised) {
      this.eastBridgeMesh.position.y = THREE.MathUtils.lerp(
        this.eastBridgeMesh.position.y,
        LANDMARKS.eastTeach.y + 1.1,
        1 - Math.exp(-delta * 3.5),
      );
    }

    // 7. Update Shadow-Lotuses (Shade = Bloom Indigo; Harsh Sun / Hostile Mirror Beam = Recoil!)
    for (const l of this.shadowLotuses) {
      const hostileBeam = mirrorHitsOnLotuses.has(l.id);
      const sunFactor = l.isReference ? 0 : this.sampleDirectSunlight(l.position, celestial);
      // Shade requires daytime contrast OR shade cover! (Notice: at night, Zenith Pillar 1 dies so no exploit!)
      const inShade = !hostileBeam && sunFactor <= 0.25;

      if (hostileBeam) {
        l.recoilTimer = 0.5;
        if (l.active) this.callbacks.onLotusToggle?.(l.id, false, true);
      } else if (l.recoilTimer > 0) {
        l.recoilTimer = Math.max(0, l.recoilTimer - delta);
      }

      const targetBloom = hostileBeam ? 0 : inShade ? 1 : 0;
      l.bloom = THREE.MathUtils.lerp(l.bloom, targetBloom, 1 - Math.exp(-delta * 4.2));
      const wasActive = l.active;
      if (!l.active && l.bloom > 0.65) {
        l.active = true;
        if (!l.isReference) this.callbacks.onLotusToggle?.(l.id, true, false);
        if (l.id === 'lotus-east-confirm') this.summary.eastSteps.confirm = true;
      } else if (l.active && l.bloom < 0.35) {
        l.active = false;
        if (!l.isReference) this.callbacks.onLotusToggle?.(l.id, false, false);
      }

      // Animate lotus petals opening gracefully in cool shade or shuddering tightly in harsh sun
      const shudder = l.recoilTimer > 0 ? Math.sin(elapsed * 42) * 0.14 : 0;
      const openAngle = THREE.MathUtils.lerp(0.16, 1.08, l.bloom) + shudder;
      for (const p of l.petals) {
        p.rotation.x = openAngle;
      }
      const pMat = l.petals[0].material as THREE.MeshLambertMaterial;
      pMat.emissiveIntensity = 0.08 + l.bloom * 2.1;
      l.coreMesh.scale.setScalar(0.55 + l.bloom * 0.75);
      l.coreMesh.rotation.y = elapsed * (0.6 + l.bloom * 1.4);
      if (wasActive !== l.active && l.id === 'lotus-east-twist') {
        // Checked below in regional Twist synthesis
      }
    }

    // 8. Update Obsidian Thermal Vents & Compute Player Updraft Lift + Center Assist!
    let thermalLift = 0;
    const thermalCenterPull = new THREE.Vector3();
    for (const v of this.obsidianVents) {
      const lit =
        v.alwaysOn ||
        mirrorHitsOnVents.has(v.id) ||
        this.sampleDirectSunlight(this.tmpVecC.set(v.position.x, v.position.y + 0.35, v.position.z), celestial) > 0.55;
      v.heat = THREE.MathUtils.clamp(v.heat + (lit ? delta * 1.4 : -delta * 0.9), 0, 1);
      const wasActive = v.active;
      v.active = v.heat > 0.45;
      if (wasActive !== v.active) {
        this.callbacks.onVentToggle?.(v.id, v.active);
        if (v.active && v.id === 'vent-nw-canyon' && !this.summary.nwSteps.twist) {
          this.summary.nwSteps.twist = true;
          this.igniteBeacon('northwest');
        }
      }

      const cMat = v.mesh.material as THREE.MeshLambertMaterial;
      cMat.emissiveIntensity = 0.04 + v.heat * 2.1;
      (v.glowCore.material as THREE.MeshBasicMaterial).color.set(v.heat > 0.35 ? '#ffa940' : '#1b1d24');

      // Animate soaring golden wind ribbons!
      for (let i = 0; i < v.ribbons.length; i += 1) {
        const rb = v.ribbons[i];
        const phase = ((elapsed * 0.85 + i / v.ribbons.length) % 1);
        rb.position.y = phase * v.liftHeight;
        rb.rotation.y = elapsed * 2.4 + i;
        const fade = Math.sin(phase * Math.PI);
        (rb.material as THREE.MeshBasicMaterial).opacity = v.heat * fade * 0.48;
      }

      // Check if player is inside active thermal column!
      if (v.active) {
        const dx = playerPos.x - v.position.x;
        const dz = playerPos.z - v.position.z;
        const horizDist = Math.hypot(dx, dz);
        const relY = playerPos.y - v.position.y;
        if (horizDist < v.radius + 0.8 && relY >= -0.5 && relY < v.liftHeight + 1.2) {
          const strength = 1 - Math.max(0, relY / (v.liftHeight + 1.5)) * 0.35;
          thermalLift = Math.max(thermalLift, 7.2 * v.heat * strength);
          // Subtle radial centering assist so soaring straight up the Sanctuary chimney feels effortless!
          thermalCenterPull.set(-dx, 0, -dz).multiplyScalar(0.85);
        }
      }
    }

    // 9. Update Water-Tuned Resonance Pipes + Continuous Aeolian Wind Pipe!
    for (const pipe of this.pipes) {
      if (pipe.waterMode === 'ocean-tide') {
        const waterDepth = THREE.MathUtils.clamp(celestial.tideHeight - pipe.position.y, 0.25, 2.35);
        pipe.currentNormalizedPitch = THREE.MathUtils.clamp((waterDepth - 0.35) / 1.85, 0, 1);
        if (pipe.waterColumn) pipe.waterColumn.scale.y = waterDepth;
      } else if (pipe.waterMode === 'zenith-pool') {
        const waterDepth = THREE.MathUtils.clamp(this.zenithPoolWaterY - pipe.position.y, 0.4, 1.85);
        pipe.currentNormalizedPitch = THREE.MathUtils.clamp((waterDepth - 0.7) / 0.88, 0, 1);
        if (pipe.waterColumn) pipe.waterColumn.scale.y = waterDepth;
      }

      // Harmonic gravity well snap for clear audio/visual resonance windows!
      if (pipe.currentNormalizedPitch < 0.22) pipe.snappedLevel = 1;
      else if (Math.abs(pipe.currentNormalizedPitch - 0.5) < 0.18) pipe.snappedLevel = 2;
      else if (pipe.currentNormalizedPitch > 0.78) pipe.snappedLevel = 3;
      else pipe.snappedLevel = null;

      // Update carved harmonic ring count to visually reflect LIVE water-tuned pitch!
      const displayCount = pipe.snappedLevel ?? (pipe.currentNormalizedPitch < 0.35 ? 1 : pipe.currentNormalizedPitch < 0.72 ? 2 : 3);
      for (let i = 0; i < 3; i += 1) {
        pipe.ringVisuals[i].visible = i < displayCount;
        const bMat = pipe.ringVisuals[i].material as THREE.MeshBasicMaterial;
        bMat.color.set(pipe.resonanceHoldTimer > 0 ? '#ffe785' : pipe.snappedLevel ? '#7ef4ff' : '#8aa2b8');
      }

      if (pipe.glowFactor > 0) pipe.glowFactor = Math.max(0, pipe.glowFactor - delta * 1.4);
      if (pipe.resonanceHoldTimer > 0) {
        // Keep Zenith Pipe resonating continuously once rung at A5 AS LONG AS water stays high!
        if (pipe.id === 'pipe-zenith' && pipe.snappedLevel === 3) {
          pipe.resonanceHoldTimer = Math.max(pipe.resonanceHoldTimer, 1.0);
        } else {
          pipe.resonanceHoldTimer = Math.max(0, pipe.resonanceHoldTimer - delta);
        }
      }
    }

    // Continuous subtle wind ripples off SW Confirm Aeolian Pipe -> Echo Shield so player sees live aiming path!
    this.aeolianRippleTimer -= delta;
    if (this.aeolianRippleTimer <= 0) {
      this.aeolianRippleTimer = 1.65;
      const echo = this.mechanisms.find((m) => m.id === 'echo-sw-confirm');
      if (echo && playerPos.distanceTo(echo.position) < 28) {
        const dir = new THREE.Vector3(Math.sin(echo.yaw), 0, Math.cos(echo.yaw));
        const previewPos = echo.position.clone().addScaledVector(dir, 3.8);
        this.spawnAcousticWave(previewPos, 2, 4.5, '#7deeff');
      }
    }

    // Animate expanding 3D acoustic wave rings
    for (let i = this.waveRings.length - 1; i >= 0; i -= 1) {
      const wr = this.waveRings[i];
      wr.age += delta;
      const t = wr.age / wr.maxAge;
      if (t >= 1) {
        this.scene.remove(wr.mesh);
        wr.mesh.geometry.dispose();
        (wr.mesh.material as THREE.Material).dispose();
        this.waveRings.splice(i, 1);
        continue;
      }
      const r = 0.6 + t * wr.maxRadius;
      wr.mesh.scale.setScalar(r);
      (wr.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * (1 - t) * 0.85;
    }

    // Update Resonant Crystal visuals
    for (const c of this.resonantCrystals) {
      c.shimmer = Math.max(0, c.shimmer - delta * 1.5);
      const mat = c.mesh.material as THREE.MeshLambertMaterial;
      mat.emissiveIntensity = c.solved ? 2.4 : 0.22 + c.shimmer * 2.0;
      c.mesh.rotation.y += delta * (c.solved ? 1.8 : 0.45);
      for (const b of c.bands) {
        b.rotation.z += delta * (c.solved ? 2.0 : 0.5);
        (b.material as THREE.MeshBasicMaterial).color.set(c.solved ? '#ffe885' : '#7eeeff');
      }
    }

    // 10. Regional Twist Check (East Twist: Dusk obelisk shadow on Lotus + Mirror on Sun-Amber simultaneously!)
    if (!this.summary.eastSteps.twist) {
      const eAmber = this.sunAmbers.find((a) => a.id === 'amber-east-twist');
      const eLotus = this.shadowLotuses.find((l) => l.id === 'lotus-east-twist');
      if (eAmber?.active && eLotus?.active) {
        this.summary.eastSteps.twist = true;
        this.igniteBeacon('east');
        // Unlock permanent East valley return updraft shortcut!
        this.obsidianVents.push({
          ...this.obsidianVents[0],
          id: 'shortcut-east-draft',
          position: new THREE.Vector3(38, 12, -16),
          radius: 3.0,
          liftHeight: 10,
          heat: 1,
          active: true,
          alwaysOn: true,
        });
      }
    }

    // 11. ZENITH SANCTUARY SIMULTANEOUS KNOWLEDGE-LOCK CHECK!
    const zPillar1 = this.sunAmbers.find((a) => a.id === 'amber-zenith')?.active ?? false;
    const zPillar2 = this.shadowLotuses.find((l) => l.id === 'lotus-zenith')?.active ?? false;
    const zPipe = this.pipes.find((p) => p.id === 'pipe-zenith');
    const zPillar3 = Boolean(zPipe && zPipe.snappedLevel === 3 && zPipe.resonanceHoldTimer > 0);
    const zVent = this.obsidianVents.find((v) => v.id === 'vent-zenith')?.active ?? false;

    this.summary.zenith.pillar1Sun = zPillar1;
    this.summary.zenith.pillar2Shadow = zPillar2;
    this.summary.zenith.pillar3Pipe = zPillar3;
    this.summary.zenith.ventLit = zVent;

    // All 3 pillars must harmonize SIMULTANEOUSLY (zero time-scrub brute-force exploit!)
    if (zPillar1 && zPillar2 && zPillar3 && !this.summary.zenith.ringsHarmonized) {
      this.summary.zenith.ringsHarmonized = true;
      this.callbacks.onZenithHarmonized?.();
    }

    // 12. Evaluate Witness-Style Camera-Projected NDC Perspective Alignments!
    const { score, id, mirrorDishGlow } = this.evaluatePerspectiveAlignments(camera, playerPos, isGazing);
    this.summary.activeAlignmentScore = score;
    this.summary.activeAlignmentId = id;

    return { thermalLift, thermalCenterPull, mirrorDishGlow };
  }

  /**
   * Computes continuous camera-projected NDC alignment score in [0, 1] for all Law D
   * puzzles + the Zenith Finale alignment!
   */
  private evaluatePerspectiveAlignments(
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    isGazing: boolean,
  ): { score: number; id: string | null; mirrorDishGlow: number } {
    const pt = this.scenery.perspectiveTargets;
    let bestScore = 0;
    let bestId: string | null = null;
    let mirrorDishGlow = 0;

    const scoreLookAlignment = (
      idealEye: THREE.Vector3,
      lookTarget: THREE.Vector3,
      posRadius: number,
      maxAngleDeg: number,
    ): number => {
      const posDist = playerPos.distanceTo(this.tmpVecA.set(idealEye.x, idealEye.y - 1.65, idealEye.z));
      if (posDist > posRadius) return 0;
      const posScore = 1 - THREE.MathUtils.smoothstep(posDist, posRadius * 0.3, posRadius);

      camera.getWorldDirection(this.tmpVecB);
      this.tmpVecC.subVectors(lookTarget, camera.position).normalize();
      const angleDeg = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(this.tmpVecB.dot(this.tmpVecC), -1, 1)));
      const angScore = 1 - THREE.MathUtils.smoothstep(angleDeg, maxAngleDeg * 0.25, maxAngleDeg);

      // Verify target projects cleanly near center of viewport in NDC
      this.tmpNdc.copy(lookTarget).project(camera);
      const ndcErr = Math.hypot(this.tmpNdc.x, this.tmpNdc.y);
      const ndcScore = this.tmpNdc.z < 1 ? 1 - THREE.MathUtils.smoothstep(ndcErr, 0.04, 0.28) : 0;

      const gazeBonus = isGazing ? 1.0 : 0.72;
      return posScore * angScore * ndcScore * gazeBonus;
    };

    // D1 Teach: Broken Arch Ring
    if (!this.summary.northSteps.teach) {
      const target = pt.d1IdealEye.clone().add(new THREE.Vector3(0, 1.4, -10));
      const s = scoreLookAlignment(pt.d1IdealEye, target, 3.6, 18);
      if (s > bestScore) {
        bestScore = s;
        bestId = 'd1-teach';
      }
    }

    // D2 Confirm: Mirror Water Dish Reflection (check real arch + reflected virtual arch center!)
    {
      const mirrorCenterLook = new THREE.Vector3(10.0, pt.d2MirrorY + 0.15, -48.2);
      const s = scoreLookAlignment(pt.d2IdealEye, mirrorCenterLook, 3.8, 22);
      mirrorDishGlow = this.summary.northSteps.confirm ? 1.0 : s;
      if (!this.summary.northSteps.confirm && s > bestScore) {
        bestScore = s;
        bestId = 'd2-mirror';
      }
    }

    // D3 Twist: North Overlook looking South straight through Zenith Sanctuary's 3 rings!
    if (!this.summary.northSteps.twist) {
      const s = scoreLookAlignment(pt.d3IdealEye, new THREE.Vector3(0, 16.4, 0), 4.2, 18);
      if (s > bestScore) {
        bestScore = s;
        bestId = 'd3-overlook';
      }
    }

    // ZENITH FINALE: 2nd-floor North Sighting Oculus looking North through Grand Arch to Polaris!
    if (this.summary.zenith.ringsHarmonized && !this.summary.zenith.awakened) {
      const s = scoreLookAlignment(pt.zenithFinalIdealEye, new THREE.Vector3(0, LANDMARKS.northOverlook.y + 7.1, -48.0), 4.2, 20);
      if (s > bestScore) {
        bestScore = s;
        bestId = 'zenith-finale';
      }
    }

    return { score: bestScore, id: bestId, mirrorDishGlow };
  }

  /** Hands (`E`): Grab/Release Mirror or Echo-Shield crank, OR Pick Up / Drop Basalt & Pumice! */
  public handleInteract(playerPos: THREE.Vector3, playerHoldPos: THREE.Vector3): boolean {
    // 1. If operating a mirror/echo-shield crank, release it cleanly
    if (this.activeMechanism) {
      this.activeMechanism = null;
      return true;
    }

    // 2. If carrying a stone, drop it cleanly with clearance sweep
    if (this.carriedProp) {
      const dropPos = this.computeSafeDropPos(playerPos, playerHoldPos);
      this.physics.setPropCarried(this.carriedProp.handle, false, dropPos);
      this.carriedProp = null;
      return true;
    }

    // 3. Otherwise, check nearest Mirror / Echo-Shield within 2.9m
    let bestMech: RotatableMechanism | null = null;
    let bestDist = 2.9;
    for (const m of this.mechanisms) {
      const d = playerPos.distanceTo(m.position);
      if (d < bestDist) {
        bestDist = d;
        bestMech = m;
      }
    }
    if (bestMech) {
      this.activeMechanism = bestMech;
      return true;
    }

    // 4. Check nearest carryable Basalt / Pumice within 2.8m
    let bestProp: CarryPropVisual | null = null;
    bestDist = 2.8;
    for (const pv of this.props) {
      const d = playerPos.distanceTo(pv.mesh.position);
      if (d < bestDist) {
        bestDist = d;
        bestProp = pv;
      }
    }
    if (bestProp) {
      this.carriedProp = bestProp;
      this.physics.setPropCarried(bestProp.handle, true);
      return true;
    }

    return false;
  }

  /** Rotate active Mirror / Echo-Shield 1-axis Yaw smoothly with subtle magnetic target detent! */
  public rotateActiveMechanism(inputX: number, fineAim: boolean, delta: number): void {
    const m = this.activeMechanism;
    if (!m || Math.abs(inputX) < 0.01) return;

    const baseRate = fineAim ? 0.42 : 1.05;
    let speed = baseRate;

    // Gentle magnetic damping within ±3° of valid target azimuth so aiming feels tactile, never twitchy!
    for (const ty of m.detentYaws) {
      const diff = Math.atan2(Math.sin(m.yaw - ty), Math.cos(m.yaw - ty));
      if (Math.abs(diff) < 0.055) {
        speed *= 0.42;
        break;
      }
    }
    m.yaw += inputX * speed * delta;
  }

  /**
   * Star-Chime / Resonate (`F`):
   * 1. Ignites aligned Star-Trail perspective circuit if alignment score >= 0.72!
   * 2. Strikes nearest Slotted Resonance Pipe (or triggers Echo-Shield amplified wave!)
   * 3. Recalls lost Basalt/Pumice if standing on an empty Home Cradle!
   * 4. Sends Call-and-Response pulse so nearby Target Crystals sing back their required note & rings!
   */
  public handleChime(playerPos: THREE.Vector3): void {
    // 1. Perspective Alignment Circuit Ignition!
    if (this.summary.activeAlignmentId && this.summary.activeAlignmentScore >= 0.72) {
      const aid = this.summary.activeAlignmentId;
      if (aid === 'd1-teach') {
        this.summary.northSteps.teach = true;
        this.callbacks.onAlignmentPulse?.(aid, true);
      } else if (aid === 'd2-mirror') {
        this.summary.northSteps.confirm = true;
        this.callbacks.onAlignmentPulse?.(aid, true);
      } else if (aid === 'd3-overlook') {
        this.summary.northSteps.twist = true;
        this.igniteBeacon('north');
        this.callbacks.onAlignmentPulse?.(aid, true);
      } else if (aid === 'zenith-finale') {
        this.summary.zenith.awakened = true;
        this.callbacks.onZenithAwakened?.();
      }
      this.spawnAcousticWave(playerPos.clone().add(new THREE.Vector3(0, 1.4, 0)), 3, 12, '#ffe885');
      return;
    }

    // 2. Strike nearest Resonance Pipe within 4.2m!
    let nearPipe: ResonancePipeEntity | null = null;
    let bestD = 4.2;
    for (const pipe of this.pipes) {
      const d = playerPos.distanceTo(pipe.position);
      if (d < bestD) {
        bestD = d;
        nearPipe = pipe;
      }
    }

    // Or trigger Echo-Shield amplified burst if standing near SW Confirm Echo Shield!
    const nearEcho = this.mechanisms.find((m) => m.kind === 'echo-shield' && playerPos.distanceTo(m.position) < 4.5);

    if (nearPipe) {
      this.ringPipe(nearPipe);
      return;
    }

    if (nearEcho) {
      const dir = new THREE.Vector3(Math.sin(nearEcho.yaw), 0, Math.cos(nearEcho.yaw));
      const bounceCenter = nearEcho.position.clone().addScaledVector(dir, 5.2);
      this.spawnAcousticWave(nearEcho.position.clone().add(new THREE.Vector3(0, 1.4, 0)), 2, 11.5, '#76f2ff');
      this.callbacks.onPipeRing?.('echo-sw-confirm', 0.5, 2, nearEcho.position);

      // Check if Echo Shield is aimed cleanly toward SW Confirm Crystal (-48.5, 9.4, 22.0)!
      const targetCrystal = this.resonantCrystals.find((c) => c.id === 'crystal-sw-confirm');
      if (targetCrystal && !targetCrystal.solved) {
        const toC = this.tmpVecA.subVectors(targetCrystal.position, nearEcho.position);
        toC.y = 0;
        toC.normalize();
        if (toC.dot(dir) > 0.88) {
          targetCrystal.solved = true;
          this.summary.swSteps.confirm = true;
          this.spawnAcousticWave(targetCrystal.position, 2, 9, '#ffe885');
          this.callbacks.onCrystalActivate?.(targetCrystal.id, 2);
        } else {
          this.spawnAcousticWave(bounceCenter, 2, 4, '#a6c4e0');
        }
      }
      return;
    }

    // 3. Recall lost stone at empty Home Cradle!
    for (const pv of this.props) {
      if (playerPos.distanceTo(pv.cradlePos) < 2.6 && pv.mesh.position.distanceTo(pv.cradlePos) > 2.5) {
        this.physics.respawnProp(pv.handle);
        this.callbacks.onPropRecall?.(pv.cradlePos);
        this.spawnAcousticWave(pv.cradlePos, 2, 4.5, '#ffe594');
        return;
      }
    }

    // 4. Open-Air Star-Bell Call Pulse (makes nearby Target Crystals sing back their target pitch!)
    this.spawnAcousticWave(playerPos.clone().add(new THREE.Vector3(0, 1.2, 0)), 2, 9.0, '#ffe89a');
    this.callbacks.onPipeRing?.('wanderer-bell', 0.5, 2, playerPos);

    for (const c of this.resonantCrystals) {
      if (!c.solved && playerPos.distanceTo(c.position) < 14.0) {
        c.shimmer = 1.0;
        this.spawnAcousticWave(c.position, c.targetPitch, 5.5, '#86f2ff');
        this.callbacks.onCrystalCallBack?.(c.targetPitch, c.position);
      }
    }
  }

  private ringPipe(pipe: ResonancePipeEntity): void {
    pipe.glowFactor = 1.0;
    const waveOrigin = pipe.position.clone().add(new THREE.Vector3(0, 1.5, 0));
    const displayLevel: PitchLevel = pipe.snappedLevel ?? (pipe.currentNormalizedPitch < 0.35 ? 1 : pipe.currentNormalizedPitch < 0.72 ? 2 : 3);
    const ringColor = pipe.snappedLevel ? '#7ef4ff' : '#96a8bf';

    // Spawn 1, 2, or 3 concentric rings visually matching pitch!
    for (let k = 0; k < displayLevel; k += 1) {
      this.spawnAcousticWave(waveOrigin, displayLevel, 8.5 + k * 2.2, ringColor);
    }
    this.callbacks.onPipeRing?.(pipe.id, pipe.currentNormalizedPitch, pipe.snappedLevel, pipe.position);

    // Zenith Pillar 3 activation when struck at High Pitch (A5)!
    if (pipe.id === 'pipe-zenith' && pipe.snappedLevel === 3) {
      pipe.resonanceHoldTimer = 12.0;
      this.callbacks.onCrystalActivate?.('pipe-zenith', 3);
    }

    // Test sympathetic resonance with nearby Resonant Crystals!
    for (const c of this.resonantCrystals) {
      if (c.solved) continue;
      if (c.position.distanceTo(pipe.position) > 12.5) continue;

      // Solid stone wall acoustic occlusion (B2 Confirm!)
      if (c.blockedDirectFrom && c.blockedDirectFrom.distanceTo(pipe.position) < 2.0) {
        continue; // Blocked directly by marble wall — must route around via Echo Shield!
      }

      if (pipe.snappedLevel === c.targetPitch) {
        c.solved = true;
        this.spawnAcousticWave(c.position, c.targetPitch, 9.5, '#ffe885');
        this.callbacks.onCrystalActivate?.(c.id, c.targetPitch);
        if (c.id === 'crystal-sw-teach') this.summary.swSteps.teach = true;
        if (c.id === 'crystal-sw-twist') {
          this.summary.swSteps.twist = true;
          this.igniteBeacon('southwest');
        }
      } else {
        // Clear mismatch feedback shimmer
        c.shimmer = 0.45;
      }
    }
  }

  private igniteBeacon(region: 'east' | 'southwest' | 'northwest' | 'north'): void {
    if (this.summary.beacons[region]) return;
    this.summary.beacons[region] = true;
    const flame = this.scenery.beaconFlames.get(region);
    if (flame) {
      flame.userData.lit = true;
      (flame.material as THREE.MeshBasicMaterial).color.set('#ffe070');
      this.spawnAcousticWave(flame.position, 3, 18, '#ffe278');
    }
    this.callbacks.onBeaconLit?.(region);
  }

  private spawnAcousticWave(origin: THREE.Vector3, pitchLevel: PitchLevel, maxRadius: number, hex: string): void {
    const geo = new THREE.RingGeometry(0.84, 1.0, 36);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: hex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.waveRings.push({
      mesh,
      origin: origin.clone(),
      age: 0,
      maxAge: pitchLevel === 1 ? 1.5 : pitchLevel === 2 ? 1.15 : 0.88,
      maxRadius,
      pitchLevel,
      color: new THREE.Color(hex),
    });
  }

  private computeSafeDropPos(playerPos: THREE.Vector3, holdPos: THREE.Vector3): THREE.Vector3 {
    const half = this.carriedProp?.handle.halfSize ?? 0.45;
    const fx = holdPos.x - playerPos.x;
    const fz = holdPos.z - playerPos.z;
    const len = Math.max(0.001, Math.hypot(fx, fz));
    const dx = fx / len;
    const dz = fz / len;

    // Horizontal wall clearance check
    const wallHit = this.physics.raycastWorld(
      new THREE.Vector3(playerPos.x, playerPos.y + 1.0, playerPos.z),
      new THREE.Vector3(dx, 0, dz),
      1.6,
    );
    const dist = wallHit !== null ? Math.max(0.55, wallHit - half - 0.12) : 1.18;
    const tx = playerPos.x + dx * dist;
    const tz = playerPos.z + dz * dist;

    // Ground probe directly underneath drop point
    const downHit = this.physics.raycastWorld(new THREE.Vector3(tx, playerPos.y + 1.6, tz), new THREE.Vector3(0, -1, 0), 8.0);
    const groundY = downHit !== null ? playerPos.y + 1.6 - downHit : sampleTerrainHeight(tx, tz);
    return new THREE.Vector3(tx, groundY + half + 0.04, tz);
  }

  /** Computes clean icon-only diegetic interaction prompt for the closest interactive object */
  public getNearestPrompt(playerPos: THREE.Vector3, isGazing: boolean): InteractionPrompt | null {
    if (this.activeMechanism) {
      return {
        key: 'E',
        label: 'A / D 旋转 · E 松手',
        worldPos: this.activeMechanism.position.clone().add(new THREE.Vector3(0, 2.3, 0)),
      };
    }
    if (this.carriedProp) {
      return {
        key: 'E',
        label: '放下石块',
        worldPos: this.carriedProp.mesh.position.clone().add(new THREE.Vector3(0, 0.9, 0)),
      };
    }

    if (this.summary.activeAlignmentId && this.summary.activeAlignmentScore >= 0.72) {
      return {
        key: 'F',
        label: '星轨合鸣',
        worldPos: playerPos.clone().add(new THREE.Vector3(0, 2.2, 0)),
      };
    }

    if (this.summary.activeAlignmentId && this.summary.activeAlignmentScore > 0.25 && !isGazing) {
      return {
        key: 'Q',
        label: '右键 / Q 星瞳凝视',
        worldPos: playerPos.clone().add(new THREE.Vector3(0, 2.2, 0)),
      };
    }

    // Opening Sundial Overlook gentle icon affordance
    if (playerPos.distanceTo(LANDMARKS.openingSundial) < 4.5) {
      return {
        key: 'T',
        label: '长按 T 拨动天时',
        worldPos: LANDMARKS.openingSundial.clone().add(new THREE.Vector3(0, 2.4, 0)),
      };
    }

    for (const m of this.mechanisms) {
      if (playerPos.distanceTo(m.position) < 2.9) {
        return {
          key: 'E',
          label: m.kind === 'mirror' ? '转动折光镜' : '转动回音盾',
          worldPos: m.position.clone().add(new THREE.Vector3(0, 2.2, 0)),
        };
      }
    }
    for (const p of this.pipes) {
      if (playerPos.distanceTo(p.position) < 3.6) {
        return {
          key: 'F',
          label: '敲击共鸣',
          worldPos: p.position.clone().add(new THREE.Vector3(0, 2.3, 0)),
        };
      }
    }
    for (const pv of this.props) {
      if (playerPos.distanceTo(pv.mesh.position) < 2.7) {
        return {
          key: 'E',
          label: pv.handle.kind === 'basalt' ? '搬起玄武岩' : '搬起星浮石',
          worldPos: pv.mesh.position.clone().add(new THREE.Vector3(0, 1.15, 0)),
        };
      }
      if (playerPos.distanceTo(pv.cradlePos) < 2.4 && pv.mesh.position.distanceTo(pv.cradlePos) > 2.5) {
        return {
          key: 'F',
          label: '召回石块',
          worldPos: pv.cradlePos.clone().add(new THREE.Vector3(0, 1.0, 0)),
        };
      }
    }
    return null;
  }
}
