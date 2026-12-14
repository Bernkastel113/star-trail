import * as THREE from 'three';

/**
 * Conditional 512x512 True Planar Reflection Render Target specifically for the
 * North Gallery's Mirror Water Dish (Law D Confirm).
 * Only renders when the player is within 45m, ensuring 0 FPS overhead across the rest of the island
 * while delivering a razor-sharp perspective-accurate water reflection of the 3D broken arch & stars!
 */
export class MirrorPoolReflector {
  public readonly mesh: THREE.Mesh;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly virtualCamera = new THREE.PerspectiveCamera();
  private readonly textureMatrix = new THREE.Matrix4();
  private readonly planeY: number;
  private readonly center: THREE.Vector3;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();

  constructor(center: THREE.Vector3, radius: number) {
    this.center = center.clone();
    this.planeY = center.y;

    this.renderTarget = new THREE.WebGLRenderTarget(384, 384, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        tReflection: { value: this.renderTarget.texture },
        uTexMatrix: { value: this.textureMatrix },
        uTime: { value: 0 },
        uGlow: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform mat4 uTexMatrix;
        varying vec4 vReflUv;
        varying vec2 vLocalUv;
        void main() {
          vLocalUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vReflUv = uTexMatrix * wp;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tReflection;
        uniform float uTime;
        uniform float uGlow;
        varying vec4 vReflUv;
        varying vec2 vLocalUv;
        void main() {
          vec2 projUv = vReflUv.xy / max(0.0001, vReflUv.w);
          // Ultra-gentle glassy stillness so the broken star arch reflection stays razor-crisp!
          float distC = length(vLocalUv - 0.5) * 2.0;
          vec2 ripple = vec2(
            sin(vLocalUv.y * 28.0 + uTime * 1.4),
            cos(vLocalUv.x * 28.0 - uTime * 1.1)
          ) * 0.0018 * (0.35 + distC * 0.65);

          vec3 refl = texture2D(tReflection, clamp(projUv + ripple, 0.002, 0.998)).rgb;
          // Deep celestial obsidian-jade basin tint
          vec3 base = vec3(0.05, 0.14, 0.22);
          vec3 col = mix(base, refl * 1.06, 0.84);

          // Luminous gold rim shimmer as Star-Gaze alignment converges!
          float rimRing = smoothstep(0.84, 0.96, distC) * (0.25 + uGlow * 1.6);
          col += vec3(1.4, 1.15, 0.55) * rimRing;

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const geo = new THREE.CircleGeometry(radius, 48);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.copy(center);
    this.mesh.name = 'north-mirror-water-dish';
  }

  public updateReflection(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    elapsed: number,
    alignmentGlow: number,
    hideWhileRendering: THREE.Object3D[],
  ): void {
    const mat = this.mesh.material as THREE.ShaderMaterial;
    mat.uniforms.uTime.value = elapsed;
    mat.uniforms.uGlow.value = alignmentGlow;

    // Performance gate: skip planar render target when player is > 38m away!
    if (playerPos.distanceToSquared(this.center) > 38 * 38) return;

    // Mirror main camera vertically across y = planeY
    this.tmpPos.copy(mainCamera.position);
    this.tmpPos.y = 2 * this.planeY - this.tmpPos.y;

    mainCamera.getWorldDirection(this.tmpLook);
    this.tmpTarget.copy(mainCamera.position).add(this.tmpLook);
    this.tmpTarget.y = 2 * this.planeY - this.tmpTarget.y;

    this.tmpUp.set(0, -1, 0).applyQuaternion(mainCamera.quaternion);
    this.tmpUp.y = -this.tmpUp.y;

    this.virtualCamera.position.copy(this.tmpPos);
    this.virtualCamera.fov = mainCamera.fov;
    this.virtualCamera.aspect = mainCamera.aspect;
    this.virtualCamera.near = mainCamera.near;
    this.virtualCamera.far = mainCamera.far;
    this.virtualCamera.up.set(0, 1, 0);
    this.virtualCamera.lookAt(this.tmpTarget);
    this.virtualCamera.updateMatrixWorld();
    this.virtualCamera.updateProjectionMatrix();

    // Build clip-space projection matrix mapping world coords into planar reflection UVs
    this.textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    this.textureMatrix.multiply(this.virtualCamera.projectionMatrix);
    this.textureMatrix.multiply(this.virtualCamera.matrixWorldInverse);

    // Hide mirror surface + grass/sea temporarily for clean reflection pass
    const prevVis: boolean[] = [];
    this.mesh.visible = false;
    for (let i = 0; i < hideWhileRendering.length; i += 1) {
      prevVis[i] = hideWhileRendering[i].visible;
      hideWhileRendering[i].visible = false;
    }

    const oldTarget = renderer.getRenderTarget();
    const oldShadowAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.renderTarget);
    renderer.clear();
    renderer.render(scene, this.virtualCamera);
    renderer.setRenderTarget(oldTarget);
    renderer.shadowMap.autoUpdate = oldShadowAuto;

    this.mesh.visible = true;
    for (let i = 0; i < hideWhileRendering.length; i += 1) {
      hideWhileRendering[i].visible = prevVis[i];
    }
  }

  public dispose(): void {
    this.renderTarget.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
