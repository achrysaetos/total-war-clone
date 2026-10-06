import * as THREE from 'three';
import type { ClipName, LodAsset, ModelAsset } from './assets';

const VAT_DECL = /* glsl */ `
attribute float _vid;
attribute vec3 vatFrame;
uniform sampler2D vatPos;
uniform sampler2D vatNrm;
uniform int vatWidth;
uniform int vatRows;
vec3 vatRead(sampler2D tex, float frame) {
  int vid = int(_vid + 0.5);
  ivec2 c = ivec2(vid % vatWidth, int(frame) * vatRows + vid / vatWidth);
  return texelFetch(tex, c, 0).xyz;
}
`;
const VAT_POS = 'vec3 transformed = mix(vatRead(vatPos, vatFrame.x), vatRead(vatPos, vatFrame.y), vatFrame.z);';
const VAT_NRM = 'vec3 objectNormal = normalize(mix(vatRead(vatNrm, vatFrame.x), vatRead(vatNrm, vatFrame.y), vatFrame.z));';

function vatUniforms(lod: LodAsset) {
  return { vatPos: { value: lod.pos }, vatNrm: { value: lod.nrm }, vatWidth: { value: lod.texWidth }, vatRows: { value: lod.rowsPerFrame } };
}

function vatMaterial(src: THREE.MeshStandardMaterial, lod: LodAsset): THREE.MeshStandardMaterial {
  const m = src.clone();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, vatUniforms(lod));
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VAT_DECL}`)
      .replace('#include <begin_vertex>', VAT_POS)
      .replace('#include <beginnormal_vertex>', VAT_NRM);
  };
  m.customProgramCacheKey = () => `vat-${lod.pos.uuid}`;
  return m;
}

function vatDepthMaterial(lod: LodAsset): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, vatUniforms(lod));
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VAT_DECL}`)
      .replace('#include <begin_vertex>', VAT_POS);
  };
  m.customProgramCacheKey = () => `vatd-${lod.pos.uuid}`;
  return m;
}

class LodBatch {
  readonly mesh: THREE.InstancedMesh;
  readonly frames: THREE.InstancedBufferAttribute;
  count = 0;

  constructor(readonly lod: LodAsset, capacity: number) {
    const geo = lod.geometry.clone();
    this.frames = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.frames.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('vatFrame', this.frames);
    this.mesh = new THREE.InstancedMesh(geo, lod.materials.map((m) => vatMaterial(m, lod)), capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.customDepthMaterial = vatDepthMaterial(lod);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  }

  flush(): void {
    this.mesh.count = this.count;
    if (this.count === 0) return;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.count * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.frames.clearUpdateRanges();
    this.frames.addUpdateRange(0, this.count * 3);
    this.frames.needsUpdate = true;
    const c = this.mesh.instanceColor!;
    c.clearUpdateRanges();
    c.addUpdateRange(0, this.count * 3);
    c.needsUpdate = true;
  }
}

/** All soldiers of one model: one instanced batch per LOD. */
export class ModelCrowd {
  readonly batches: LodBatch[];
  private readonly fps: number;

  constructor(readonly asset: ModelAsset, capacity: number, scene: THREE.Scene) {
    this.batches = asset.lods.map((lod) => new LodBatch(lod, capacity));
    if (this.batches.length > 2) this.batches[2].mesh.castShadow = false;
    this.fps = asset.meta.fps;
    for (const b of this.batches) scene.add(b.mesh);
  }

  begin(): void { for (const b of this.batches) b.count = 0; }
  end(): void { for (const b of this.batches) b.flush(); }

  /** Picks the clip frame pair for `seconds` into `clip` and writes one instance. */
  push(lod: number, x: number, y: number, z: number, facing: number, clip: ClipName, seconds: number, tint: number, scale = 1): void {
    const b = this.batches[Math.min(lod, this.batches.length - 1)];
    const i = b.count++;
    const e = b.mesh.instanceMatrix.array as Float32Array;
    const c = Math.cos(facing) * scale, s = Math.sin(facing) * scale, o = i * 16;
    e[o] = c; e[o + 1] = 0; e[o + 2] = -s; e[o + 3] = 0;
    e[o + 4] = 0; e[o + 5] = scale; e[o + 6] = 0; e[o + 7] = 0;
    e[o + 8] = s; e[o + 9] = 0; e[o + 10] = c; e[o + 11] = 0;
    e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
    const meta = this.asset.meta.clips[clip] ?? this.asset.meta.clips.attack ?? this.asset.meta.clips.idle!;
    const t = seconds * this.fps;
    let f0: number, f1: number, blend: number;
    if (meta.loop) {
      const ft = ((t % meta.frames) + meta.frames) % meta.frames;
      f0 = Math.floor(ft); blend = ft - f0; f1 = (f0 + 1) % meta.frames;
    } else {
      const ft = Math.min(t, meta.frames - 1);
      f0 = Math.floor(ft); blend = ft - f0; f1 = Math.min(f0 + 1, meta.frames - 1);
    }
    const fa = b.frames.array as Float32Array;
    fa[i * 3] = meta.start + f0; fa[i * 3 + 1] = meta.start + f1; fa[i * 3 + 2] = blend;
    const ca = b.mesh.instanceColor!.array as Float32Array;
    ca[i * 3] = ca[i * 3 + 1] = ca[i * 3 + 2] = tint;
  }

  triangles(): number {
    return this.batches.reduce((a, b) => a + b.count * b.lod.triangles, 0);
  }
}
