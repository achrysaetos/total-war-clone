import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { placeholderModel } from './placeholder';

export type ClipName = 'idle' | 'walk' | 'run' | 'attack' | 'throw' | 'die';
export interface ClipMeta { readonly start: number; readonly frames: number; readonly loop: boolean }
export interface LodMeta { readonly file: string; readonly vertexCount: number; readonly triangles: number; readonly texWidth: number }
export interface ModelMeta {
  readonly id: string;
  readonly fps: number;
  readonly frameCount: number;
  readonly height: number;
  readonly radius: number;
  readonly seatHeight?: number;
  readonly clips: Partial<Record<ClipName, ClipMeta>>;
  readonly lods: readonly LodMeta[];
}

/** One level of detail, ready to instance: geometry with `_vid`, one material per group, and its VAT textures. */
export interface LodAsset {
  readonly geometry: THREE.BufferGeometry;
  readonly materials: THREE.MeshStandardMaterial[];
  readonly pos: THREE.DataTexture;
  readonly nrm: THREE.DataTexture;
  readonly texWidth: number;
  readonly rowsPerFrame: number;
  readonly triangles: number;
}

export interface ModelAsset {
  readonly meta: ModelMeta;
  readonly lods: readonly LodAsset[];
  readonly placeholder: boolean;
}

export function vatTexture(data: Uint16Array, width: number, height: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

const BASE = '/assets/models';
const cache = new Map<string, Promise<ModelAsset>>();

export function loadModel(id: string): Promise<ModelAsset> {
  let p = cache.get(id);
  if (!p) {
    p = loadFromDisk(id).catch((err: unknown) => {
      console.warn(`model ${id}: using placeholder (${String(err)})`);
      return placeholderModel(id);
    });
    cache.set(id, p);
  }
  return p;
}

async function loadFromDisk(id: string): Promise<ModelAsset> {
  const res = await fetch(`${BASE}/${id}/meta.json`);
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error(`no meta.json (${res.status})`);
  const meta = (await res.json()) as ModelMeta;
  const loader = new GLTFLoader();
  const lods = await Promise.all(meta.lods.map(async (lod): Promise<LodAsset> => {
    const [gltf, posBuf, nrmBuf] = await Promise.all([
      loader.loadAsync(`${BASE}/${id}/${lod.file}.glb`),
      fetch(`${BASE}/${id}/${lod.file}.pos.bin`).then((r) => r.arrayBuffer()),
      fetch(`${BASE}/${id}/${lod.file}.nrm.bin`).then((r) => r.arrayBuffer()),
    ]);
    const rowsPerFrame = Math.ceil(lod.vertexCount / lod.texWidth);
    const height = meta.frameCount * rowsPerFrame;
    const expected = lod.texWidth * height * 4 * 2;
    if (posBuf.byteLength !== expected || nrmBuf.byteLength !== expected) {
      throw new Error(`${lod.file} VAT size ${posBuf.byteLength}/${nrmBuf.byteLength}, expected ${expected}`);
    }
    const { geometry, materials } = mergeScene(gltf.scene);
    return {
      geometry, materials, texWidth: lod.texWidth, rowsPerFrame, triangles: lod.triangles,
      pos: vatTexture(new Uint16Array(posBuf), lod.texWidth, height),
      nrm: vatTexture(new Uint16Array(nrmBuf), lod.texWidth, height),
    };
  }));
  return { meta, lods, placeholder: false };
}

/** Flattens a glTF scene into one geometry with a group per material. Keeps position, normal, uv and _vid. */
function mergeScene(root: THREE.Object3D): { geometry: THREE.BufferGeometry; materials: THREE.MeshStandardMaterial[] } {
  root.updateMatrixWorld(true);
  const parts: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv', '_vid'].includes(name)) geo.deleteAttribute(name);
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (!geo.attributes._vid) throw new Error(`mesh ${mesh.name} has no _VID attribute`);
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    parts.push({ geo, mat });
  });
  const byMat = new Map<THREE.MeshStandardMaterial, THREE.BufferGeometry[]>();
  for (const p of parts) {
    if (!p.geo.index) p.geo.setIndex([...Array(p.geo.attributes.position.count).keys()]);
    byMat.set(p.mat, [...(byMat.get(p.mat) ?? []), p.geo]);
  }
  const materials = [...byMat.keys()];
  const merged = materials.map((m) => mergeGeometries(byMat.get(m)!));
  const geometry = mergeGeometries(merged, true);
  for (const m of materials) { m.vertexColors = false; m.side = THREE.DoubleSide; }
  return { geometry, materials };
}
