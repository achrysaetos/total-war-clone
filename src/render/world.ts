import * as THREE from 'three';
import { makeTerrain, type Terrain, fbm } from '../sim/terrain';
import { tileNoise, dataTexture, normalFromHeight, mulberry } from './textures';
import { TREE_KINDS, treeLow } from './trees';

export interface Lighting {
  readonly sunDir: THREE.Vector3;
  readonly sunColor: THREE.Color;
  readonly sunIntensity: number;
  readonly zenith: THREE.Color;
  readonly horizon: THREE.Color;
  readonly fog: THREE.Color;
  readonly fogDensity: number;
  readonly exposure: number;
  readonly cloudCover: number;
}

export const LIGHTING: Record<'golden' | 'midday' | 'overcast', Lighting> = {
  golden: {
    sunDir: new THREE.Vector3(-0.62, 0.3, -0.55).normalize(), sunColor: new THREE.Color(1.0, 0.78, 0.55), sunIntensity: 4.2,
    zenith: new THREE.Color(0.03, 0.17, 0.58), horizon: new THREE.Color(0.68, 0.76, 0.86), fog: new THREE.Color(0.62, 0.66, 0.72),
    fogDensity: 0.00038, exposure: 0.85, cloudCover: 0.36,
  },
  midday: {
    sunDir: new THREE.Vector3(-0.35, 0.82, -0.45).normalize(), sunColor: new THREE.Color(1.0, 0.95, 0.88), sunIntensity: 4.0,
    zenith: new THREE.Color(0.1, 0.28, 0.65), horizon: new THREE.Color(0.72, 0.8, 0.9), fog: new THREE.Color(0.72, 0.78, 0.84),
    fogDensity: 0.0004, exposure: 0.75, cloudCover: 0.42,
  },
  overcast: {
    sunDir: new THREE.Vector3(-0.4, 0.6, -0.5).normalize(), sunColor: new THREE.Color(0.85, 0.85, 0.88), sunIntensity: 1.6,
    zenith: new THREE.Color(0.38, 0.42, 0.48), horizon: new THREE.Color(0.66, 0.67, 0.68), fog: new THREE.Color(0.6, 0.62, 0.64),
    fogDensity: 0.0008, exposure: 1.0, cloudCover: 0.85,
  },
};

const HM_SIZE = 1024;
export const HM_EXTENT = 1600;
const TRAMPLE_SIZE = 1024;
export const TRAMPLE_EXTENT = 1024;

const NOISE_GLSL = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm2(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return s; }
`;

/** The static battlefield: sky, light, terrain, vegetation. Owns nothing about units. */
export class World {
  readonly terrain: Terrain;
  readonly heightTex: THREE.DataTexture;
  readonly groundTex: THREE.DataTexture;
  readonly sun = new THREE.DirectionalLight();
  readonly hemi = new THREE.HemisphereLight();
  readonly time = { value: 0 };
  private readonly sky: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly grass: THREE.InstancedMesh;
  private readonly grassCapacity = 600_000;
  private readonly grassOrigin = { value: new THREE.Vector2() };
  readonly terrainMeshes: THREE.Mesh[] = [];
  private readonly root = new THREE.Group();
  private readonly trampleData = new Uint8Array(TRAMPLE_SIZE * TRAMPLE_SIZE);
  readonly trampleTex = new THREE.DataTexture(this.trampleData, TRAMPLE_SIZE, TRAMPLE_SIZE, THREE.RedFormat, THREE.UnsignedByteType);

  constructor(readonly scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer, mapSeed: number, readonly lighting: Lighting) {
    this.terrain = makeTerrain(mapSeed);
    this.heightTex = this.bakeHeight();
    this.trampleTex.magFilter = this.trampleTex.minFilter = THREE.LinearFilter;
    this.trampleTex.needsUpdate = true;
    this.groundTex = this.bakeGround(mapSeed);

    this.skyMat = this.makeSkyMaterial();
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 48, 24), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.root);
    this.root.add(this.sky);
    scene.fog = new THREE.FogExp2(lighting.fog, lighting.fogDensity);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.skyMat));
    scene.environment = pmrem.fromScene(envScene, 0.03).texture;
    scene.environmentIntensity = 0.5;

    this.sun.color.copy(lighting.sunColor);
    this.sun.intensity = lighting.sunIntensity;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.04;
    this.root.add(this.sun, this.sun.target);
    this.hemi.color.copy(lighting.zenith).lerp(new THREE.Color(1, 1, 1), 0.55);
    this.hemi.groundColor.set(0x5a4a30);
    this.hemi.intensity = 0.55;
    this.root.add(this.hemi);

    this.buildTerrain();
    this.grass = this.buildGrass();
    this.root.add(this.grass);
    this.buildTrees(mapSeed);
  }

  /** Switches time of day in place: sky, sun, fog and environment reflections. */
  setLighting(L: Lighting): void {
    const u = this.skyMat.uniforms;
    u.sunDir.value = L.sunDir; u.zenith.value = L.zenith; u.horizon.value = L.horizon; u.sunColor.value = L.sunColor; u.cover.value = L.cloudCover;
    (this as { lighting: Lighting }).lighting = L;
    (this.scene.fog as THREE.FogExp2).color.copy(L.fog);
    (this.scene.fog as THREE.FogExp2).density = L.fogDensity;
    this.sun.color.copy(L.sunColor);
    this.sun.intensity = L.sunIntensity;
    this.hemi.color.copy(L.zenith).lerp(new THREE.Color(1, 1, 1), 0.55);
    this.renderer.toneMappingExposure = L.exposure;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.skyMat));
    this.scene.environment = pmrem.fromScene(envScene, 0.03).texture;
  }

  /** Removes everything this world added and frees its GPU memory. */
  dispose(): void {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.sun.shadow.map?.dispose();
    for (const t of [this.heightTex, this.groundTex, this.trampleTex]) t.dispose();
  }

  height(x: number, z: number): number {
    return this.terrain.height(x, z);
  }

  /** Bilinear lookup in the baked height grid: ~50x cheaper than the noise function, for per-frame rendering. */
  heightFast(x: number, z: number): number {
    const gx = (x / HM_EXTENT + 0.5) * (HM_SIZE - 1), gz = (z / HM_EXTENT + 0.5) * (HM_SIZE - 1);
    if (gx < 0 || gz < 0 || gx >= HM_SIZE - 1 || gz >= HM_SIZE - 1) return this.terrain.height(x, z);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
    const d = this.heightTex.image.data as Float32Array, o = j * HM_SIZE + i;
    const a = d[o] + (d[o + 1] - d[o]) * fx, b = d[o + HM_SIZE] + (d[o + HM_SIZE + 1] - d[o + HM_SIZE]) * fx;
    return a + (b - a) * fz;
  }

  private bakeHeight(): THREE.DataTexture {
    const data = new Float32Array(HM_SIZE * HM_SIZE);
    for (let j = 0; j < HM_SIZE; j++) for (let i = 0; i < HM_SIZE; i++) {
      const x = (i / (HM_SIZE - 1) - 0.5) * HM_EXTENT, z = (j / (HM_SIZE - 1) - 0.5) * HM_EXTENT;
      data[j * HM_SIZE + i] = this.terrain.height(x, z);
    }
    const t = new THREE.DataTexture(data, HM_SIZE, HM_SIZE, THREE.RedFormat, THREE.FloatType);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  /** R: dryness, G: brightness variation, B: dirt patches. Shared by terrain and grass so they match. */
  private bakeGround(seed: number): THREE.DataTexture {
    const S = 1024;
    const data = new Uint8Array(S * S * 4);
    const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i / (S - 1) - 0.5) * HM_EXTENT, z = (j / (S - 1) - 0.5) * HM_EXTENT;
      const dry = 0.25 + 0.5 * sm(0.3, 0.7, fbm(x * 0.007, z * 0.007, seed + 201, 4) + (fbm(x * 0.13, z * 0.13, seed + 202, 2) - 0.5) * 0.35);
      const bright = fbm(x * 0.08, z * 0.08, seed + 203, 3);
      const dirt = sm(0.68, 0.84, fbm(x * 0.02 + 7, z * 0.02, seed + 204, 4));
      const o = (j * S + i) * 4;
      data[o] = dry * 255; data[o + 1] = bright * 255; data[o + 2] = dirt * 255; data[o + 3] = 255;
    }
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  private makeSkyMaterial(): THREE.ShaderMaterial {
    const L = this.lighting;
    return new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        sunDir: { value: L.sunDir }, uTime: this.time, zenith: { value: L.zenith }, horizon: { value: L.horizon },
        sunColor: { value: L.sunColor }, cover: { value: L.cloudCover },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.); gl_Position = p.xyww; }`,
      fragmentShader: `
        varying vec3 vDir; uniform vec3 sunDir, zenith, horizon, sunColor; uniform float uTime, cover;
        ${NOISE_GLSL}
        void main(){
          vec3 d = normalize(vDir);
          float y = max(d.y, 0.);
          vec3 col = mix(horizon, zenith, pow(y, .42));
          float sd = max(dot(d, normalize(sunDir)), 0.);
          col += sunColor * (pow(sd, 5.) * .45 + pow(sd, 64.) * .6) + vec3(1.,.95,.85) * pow(sd, 1200.) * 40.;
          vec2 uv = d.xz / (d.y + .1) * 1.6 + vec2(uTime * .006, uTime * .002);
          float c1 = fbm2(uv * .9), c2 = fbm2(uv * 2.7 + 3.1);
          float density = c1 * .7 + c2 * .4;
          float cov = smoothstep(1. - cover - .12, 1. - cover + .22, density) * smoothstep(0., .14, d.y);
          vec2 toSun = normalize(sunDir.xz + 1e-4) * .09;
          float shadowed = fbm2((uv + toSun) * .9) * .7 + fbm2((uv + toSun) * 2.7 + 3.1) * .4;
          float lightness = clamp(.55 + (density - shadowed) * 3.2 + pow(sd, 3.) * .6, .2, 1.5);
          vec3 cloudBase = mix(vec3(.42,.44,.5), zenith * .5 + vec3(.25), .4);
          vec3 cloudCol = mix(cloudBase, sunColor * 1.15 + vec3(.25), lightness);
          col = mix(col, cloudCol, cov * .95);
          col = mix(col, horizon * .97, smoothstep(.07, -.03, d.y));
          gl_FragColor = vec4(col, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  private buildTerrain(): void {
    const N = 512;
    const det = tileNoise(512, 8, 11, 5);
    const detailTex = dataTexture(512, (_x, _y, i) => { const v = det[i] * 255; return [v, v, v, 255]; });
    const fine = tileNoise(256, 16, 23, 3);
    const normalTex = normalFromHeight(fine, 256, 6);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, normalMap: normalTex, normalScale: new THREE.Vector2(0.6, 0.6) });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.detailTex = { value: detailTex };
      sh.uniforms.groundTex = { value: this.groundTex };
      sh.uniforms.trampleTex = { value: this.trampleTex };
      sh.uniforms.trampleExtent = { value: TRAMPLE_EXTENT };
      sh.uniforms.extent = { value: HM_EXTENT };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed,1.)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_NORMALMAP\nvNormalMapUv = (modelMatrix * vec4(position,1.)).xz * .35;\n#endif');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm; uniform sampler2D detailTex, groundTex, trampleTex; uniform float extent, trampleExtent;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec2 wp = vWPos.xz;
          float mid = texture2D(detailTex, wp * .013).r, small = texture2D(detailTex, wp * .11).r;
          vec2 guv = wp / extent + .5;
          float inside = step(abs(guv.x - .5), .5) * step(abs(guv.y - .5), .5);
          vec3 g = mix(vec3(.6, .5, .1), texture2D(groundTex, guv).rgb, inside);
          vec3 lush = vec3(.16,.21,.07), dry = vec3(.46,.38,.18), dirt = vec3(.33,.26,.17), rock = vec3(.42,.40,.36);
          vec3 c = mix(lush, dry, g.r) * (.8 + g.g * .4);
          c = mix(c, dirt, g.b * .6 + smoothstep(.75,.9, 1. - mid) * .3);
          vec2 tuv = wp / trampleExtent + .5;
          float churn = texture2D(trampleTex, tuv).r * step(abs(tuv.x - .5), .5) * step(abs(tuv.y - .5), .5);
          c = mix(c, vec3(.24,.19,.13) * (.8 + small * .4), smoothstep(.02, .3, churn) * .85);
          float slope = 1. - vWNrm.y;
          c = mix(c, rock, smoothstep(.22,.42, slope + (small-.5)*.15));
          c = mix(c, vec3(.86,.88,.92), smoothstep(330., 420., vWPos.y + mid*80.) * .8);
          c *= .78 + small * .44;
          diffuseColor.rgb *= c;`);
    };

    const inner = new THREE.PlaneGeometry(HM_EXTENT, HM_EXTENT, N, N).rotateX(-Math.PI / 2);
    this.displace(inner);
    const innerMesh = new THREE.Mesh(inner, mat);
    innerMesh.receiveShadow = true;

    const outer = new THREE.PlaneGeometry(14000, 14000, 220, 220).rotateX(-Math.PI / 2);
    this.displace(outer, HM_EXTENT / 2 - 40);
    const outerMesh = new THREE.Mesh(outer, mat);
    for (const m of [innerMesh, outerMesh]) { this.root.add(m); this.terrainMeshes.push(m); }
  }

  /** Writes heights. Outer ring vertices inside the inner patch drop below it so they never z-fight. */
  private displace(geo: THREE.PlaneGeometry, hideInside = 0): void {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const inside = hideInside > 0 && Math.abs(x) < hideInside && Math.abs(z) < hideInside;
      p.setY(i, this.terrain.height(x, z) - (inside ? 3 : 0));
    }
    geo.computeVertexNormals();
  }

  private buildGrass(): THREE.InstancedMesh {
    const blade = new THREE.BufferGeometry();
    const w = 0.022, pts: [number, number][] = [[-w, 0], [w, 0], [-w * 0.75, 0.3], [w * 0.75, 0.3], [-w * 0.4, 0.6], [w * 0.4, 0.6], [0, 0.85]];
    blade.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(([x, y]) => [x, y, y * y * 0.15]), 3));
    blade.setAttribute('normal', new THREE.Float32BufferAttribute(pts.flatMap(() => [0, 1, 0]), 3));
    blade.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]);
    const COUNT = 600_000, PATCH = 90;
    const mesh = new THREE.InstancedMesh(blade, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide }), COUNT);
    const offs = new Float32Array(COUNT * 4);
    const rnd = mulberry(77);
    for (let i = 0; i < COUNT; i++) {
      offs[i * 4] = rnd() * PATCH; offs[i * 4 + 1] = rnd() * PATCH;
      offs[i * 4 + 2] = rnd() * Math.PI * 2; offs[i * 4 + 3] = 0.55 + rnd() * 0.9;
    }
    blade.setAttribute('blade', new THREE.InstancedBufferAttribute(offs, 4));
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uTime: this.time, origin: this.grassOrigin, heightTex: { value: this.heightTex }, groundTex: { value: this.groundTex }, trampleTex: { value: this.trampleTex }, trampleExtent: { value: TRAMPLE_EXTENT }, patchSize: { value: PATCH }, extent: { value: HM_EXTENT } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 blade; uniform float uTime, patchSize, extent; uniform vec2 origin; uniform sampler2D heightTex, groundTex, trampleTex; uniform float trampleExtent;
          varying vec3 vGrassCol; varying float vTip;
          ${NOISE_GLSL}`)
        .replace('#include <begin_vertex>', `
          vec2 cell = origin - mod(origin, patchSize);
          vec2 wpos = cell + blade.xy;
          wpos += patchSize * step(wpos, origin - patchSize * .5) - patchSize * step(origin + patchSize * .5, wpos);
          float dist = length(wpos - origin);
          float fade = 1. - smoothstep(patchSize * .3, patchSize * .5, dist);
          vec2 huv = wpos / extent + .5;
          vec3 g = texture2D(groundTex, huv).rgb;
          float clump = g.g;
          float churn = texture2D(trampleTex, wpos / trampleExtent + .5).r;
          float hgt = blade.w * (0.18 + clump * 0.5) * fade * (1. - g.b * .7) * (1. - smoothstep(.02, .25, churn) * .9);
          float camD = length(wpos - cameraPosition.xz);
          float keep = clamp(pow(10. / max(camD, 1.), 1.3), .12, 1.);
          if (fract(blade.z * 13.71 + blade.w * 7.3) > keep) hgt = 0.;
          float widen = 1. / sqrt(keep);
          float c = cos(blade.z), s = sin(blade.z);
          vec3 p = position * vec3(widen, hgt, widen);
          p = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
          float wind = sin(uTime * 1.7 + wpos.x * .21 + wpos.y * .13) * .5 + sin(uTime * 3.3 + wpos.x * 1.1) * .18;
          p.xz += vec2(.7, .5) * wind * position.y * position.y * .5 * hgt;
          float ground = texture2D(heightTex, huv).r;
          vec3 transformed = vec3(wpos.x, ground, wpos.y) + p;
          vTip = position.y;
          vGrassCol = mix(vec3(.15,.21,.06), vec3(.5,.41,.18), g.r) * (.8 + g.g * .4) * (.85 + fract(blade.z * 7.3) * .3);`)
        .replace('#include <project_vertex>', 'vec4 mvPosition = viewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;')
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(transformed, 1.0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol; varying float vTip;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vGrassCol * (.65 + vTip * .55);');
    };
    return mesh;
  }

  private buildTrees(seed: number): void {
    const rnd = mulberry(seed * 13 + 5);
    const VARIANTS = 3;
    const geos = TREE_KINDS.map((make, k) => Array.from({ length: VARIANTS }, (_, v) => make(seed * 100 + k * 10 + v)));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
    type Tree = { x: number; z: number; kind: number; s: number };
    const trees: Tree[] = [];
    for (let i = 0; i < 30000 && trees.length < 2400; i++) {
      const x = (rnd() - 0.5) * 3000, z = (rnd() - 0.5) * 3000;
      const r = Math.sqrt(x * x + z * z);
      const grove = fbm(x * 0.004 + 40, z * 0.004 - 20, seed + 3, 4);
      const clear = Math.abs(z) < 150 && Math.abs(x) < 420;
      if (clear || grove < 0.6 - Math.min(0.1, r / 9000) || this.terrain.height(x, z) > 240) continue;
      const roll = rnd();
      trees.push({ x, z, kind: roll < 0.45 ? 1 : roll < 0.8 ? 0 : 2, s: 0.8 + rnd() * 0.45 });
    }
    for (let i = 0; i < 24; i++) trees.push({ x: -330 + i * 9 + rnd() * 2, z: -200 + rnd(), kind: 1, s: 1 });
    for (let i = 0; i < 40; i++) trees.push({ x: 250 + rnd() * 120, z: 170 + rnd() * 80, kind: 2, s: 0.9 + rnd() * 0.3 });

    const lows = TREE_KINDS.map((_, k) => treeLow(k, seed * 31 + k));
    const TILE = 200;
    const tiles = new Map<string, Tree[]>();
    for (const t of trees) {
      const key = `${Math.floor(t.x / TILE)},${Math.floor(t.z / TILE)}`;
      tiles.set(key, [...(tiles.get(key) ?? []), t]);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const [key, list] of tiles) {
      const [tx, tz] = key.split(',').map(Number);
      const center = new THREE.Vector3((tx + 0.5) * TILE, 0, (tz + 0.5) * TILE);
      center.y = this.terrain.height(center.x, center.z);
      const hi: THREE.InstancedMesh[] = [], lo: THREE.InstancedMesh[] = [];
      TREE_KINDS.forEach((_, kind) => {
        for (let v = 0; v <= VARIANTS; v++) {
          const sub = list.filter((t) => t.kind === kind && (v === VARIANTS || trees.indexOf(t) % VARIANTS === v));
          if (!sub.length) continue;
          const isLow = v === VARIANTS;
          const mesh = new THREE.InstancedMesh(isLow ? lows[kind] : geos[kind][v], mat, sub.length);
          sub.forEach((t, i) => {
            q.setFromAxisAngle(up, ((t.x * 13.7 + t.z * 7.1) % 6.28));
            m4.compose(new THREE.Vector3(t.x, this.terrain.height(t.x, t.z), t.z), q, new THREE.Vector3(t.s, t.s, t.s));
            mesh.setMatrixAt(i, m4);
          });
          mesh.castShadow = true; mesh.receiveShadow = !isLow;
          mesh.computeBoundingSphere();
          (isLow ? lo : hi).push(mesh);
          this.root.add(mesh);
        }
      });
      this.treeTiles.push({ center, hi, lo });
    }
  }

  private readonly treeTiles: { center: THREE.Vector3; hi: THREE.InstancedMesh[]; lo: THREE.InstancedMesh[] }[] = [];

  private updateTrees(camera: THREE.Vector3): void {
    for (const t of this.treeTiles) {
      const near = t.center.distanceTo(camera) < 380;
      for (const m of t.hi) m.visible = near;
      for (const m of t.lo) m.visible = !near;
    }
  }

  setGrassDensity(f: number): void {
    this.grass.count = Math.floor(this.grassCapacity * f);
  }

  /** Marks ground as churned under feet and hooves. `strength` is per call, in 0..255 units. */
  trample(x: number, z: number, radius: number, strength: number): void {
    const S = TRAMPLE_SIZE, k = S / TRAMPLE_EXTENT;
    const cx = (x / TRAMPLE_EXTENT + 0.5) * S, cz = (z / TRAMPLE_EXTENT + 0.5) * S;
    const r = Math.max(1, radius * k);
    for (let j = Math.floor(cz - r); j <= cz + r; j++) for (let i = Math.floor(cx - r); i <= cx + r; i++) {
      if (i < 0 || j < 0 || i >= S || j >= S) continue;
      const d = Math.hypot(i - cx, j - cz) / r;
      if (d > 1) continue;
      const o = j * S + i;
      this.trampleData[o] = Math.min(255, this.trampleData[o] + strength * (1 - d));
    }
  }

  flushTrample(): void { this.trampleTex.needsUpdate = true; }

  clearTrample(): void { this.trampleData.fill(0); this.trampleTex.needsUpdate = true; }

  /** Keep the shadow frustum and grass patch centred on what the camera is looking at. */
  update(focus: THREE.Vector3, cameraHeight: number, seconds: number, grassAt: THREE.Vector3 = focus, camera?: THREE.Vector3): void {
    if (camera) this.updateTrees(camera);
    this.time.value = seconds;
    this.grassOrigin.value.set(grassAt.x, grassAt.z);
    this.grass.visible = cameraHeight < 140;
    const span = THREE.MathUtils.clamp(cameraHeight * 1.6, 25, 260);
    const cam = this.sun.shadow.camera;
    cam.left = -span; cam.right = span; cam.top = span; cam.bottom = -span; cam.near = 1; cam.far = 1500;
    cam.updateProjectionMatrix();
    const texel = (span * 2) / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx, focus.y, fz).addScaledVector(this.lighting.sunDir, 600);
    this.sun.target.updateMatrixWorld();
  }
}
