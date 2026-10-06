/**
 * Deterministic battlefield height. Uses only + - * / and Math.floor/Math.sqrt so every
 * JS engine computes identical values, which keeps lockstep sims and replays in sync.
 */

function hashInt(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hashInt(xi, yi, seed), b = hashInt(xi + 1, yi, seed);
  const c = hashInt(xi, yi + 1, seed), d = hashInt(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let sum = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 101);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export interface Terrain {
  readonly seed: number;
  height(x: number, z: number): number;
  /** Unit normal's y and the downhill gradient, by central differences. */
  slope(x: number, z: number): { dx: number; dz: number };
}

/** Per-map terrain character. Unknown seeds use the rolling-hills style of map 7. */
interface TerrainStyle { field: number; ridge: number; ridgeFrom: number; valley: number; plateau: number }
const STYLES: Record<number, TerrainStyle> = {
  7: { field: 22, ridge: 40, ridgeFrom: 250, valley: 0, plateau: 0 },
  21: { field: 12, ridge: 30, ridgeFrom: 300, valley: 70, plateau: 0 },
  42: { field: 6, ridge: 14, ridgeFrom: 350, valley: 0, plateau: 9 },
};

export function makeTerrain(seed: number): Terrain {
  const st = STYLES[seed] ?? STYLES[7];
  const height = (x: number, z: number): number => {
    const r = Math.sqrt(x * x + z * z);
    const field = (fbm(x * 0.006 + 11, z * 0.006 + 3, seed, 4) - 0.5) * st.field;
    const ridge = (fbm(x * 0.0025 + 5, z * 0.0025 + 9, seed + 7, 3) - 0.45) * st.ridge * smoothstep(st.ridgeFrom, st.ridgeFrom + 350, r);
    const detail = (fbm(x * 0.05, z * 0.05, seed + 31, 3) - 0.5) * 0.8;
    const mountains = Math.max(0, r - 1700) * 0.12 * (0.4 + fbm(x * 0.0015, z * 0.0015, seed + 57, 4));
    const ax = x < 0 ? -x : x;
    const valley = st.valley * smoothstep(170, 520, ax) * (0.7 + 0.6 * fbm(x * 0.004, z * 0.004, seed + 77, 3));
    const plateau = st.plateau * smoothstep(0.52, 0.6, fbm(x * 0.003 + 2, z * 0.003 - 4, seed + 91, 3));
    return field + ridge + detail + mountains + valley + plateau;
  };
  const e = 1;
  return {
    seed,
    height,
    slope: (x, z) => ({
      dx: (height(x + e, z) - height(x - e, z)) / (2 * e),
      dz: (height(x, z + e) - height(x, z - e)) / (2 * e),
    }),
  };
}
