// Checks public/assets/models/* against docs/asset-format.md.
// usage: node art/validate.mjs [modelId ...]
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = join(ROOT, 'public', 'assets', 'models');
const BUDGET = [8000, 1200, 350];
const MAX_ROWS = 4096;
const LOOPING = { idle: true, walk: true, run: true, attack: true };

// Expected ids, first-model card owners and missile units come from the roster itself.
const unitsSrc = readFileSync(join(ROOT, 'src', 'sim', 'units.ts'), 'utf8');
const unitBlocks = unitsSrc.split(/\n  \{\n/).slice(1);
const expected = new Map();
for (const block of unitBlocks) {
  const models = [...(block.match(/models: \[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const missile = /missile:/.test(block);
  models.forEach((id, i) => {
    const prev = expected.get(id) ?? { card: false, missile: false };
    expected.set(id, { card: prev.card || i === 0, missile: prev.missile || (missile && i === 0) });
  });
}

function half(h) {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

function readGlb(path) {
  const buf = readFileSync(path);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  const bin = buf.subarray(binStart, binStart + buf.readUInt32LE(20 + jsonLen));
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const accessor = (i) => {
    const a = json.accessors[i];
    const bv = json.bufferViews[a.bufferView];
    const n = a.count * comps[a.type];
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const ab = bin.buffer.slice(bin.byteOffset + off, bin.byteOffset + off + n * ({ 5126: 4, 5125: 4, 5123: 2, 5121: 1 })[a.componentType]);
    const T = ({ 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array })[a.componentType];
    if (bv.byteStride && bv.byteStride !== comps[a.type] * T.BYTES_PER_ELEMENT) throw new Error('interleaved buffers unsupported');
    return { data: new T(ab), count: a.count, comps: comps[a.type] };
  };
  const imageSize = (img) => {
    const bv = json.bufferViews[img.bufferView];
    const b = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    if (b[0] === 0x89) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    for (let i = 2; i < b.length;) {           // JPEG SOFn
      const marker = b[i + 1], len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
    return [0, 0];
  };
  return { json, accessor, imageSize };
}

function validate(id) {
  const errors = [], warnings = [], info = {};
  const err = (m) => errors.push(m), warn = (m) => warnings.push(m);
  const dir = join(MODELS, id);
  const exp = expected.get(id);
  if (!existsSync(join(dir, 'meta.json'))) return { errors: ['meta.json missing'], warnings, info };
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  if (meta.id !== id) err(`meta.id ${meta.id} != ${id}`);
  if (meta.fps !== 30) err(`fps ${meta.fps}`);
  if (!(meta.height > 0.3 && meta.height < 3.5)) err(`height ${meta.height}`);
  if (!(meta.radius > 0.1 && meta.radius < 4)) err(`radius ${meta.radius}`);
  const clips = Object.entries(meta.clips).sort((a, b) => a[1].start - b[1].start);
  let cursor = 0;
  for (const [name, c] of clips) {
    if (c.start !== cursor) err(`clip ${name} starts at ${c.start}, expected ${cursor} (gap/overlap)`);
    if (!(c.frames > 1)) err(`clip ${name} has ${c.frames} frames`);
    if (name in LOOPING && c.loop !== true) err(`clip ${name} must loop`);
    if (name === 'die' && c.loop !== false) err('die must not loop');
    cursor = c.start + c.frames;
  }
  if (cursor !== meta.frameCount) err(`clips cover ${cursor} frames, frameCount ${meta.frameCount}`);
  for (const need of ['idle', 'walk', 'run', 'attack', 'die']) if (!meta.clips[need]) err(`missing clip ${need}`);
  if (exp?.missile && !meta.clips.throw) err('missile unit without throw clip');
  if (clips[0][0] !== 'idle' || meta.clips.idle.start !== 0) warn('idle is not the first clip; glb static pose is defined as idle frame 0');
  if (exp?.card) {
    if (!existsSync(join(dir, 'card.png'))) err('card.png missing');
    else {
      const b = readFileSync(join(dir, 'card.png'));
      const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
      if (w !== 120 || h !== 160) err(`card.png is ${w}x${h}`);
    }
  }
  if (!Array.isArray(meta.lods) || meta.lods.length !== 3) err(`expected 3 lods, got ${meta.lods?.length}`);
  info.lods = [];
  const idleH = [];
  (meta.lods ?? []).forEach((lod, n) => {
    const tag = `lod${n}`;
    const before = errors.length;
    if (lod.file !== tag) err(`${tag}: file ${lod.file}`);
    for (const ext of ['.glb', '.pos.bin', '.nrm.bin']) if (!existsSync(join(dir, lod.file + ext))) err(`${tag}${ext} missing`);
    if (errors.length > before) return;
    if (lod.triangles > BUDGET[n]) err(`${tag}: ${lod.triangles} triangles > ${BUDGET[n]}`);
    const W = lod.texWidth, V = lod.vertexCount;
    const rpf = Math.ceil(V / W);
    const rows = meta.frameCount * rpf;
    if (rows > MAX_ROWS) err(`${tag}: ${rows} rows > ${MAX_ROWS}`);
    const bytes = W * rows * 4 * 2;
    for (const ext of ['.pos.bin', '.nrm.bin']) {
      const size = statSync(join(dir, lod.file + ext)).size;
      if (size !== bytes) err(`${tag}${ext}: ${size} bytes, expected ${bytes}`);
    }
    const glb = readGlb(join(dir, lod.file + '.glb'));
    const prims = glb.json.meshes.flatMap((m) => m.primitives);
    const mats = new Set(prims.map((p) => p.material));
    if (mats.size !== prims.length) err(`${tag}: ${prims.length} primitives for ${mats.size} materials`);
    if (mats.size > 1) warn(`${tag}: ${mats.size} materials (one draw call each)`);
    let tris = 0, verts = 0;
    const seen = new Uint8Array(V);
    const pos0 = new Float32Array(V * 3);
    for (const p of prims) {
      if ((p.mode ?? 4) !== 4) err(`${tag}: primitive mode ${p.mode}`);
      if (p.indices === undefined) err(`${tag}: primitive is not indexed`);
      for (const a of ['POSITION', 'NORMAL', 'TEXCOORD_0', '_VID']) if (p.attributes[a] === undefined) err(`${tag}: primitive lacks ${a}`);
      if (errors.length > before) return;
      const idx = glb.accessor(p.indices); tris += idx.count / 3;
      const vid = glb.accessor(p.attributes._VID), pos = glb.accessor(p.attributes.POSITION);
      verts += vid.count;
      for (let i = 0; i < vid.count; i++) {
        const v = vid.data[i];
        if (!Number.isInteger(v) || v < 0 || v >= V) { err(`${tag}: _VID ${v} out of range [0,${V})`); return; }
        if (seen[v]) { err(`${tag}: _VID ${v} duplicated`); return; }
        seen[v] = 1;
        pos0.set(pos.data.subarray(i * 3, i * 3 + 3), v * 3);
      }
    }
    if (tris !== lod.triangles) err(`${tag}: glb has ${tris} triangles, meta says ${lod.triangles}`);
    if (verts !== V) err(`${tag}: glb has ${verts} vertices, meta says ${V}`);
    for (const img of glb.json.images ?? []) {
      const [w, h] = glb.imageSize(img);
      if (w > 1024 || h > 1024) warn(`${tag}: texture ${w}x${h} > 1024`);
    }
    // VAT contents
    const P = new Uint16Array(readFileSync(join(dir, lod.file + '.pos.bin')).buffer.slice(0));
    const N = new Uint16Array(readFileSync(join(dir, lod.file + '.nrm.bin')).buffer.slice(0));
    const at = (A, f, v, c) => half(A[((f * rpf + Math.floor(v / W)) * W + (v % W)) * 4 + c]);
    let maxGlbErr = 0, badN = 0, minY0 = Infinity, maxY0 = -Infinity;
    const frameMaxY = new Float32Array(meta.frameCount);
    for (let f = 0; f < meta.frameCount; f++) {
      let my = -Infinity;
      for (let v = 0; v < V; v++) {
        const x = at(P, f, v, 0), y = at(P, f, v, 1), z = at(P, f, v, 2);
        if (!Number.isFinite(x + y + z)) { err(`${tag}: non-finite position f${f} v${v}`); return; }
        if (Math.abs(x) > 4 || Math.abs(z) > 4 || y < -0.35 || y > 3.6) { err(`${tag}: position out of bounds f${f} v${v} (${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)})`); return; }
        const nx = at(N, f, v, 0), ny = at(N, f, v, 1), nz = at(N, f, v, 2);
        const nl = Math.hypot(nx, ny, nz);
        if (!(Math.abs(nl - 1) < 0.02)) badN++;
        if (y > my) my = y;
        if (f === 0) {
          minY0 = Math.min(minY0, y); maxY0 = Math.max(maxY0, y);
          const d = Math.hypot(x - pos0[v * 3], y - pos0[v * 3 + 1], z - pos0[v * 3 + 2]);
          if (d > maxGlbErr) maxGlbErr = d;
        }
      }
      frameMaxY[f] = my;
    }
    if (badN > 0.002 * V * meta.frameCount) err(`${tag}: ${badN} non-unit normals`);
    if (maxGlbErr > 0.004) err(`${tag}: glb positions differ from VAT idle frame 0 by ${maxGlbErr.toFixed(4)} m`);
    if (meta.seatHeight === undefined && Math.abs(minY0) > 0.06) err(`${tag}: feet at y=${minY0.toFixed(3)} on idle frame 0, expected ~0`);
    if (meta.seatHeight !== undefined && !(minY0 > -0.06 && maxY0 > meta.seatHeight + 0.5)) err(`${tag}: rider idle frame 0 spans y ${minY0.toFixed(2)}..${maxY0.toFixed(2)}, not seated above ${meta.seatHeight}`);
    // Loops: the wrap-around step must look like an ordinary step of the same clip.
    for (const [name, c] of clips) {
      if (!c.loop) continue;
      let maxStep = 0;
      const step = (fa, fb) => {
        let m = 0;
        for (let v = 0; v < V; v += 3) {
          const d = Math.hypot(at(P, fa, v, 0) - at(P, fb, v, 0), at(P, fa, v, 1) - at(P, fb, v, 1), at(P, fa, v, 2) - at(P, fb, v, 2));
          if (d > m) m = d;
        }
        return m;
      };
      for (let f = c.start; f < c.start + c.frames - 1; f++) maxStep = Math.max(maxStep, step(f, f + 1));
      const wrap = step(c.start + c.frames - 1, c.start);
      if (wrap > maxStep * 1.6 + 0.005) err(`${tag}: clip ${name} does not loop seamlessly (wrap step ${wrap.toFixed(3)} m vs max step ${maxStep.toFixed(3)} m)`);
    }
    const d = meta.clips.die;
    if (d) idleH.push([frameMaxY[0], frameMaxY[d.start + d.frames - 1]]);
    info.lods.push(`${tag} ${lod.triangles}t ${V}v w${W}`);
  });
  if (idleH.length && !id.startsWith('horse')) {
    const [h0, h1] = idleH[0];
    if (h1 > h0 * 0.62) err(`die ends at height ${h1.toFixed(2)} m (idle ${h0.toFixed(2)} m): not on the ground`);
  }
  return { errors, warnings, info };
}

const ids = process.argv.slice(2).length ? process.argv.slice(2) : [...expected.keys()];
let failed = 0;
for (const id of ids) {
  const { errors, warnings, info } = validate(id);
  const status = errors.length ? 'FAIL' : 'ok  ';
  if (errors.length) failed++;
  console.log(`${status} ${id.padEnd(16)} ${(info.lods ?? []).join(' | ')}`);
  for (const e of errors) console.log(`       error: ${e}`);
  for (const w of warnings) console.log(`       warn:  ${w}`);
}
console.log(failed ? `${failed} of ${ids.length} models failed` : `all ${ids.length} models valid`);
process.exit(failed ? 1 : 0);
