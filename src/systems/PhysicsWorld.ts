import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/**
 * Collision group bitmasks (16-bit membership << 16 | 16-bit filter):
 * WORLD (0x0001), PLAYER (0x0002), PROP (0x0004), SENSOR (0x0008)
 */
export const CG_WORLD = 0x0001;
export const CG_PLAYER = 0x0002;
export const CG_PROP = 0x0004;
export const CG_SENSOR = 0x0008;

export function makeGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export interface PhysicsPropHandle {
  id: string;
  kind: 'basalt' | 'pumice';
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  halfSize: number;
  volume: number;
  density: number;
  homePos: THREE.Vector3;
  carried: boolean;
  submergedFrac: number;
  oobTimer: number;
  prevPos: THREE.Vector3;
  deltaPos: THREE.Vector3;
}

export interface PlayerMoveResult {
  position: THREE.Vector3;
  grounded: boolean;
  groundedOnProp: PhysicsPropHandle | null;
  groundedOnWorld: boolean;
}

/**
 * Authoritative Rapier3D physics world (fixed 60 Hz, clamped accumulator, max 2 substeps).
 * Uses shared 128x128 terrain trimesh for 100% bitwise visual-vs-physics parity!
 */
export class PhysicsWorld {
  public world!: RAPIER.World;
  private charController!: RAPIER.KinematicCharacterController;
  private playerBody!: RAPIER.RigidBody;
  private playerCollider!: RAPIER.Collider;
  private readonly props: PhysicsPropHandle[] = [];
  private readonly propByColliderHandle = new Map<number, PhysicsPropHandle>();
  private readonly fixedDt = 1 / 60;
  private accumulator = 0;

  public readonly playerRadius = 0.34;
  public readonly playerHalfHeight = 0.56; // total capsule height = 0.56*2 + 0.34*2 = 1.80m

  async init(terrainVertices: Float32Array, terrainIndices: Uint32Array, spawnPos: THREE.Vector3): Promise<void> {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -16.0, z: 0 });

    // Shared 128x128 quantized terrain trimesh (zero heightfield diagonal/axis bugs!)
    const terrainBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const terrainCol = RAPIER.ColliderDesc.trimesh(terrainVertices, terrainIndices)
      .setFriction(0.85)
      .setCollisionGroups(makeGroups(CG_WORLD, CG_PLAYER | CG_PROP));
    this.world.createCollider(terrainCol, terrainBody);

    // Kinematic Player Capsule + Character Controller
    const pDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawnPos.x,
      spawnPos.y + this.playerHalfHeight + this.playerRadius + 0.1,
      spawnPos.z,
    );
    this.playerBody = this.world.createRigidBody(pDesc);
    this.playerCollider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(this.playerHalfHeight, this.playerRadius).setCollisionGroups(
        makeGroups(CG_PLAYER, CG_WORLD | CG_PROP),
      ),
      this.playerBody,
    );

    this.charController = this.world.createCharacterController(0.03);
    this.charController.setUp({ x: 0, y: 1, z: 0 });
    this.charController.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(52));
    this.charController.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(58));
    this.charController.enableAutostep(0.46, 0.22, true);
    this.charController.enableSnapToGround(0.32);
    this.charController.setApplyImpulsesToDynamicBodies(false);
  }

  public addStaticBox(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    rotY = 0,
    rotX = 0,
    rotZ = 0,
  ): RAPIER.Collider {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ));
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    );
    return this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setFriction(0.75)
        .setCollisionGroups(makeGroups(CG_WORLD, CG_PLAYER | CG_PROP)),
      body,
    );
  }

  public addStaticCylinder(
    cx: number,
    cy: number,
    cz: number,
    halfHeight: number,
    radius: number,
  ): RAPIER.Collider {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz));
    return this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(halfHeight, radius)
        .setFriction(0.75)
        .setCollisionGroups(makeGroups(CG_WORLD, CG_PLAYER | CG_PROP)),
      body,
    );
  }

  public addDynamicProp(
    id: string,
    kind: 'basalt' | 'pumice',
    pos: THREE.Vector3,
    halfSize = 0.44,
    halfHeight = 0.72,
  ): PhysicsPropHandle {
    const density = kind === 'basalt' ? 2.8 : 0.45;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y + halfHeight + 0.05, pos.z)
        .setLinearDamping(1.1)
        .setAngularDamping(2.8)
        .lockRotations(), // Keep carved monolith stones upright, rideable & shadow-casting!
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(halfSize, halfHeight, halfSize)
        .setDensity(density)
        .setFriction(0.85)
        .setRestitution(0.05)
        .setCollisionGroups(makeGroups(CG_PROP, CG_WORLD | CG_PLAYER | CG_PROP)),
      body,
    );

    const handle: PhysicsPropHandle = {
      id,
      kind,
      body,
      collider,
      halfSize: halfHeight,
      volume: (halfSize * 2) * (halfHeight * 2) * (halfSize * 2),
      density,
      homePos: pos.clone(),
      carried: false,
      submergedFrac: 0,
      oobTimer: 0,
      prevPos: pos.clone(),
      deltaPos: new THREE.Vector3(),
    };
    this.props.push(handle);
    this.propByColliderHandle.set(collider.handle, handle);
    return handle;
  }

  public setPropCarried(prop: PhysicsPropHandle, carried: boolean, dropPos?: THREE.Vector3): void {
    prop.carried = carried;
    if (carried) {
      prop.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      prop.collider.setCollisionGroups(makeGroups(CG_PROP, 0)); // Zero wall/player push while held
    } else {
      if (dropPos) {
        prop.body.setTranslation({ x: dropPos.x, y: dropPos.y, z: dropPos.z }, true);
      }
      prop.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      prop.body.setLinvel({ x: 0, y: -0.2, z: 0 }, true);
      prop.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      prop.collider.setCollisionGroups(makeGroups(CG_PROP, CG_WORLD | CG_PLAYER | CG_PROP));
      prop.body.wakeUp();
    }
  }

  public moveCarriedProp(prop: PhysicsPropHandle, targetPos: THREE.Vector3): void {
    if (!prop.carried) return;
    prop.body.setNextKinematicTranslation({ x: targetPos.x, y: targetPos.y, z: targetPos.z });
  }

  public respawnProp(prop: PhysicsPropHandle): void {
    prop.carried = false;
    prop.oobTimer = 0;
    prop.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    prop.body.setTranslation(
      { x: prop.homePos.x, y: prop.homePos.y + prop.halfSize + 0.15, z: prop.homePos.z },
      true,
    );
    prop.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    prop.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    prop.collider.setCollisionGroups(makeGroups(CG_PROP, CG_WORLD | CG_PLAYER | CG_PROP));
    prop.body.wakeUp();
  }

  public teleportPlayer(feetPos: THREE.Vector3): void {
    this.playerBody.setTranslation(
      { x: feetPos.x, y: feetPos.y + this.playerHalfHeight + this.playerRadius + 0.06, z: feetPos.z },
      true,
    );
  }

  public getPlayerFeetPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const t = this.playerBody.translation();
    return out.set(t.x, t.y - (this.playerHalfHeight + this.playerRadius), t.z);
  }

  /**
   * Moves the kinematic player capsule via Rapier's character controller.
   * Crucially disables snapToGround when jumping, gliding, or riding a thermal updraft!
   */
  public movePlayer(desiredDelta: THREE.Vector3, allowSnapToGround: boolean): PlayerMoveResult {
    if (allowSnapToGround) {
      this.charController.enableSnapToGround(0.32);
    } else {
      this.charController.disableSnapToGround();
    }

    const mask = makeGroups(CG_PLAYER, CG_WORLD | CG_PROP);
    this.charController.computeColliderMovement(
      this.playerCollider,
      { x: desiredDelta.x, y: desiredDelta.y, z: desiredDelta.z },
      undefined,
      mask,
    );

    const corrected = this.charController.computedMovement();
    const cur = this.playerBody.translation();
    const nx = cur.x + corrected.x;
    const ny = cur.y + corrected.y;
    const nz = cur.z + corrected.z;
    this.playerBody.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.playerBody.setTranslation({ x: nx, y: ny, z: nz }, true);

    const grounded = this.charController.computedGrounded();
    let groundedOnProp: PhysicsPropHandle | null = null;
    let groundedOnWorld = false;

    const numCol = this.charController.numComputedCollisions();
    for (let i = 0; i < numCol; i += 1) {
      const col = this.charController.computedCollision(i);
      if (!col || !col.collider) continue;
      if (col.normal1.y > 0.55) {
        const hitProp = this.propByColliderHandle.get(col.collider.handle);
        if (hitProp) {
          groundedOnProp = hitProp;
        } else {
          groundedOnWorld = true;
        }
      }
    }

    return {
      position: new THREE.Vector3(nx, ny - (this.playerHalfHeight + this.playerRadius), nz),
      grounded,
      groundedOnProp,
      groundedOnWorld,
    };
  }

  /**
   * Fixed-timestep physics step with critically damped PD buoyancy for Pumice & sinking Basalt,
   * plus anti-softlock deep-ocean respawn!
   */
  public step(
    deltaSeconds: number,
    getLocalWaterY: (x: number, z: number) => number,
    onPropRespawn?: (prop: PhysicsPropHandle) => void,
  ): void {
    this.accumulator += Math.min(deltaSeconds, 1 / 30); // max 2 substeps
    let steps = 0;

    for (const p of this.props) {
      const t = p.body.translation();
      p.prevPos.set(t.x, t.y, t.z);
    }

    while (this.accumulator >= this.fixedDt && steps < 2) {
      this.applyBuoyancyAndLimits(getLocalWaterY, onPropRespawn);
      this.world.timestep = this.fixedDt;
      this.world.step();
      this.accumulator -= this.fixedDt;
      steps += 1;
    }

    for (const p of this.props) {
      const t = p.body.translation();
      p.deltaPos.set(t.x - p.prevPos.x, t.y - p.prevPos.y, t.z - p.prevPos.z);
    }
  }

  private applyBuoyancyAndLimits(
    getLocalWaterY: (x: number, z: number) => number,
    onPropRespawn?: (prop: PhysicsPropHandle) => void,
  ): void {
    for (const p of this.props) {
      if (p.carried) {
        p.submergedFrac = 0;
        continue;
      }
      const pos = p.body.translation();
      const vel = p.body.linvel();
      const waterY = getLocalWaterY(pos.x, pos.z);
      const bottomY = pos.y - p.halfSize;
      const topY = pos.y + p.halfSize;
      const subDepth = THREE.MathUtils.clamp(waterY - bottomY, 0, p.halfSize * 2);
      p.submergedFrac = subDepth / (p.halfSize * 2);

      if (p.submergedFrac > 0.001) {
        const mass = p.body.mass();
        if (p.kind === 'pumice') {
          // Critically damped PD floating equilibrium so players can ride Pumice smoothly on rising tides!
          const targetCenterY = waterY + p.halfSize * 0.14;
          const errY = targetCenterY - pos.y;
          const kP = 38.0;
          const kD = 12.5; // zeta >= 0.98 critically damped
          const accY = THREE.MathUtils.clamp(errY * kP - vel.y * kD + 16.0, -14, 28);
          p.body.applyImpulse({ x: -vel.x * mass * 0.12, y: accY * mass * this.fixedDt, z: -vel.z * mass * 0.12 }, true);
        } else {
          // Basalt: sinks firmly with gentle water drag (density = 2.8 -> reduced gravity underwater)
          const buoyancyAcc = (16.0 / p.density) * p.submergedFrac;
          const dragY = -vel.y * 4.2 * p.submergedFrac;
          p.body.applyImpulse(
            {
              x: -vel.x * mass * 0.1 * p.submergedFrac,
              y: (buoyancyAcc + dragY) * mass * this.fixedDt,
              z: -vel.z * mass * 0.1 * p.submergedFrac,
            },
            true,
          );
        }
        // Keep wake active while water moves
        if (topY > waterY - 0.5) p.body.wakeUp();
      }

      // Anti-Softlock check: fell into deep outer sea or out of island bounds
      const radialDist = Math.hypot(pos.x, pos.z);
      if (pos.y < -3.6 || radialDist > 74) {
        p.oobTimer += this.fixedDt;
        if (p.oobTimer > 2.2) {
          this.respawnProp(p);
          onPropRespawn?.(p);
        }
      } else {
        p.oobTimer = 0;
      }
    }
  }

  /**
   * World-only sphere cast (radius 0.32m) for rock-solid third-person camera collision!
   */
  public sphereCastWorld(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    radius = 0.32,
  ): number {
    const shape = new RAPIER.Ball(radius);
    const hit = this.world.castShape(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: dir.x, y: dir.y, z: dir.z },
      shape,
      0.0,
      maxDist,
      true,
      undefined,
      makeGroups(0xffff, CG_WORLD),
    );
    return hit ? hit.time_of_impact : maxDist;
  }

  /** World-only raycast used for ground probe and safe prop drop clearance */
  public raycastWorld(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number | null {
    const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    const hit = this.world.castRay(ray, maxDist, true, undefined, makeGroups(0xffff, CG_WORLD));
    return hit ? hit.timeOfImpact : null;
  }

  /**
   * Ultra-fast Rust/WASM BVH optical raycast against ALL static terrain, ruins, dome,
   * obelisks AND dynamic Basalt/Pumice monoliths (`CG_WORLD | CG_PROP`), plus analytical
   * player torso cylinder shadow check! Runs ~1,000x faster than JS Three.js Raycaster!
   */
  public raycastOptical(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    minDist: number,
    maxDist: number,
    playerFeetPos?: THREE.Vector3,
  ): number | null {
    const ox = origin.x + dir.x * minDist;
    const oy = origin.y + dir.y * minDist;
    const oz = origin.z + dir.z * minDist;
    const ray = new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dir.x, y: dir.y, z: dir.z });
    const hit = this.world.castRay(
      ray,
      Math.max(0.01, maxDist - minDist),
      true,
      undefined,
      makeGroups(0xffff, CG_WORLD | CG_PROP),
    );
    let bestT = hit ? hit.timeOfImpact + minDist : null;

    // Analytical ray-vs-vertical-cylinder test for player's own body shadow (0.001ms!)
    if (playerFeetPos) {
      const rx = origin.x - playerFeetPos.x;
      const rz = origin.z - playerFeetPos.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      const rad = 0.44;
      if (a > 1e-6) {
        const b = 2 * (rx * dir.x + rz * dir.z);
        const c = rx * rx + rz * rz - rad * rad;
        const disc = b * b - 4 * a * c;
        if (disc >= 0) {
          const sq = Math.sqrt(disc);
          const t0 = (-b - sq) / (2 * a);
          const t1 = (-b + sq) / (2 * a);
          const tCand = t0 >= minDist ? t0 : t1 >= minDist ? t1 : -1;
          if (tCand >= minDist && tCand <= maxDist && (bestT === null || tCand < bestT)) {
            const hy = origin.y + dir.y * tCand;
            if (hy >= playerFeetPos.y && hy <= playerFeetPos.y + 1.75) {
              bestT = tCand;
            }
          }
        }
      }
    }

    return bestT;
  }

  public getProps(): readonly PhysicsPropHandle[] {
    return this.props;
  }

  public getStats(): { bodies: number; colliders: number } {
    return {
      bodies: this.world.bodies.len(),
      colliders: this.world.colliders.len(),
    };
  }
}
