import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm } from '../sim/terrain';
import { mulberry } from './textures';

/** Lumpy foliage blob: a sphere pushed around by noise, shaded darker underneath and inside. */
function clump(rnd: () => number, r: number, squash: number, color: THREE.Color, seed: number, detail = 1, underShade = 0.45): THREE.BufferGeometry {
  const g = mergeVertices(new THREE.IcosahedronGeometry(r, detail).deleteAttribute('normal').deleteAttribute('uv'));
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + (fbm(x * 2.2 / r + seed, z * 2.2 / r + y * 1.7 / r, seed, 3) - 0.5) * 0.7;
    const ny = y * squash * n;
    p.setXYZ(i, x * n, ny, z * n);
    const shade = 1 - underShade + underShade * THREE.MathUtils.smoothstep(ny / (r * squash), -0.9, 0.8);
    c.copy(color).multiplyScalar(shade * (0.85 + rnd() * 0.3));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g.toNonIndexed();
}

function trunk(points: THREE.Vector3[], r0: number, r1: number, color: THREE.Color): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const g = new THREE.TubeGeometry(curve, 8, 1, 6, false);
  const p = g.attributes.position;
  const seg = 8;
  for (let i = 0; i < p.count; i++) {
    const ring = Math.floor(i / 7) / seg;
    const t = Math.min(1, ring);
    const center = curve.getPointAt(t);
    const v = new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).sub(center);
    v.multiplyScalar(r0 + (r1 - r0) * t).add(center);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) col.set([color.r, color.g, color.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Italian stone pine: bare curving trunk forking into a flat umbrella canopy. */
export function stonePine(seed: number): THREE.BufferGeometry {
  const rnd = mulberry(seed);
  const bark = new THREE.Color(0.075, 0.05, 0.035), leaf = new THREE.Color(0.045, 0.085, 0.025);
  const H = 9 + rnd() * 3, lean = (rnd() - 0.5) * 1.5;
  const parts: THREE.BufferGeometry[] = [trunk([new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(lean * 0.3, H * 0.4, 0), new THREE.Vector3(lean, H * 0.75, lean * 0.3)], 0.32, 0.16, bark)];
  const top = new THREE.Vector3(lean, H * 0.75, lean * 0.3);
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * Math.PI * 2 + rnd();
    const end = top.clone().add(new THREE.Vector3(Math.cos(a) * 3.2, 1.4 + rnd(), Math.sin(a) * 3.2));
    parts.push(trunk([top, top.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.5, 0)), end], 0.13, 0.06, bark));
  }
  const n = 14 + Math.floor(rnd() * 5);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 5;
    const g = clump(rnd, 2.0 + rnd() * 1.4, 0.38, leaf, seed + i * 3);
    g.translate(top.x + Math.cos(a) * d, H + 0.4 + rnd() * 0.9 - d * 0.15, top.z + Math.sin(a) * d);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

/** Mediterranean cypress: a tall dense flame shape. */
export function cypress(seed: number): THREE.BufferGeometry {
  const rnd = mulberry(seed);
  const leaf = new THREE.Color(0.025, 0.05, 0.02);
  const H = 8 + rnd() * 5;
  const parts: THREE.BufferGeometry[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const r = 1.1 * (1 - t * 0.8) * (0.9 + rnd() * 0.2);
    const g = clump(rnd, r, 1.8, leaf, seed + i * 7, 1, 0.12);
    g.translate((rnd() - 0.5) * 0.2, 1.2 + t * H * 0.8, (rnd() - 0.5) * 0.2);
    parts.push(g);
  }
  parts.push(trunk([new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, 1.2, 0)], 0.16, 0.12, new THREE.Color(0.07, 0.05, 0.035)));
  return mergeGeometries(parts);
}

/** Olive tree / scrub: low, grey-green, irregular. */
export function olive(seed: number): THREE.BufferGeometry {
  const rnd = mulberry(seed);
  const leaf = new THREE.Color(0.08, 0.1, 0.05);
  const parts: THREE.BufferGeometry[] = [trunk([new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0.3, 1.0, 0.1), new THREE.Vector3(-0.1, 2.0, 0.2)], 0.22, 0.1, new THREE.Color(0.09, 0.075, 0.055))];
  for (let i = 0; i < 6; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 1.3;
    const g = clump(rnd, 0.9 + rnd() * 0.6, 0.75, leaf, seed + i * 5);
    g.translate(Math.cos(a) * d, 2.2 + rnd() * 0.8, Math.sin(a) * d);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

export const TREE_KINDS = [stonePine, cypress, olive] as const;

/** Distant stand-in: one squashed blob per canopy plus a trunk, ~60 triangles. */
export function treeLow(kind: number, seed: number): THREE.BufferGeometry {
  const rnd = mulberry(seed);
  const leaf = [new THREE.Color(0.045, 0.085, 0.025), new THREE.Color(0.025, 0.05, 0.02), new THREE.Color(0.08, 0.1, 0.05)][kind];
  const parts: THREE.BufferGeometry[] = [];
  if (kind === 0) {
    const g = clump(rnd, 4.6, 0.36, leaf, seed, 0); g.translate(0, 10.4, 0); parts.push(g);
    parts.push(trunk([new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, 9, 0)], 0.32, 0.18, new THREE.Color(0.075, 0.05, 0.035)));
  } else if (kind === 1) {
    const g = clump(rnd, 1.1, 5.2, leaf, seed, 0, 0.12); g.translate(0, 6.4, 0); parts.push(g);
  } else {
    const g = clump(rnd, 1.9, 0.75, leaf, seed, 0); g.translate(0, 2.6, 0); parts.push(g);
    parts.push(trunk([new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0, 2, 0)], 0.22, 0.12, new THREE.Color(0.09, 0.075, 0.055)));
  }
  return mergeGeometries(parts);
}
