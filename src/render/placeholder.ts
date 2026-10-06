import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ClipMeta, ClipName, LodAsset, ModelAsset, ModelMeta } from './assets';
import { vatTexture } from './assets';

/**
 * Stand-in soldier used until the Blender pipeline ships a model. It produces exactly the asset
 * format the real models use, so the crowd renderer has one code path.
 */

type Bone = 'root' | 'legL' | 'legR' | 'armL' | 'armR' | 'head';
interface Part { geo: THREE.BufferGeometry; bone: Bone; color: THREE.ColorRepresentation }

const PIVOT: Record<Bone, THREE.Vector3> = {
  root: new THREE.Vector3(0, 0.95, 0), legL: new THREE.Vector3(0.1, 0.92, 0), legR: new THREE.Vector3(-0.1, 0.92, 0),
  armL: new THREE.Vector3(0.22, 1.42, 0), armR: new THREE.Vector3(-0.22, 1.42, 0), head: new THREE.Vector3(0, 1.55, 0),
};

function parts(id: string): Part[] {
  const gaul = id.startsWith('gaul');
  const horse = id === 'horse';
  const cloth = gaul ? 0x2a4d8a : 0x8a1a12;
  if (horse) {
    return [
      { geo: new THREE.CapsuleGeometry(0.42, 1.3, 4, 10).rotateX(Math.PI / 2).translate(0, 1.3, 0), bone: 'root', color: 0x5a3a22 },
      { geo: new THREE.CapsuleGeometry(0.17, 0.75, 4, 8).rotateX(-0.7).translate(0, 1.85, 0.95), bone: 'head', color: 0x5a3a22 },
      { geo: new THREE.CylinderGeometry(0.08, 0.06, 1.1, 6).translate(0.25, 0.55, 0.6), bone: 'legL', color: 0x4a2e1a },
      { geo: new THREE.CylinderGeometry(0.08, 0.06, 1.1, 6).translate(-0.25, 0.55, -0.6), bone: 'legL', color: 0x4a2e1a },
      { geo: new THREE.CylinderGeometry(0.08, 0.06, 1.1, 6).translate(-0.25, 0.55, 0.6), bone: 'legR', color: 0x4a2e1a },
      { geo: new THREE.CylinderGeometry(0.08, 0.06, 1.1, 6).translate(0.25, 0.55, -0.6), bone: 'legR', color: 0x4a2e1a },
    ];
  }
  const p: Part[] = [
    { geo: new THREE.CapsuleGeometry(0.16, 0.36, 4, 10).scale(1.15, 1, 0.75).translate(0, 1.22, 0), bone: 'root', color: cloth },
    { geo: new THREE.SphereGeometry(0.11, 12, 10).translate(0, 1.63, 0), bone: 'head', color: 0xc8987a },
    { geo: new THREE.SphereGeometry(0.125, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.66, 0), bone: 'head', color: gaul ? 0x6b6b70 : 0xb8862f },
    { geo: new THREE.CapsuleGeometry(0.065, 0.72, 3, 8).translate(0.1, 0.5, 0), bone: 'legL', color: gaul ? 0x5a4a35 : 0xc8987a },
    { geo: new THREE.CapsuleGeometry(0.065, 0.72, 3, 8).translate(-0.1, 0.5, 0), bone: 'legR', color: gaul ? 0x5a4a35 : 0xc8987a },
    { geo: new THREE.CapsuleGeometry(0.05, 0.5, 3, 8).translate(0.25, 1.15, 0), bone: 'armL', color: 0xc8987a },
    { geo: new THREE.CapsuleGeometry(0.05, 0.5, 3, 8).translate(-0.25, 1.15, 0), bone: 'armR', color: 0xc8987a },
    { geo: new THREE.CylinderGeometry(0.015, 0.015, 2.2, 5).rotateX(Math.PI / 2.3).translate(-0.27, 1.0, 0.5), bone: 'armR', color: 0x6b4a2a },
  ];
  if (!/archer|slinger/.test(id)) {
    p.push({ geo: new THREE.BoxGeometry(gaul ? 0.55 : 0.62, gaul ? 1.0 : 1.05, 0.05).translate(0.3, 1.1, 0.28), bone: 'armL', color: gaul ? 0x2f5a3a : 0x9a1a14 });
  }
  return p;
}

type Pose = Partial<Record<Bone, [number, number]>>;

function poseAt(clip: ClipName, t: number, horse: boolean): Pose {
  const s = Math.sin(t * Math.PI * 2);
  switch (clip) {
    case 'idle': return { root: [0, Math.sin(t * Math.PI * 2) * 0.01], armR: [-0.15, 0], armL: [-0.5, 0] };
    case 'walk': return { legL: [s * 0.45, 0], legR: [-s * 0.45, 0], armR: [-0.2 - s * 0.2, 0], armL: [-0.55, 0], root: [0, Math.abs(s) * 0.03] };
    case 'run': return horse
      ? { legL: [s * 0.8, 0], legR: [-s * 0.8, 0], root: [s * 0.08, Math.abs(s) * 0.12], head: [s * 0.2, 0] }
      : { legL: [s * 0.8, 0], legR: [-s * 0.8, 0], armR: [-0.6, 0], armL: [-0.7, 0], root: [0.2, Math.abs(s) * 0.06] };
    case 'attack': {
      const k = Math.max(0, Math.sin(t * Math.PI * 2));
      return horse ? { head: [-k * 0.5, 0], legL: [-k * 0.6, 0] } : { armR: [-0.4 - k * 1.2, 0], armL: [-0.7, 0], root: [k * 0.2, 0], legL: [-0.3, 0], legR: [0.3, 0] };
    }
    case 'throw': return { armR: [t < 0.5 ? 1.2 * t * 2 : 1.2 - 3.4 * (t - 0.5), 0], armL: [-0.8, 0], root: [0.15, 0] };
    case 'die': return { root: [Math.min(1, t * 1.4) * (Math.PI / 2 - 0.05), 0] };
  }
}

function boneMatrix(bone: Bone, pose: Pose, rootM: THREE.Matrix4): THREE.Matrix4 {
  const [rx, dy] = pose[bone] ?? [0, 0];
  const piv = PIVOT[bone];
  const local = new THREE.Matrix4().makeTranslation(piv.x, piv.y + (bone === 'root' ? dy : 0), piv.z)
    .multiply(new THREE.Matrix4().makeRotationX(rx))
    .multiply(new THREE.Matrix4().makeTranslation(-piv.x, -piv.y, -piv.z));
  return bone === 'root' ? local : rootM.clone().multiply(local);
}

function dieRoot(pose: Pose, t: number): THREE.Matrix4 {
  const [rx] = pose.root ?? [0, 0];
  return new THREE.Matrix4().makeTranslation(0, 0, -t * 0.4).multiply(new THREE.Matrix4().makeRotationX(-rx));
}

export function placeholderModel(id: string): ModelAsset {
  const horse = id === 'horse';
  const clipLens: [ClipName, number, boolean][] = [['idle', 40, true], ['walk', 30, true], ['run', 20, true], ['attack', 36, true], ['throw', 30, false], ['die', 30, false]];
  const clips: Partial<Record<ClipName, ClipMeta>> = {};
  let frameCount = 0;
  for (const [name, frames, loop] of clipLens) { clips[name] = { start: frameCount, frames, loop }; frameCount += frames; }

  const ps = parts(id);
  const geos = ps.map((p) => {
    const g = p.geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    return g;
  });
  const geometry = mergeGeometries(geos, true);
  const vcount = geometry.attributes.position.count;
  geometry.setAttribute('_vid', new THREE.Float32BufferAttribute(Float32Array.from({ length: vcount }, (_, i) => i), 1));
  const boneOf: Bone[] = [];
  ps.forEach((p, i) => { const n = geos[i].attributes.position.count; for (let k = 0; k < n; k++) boneOf.push(p.bone); });

  const texWidth = 1024, rowsPerFrame = Math.ceil(vcount / texWidth);
  const pos = new Uint16Array(texWidth * rowsPerFrame * frameCount * 4);
  const nrm = new Uint16Array(pos.length);
  const P = geometry.attributes.position, N = geometry.attributes.normal;
  const v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
  const half = THREE.DataUtils.toHalfFloat;
  for (const [name, frames] of clipLens) {
    const c = clips[name]!;
    for (let f = 0; f < frames; f++) {
      const t = f / frames;
      const pose = poseAt(name, t, horse);
      const root = name === 'die' ? dieRoot(pose, t) : boneMatrix('root', pose, new THREE.Matrix4());
      const mats: Record<Bone, THREE.Matrix4> = {
        root, legL: boneMatrix('legL', pose, root), legR: boneMatrix('legR', pose, root),
        armL: boneMatrix('armL', pose, root), armR: boneMatrix('armR', pose, root), head: boneMatrix('head', pose, root),
      };
      for (let i = 0; i < vcount; i++) {
        const m = mats[boneOf[i]];
        v.fromBufferAttribute(P, i).applyMatrix4(m);
        n.fromBufferAttribute(N, i).applyMatrix3(nm.getNormalMatrix(m)).normalize();
        const o = (((c.start + f) * rowsPerFrame + Math.floor(i / texWidth)) * texWidth + (i % texWidth)) * 4;
        pos[o] = half(v.x); pos[o + 1] = half(v.y); pos[o + 2] = half(v.z); pos[o + 3] = half(1);
        nrm[o] = half(n.x); nrm[o + 1] = half(n.y); nrm[o + 2] = half(n.z); nrm[o + 3] = half(0);
      }
    }
  }
  const materials = ps.map((p) => new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.7, metalness: p.color === 0xb8862f ? 0.8 : 0 }));
  const lod: LodAsset = {
    geometry, materials, texWidth, rowsPerFrame, triangles: geometry.index!.count / 3,
    pos: vatTexture(pos, texWidth, rowsPerFrame * frameCount),
    nrm: vatTexture(nrm, texWidth, rowsPerFrame * frameCount),
  };
  const meta: ModelMeta = {
    id, fps: 30, frameCount, height: horse ? 2.1 : 1.8, radius: horse ? 1.2 : 0.5, seatHeight: horse ? 1.35 : undefined,
    clips, lods: [{ file: 'lod0', vertexCount: vcount, triangles: vcount / 3, texWidth }, { file: 'lod1', vertexCount: vcount, triangles: vcount / 3, texWidth }, { file: 'lod2', vertexCount: vcount, triangles: vcount / 3, texWidth }],
  };
  return { meta, lods: [lod, lod, lod], placeholder: true };
}
