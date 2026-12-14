import * as THREE from 'three';

/**
 * Shared global shader uniforms updated once per frame by Game.ts.
 * Every stylized Genshin material, terrain, water, grass, leaf, and sky reads from this.
 */
export interface WorldShaderUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uMoonDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSunStrength: { value: number };
  uStarVisibility: { value: number };
  uSkyZenith: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uTideHeight: { value: number };
  uPlayerPos: { value: THREE.Vector3 };
  uPlayerTrail: { value: THREE.Vector4[] };
  uHeightTex: { value: THREE.Texture | null };
  uIslandSize: { value: number };
  uZenithAwakened: { value: number };
}

export function createWorldShaderUniforms(): WorldShaderUniforms {
  const trail: THREE.Vector4[] = [];
  for (let i = 0; i < 8; i += 1) {
    trail.push(new THREE.Vector4(0, -100, 0, 0));
  }
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.85, 0.3).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.4, -0.85, -0.3).normalize() },
    uSunColor: { value: new THREE.Color('#fff5e0') },
    uSunStrength: { value: 1.0 },
    uStarVisibility: { value: 0.0 },
    uSkyZenith: { value: new THREE.Color('#2a84e8') },
    uSkyHorizon: { value: new THREE.Color('#bfeaff') },
    uFogColor: { value: new THREE.Color('#cdecf9') },
    uTideHeight: { value: 0.1 },
    uPlayerPos: { value: new THREE.Vector3(0, 10, 56) },
    uPlayerTrail: { value: trail },
    uHeightTex: { value: null },
    uIslandSize: { value: 164 },
    uZenithAwakened: { value: 0 },
  };
}

/**
 * Computes welded/averaged vertex normals across co-located vertices (`1e-4` tolerance)
 * and stores them in `aSmoothNormal` so inverted-hull cel outlines NEVER split along hard bevels!
 */
export function bakeSmoothOutlineNormals(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos) return geometry;
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const norm = geometry.getAttribute('normal');

  const accum = new Map<string, THREE.Vector3>();
  const keyFor = (i: number) =>
    `${Math.round(pos.getX(i) * 2000)},${Math.round(pos.getY(i) * 2000)},${Math.round(pos.getZ(i) * 2000)}`;

  for (let i = 0; i < pos.count; i += 1) {
    const k = keyFor(i);
    let v = accum.get(k);
    if (!v) {
      v = new THREE.Vector3();
      accum.set(k, v);
    }
    v.x += norm.getX(i);
    v.y += norm.getY(i);
    v.z += norm.getZ(i);
  }
  for (const v of accum.values()) {
    if (v.lengthSq() > 1e-8) v.normalize();
  }

  const smooth = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 1) {
    const v = accum.get(keyFor(i))!;
    smooth[i * 3] = v.x;
    smooth[i * 3 + 1] = v.y;
    smooth[i * 3 + 2] = v.z;
  }
  geometry.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smooth, 3));
  return geometry;
}

/**
 * Creates a crisp Genshin-style inverted-hull outline mesh ONLY for Hero & Interactive Props.
 * Uses pre-baked `aSmoothNormal`, distance-clamped screen width, and deep harmonized ink tint.
 */
export function createOutlineMesh(
  geometry: THREE.BufferGeometry,
  inkColor: THREE.ColorRepresentation,
  width = 0.018,
): THREE.Mesh {
  if (!geometry.getAttribute('aSmoothNormal')) {
    bakeSmoothOutlineNormals(geometry);
  }
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uInkColor: { value: new THREE.Color(inkColor) },
      uWidth: { value: width },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSmoothNormal;
      uniform float uWidth;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPos.z);
        float scaledWidth = uWidth * clamp(dist * 0.14, 0.45, 2.2);
        vec3 extruded = position + normalize(aSmoothNormal) * scaledWidth;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uInkColor;
      void main() {
        gl_FragColor = vec4(uInkColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const outline = new THREE.Mesh(geometry, mat);
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.name = 'toon-outline';
  return outline;
}

export interface GenshinToonOptions {
  color?: THREE.ColorRepresentation;
  shadowTint?: THREE.ColorRepresentation;
  rimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  map?: THREE.Texture | null;
  uvScale?: number;
  specularStrength?: number;
  hairAngelRing?: boolean;
  isFace?: boolean;
  wetBand?: boolean;
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
}

/**
 * Lightweight, rock-solid Genshin Impact Cel-Shading Material built on MeshLambertMaterial
 * with surgical lighting override so it inherits 100% of Three.js r184 real-time shadow maps,
 * fog, instancing, and ACES Filmic color management while rendering vivid 2-band painterly cel ramps,
 * cool cobalt-lavender shadows, Fresnel rim lights, hair angel rings, and dynamic wet tide bands!
 */
export function createGenshinToonMaterial(
  shared: WorldShaderUniforms,
  opts: GenshinToonOptions = {},
): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    color: opts.color ?? '#ffffff',
    map: opts.map ?? null,
    emissive: opts.emissive ?? '#000000',
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    side: opts.side ?? THREE.FrontSide,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
  });

  const shadowTint = new THREE.Color(opts.shadowTint ?? '#6e82ba');
  const rimColor = new THREE.Color(opts.rimColor ?? '#fff4d6');
  const rimStrength = opts.rimStrength ?? 0.34;
  const specStrength = opts.specularStrength ?? 0.18;
  const uvScale = opts.uvScale ?? 1.0;

  mat.userData.customUniforms = {
    uShadowTint: { value: shadowTint },
    uRimColor: { value: rimColor },
    uRimStrength: { value: rimStrength },
    uSpecStrength: { value: specStrength },
    uUvScale: { value: uvScale },
    uHairRing: { value: opts.hairAngelRing ? 1.0 : 0.0 },
    uIsFace: { value: opts.isFace ? 1.0 : 0.0 },
    uWetBand: { value: opts.wetBand ? 1.0 : 0.0 },
  };

  mat.customProgramCacheKey = () =>
    `genshin-toon-${opts.hairAngelRing ? 1 : 0}-${opts.isFace ? 1 : 0}-${opts.wetBand ? 1 : 0}-${opts.map ? 1 : 0}`;

  mat.onBeforeCompile = (shader) => {
    const cu = mat.userData.customUniforms;
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uSunColor = shared.uSunColor;
    shader.uniforms.uSunStrength = shared.uSunStrength;
    shader.uniforms.uTideHeight = shared.uTideHeight;
    shader.uniforms.uShadowTint = cu.uShadowTint;
    shader.uniforms.uRimColor = cu.uRimColor;
    shader.uniforms.uRimStrength = cu.uRimStrength;
    shader.uniforms.uSpecStrength = cu.uSpecStrength;
    shader.uniforms.uUvScale = cu.uUvScale;
    shader.uniforms.uHairRing = cu.uHairRing;
    shader.uniforms.uIsFace = cu.uIsFace;
    shader.uniforms.uWetBand = cu.uWetBand;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWorldPosition;
        varying vec3 vWorldNormal;
        varying vec2 vOrigUv;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        vWorldPosition = wp.xyz;
        mat3 wnMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          wnMat = wnMat * mat3(instanceMatrix);
        #endif
        vWorldNormal = normalize(wnMat * objectNormal);
        #ifdef USE_UV
          vOrigUv = uv;
        #else
          vOrigUv = vec2(0.5);
        #endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunStrength;
        uniform float uTideHeight;
        uniform vec3 uShadowTint;
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform float uSpecStrength;
        uniform float uUvScale;
        uniform float uHairRing;
        uniform float uIsFace;
        uniform float uWetBand;
        varying vec3 vWorldPosition;
        varying vec3 vWorldNormal;
        varying vec2 vOrigUv;

        float causticsPattern(vec2 p, float t) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          float minD = 1.0;
          for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
              vec2 nb = vec2(float(x), float(y));
              vec2 pt = fract(sin(vec2(dot(i + nb, vec2(127.1, 311.7)), dot(i + nb, vec2(269.5, 183.3)))) * 43758.5453);
              pt = 0.5 + 0.42 * sin(t * 1.4 + 6.2831 * pt);
              float d = length(nb + pt - f);
              minD = min(minD, d);
            }
          }
          return pow(clamp(minD, 0.0, 1.0), 2.4);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv * uUvScale );
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPosition);
          vec3 L = normalize(uSunDir);

          // Extract real-time shadow receiver factor from Three's directional light accumulation
          float rawLum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float ndotl = dot(N, L);
          // For anime face, soften shading so nose/cheeks never get ugly hard dark triangles
          float faceSoft = mix(ndotl, ndotl * 0.42 + 0.52, uIsFace);
          float celRamp = smoothstep(-0.08, 0.15, faceSoft);

          // Combine geometric cel ramp with Three.js real shadow map occlusion!
          float expectedDirect = max(0.0, ndotl) * max(0.15, uSunStrength);
          float shadowFactor = expectedDirect > 0.06
            ? clamp(rawLum / (expectedDirect * 0.72 + 0.001), 0.0, 1.0)
            : 1.0;
          float lit = mix(celRamp * smoothstep(0.12, 0.55, shadowFactor), celRamp, uIsFace * 0.7);

          vec3 baseAlbedo = diffuseColor.rgb;
          // Genshin cool cobalt/lavender shadows vs crisp warm sunlit faces
          vec3 coolShadow = baseAlbedo * mix(uShadowTint * 0.85, vec3(0.76, 0.78, 0.90), uIsFace * 0.65);
          vec3 warmLit = baseAlbedo * mix(vec3(0.72, 0.80, 0.96), uSunColor * 1.08, uSunStrength);

          vec3 toonCol = mix(coolShadow, warmLit, lit * mix(0.32, 1.0, uSunStrength));

          // Crisp anime Fresnel Rim Light (stronger on sunlit silhouette edge)
          float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);
          float rimMask = smoothstep(0.45, 0.88, fresnel) * (lit * 0.65 + 0.35);
          toonCol += uRimColor * rimMask * uRimStrength * mix(0.45, 1.0, uSunStrength);

          // Specular step highlight OR Hair Angel Ring (Genshin anime hair signature!)
          vec3 H = normalize(L + V);
          if (uHairRing > 0.5) {
            float ringBand = smoothstep(0.14, 0.04, abs(vOrigUv.y - 0.54 - dot(V, vec3(0.0, 0.15, 0.0))));
            float aniso = pow(max(0.0, dot(N, H)), 6.0);
            toonCol += uSunColor * ringBand * (0.28 + 0.32 * aniso) * mix(0.4, 1.0, uSunStrength);
          } else if (uSpecStrength > 0.01) {
            float spec = smoothstep(0.86, 0.92, dot(N, H)) * lit;
            toonCol += uSunColor * spec * uSpecStrength * uSunStrength;
          }

          // Dynamic Wet Tide Rock Band & Underwater Voronoi Caustics!
          if (uWetBand > 0.5) {
            float relWater = vWorldPosition.y - uTideHeight;
            float wetFactor = 1.0 - smoothstep(-0.15, 0.42, relWater);
            toonCol = mix(toonCol, toonCol * vec3(0.62, 0.68, 0.74), wetFactor * 0.55);
            if (relWater < 0.05) {
              float depthFade = smoothstep(-5.5, 0.0, relWater);
              float caust = causticsPattern(vWorldPosition.xz * 0.75 + vec2(uTime * 0.12, -uTime * 0.09), uTime);
              toonCol += vec3(0.28, 0.82, 0.92) * caust * depthFade * (0.25 + 0.55 * uSunStrength);
            }
          }

          reflectedLight.directDiffuse = toonCol;
          reflectedLight.indirectDiffuse = vec3(0.0);
        }`,
      );
  };

  return mat;
}

/**
 * Stylized Genshin-inspired 4-layer Splat Terrain Material (Grass / Sand / Cliff Rock / Marble)
 * with dynamic Tide Wetness, Underwater Caustics, and crisp 2-band painterly shadows!
 */
export function createTerrainMaterial(
  shared: WorldShaderUniforms,
  grassTex: THREE.Texture,
  cliffTex: THREE.Texture,
  marbleTex: THREE.Texture,
): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uSunColor = shared.uSunColor;
    shader.uniforms.uSunStrength = shared.uSunStrength;
    shader.uniforms.uTideHeight = shared.uTideHeight;
    shader.uniforms.uGrassTex = { value: grassTex };
    shader.uniforms.uCliffTex = { value: cliffTex };
    shader.uniforms.uMarbleTex = { value: marbleTex };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aSplat;
        varying vec4 vSplat;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vSplat = aSplat;
        vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunStrength;
        uniform float uTideHeight;
        uniform sampler2D uGrassTex;
        uniform sampler2D uCliffTex;
        uniform sampler2D uMarbleTex;
        varying vec4 vSplat;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;

        float terrainCaustic(vec2 p, float t) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          float m = 1.0;
          for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
              vec2 nb = vec2(float(x), float(y));
              vec2 pt = fract(sin(vec2(dot(i + nb, vec2(127.1, 311.7)), dot(i + nb, vec2(269.5, 183.3)))) * 43758.5453);
              pt = 0.5 + 0.4 * sin(t * 1.3 + 6.2831 * pt);
              m = min(m, length(nb + pt - f));
            }
          }
          return pow(clamp(m, 0.0, 1.0), 2.5);
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 N = normalize(vWorldNorm);
          vec3 L = normalize(uSunDir);
          vec3 V = normalize(cameraPosition - vWorldPos);

          // Sample hand-painted textures with gentle macro tonal breakup (zero grid repetition!)
          float macroVar = 0.92 + 0.14 * sin(vWorldPos.x * 0.065) * cos(vWorldPos.z * 0.075);
          vec3 grassCol = texture2D(uGrassTex, vWorldPos.xz * 0.11).rgb * vec3(0.92, 1.05, 0.88) * macroVar;
          vec3 sandCol = vec3(0.93, 0.87, 0.72) * (0.94 + 0.08 * sin(vWorldPos.x * 0.4 + vWorldPos.z * 0.35));

          // Triplanar-style cliff rock projection so vertical cliff walls NEVER stretch!
          vec3 cliffX = texture2D(uCliffTex, vWorldPos.zy * 0.11).rgb;
          vec3 cliffZ = texture2D(uCliffTex, vWorldPos.xy * 0.11).rgb;
          vec3 blendW = abs(N);
          vec3 cliffCol = (cliffX * blendW.x + cliffZ * blendW.z) / max(0.01, blendW.x + blendW.z);
          cliffCol = mix(cliffCol, texture2D(uCliffTex, vWorldPos.xz * 0.09).rgb, blendW.y * 0.5) * vec3(0.96, 0.93, 0.90);

          // Marble ashlar band (top quarter of trim sheet!)
          vec2 mUv = vec2(fract(vWorldPos.x * 0.16), fract(vWorldPos.z * 0.16) * 0.22 + 0.76);
          vec3 marbleCol = texture2D(uMarbleTex, mUv).rgb * vec3(1.02, 1.00, 0.97);

          vec3 albedo = grassCol * vSplat.x + sandCol * vSplat.y + cliffCol * vSplat.z + marbleCol * vSplat.w;

          // Real shadow map factor + 2-band Genshin cel ramp
          float rawLum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float ndotl = dot(N, L);
          float expectedDirect = max(0.0, ndotl) * max(0.15, uSunStrength);
          float shadowMapVis = expectedDirect > 0.05
            ? clamp(rawLum / (expectedDirect * 0.72 + 0.001), 0.0, 1.0)
            : 1.0;

          float ramp = smoothstep(-0.06, 0.18, ndotl) * smoothstep(0.14, 0.58, shadowMapVis);
          vec3 coolShadow = albedo * vec3(0.54, 0.64, 0.86);
          vec3 warmLit = albedo * mix(vec3(0.68, 0.78, 0.96), uSunColor * 1.04, uSunStrength);
          vec3 col = mix(coolShadow, warmLit, ramp * mix(0.28, 1.0, uSunStrength));

          // Soft hilltop rim haze
          float rim = pow(1.0 - max(0.0, dot(N, V)), 3.5);
          col += uSunColor * rim * 0.12 * ramp * uSunStrength;

          // Dynamic wet shoreline band & underwater Jade Voronoi caustics driven by live uTideHeight!
          float relWater = vWorldPos.y - uTideHeight;
          float wet = 1.0 - smoothstep(-0.15, 0.45, relWater);
          col = mix(col, col * vec3(0.58, 0.66, 0.72), wet * 0.62);
          if (relWater < 0.08) {
            float depthFade = smoothstep(-5.5, 0.0, relWater);
            float c = terrainCaustic(vWorldPos.xz * 0.7 + vec2(uTime * 0.14, -uTime * 0.1), uTime);
            col += vec3(0.26, 0.84, 0.92) * c * depthFade * (0.22 + 0.58 * uSunStrength);
          }

          reflectedLight.directDiffuse = col;
          reflectedLight.indirectDiffuse = vec3(0.0);
        }`,
      );
  };

  return mat;
}

/**
 * Stylized Genshin Anime Sky Dome with Rayleigh/Mie horizon glow, drifting painterly clouds,
 * gleaming Sun disc, Silver Crescent Moon, twinkling stars, AND real luminous North Star-Trail Constellation!
 */
export function createSkyDomeMaterial(shared: WorldShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uMoonDir: shared.uMoonDir,
      uSunColor: shared.uSunColor,
      uSunStrength: shared.uSunStrength,
      uStarVisibility: shared.uStarVisibility,
      uSkyZenith: shared.uSkyZenith,
      uSkyHorizon: shared.uSkyHorizon,
      uZenithAwakened: shared.uZenithAwakened,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform vec3 uSunColor;
      uniform float uSunStrength;
      uniform float uStarVisibility;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform float uZenithAwakened;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbmCloud(vec2 p) {
        float s = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; i++) {
          s += a * noise2(p);
          p = p * 2.04 + vec2(13.1, 7.7);
          a *= 0.48;
        }
        return s;
      }

      float distToSeg(vec2 p, vec2 a, vec2 b) {
        vec2 pa = p - a;
        vec2 ba = b - a;
        float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
        return length(pa - ba * h);
      }

      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);

        // Rich Genshin sky dome vertical gradient
        vec3 col = mix(uSkyHorizon, uSkyZenith, pow(up, 0.58));

        // Mie sunlit horizon halo
        float sunDot = dot(d, normalize(uSunDir));
        float sunHalo = pow(max(0.0, sunDot), 7.0) * 0.42 * uSunStrength;
        float sunCore = smoothstep(0.9965, 0.9992, sunDot) * smoothstep(-0.02, 0.06, uSunDir.y);
        col += uSunColor * sunHalo;
        col += vec3(1.9, 1.75, 1.35) * sunCore; // HDR > 1.15 triggers gentle selective bloom!

        // Silver Crescent Moon
        vec3 mDir = normalize(uMoonDir);
        float moonDot = dot(d, mDir);
        float moonDisc = smoothstep(0.9978, 0.9990, moonDot) * smoothstep(-0.02, 0.08, mDir.y);
        vec3 moonShadowDir = normalize(mDir + vec3(0.028, 0.015, 0.0));
        float moonCut = smoothstep(0.9978, 0.9990, dot(d, moonShadowDir));
        float crescent = clamp(moonDisc - moonCut * 0.85, 0.0, 1.0);
        float moonGlow = pow(max(0.0, moonDot), 18.0) * 0.35 * smoothstep(-0.02, 0.1, mDir.y);
        col += vec3(0.76, 0.88, 1.0) * moonGlow + vec3(1.6, 1.75, 2.0) * crescent;

        // Soft stylized anime cumulus clouds (above horizon)
        if (d.y > 0.03) {
          vec2 cloudUv = d.xz / (d.y + 0.24) * 1.45 + vec2(uTime * 0.008, uTime * 0.004);
          float c1 = fbmCloud(cloudUv);
          float c2 = fbmCloud(cloudUv * 1.9 - vec2(uTime * 0.005, 0.0));
          float cloudMask = smoothstep(0.50, 0.72, c1 * 0.72 + c2 * 0.28) * smoothstep(0.03, 0.22, d.y);
          vec3 cloudBright = mix(vec3(0.45, 0.56, 0.82), mix(vec3(1.0, 0.85, 0.72), vec3(0.98, 0.99, 1.0), uSunStrength), smoothstep(-0.1, 0.3, uSunDir.y));
          vec3 cloudShade = mix(vec3(0.18, 0.26, 0.48), vec3(0.74, 0.84, 0.96), uSunStrength);
          vec3 cloudCol = mix(cloudShade, cloudBright, smoothstep(0.45, 0.75, c1 + sunDot * 0.22));
          col = mix(col, cloudCol, cloudMask * 0.72);
        }

        // Crisp pinpoint twinkling Starfield + Northern Star-Trail Constellation!
        float starAlpha = max(uStarVisibility, uZenithAwakened * 0.95);
        if (d.y > 0.02) {
          vec2 starGrid = vec2(atan(d.x, d.z) * 48.0, asin(d.y) * 48.0);
          vec2 starCell = floor(starGrid);
          vec2 starLocal = fract(starGrid) - 0.5;
          float r = hash21(starCell);
          if (r > 0.945 && starAlpha > 0.02) {
            vec2 jitter = vec2(hash21(starCell + 11.7) - 0.5, hash21(starCell + 29.3) - 0.5) * 0.52;
            float starDot = smoothstep(0.11, 0.015, length(starLocal - jitter));
            float twinkle = 0.65 + 0.35 * sin(uTime * (2.5 + r * 4.5) + r * 60.0);
            col += vec3(1.35, 1.48, 1.85) * starDot * twinkle * starAlpha * smoothstep(0.02, 0.22, d.y);
          }

          // Hero Northern Celestial Polaris & Star-Trail Arc (directly due North: x=0, y=0.22, z=-0.975)
          // Visible softly even in late-day/when Zenith rings ignite so Step 3 never breaks!
          vec3 polarisDir = normalize(vec3(0.0, 0.22, -0.975));
          float pDot = dot(d, polarisDir);
          float heroAlpha = max(0.32, starAlpha);
          // Luminous Polaris 4-point sparkle
          vec2 localN = vec2(d.x, d.y - polarisDir.y);
          float starCore = exp(-length(localN) * 65.0) * 1.9;
          float starCross = (exp(-abs(localN.x) * 140.0) * exp(-abs(localN.y) * 26.0) +
                             exp(-abs(localN.y) * 140.0) * exp(-abs(localN.x) * 26.0)) * 1.25;
          // Three concentric celestial star-trail golden arcs echoing Zenith Sanctuary rings!
          float rad = length(localN);
          float ring1 = exp(-abs(rad - 0.075) * 180.0) * smoothstep(0.0, 0.08, localN.y + 0.05);
          float ring2 = exp(-abs(rad - 0.125) * 180.0) * smoothstep(-0.04, 0.06, -localN.x + 0.05);
          float ring3 = exp(-abs(rad - 0.175) * 160.0) * smoothstep(-0.06, 0.04, localN.x + 0.05);
          if (pDot > 0.82) {
            col += vec3(1.55, 1.32, 0.78) * (starCore + starCross) * heroAlpha;
            col += vec3(0.85, 1.35, 1.75) * (ring1 + ring2 + ring3) * 0.72 * max(starAlpha, uZenithAwakened);
          }

          // Radiant Star-Trail Aurora Ribbons across the sky when awakened or starry night!
          float auroraVis = max(uStarVisibility * 0.45, uZenithAwakened * 0.92);
          if (auroraVis > 0.05 && d.y > 0.08) {
            float wave = sin(d.x * 5.0 + uTime * 0.35) * 0.08 + sin(d.z * 4.0 - uTime * 0.22) * 0.06;
            float band = exp(-abs(d.y - 0.38 - wave) * 14.0);
            vec3 aurCol = mix(vec3(0.25, 0.95, 1.25), vec3(1.35, 1.05, 0.55), uZenithAwakened);
            col += aurCol * band * auroraVis * 0.55;
          }
        }

        // Below horizon ocean blend
        if (d.y < 0.0) {
          col = mix(uSkyHorizon * 0.85, uSkyZenith * 0.38, smoothstep(0.0, -0.35, d.y));
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Stylized Genshin Jade-Turquoise Ocean & Tidal Lagoon Water Shader.
 * Reads baked `uHeightTex` directly for zero-extra-pass depth absorption, scalloped shoreline foam,
 * sparkling sun specular paths, and starlight reflection!
 */
export function createOceanWaterMaterial(shared: WorldShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uSunStrength: shared.uSunStrength,
      uStarVisibility: shared.uStarVisibility,
      uSkyZenith: shared.uSkyZenith,
      uSkyHorizon: shared.uSkyHorizon,
      uFogColor: shared.uFogColor,
      uTideHeight: shared.uTideHeight,
      uHeightTex: shared.uHeightTex,
      uIslandSize: shared.uIslandSize,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTideHeight;
      varying vec3 vWorldPos;
      varying vec3 vNormal;

      void main() {
        vec3 pos = position;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        // Gentle stylized coastal swell
        float w1 = sin(wp.x * 0.16 + uTime * 1.15) * cos(wp.z * 0.14 + uTime * 0.95) * 0.07;
        float w2 = sin((wp.x - wp.z) * 0.32 - uTime * 1.65) * 0.035;
        wp.y = uTideHeight + w1 + w2;

        float dx = cos(wp.x * 0.16 + uTime * 1.15) * 0.16 * 0.07 + cos((wp.x - wp.z) * 0.32 - uTime * 1.65) * 0.32 * 0.035;
        float dz = -sin(wp.z * 0.14 + uTime * 0.95) * 0.14 * 0.07 - cos((wp.x - wp.z) * 0.32 - uTime * 1.65) * 0.32 * 0.035;
        vNormal = normalize(vec3(-dx, 1.0, -dz));
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunStrength;
      uniform float uStarVisibility;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uTideHeight;
      uniform sampler2D uHeightTex;
      uniform float uIslandSize;
      varying vec3 vWorldPos;
      varying vec3 vNormal;

      float waveNoise(vec2 p) {
        return sin(p.x * 1.7 + sin(p.y * 1.3 + uTime)) * 0.5 + 0.5;
      }

      void main() {
        vec2 uv = (vWorldPos.xz + uIslandSize * 0.5) / uIslandSize;
        float seabedY = -6.5;
        if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
          seabedY = texture2D(uHeightTex, uv).r * 32.0 - 8.0;
        }
        float depth = max(0.0, vWorldPos.y - seabedY);

        // Stylized micro-ripple normal perturbation
        vec2 rp1 = vWorldPos.xz * 0.45 + vec2(uTime * 0.32, uTime * 0.18);
        vec2 rp2 = vWorldPos.xz * 0.72 - vec2(uTime * 0.24, uTime * 0.38);
        vec3 N = normalize(vNormal + vec3(
          (sin(rp1.x) * cos(rp1.y) + sin(rp2.x)) * 0.08,
          0.0,
          (cos(rp1.x) * sin(rp1.y) + cos(rp2.y)) * 0.08
        ));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Genshin Liyue/Mondstadt vibrant turquoise -> jade -> deep sapphire absorption
        vec3 shallowCol = mix(vec3(0.10, 0.26, 0.42), vec3(0.24, 0.84, 0.80), mix(0.28, 1.0, uSunStrength));
        vec3 deepCol = mix(vec3(0.05, 0.12, 0.26), vec3(0.08, 0.36, 0.66), mix(0.32, 1.0, uSunStrength));
        vec3 waterCol = mix(shallowCol, deepCol, smoothstep(0.25, 5.2, depth));

        // Analytical Fresnel sky & starlight reflection
        float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);
        vec3 R = reflect(-V, N);
        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(clamp(R.y, 0.0, 1.0), 0.6));
        waterCol = mix(waterCol, skyRefl, clamp(fresnel * 0.72 + 0.08, 0.0, 0.82));

        // Crisp stylized anime sparkle highlights along sunlight reflection
        vec3 H = normalize(L + V);
        float spec = pow(max(0.0, dot(N, H)), 90.0);
        float sparkle = smoothstep(0.32, 0.75, spec) * uSunStrength;
        waterCol += uSunColor * sparkle * 1.45;

        // Animated scalloped shoreline foam rings!
        float foamWave = sin(depth * 9.5 - uTime * 2.6 + waveNoise(vWorldPos.xz * 0.4) * 3.0);
        float innerFoam = smoothstep(0.65, 0.05, depth);
        float ringFoam = smoothstep(0.55, 0.85, foamWave) * smoothstep(1.35, 0.18, depth);
        float foam = clamp(innerFoam * 0.85 + ringFoam * 0.55, 0.0, 1.0);
        vec3 foamColor = mix(vec3(0.62, 0.76, 0.94), vec3(0.98, 0.99, 1.0), uSunStrength);
        waterCol = mix(waterCol, foamColor, foam * 0.82);

        // Distance aerial fog blend seamlessly into horizon sky
        float dist = length(cameraPosition - vWorldPos);
        float fogAmt = smoothstep(95.0, 260.0, dist);
        waterCol = mix(waterCol, uFogColor, fogAmt);

        // Crystal-clear shallow transparency so underwater stones, pressure plates & caustics read clearly!
        float alpha = clamp(smoothstep(0.0, 0.55, depth) * 0.72 + 0.24 + foam * 0.35 + fresnel * 0.25, 0.0, 0.96);
        gl_FragColor = vec4(waterCol, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * GPU-Instanced Genshin Stylized Wind-Swaying Grass Clumps with 8-Point Player Footstep Trampling!
 */
export function createGrassMaterial(shared: WorldShaderUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uSunStrength: shared.uSunStrength,
      uFogColor: shared.uFogColor,
      uPlayerTrail: shared.uPlayerTrail,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec4 uPlayerTrail[8];
      attribute vec3 aBaseColor;
      attribute vec3 aTipColor;
      varying vec3 vColor;
      varying float vHeight;
      varying vec3 vWorldPos;

      void main() {
        vec3 localPos = position;
        float h = clamp(uv.y, 0.0, 1.0);
        vHeight = h;

        vec4 instWorld = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 worldP = (modelMatrix * instanceMatrix * vec4(localPos, 1.0)).xyz;

        // Lush sweeping Genshin meadow wind waves!
        float windPhase = instWorld.x * 0.14 + instWorld.z * 0.11 - uTime * 2.1;
        float gust = sin(windPhase) * 0.22 + sin(windPhase * 2.3 + 1.4) * 0.08;
        worldP.x += gust * h * h;
        worldP.z += gust * 0.55 * h * h;

        // 8-point Player Footstep Trampling Ring Buffer!
        for (int i = 0; i < 8; i++) {
          vec4 tr = uPlayerTrail[i];
          vec2 delta = worldP.xz - tr.xz;
          float d = length(delta);
          float dy = abs(worldP.y - tr.y);
          if (d < 1.15 && dy < 1.8 && tr.w > 0.01) {
            float push = (1.0 - d / 1.15) * tr.w * h;
            vec2 dir = d > 0.001 ? delta / d : vec2(1.0, 0.0);
            worldP.xz += dir * push * 0.55;
            worldP.y -= push * 0.28;
          }
        }

        vColor = mix(aBaseColor, aTipColor, smoothstep(0.05, 0.92, h));
        vWorldPos = worldP;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunStrength;
      uniform vec3 uFogColor;
      varying vec3 vColor;
      varying float vHeight;
      varying vec3 vWorldPos;

      void main() {
        // Warm sunlit tips vs cool emerald shadow base
        float sunLight = mix(0.42, 1.05, vHeight) * mix(0.45, 1.0, uSunStrength);
        vec3 col = vColor * mix(vec3(0.48, 0.62, 0.85), uSunColor * 1.05, sunLight);
        // Subtle wind-wave sheen
        float dist = length(cameraPosition - vWorldPos);
        float fog = smoothstep(55.0, 145.0, dist);
        col = mix(col, uFogColor, fog);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Stylized Genshin/Ghibli Pillowy Tree Canopy Leaf-Cluster Shader:
 * Uses sphere-transferred normals, painted 2x2 leaf atlas alpha-test with mip boost,
 * warm backlit subsurface scattering, and gentle wind flutter!
 */
export function createLeafCanopyMaterial(
  shared: WorldShaderUniforms,
  leafAtlasTex: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaTest: 0.38,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uSunStrength: shared.uSunStrength,
      uFogColor: shared.uFogColor,
      uLeafAtlas: { value: leafAtlasTex },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec3 aCanopyTint;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying vec3 vTint;

      void main() {
        vUv = uv;
        vTint = aCanopyTint;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        // Soft rustling canopy breeze
        float sway = sin(uTime * 1.85 + wp.x * 0.35 + wp.z * 0.25 + wp.y * 0.4) * 0.14;
        wp.x += sway;
        wp.y += cos(uTime * 1.5 + wp.z * 0.4) * 0.05;
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLeafAtlas;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunStrength;
      uniform vec3 uFogColor;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying vec3 vTint;

      void main() {
        vec4 tex = texture2D(uLeafAtlas, vUv);
        if (tex.a < 0.38) discard;

        vec3 N = normalize(vNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Soft stylized spherical canopy shading (Genshin fluffy painterly puff look!)
        float ndotl = dot(N, L);
        float cel = smoothstep(-0.22, 0.38, ndotl);
        vec3 albedo = tex.rgb * vTint;

        vec3 shadeCol = albedo * vec3(0.48, 0.66, 0.80);
        vec3 litCol = albedo * mix(vec3(0.75, 0.84, 0.98), uSunColor * 1.08, uSunStrength);
        vec3 col = mix(shadeCol, litCol, cel * mix(0.35, 1.0, uSunStrength));

        // Backlit golden leaf translucency!
        float sss = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * 0.32 * uSunStrength;
        col += vec3(0.95, 0.98, 0.45) * sss;

        float dist = length(cameraPosition - vWorldPos);
        col = mix(col, uFogColor, smoothstep(65.0, 175.0, dist));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
