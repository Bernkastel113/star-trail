import * as THREE from 'three';
import type { PhysicsWorld } from './PhysicsWorld';

export type CameraMode = 'explore' | 'gaze' | 'aim-mechanism' | 'time-scrub' | 'ending';

/**
 * Third-Person Spring-Arm Camera Rig with:
 * - Rapier sphere-cast (r = 0.32m) anti-clipping (fast pull-in, gentle pull-out)
 * - Clean near-first-person Star-Gaze Focus mode (`RMB`/`Q`) hiding hero body cleanly so
 *   Mirror Water Dish & arch alignments are NEVER occluded by the character!
 * - Wide elevated Aim mode while rotating mirrors/echo-shields (100% free mouse orbit)
 * - Panorama lift during Time-Scrub (`Hold T`)
 * - Deterministic trauma-squared shake + glide FOV punch
 */
export class ThirdPersonCameraRig {
  /** Horizontal orbit angle in radians: 0 looks straight North (-Z) */
  public yaw = 0;
  /** Vertical pitch in radians: positive tilts camera slightly downward from above */
  public pitch = 0.24;

  private currentDist = 5.4;
  private smoothedPivot = new THREE.Vector3();
  private smoothedFov = 50;
  private fovPunch = 0;
  private trauma = 0;
  private shakeTime = 0;
  private gazeBlend = 0;

  private readonly tmpPivot = new THREE.Vector3();
  private readonly tmpBackDir = new THREE.Vector3();
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();

  constructor(public readonly camera: THREE.PerspectiveCamera) {}

  public snapTo(playerFeet: THREE.Vector3, yaw = 0, pitch = 0.24): void {
    this.yaw = yaw;
    this.pitch = pitch;
    this.smoothedPivot.set(playerFeet.x, playerFeet.y + 1.48, playerFeet.z);
    this.currentDist = 5.4;
    this.updateTransform(0.016, playerFeet, 'explore', null, false);
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  public punchFov(degrees: number): void {
    this.fovPunch = Math.min(9, this.fovPunch + degrees);
  }

  public applyLookInput(deltaX: number, deltaY: number, mode: CameraMode): void {
    const sens = mode === 'gaze' ? 0.0017 : 0.0028;
    this.yaw -= deltaX * sens;
    const minPitch = mode === 'gaze' ? -1.15 : -0.45;
    const maxPitch = mode === 'gaze' ? 1.15 : 1.18;
    this.pitch = THREE.MathUtils.clamp(this.pitch + deltaY * sens, minPitch, maxPitch);
  }

  /** Returns normalized horizontal forward vector matching current camera yaw */
  public getForwardXZ(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
  }

  /** Returns normalized horizontal right vector matching current camera yaw */
  public getRightXZ(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize();
  }

  /**
   * Updates camera transform and returns whether the player mesh should fade/hide
   * (true in Star-Gaze ocular close-up so player's head never occludes alignments!).
   */
  public updateTransform(
    delta: number,
    playerFeet: THREE.Vector3,
    mode: CameraMode,
    physics: PhysicsWorld | null,
    isGliding: boolean,
  ): { hidePlayerMesh: boolean; gazeBlend: number } {
    this.shakeTime += delta;
    this.trauma = Math.max(0, this.trauma - 1.45 * delta);
    this.fovPunch *= Math.exp(-delta / 0.22);

    const targetGaze = mode === 'gaze' ? 1 : 0;
    this.gazeBlend = THREE.MathUtils.lerp(this.gazeBlend, targetGaze, 1 - Math.exp(-delta * 12));

    // Target pivot height & shoulder offset
    let targetDist = 5.4;
    let pivotY = 1.48;
    let targetFov = isGliding ? 57 : 50;
    let shoulderOffset = 0.28;

    if (mode === 'gaze') {
      targetDist = 0.12;
      pivotY = 1.62;
      targetFov = 41;
      shoulderOffset = 0.0;
    } else if (mode === 'aim-mechanism') {
      targetDist = 7.8;
      pivotY = 2.35;
      targetFov = 54;
      shoulderOffset = 0.0;
    } else if (mode === 'time-scrub') {
      targetDist = 9.2;
      pivotY = 2.6;
      targetFov = 55;
      shoulderOffset = 0.0;
    } else if (mode === 'ending') {
      targetDist = 14.0;
      pivotY = 4.0;
      targetFov = 56;
      shoulderOffset = 0.0;
    }

    this.tmpPivot.set(playerFeet.x, playerFeet.y + pivotY, playerFeet.z);
    const pivotLerp = mode === 'gaze' ? 1 - Math.exp(-delta * 20) : 1 - Math.exp(-delta * 14);
    this.smoothedPivot.lerp(this.tmpPivot, pivotLerp);

    // Compute orbital direction from pivot toward camera
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    this.tmpBackDir
      .set(Math.sin(this.yaw) * cosP, sinP, Math.cos(this.yaw) * cosP)
      .normalize();

    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // Rapier sphere-cast anti-clipping (world geometry only)
    let safeDist = targetDist;
    if (physics && targetDist > 0.5) {
      const hitDist = physics.sphereCastWorld(this.smoothedPivot, this.tmpBackDir, targetDist, 0.32);
      safeDist = Math.max(0.85, hitDist - 0.14);
    }

    // Fast pull-in when wall approaches, smooth pull-out when space clears
    const distRate = safeDist < this.currentDist ? 24 : 6.5;
    this.currentDist = THREE.MathUtils.lerp(this.currentDist, safeDist, 1 - Math.exp(-delta * distRate));

    this.tmpCamPos
      .copy(this.smoothedPivot)
      .addScaledVector(this.tmpBackDir, this.currentDist)
      .addScaledVector(this.tmpRight, shoulderOffset * (1 - this.gazeBlend));

    // Look target straight along camera forward ray
    this.tmpLookTarget
      .copy(this.smoothedPivot)
      .addScaledVector(this.tmpRight, shoulderOffset * 0.45 * (1 - this.gazeBlend))
      .addScaledVector(this.tmpBackDir, -10.0);

    this.camera.position.copy(this.tmpCamPos);
    this.camera.lookAt(this.tmpLookTarget);

    // Deterministic trauma-squared shake (gentle & readable)
    if (this.trauma > 0.001) {
      const shake = this.trauma * this.trauma;
      const f = this.shakeTime * 30;
      const n1 = Math.sin(f * 1.13) * 0.5 + Math.cos(f * 2.37) * 0.5;
      const n2 = Math.cos(f * 1.71) * 0.5 + Math.sin(f * 2.91) * 0.5;
      this.camera.position.x += n1 * 0.24 * shake;
      this.camera.position.y += n2 * 0.24 * shake;
    }

    // Smooth FOV update
    const desiredFov = targetFov + this.fovPunch;
    if (Math.abs(this.smoothedFov - desiredFov) > 0.02) {
      this.smoothedFov = THREE.MathUtils.lerp(this.smoothedFov, desiredFov, 1 - Math.exp(-delta * 10));
      this.camera.fov = this.smoothedFov;
      this.camera.updateProjectionMatrix();
    }

    return {
      hidePlayerMesh: this.currentDist < 0.85 || this.gazeBlend > 0.65,
      gazeBlend: this.gazeBlend,
    };
  }
}
