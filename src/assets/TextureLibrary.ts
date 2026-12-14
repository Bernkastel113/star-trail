import * as THREE from 'three';

export interface GameTextures {
  grass: THREE.Texture;
  cliff: THREE.Texture;
  marbleTrim: THREE.Texture;
  zodiacMural: THREE.Texture;
  leafAtlas: THREE.Texture;
  faceOpen: THREE.Texture;
  faceBlink: THREE.Texture;
}

function configureTexture(
  tex: THREE.Texture,
  repeat: boolean,
  anisotropy: number,
  srgb = true,
): THREE.Texture {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.min(8, anisotropy);
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export async function loadGameTextures(renderer: THREE.WebGLRenderer): Promise<GameTextures> {
  const loader = new THREE.TextureLoader();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const loadOne = (url: string, repeat: boolean): Promise<THREE.Texture> =>
    new Promise((resolve) => {
      loader.load(
        url,
        (tex) => resolve(configureTexture(tex, repeat, maxAniso, true)),
        undefined,
        () => {
          // Graceful fallback solid canvas if offline/missing
          const c = document.createElement('canvas');
          c.width = 4;
          c.height = 4;
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#dcd6c8';
          ctx.fillRect(0, 0, 4, 4);
          resolve(configureTexture(new THREE.CanvasTexture(c), repeat, 1, true));
        },
      );
    });

  const base = import.meta.env.BASE_URL;
  const [grass, cliff, marbleTrim, zodiacMural, leafAtlas, faceOpen, faceBlink] = await Promise.all([
    loadOne(`${base}textures/painterly_grass.jpg`, true),
    loadOne(`${base}textures/stylized_cliff.jpg`, true),
    loadOne(`${base}textures/marble_astral_trim.jpg`, true),
    loadOne(`${base}textures/zodiac_mural.jpg`, false),
    loadOne(`${base}textures/leaf_clump_atlas.png`, false),
    loadOne(`${base}textures/anime_face_eyes.png`, false),
    loadOne(`${base}textures/anime_face_blink.png`, false),
  ]);

  // Crisp mipmap preservation on alpha-tested leaf atlas
  leafAtlas.minFilter = THREE.LinearMipmapLinearFilter;
  leafAtlas.magFilter = THREE.LinearFilter;

  return { grass, cliff, marbleTrim, zodiacMural, leafAtlas, faceOpen, faceBlink };
}
