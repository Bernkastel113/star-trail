import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { InputController } from '../core/InputController';
import { Loop } from '../core/Loop';
import { createRenderer, resizeRenderer } from '../core/Renderer';
import { loadGameTextures } from '../assets/TextureLibrary';
import { buildIslandScenery, type IslandSceneryResult } from '../assets/IslandSceneryBuilder';
import { createWorldShaderUniforms, type WorldShaderUniforms } from '../shaders/GenshinShaders';
import { CelestialClock } from '../world/CelestialClock';
import { buildQuantizedTerrain, LANDMARKS, sampleSurfaceMaterial, sampleTerrainHeight } from '../world/IslandHeightmap';
import { PlayerCharacter, type HeroAnimState } from '../entities/PlayerCharacter';
import { PhysicsWorld } from '../systems/PhysicsWorld';
import { ThirdPersonCameraRig, type CameraMode } from '../systems/CameraRig';
import { MirrorPoolReflector } from '../systems/MirrorPoolReflector';
import { AcousticAudioEngine } from '../systems/AudioEngine';
import { GameHud } from '../systems/Hud';
import { PuzzleWorld } from '../puzzles/PuzzleWorld';
import { createSeededRandom } from '../utils/random';

/**
 * Master Orchestrator for 《星轨 · Star Trail》 (Astral Spire Isle).
 * Owns deterministic update order:
 * Input -> Celestial/Tide -> Physics -> Character/Glider/Thermal -> Puzzles/Optics/Acoustics ->
 * Camera/Shadows/PlanarReflection -> Audio -> HUD -> HDR Post-Processed Render.
 */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.15, 420);
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private readonly shared: WorldShaderUniforms = createWorldShaderUniforms();
  private readonly clock = new CelestialClock(0.43); // Crisp sunlit 10:20 AM at low tide!
  private readonly physics = new PhysicsWorld();
  private readonly cameraRig: ThirdPersonCameraRig;
  private readonly audio = new AcousticAudioEngine();
  private readonly input: InputController;
  private readonly hud: GameHud;
  private readonly loop: Loop;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly fog = new THREE.FogExp2('#cdecf9', 0.0038);

  private player!: PlayerCharacter;
  private scenery!: IslandSceneryResult;
  private puzzles!: PuzzleWorld;
  private mirrorReflector!: MirrorPoolReflector;
  private rng = createSeededRandom(2026);

  // Game Mode & Movement Physics State
  private mode: 'title' | 'play' | 'pause' | 'ending' = 'title';
  private ready = false;
  private frame = 0;
  private elapsed = 0;
  private parityMaxErrMm = 0;

  private playerPos = LANDMARKS.southSpawn.clone();
  private lastSafeGroundPos = LANDMARKS.southSpawn.clone();
  private velocityXZ = new THREE.Vector3();
  private verticalVel = 0;
  private grounded = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private airTime = 0;
  private isGliding = false;
  private footstepTimer = 0;
  private prevFacingYaw = Math.PI;
  private trailCursor = 0;
  private trailSampleTimer = 0;
  private testGazeOverride = false;
  private zenithEnergizedSmooth = 0;
  private titleOrbitAngle = 0;

  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpMove = new THREE.Vector3();
  private readonly tmpHold = new THREE.Vector3();
  private readonly tmpLightSpacePos = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);
    this.scene.fog = this.fog;

    // Lightweight Half-Res Selective Bloom (samples: 0 avoids 64-bit MSAA GPU stall!)
    const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
      type: THREE.HalfFloatType,
      samples: 0,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, window.innerWidth >> 1), Math.max(1, window.innerHeight >> 1)),
      0.34, // strength
      0.36, // radius
      1.15, // HDR threshold — only glowing crystals, sun core, beams & star-trails bloom!
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Lighting: Player-focused 54m Texel-Snapped 1024px Directional Sun (4x faster shadow pass, crisp ~5cm texels!)
    this.sunLight = new THREE.DirectionalLight('#fff5e0', 1.65);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 140;
    const halfFrustum = 27; // 54m x 54m tight Genshin shadow box (~5.2cm/texel!)
    this.sunLight.shadow.camera.left = -halfFrustum;
    this.sunLight.shadow.camera.right = halfFrustum;
    this.sunLight.shadow.camera.top = halfFrustum;
    this.sunLight.shadow.camera.bottom = -halfFrustum;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.028;
    this.scene.add(this.sunLight, this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight('#a4dcff', '#6f9174', 0.72);
    this.scene.add(this.hemiLight);

    this.fillLight = new THREE.DirectionalLight('#9ec7ff', 0.32);
    this.fillLight.position.set(-40, 22, -30);
    this.scene.add(this.fillLight);

    this.cameraRig = new ThirdPersonCameraRig(this.camera);

    this.input = new InputController(
      canvas,
      document.getElementById('touch-stick'),
      document.getElementById('touch-knob'),
    );
    this.input.onFirstGesture = () => this.audio.unlock();
    this.bindTouchButtons();

    this.hud = new GameHud({
      onStartPlay: () => this.startPlay(),
      onResume: () => this.togglePause(),
      onRestart: () => this.restartJourney(),
      onToggleMute: () => {
        this.audio.unlock();
        const next = !this.audio.isMuted();
        this.audio.setMuted(next);
        this.hud.setMutedVisual(next);
      },
      onVolumeChange: (master, music) => {
        this.audio.setMasterVolume(master);
        this.audio.setMusicVolume(music);
      },
    });

    this.loop = new Loop(
      (dt, _el) => this.update(dt),
      () => this.render(),
    );
  }

  public async init(): Promise<void> {
    const textures = await loadGameTextures(this.renderer);

    // Build terrain ONCE & initialize Rapier3D physics with exact shared 128x128 trimesh!
    const terrainData = buildQuantizedTerrain();
    await this.physics.init(terrainData.vertices, terrainData.indices, this.playerPos);

    // Build complete stylized Genshin world, ruins, modular sea cave, Zenith cupola & foliage!
    this.scenery = buildIslandScenery(this.scene, this.shared, textures, this.physics, this.rng, terrainData);

    // Startup Physics-vs-Visual Parity Self-Check across test grid
    let maxErr = 0;
    const probePoints: [number, number][] = [
      [0, 56],
      [0, 0],
      [32, 24],
      [-28, 34],
      [-38, -26],
      [0, -52],
    ];
    for (const [px, pz] of probePoints) {
      const expected = sampleTerrainHeight(px, pz);
      const hit = this.physics.raycastWorld(new THREE.Vector3(px, 40, pz), new THREE.Vector3(0, -1, 0), 80);
      if (hit !== null) {
        const physY = 40 - hit;
        maxErr = Math.max(maxErr, Math.abs(physY - expected) * 1000);
      }
    }
    this.parityMaxErrMm = Math.round(maxErr * 10) / 10;

    // Build North Gallery's conditional 512px Planar Reflection Mirror Water Dish
    this.mirrorReflector = new MirrorPoolReflector(this.scenery.mirrorDishCenter, this.scenery.mirrorDishRadius);
    this.scene.add(this.mirrorReflector.mesh);

    // Build Genshin-caliber Heroine Protagonist
    this.player = new PlayerCharacter(this.shared, textures);
    this.player.root.position.copy(this.playerPos);
    this.scene.add(this.player.root);

    // Build Systemic Physical-Laws Puzzle World + Wire Bespoke Audio Callbacks!
    this.puzzles = new PuzzleWorld(this.scene, this.shared, this.physics, this.scenery, {
      onCrystalActivate: (id) => {
        this.audio.playHarmonicFlourish('crystal');
        this.cameraRig.addTrauma(0.16);
        if (id === 'amber-east-teach') this.hud.showBanner('曦光启桥');
        if (id === 'plate-nw-underwater') this.hud.showBanner('沉石定潮');
      },
      onLotusToggle: (_id, blooming, hostile) => {
        if (hostile) {
          this.audio.playHarmonicFlourish('recoil');
        } else if (blooming) {
          this.audio.playHarmonicFlourish('lotus');
        }
      },
      onPipeRing: (id, normPitch, snapped) => {
        this.audio.playPipeOrBell(normPitch, snapped, id === 'wanderer-bell');
        if (snapped) this.cameraRig.addTrauma(0.12);
      },
      onCrystalCallBack: (pitch) => {
        this.audio.playCrystalCallBack(pitch);
      },
      onVentToggle: (_id, active) => {
        if (active) {
          this.audio.playJumpOrGlide(true);
          this.cameraRig.addTrauma(0.18);
        }
      },
      onAlignmentPulse: (id, solved) => {
        if (solved) {
          this.audio.playHarmonicFlourish('crystal');
          this.cameraRig.addTrauma(0.22);
          if (id === 'd1-teach') this.hud.showBanner('残拱成环');
          if (id === 'd2-mirror') this.hud.showBanner('水镜映星');
        }
      },
      onBeaconLit: (region) => {
        this.audio.playHarmonicFlourish('beacon');
        this.cameraRig.addTrauma(0.32);
        const names: Record<typeof region, string> = {
          east: '东境曦光塔 · 既明（竖琴声部苏醒）',
          southwest: '西南鸣风塔 · 既明（风笛声部苏醒）',
          northwest: '西北碧汐塔 · 既明（大提琴声部苏醒）',
          north: '北境断穹塔 · 既明（天穹合唱苏醒）',
        };
        this.hud.showBanner(names[region], 4.2);
      },
      onZenithHarmonized: () => {
        this.audio.playHarmonicFlourish('zenith');
        this.cameraRig.addTrauma(0.45);
        this.hud.showBanner('天顶三环合鸣 · 星穹垂光', 4.6);
      },
      onZenithAwakened: () => {
        this.audio.playHarmonicFlourish('awakened');
        this.cameraRig.addTrauma(0.55);
        this.cameraRig.punchFov(7);
        this.mode = 'ending';
        this.input.exitPointerLock();
        this.hud.setMode('ending');
      },
      onPropSplash: (_pos, heavy) => {
        this.audio.playSplash(heavy);
      },
      onPropRecall: () => {
        this.audio.playHarmonicFlourish('lotus');
      },
    });

    // Snap camera to face North (-Z) from South Pier straight toward Zenith Sanctuary!
    this.cameraRig.snapTo(this.playerPos, 0, 0.24);
    this.hud.setMode('title');
    this.installTestHooks();
    this.handleResize(true);
    this.ready = true;
    this.publishDiagnostics();
    this.loop.start();
  }

  public startPlay(): void {
    this.audio.unlock();
    this.mode = 'play';
    this.hud.setMode('play');
    this.cameraRig.snapTo(this.playerPos, 0, 0.22);
    this.hud.showBanner('璃光星屿 · Astral Spire Isle', 3.4);
  }

  private togglePause(): void {
    if (this.mode === 'play') {
      this.mode = 'pause';
      this.input.exitPointerLock();
      this.hud.setMode('pause');
    } else if (this.mode === 'pause') {
      this.mode = 'play';
      this.hud.setMode('play');
    }
  }

  private restartJourney(): void {
    window.location.reload();
  }

  private bindTouchButtons(): void {
    const bind = (id: string, action: 'jump' | 'interact' | 'chime' | 'gaze' | 'time') => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.input.triggerTouchAction(action, true);
      });
      const up = (e: Event) => {
        e.preventDefault();
        this.input.triggerTouchAction(action, false);
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
    };
    bind('t-jump', 'jump');
    bind('t-interact', 'interact');
    bind('t-chime', 'chime');
    bind('t-gaze', 'gaze');
    bind('t-time', 'time');
  }

  private handleResize(force = false): void {
    const info = resizeRenderer(this.renderer, this.camera, 1.25);
    if (info.resized || force) {
      this.composer.setPixelRatio(info.dpr);
      this.composer.setSize(info.width, info.height);
      this.bloomPass.setSize(Math.max(1, info.width >> 1), Math.max(1, info.height >> 1));
    }
  }

  private update(delta: number): void {
    if (!this.ready) return;
    this.frame += 1;
    this.elapsed += delta;
    this.handleResize();

    const inp = this.input.sample(delta);
    if (inp.pausePressed && (this.mode === 'play' || this.mode === 'pause')) {
      this.togglePause();
    }

    const playing = this.mode === 'play' || this.mode === 'ending';
    this.input.enabled = playing;

    // 1. Celestial Time & Tide Update
    const canScrub =
      playing &&
      inp.timeScrubHeld &&
      this.grounded &&
      !this.puzzles.activeMechanism &&
      !this.puzzles.carriedProp &&
      Math.hypot(inp.moveX, inp.moveZ) < 0.15;

    this.clock.update(this.mode === 'pause' ? 0 : delta, canScrub);
    const cel = this.clock.state;

    // Sync world shader uniforms
    this.shared.uTime.value = this.elapsed;
    this.shared.uSunDir.value.copy(cel.sunDirection);
    this.shared.uMoonDir.value.copy(cel.moonDirection);
    this.shared.uSunColor.value.copy(cel.sunColor);
    this.shared.uSunStrength.value = cel.sunStrength;
    this.shared.uStarVisibility.value = cel.starVisibility;
    this.shared.uSkyZenith.value.copy(cel.zenithColor);
    this.shared.uSkyHorizon.value.copy(cel.horizonColor);
    this.shared.uFogColor.value.copy(cel.fogColor);
    this.shared.uTideHeight.value = cel.tideHeight;
    this.shared.uPlayerPos.value.copy(this.playerPos);

    // Smooth Zenith Awakening celestial aura
    const targetAwake = this.puzzles.summary.zenith.awakened
      ? 1.0
      : this.puzzles.summary.zenith.ringsHarmonized
        ? 0.65
        : 0.0;
    this.zenithEnergizedSmooth = THREE.MathUtils.lerp(
      this.zenithEnergizedSmooth,
      targetAwake,
      1 - Math.exp(-delta * 2.2),
    );
    this.shared.uZenithAwakened.value = this.zenithEnergizedSmooth;

    // Update Lights & Atmospheric Fog
    this.fog.color.copy(cel.fogColor);
    this.sunLight.color.copy(cel.sunColor);
    this.sunLight.intensity = 0.28 + cel.sunStrength * 1.48;
    this.hemiLight.color.copy(cel.skyColor);
    this.hemiLight.groundColor.copy(cel.groundColor);
    this.hemiLight.intensity = 0.42 + cel.sunStrength * 0.36;

    // 2. Fixed-Timestep Rapier3D Physics Step (with Zenith isolated rock-pool water height!)
    if (this.mode !== 'pause') {
      this.physics.step(
        delta,
        (x, z) => this.puzzles.getLocalWaterY(x, z, cel.tideHeight),
        () => this.audio.playHarmonicFlourish('lotus'),
      );
    }

    // 3. Determine Camera Mode & Apply Look Input
    const isGazing = (inp.gazeHeld || this.testGazeOverride) && playing && !this.puzzles.activeMechanism;
    let camMode: CameraMode = 'explore';
    if (this.mode === 'ending') camMode = 'ending';
    else if (canScrub) camMode = 'time-scrub';
    else if (this.puzzles.activeMechanism) camMode = 'aim-mechanism';
    else if (isGazing) camMode = 'gaze';

    if (playing) {
      this.cameraRig.applyLookInput(inp.lookDeltaX, inp.lookDeltaY, camMode);
    }

    // 4. Player Movement, Gliding, Thermal Updrafts & Puzzle Interactions
    let animState: HeroAnimState = 'idle';
    let turnRate = 0;

    // Evaluate puzzles first to obtain current thermal updrafts & mirror dish glow
    this.player.getHoldAnchorWorld(this.tmpHold);
    const puzzleFrame = this.puzzles.update(
      this.mode === 'pause' ? 0 : delta,
      this.elapsed,
      this.playerPos,
      this.tmpHold,
      cel,
      this.camera,
      isGazing,
    );

    if (playing) {
      if (inp.interactPressed) {
        this.puzzles.handleInteract(this.playerPos, this.tmpHold);
      }
      if (inp.chimePressed) {
        this.player.triggerChime();
        this.puzzles.handleChime(this.playerPos);
      }

      if (this.puzzles.activeMechanism) {
        // Rotating 1-axis Bronze Mirror or Marble Echo Shield (camera remains 100% free to orbit!)
        this.puzzles.rotateActiveMechanism(inp.moveX, inp.sprint, delta);
        this.velocityXZ.set(0, 0, 0);
        // Face the mechanism pedestal gracefully
        const toMech = Math.atan2(
          this.puzzles.activeMechanism.position.x - this.playerPos.x,
          this.puzzles.activeMechanism.position.z - this.playerPos.z,
        );
        this.player.facingYaw = toMech;
        animState = 'crank';
      } else if (canScrub) {
        this.velocityXZ.set(0, 0, 0);
        animState = 'meditate';
      } else {
        // Standard Third-Person Movement + Coyote Time + Star-Sail Glider + Thermal Lift!
        this.cameraRig.getForwardXZ(this.tmpForward);
        this.cameraRig.getRightXZ(this.tmpRight);
        this.tmpMove
          .set(0, 0, 0)
          .addScaledVector(this.tmpForward, -inp.moveZ)
          .addScaledVector(this.tmpRight, inp.moveX);

        const moveMag = Math.min(1, this.tmpMove.length());
        if (moveMag > 0.01) this.tmpMove.divideScalar(moveMag);

        const baseSpeed = this.puzzles.carriedProp ? 4.4 : inp.sprint ? 8.2 : 5.7;
        const maxSpeed = this.isGliding ? 7.6 : baseSpeed;
        const accel = this.grounded ? 18 : this.isGliding ? 6.5 : 8.5;

        const targetVx = this.tmpMove.x * maxSpeed * moveMag;
        const targetVz = this.tmpMove.z * maxSpeed * moveMag;
        this.velocityXZ.x = THREE.MathUtils.lerp(this.velocityXZ.x, targetVx, 1 - Math.exp(-delta * accel));
        this.velocityXZ.z = THREE.MathUtils.lerp(this.velocityXZ.z, targetVz, 1 - Math.exp(-delta * accel));

        // Subtle radial centering assist inside active Obsidian Thermal Updrafts!
        if (puzzleFrame.thermalLift > 0.5 && !this.grounded) {
          this.velocityXZ.x += puzzleFrame.thermalCenterPull.x * delta * 4.5;
          this.velocityXZ.z += puzzleFrame.thermalCenterPull.z * delta * 4.5;
        }

        // Coyote time & jump input buffer (0.12s each!)
        if (this.grounded) {
          this.coyoteTimer = 0.12;
          this.airTime = 0;
          this.isGliding = false;
        } else {
          this.coyoteTimer = Math.max(0, this.coyoteTimer - delta);
          this.airTime += delta;
        }
        if (inp.jumpPressed) this.jumpBufferTimer = 0.12;
        else this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - delta);

        // Execute Jump
        let didJump = false;
        if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0 && !this.puzzles.carriedProp) {
          this.verticalVel = 7.4;
          this.grounded = false;
          this.coyoteTimer = 0;
          this.jumpBufferTimer = 0;
          didJump = true;
          this.player.triggerJumpStretch();
          this.audio.playJumpOrGlide(false);
        }

        // Star-Sail Glider activation (second Space tap in midair OR holding Space once descending/in thermal!)
        if (!this.grounded && !this.puzzles.carriedProp) {
          if ((inp.jumpPressed && !didJump && this.airTime > 0.12) || (inp.jumpHeld && (this.airTime > 0.28 && this.verticalVel < 1.6 || puzzleFrame.thermalLift > 1.0))) {
            if (!this.isGliding) {
              this.isGliding = true;
              this.cameraRig.punchFov(5);
              this.audio.playJumpOrGlide(true);
            }
          } else if (inp.jumpPressed && this.isGliding) {
            this.isGliding = false;
          }
        }

        // Vertical Acceleration: Thermal Updraft vs Glider Slow Descent vs Standard Gravity
        if (puzzleFrame.thermalLift > 0.5 && (this.isGliding || !this.grounded || inp.jumpHeld)) {
          if (!this.isGliding && !this.puzzles.carriedProp) {
            this.isGliding = true;
            this.grounded = false;
          }
          const targetLift = Math.min(6.8, puzzleFrame.thermalLift);
          this.verticalVel = THREE.MathUtils.lerp(this.verticalVel, targetLift, 1 - Math.exp(-delta * 6.5));
        } else if (this.isGliding) {
          this.verticalVel = Math.max(-2.1, this.verticalVel - 6.5 * delta);
        } else if (!this.grounded) {
          this.verticalVel = Math.max(-22, this.verticalVel - 18.5 * delta);
        } else {
          this.verticalVel = -1.2; // gentle ground contact pressure
        }

        // Apply Rapier Character Controller movement (toggle snapToGround OFF when jumping/gliding/in thermal!)
        const allowSnap = this.grounded && !didJump && !this.isGliding && puzzleFrame.thermalLift < 0.5;
        const desiredDelta = new THREE.Vector3(
          this.velocityXZ.x * delta,
          this.verticalVel * delta,
          this.velocityXZ.z * delta,
        );

        const prevGrounded = this.grounded;
        const moveRes = this.physics.movePlayer(desiredDelta, allowSnap);

        // Rideable floating Pumice delta transfer!
        if (moveRes.groundedOnProp) {
          const dp = moveRes.groundedOnProp.deltaPos;
          if (dp.lengthSq() > 1e-8) {
            const rideRes = this.physics.movePlayer(dp, false);
            this.playerPos.copy(rideRes.position);
          } else {
            this.playerPos.copy(moveRes.position);
          }
        } else {
          this.playerPos.copy(moveRes.position);
        }

        this.grounded = moveRes.grounded;
        if (this.grounded && !prevGrounded) {
          this.player.triggerLandingSquash();
          const surf = sampleSurfaceMaterial(this.playerPos.x, this.playerPos.z, cel.tideHeight);
          this.audio.playFootstep(surf, true);
        }

        // Record safe rescue point ONLY on static WORLD ground well above deep water (never on Pumice!)
        const waterDepth = cel.tideHeight - this.playerPos.y;
        if (moveRes.groundedOnWorld && waterDepth < 0.25 && Math.hypot(this.playerPos.x, this.playerPos.z) < 65) {
          this.lastSafeGroundPos.copy(this.playerPos);
        }

        // Gentle Starlight Rescue from outer deep ocean (zero death penalty, < 1s recovery!)
        if (waterDepth > 2.35 || this.playerPos.y < -3.2 || Math.hypot(this.playerPos.x, this.playerPos.z) > 72) {
          this.playerPos.copy(this.lastSafeGroundPos);
          this.physics.teleportPlayer(this.playerPos);
          this.velocityXZ.set(0, 0, 0);
          this.verticalVel = 0;
          this.isGliding = false;
          this.audio.playSplash(false);
          this.hud.showBanner('星光轻托归岸', 1.8);
        }

        // Smooth facing rotation toward movement direction (local +Z is character forward!)
        const speedXZ = Math.hypot(this.velocityXZ.x, this.velocityXZ.z);
        if (speedXZ > 0.35 && !isGazing) {
          const desiredYaw = Math.atan2(this.velocityXZ.x, this.velocityXZ.z);
          const diff = Math.atan2(Math.sin(desiredYaw - this.player.facingYaw), Math.cos(desiredYaw - this.player.facingYaw));
          this.player.facingYaw += diff * (1 - Math.exp(-delta * 13));
        } else if (isGazing) {
          this.player.facingYaw = this.cameraRig.yaw + Math.PI;
        }
        turnRate = (this.player.facingYaw - this.prevFacingYaw) / Math.max(0.001, delta);
        this.prevFacingYaw = this.player.facingYaw;

        // Animation state & surface-aware procedural footsteps
        if (this.puzzles.carriedProp) animState = 'carry';
        else if (this.isGliding) animState = 'glide';
        else if (!this.grounded) animState = 'jump';
        else if (speedXZ > 0.45) animState = 'run';
        else animState = 'idle';

        if (this.grounded && speedXZ > 0.65) {
          this.footstepTimer -= delta * (speedXZ / 5.5);
          if (this.footstepTimer <= 0) {
            this.footstepTimer = 0.36;
            const surf = sampleSurfaceMaterial(this.playerPos.x, this.playerPos.z, cel.tideHeight);
            this.audio.playFootstep(surf, inp.sprint);
          }
        }
      }
    }

    // 5. Update Hero Visual Rig & 8-Point Grass Trampling Trail Buffer
    this.player.root.position.copy(this.playerPos);
    const speedXZ = Math.hypot(this.velocityXZ.x, this.velocityXZ.z);
    this.player.update(this.mode === 'pause' ? 0 : delta, this.elapsed, animState, speedXZ, turnRate, this.verticalVel);

    this.trailSampleTimer += delta;
    if (this.trailSampleTimer > 0.085) {
      this.trailSampleTimer = 0;
      const slot = this.shared.uPlayerTrail.value[this.trailCursor];
      slot.set(this.playerPos.x, this.playerPos.y, this.playerPos.z, 1.0);
      this.trailCursor = (this.trailCursor + 1) % 8;
    }
    for (const tr of this.shared.uPlayerTrail.value) {
      tr.w = Math.max(0, tr.w - delta * 0.42);
    }

    // 6. Update Camera (Title Scenic Vista vs Playable Third-Person Rig)
    if (this.mode === 'title') {
      this.titleOrbitAngle += delta * 0.055;
      const camX = Math.sin(this.titleOrbitAngle) * 26;
      const camZ = 58 + Math.cos(this.titleOrbitAngle) * 8;
      this.camera.position.set(camX, 20.5, camZ);
      this.camera.lookAt(0, 10.5, -4);
      this.player.setVisible(true);
    } else {
      const camRes = this.cameraRig.updateTransform(delta, this.playerPos, camMode, this.physics, this.isGliding);
      this.player.setVisible(!camRes.hidePlayerMesh);
    }

    // 7. Player-Focused, Texel-Snapped 2048px Directional Shadow Frustum (zero shadow-edge crawl!)
    this.updateTexelSnappedSunShadow(cel.sunDirection);

    // 8. Animate Island Ambient Rings, Motes & Beacons
    this.scenery.updateAmbient(
      this.mode === 'pause' ? 0 : delta,
      this.elapsed,
      this.puzzles.summary.zenith.ringsHarmonized ? 1 : 0,
      this.puzzles.summary.zenith.awakened,
    );

    // 9. Update Bespoke Audio Engine Environmental Mix & Adaptive Stems
    const distSanctuary = Math.hypot(this.playerPos.x, this.playerPos.z);
    const inSanctuaryFactor = 1 - THREE.MathUtils.smoothstep(distSanctuary, 9, 22);
    const shoreProx = 1 - THREE.MathUtils.smoothstep(Math.abs(this.playerPos.y - cel.tideHeight), 1.5, 14);
    const windStr = THREE.MathUtils.clamp(
      (this.playerPos.y / 24) * 0.5 + (this.isGliding ? 0.55 : 0) + (speedXZ / 12) * 0.25,
      0,
      1,
    );
    const bProx = (v: THREE.Vector3) => 1 - THREE.MathUtils.smoothstep(this.playerPos.distanceTo(v), 12, 36);

    this.audio.updateEnvironment(
      {
        inSanctuaryFactor,
        shoreProximity: shoreProx,
        windStrength: windStr,
        thermalStrength: THREE.MathUtils.clamp(puzzleFrame.thermalLift / 6.5, 0, 1),
        starVisibility: cel.starVisibility,
        scrubbingTime: canScrub,
        stems: {
          eastHarp: this.puzzles.summary.beacons.east,
          swFlute: this.puzzles.summary.beacons.southwest,
          nwCello: this.puzzles.summary.beacons.northwest,
          northChoir: this.puzzles.summary.beacons.north || this.puzzles.summary.zenith.ringsHarmonized,
          zenithClimax: this.puzzles.summary.zenith.awakened,
        },
        biomeProximity: {
          east: bProx(LANDMARKS.eastConfirm),
          sw: bProx(LANDMARKS.swConfirm),
          nw: bProx(LANDMARKS.nwTeach),
          north: bProx(LANDMARKS.northMirrorDish),
        },
      },
      delta,
    );

    // 10. Update North Gallery Conditional 512px Mirror Water Dish Planar Reflection!
    // Hide the solid dais beneath the mirror plane during the mirrored camera pass so it never occludes the reflection!
    this.mirrorReflector.updateReflection(
      this.renderer,
      this.scene,
      this.camera,
      this.playerPos,
      this.elapsed,
      puzzleFrame.mirrorDishGlow,
      [this.scenery.seaMesh, this.scenery.starMotes, this.scenery.mirrorDishDais],
    );

    // 11. Update Minimalist Diegetic HUD
    const prompt = playing ? this.puzzles.getNearestPrompt(this.playerPos, isGazing) : null;
    this.hud.update(delta, cel, this.puzzles.summary, prompt, isGazing, canScrub);

    this.publishDiagnostics();
  }

  /**
   * Aligns the 70m directional shadow frustum to texel boundaries in light space so Genshin
   * shadows stay razor-sharp (~3.4cm/texel) and NEVER shimmer while walking!
   */
  private updateTexelSnappedSunShadow(sunDir: THREE.Vector3): void {
    const cam = this.sunLight.shadow.camera;
    const worldSize = cam.right - cam.left; // 54m
    const texelSize = worldSize / 1024;

    const focusX = this.mode === 'title' ? 0 : this.playerPos.x;
    const focusY = this.mode === 'title' ? 4 : this.playerPos.y;
    const focusZ = this.mode === 'title' ? 0 : this.playerPos.z;

    this.sunLight.target.position.set(focusX, focusY, focusZ);
    this.sunLight.position.set(
      focusX + sunDir.x * 75,
      focusY + Math.max(0.18, sunDir.y) * 75,
      focusZ + sunDir.z * 75,
    );
    this.sunLight.target.updateMatrixWorld();
    this.sunLight.updateMatrixWorld();

    // Snap target in light space to nearest shadow texel
    const invLight = this.sunLight.shadow.camera.matrixWorldInverse;
    this.tmpLightSpacePos.set(focusX, focusY, focusZ).applyMatrix4(invLight);
    this.tmpLightSpacePos.x = Math.floor(this.tmpLightSpacePos.x / texelSize) * texelSize;
    this.tmpLightSpacePos.y = Math.floor(this.tmpLightSpacePos.y / texelSize) * texelSize;
    this.tmpLightSpacePos.applyMatrix4(this.sunLight.shadow.camera.matrixWorld);

    this.sunLight.target.position.copy(this.tmpLightSpacePos);
    this.sunLight.position.set(
      this.tmpLightSpacePos.x + sunDir.x * 75,
      this.tmpLightSpacePos.y + Math.max(0.18, sunDir.y) * 75,
      this.tmpLightSpacePos.z + sunDir.z * 75,
    );
  }

  private render(): void {
    if (!this.ready) return;
    this.composer.render();
  }

  private publishDiagnostics(): void {
    const phys = this.ready ? this.physics.getStats() : { bodies: 0, colliders: 0 };
    window.__THREE_GAME_DIAGNOSTICS__ = {
      ready: this.ready,
      frame: this.frame,
      mode: this.mode,
      timeOfDay: this.clock.state.timeOfDay,
      tideHeight: this.clock.state.tideHeight,
      player: {
        position: { x: this.playerPos.x, y: this.playerPos.y, z: this.playerPos.z },
        facingYaw: this.player?.facingYaw ?? Math.PI,
        grounded: this.grounded,
        gliding: this.isGliding,
        carrying: this.puzzles?.carriedProp?.handle.id ?? null,
        operatingMechanism: this.puzzles?.activeMechanism?.id ?? null,
      },
      camera: {
        position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
        yaw: this.cameraRig.yaw,
        pitch: this.cameraRig.pitch,
      },
      physics: { ...phys, parityMaxErrMm: this.parityMaxErrMm },
      puzzles: this.puzzles?.summary ?? {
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
      },
    };
  }

  private installTestHooks(): void {
    window.__THREE_GAME_TEST_HOOKS__ = {
      startPlay: () => this.startPlay(),
      setPlayerPose: (x, y, z, camYaw, camPitch) => {
        this.playerPos.set(x, y, z);
        this.physics.teleportPlayer(this.playerPos);
        this.velocityXZ.set(0, 0, 0);
        this.verticalVel = 0;
        this.grounded = true;
        this.isGliding = false;
        if (camYaw !== undefined) this.cameraRig.yaw = camYaw;
        if (camPitch !== undefined) this.cameraRig.pitch = camPitch;
        this.cameraRig.snapTo(this.playerPos, this.cameraRig.yaw, this.cameraRig.pitch);
      },
      setTimeOfDay: (t) => {
        this.clock.setTime(t);
      },
      setMechanismYaw: (id, yaw) => {
        const m = this.puzzles.mechanisms.find((mm) => mm.id === id);
        if (m) m.yaw = yaw;
      },
      placeProp: (id, x, y, z) => {
        const pv = this.puzzles.props.find((p) => p.handle.id === id);
        if (pv) {
          this.physics.setPropCarried(pv.handle, false, new THREE.Vector3(x, y, z));
        }
      },
      triggerChime: () => {
        this.player.triggerChime();
        this.puzzles.handleChime(this.playerPos);
      },
      setGaze: (on) => {
        this.testGazeOverride = on;
      },
      getDiagnostics: () => window.__THREE_GAME_DIAGNOSTICS__!,
    };
  }

  public dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.audio.dispose();
    this.mirrorReflector?.dispose();
    this.renderer.dispose();
  }
}
