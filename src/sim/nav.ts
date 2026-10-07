/**
 * Coarse navigation for formations. Every few ticks each unit's footprint (an oriented rectangle)
 * is rasterized into a grid of NAV_CELL cells. A moving unit plans an A* path for its center,
 * treating any cell within its own half-frontage of another unit's footprint as blocked, so a
 * 30 m wide block never tries to squeeze through a 4 m gap. Plans are smoothed by string-pulling.
 *
 * Everything iterates in index order and breaks heap ties by cell index, so plans are deterministic.
 */

import { sq } from './math';

export const NAV_CELL = 4;
/** Largest clearance a mover asks for, in cells; bounds the per-cell check. */
const MAX_CLEAR = 5;
const MAX_EXPANSIONS = 3000;
/** Cost of crossing a blocked cell inside the start or goal zone, where the mover is already pressed against others. */
const ZONE_PENALTY = 8;

export interface Footprint {
  readonly index: number;
  readonly x: number;
  readonly z: number;
  /** Sin and cos of the unit's facing; forward is (sinF, cosF). */
  readonly sinF: number;
  readonly cosF: number;
  readonly halfWidth: number;
  readonly halfDepth: number;
}

export class NavGrid {
  readonly dim: number;
  readonly origin: number;
  private readonly owner0: Int16Array;
  private readonly owner1: Int16Array;
  private readonly count: Uint8Array;
  /** 1 where some footprint lies within MAX_CLEAR cells: anything else is free for every mover. */
  private readonly near: Uint8Array;

  // Per-plan scratch, invalidated by bumping `stamp` instead of clearing.
  private stamp = 0;
  private readonly seen: Int32Array;
  private readonly closed: Int32Array;
  private readonly memo: Int32Array;
  private readonly memoVal: Uint8Array;
  private readonly g: Float64Array;
  private readonly from: Int32Array;
  private heap: Int32Array;
  private heapF: Float64Array;
  private heapSize = 0;

  // The mover's query, set by plan().
  private clear = 0;
  private ignoreA = -1;
  private ignoreB = -1;
  private sx = 0;
  private sz = 0;
  private gx = 0;
  private gz = 0;
  private startZone2 = 0;
  private goalZone2 = 0;

  constructor(halfSize: number) {
    this.origin = -halfSize - NAV_CELL;
    this.dim = Math.ceil((2 * halfSize + 2 * NAV_CELL) / NAV_CELL);
    const n = this.dim * this.dim;
    this.owner0 = new Int16Array(n);
    this.owner1 = new Int16Array(n);
    this.count = new Uint8Array(n);
    this.near = new Uint8Array(n);
    this.seen = new Int32Array(n);
    this.closed = new Int32Array(n);
    this.memo = new Int32Array(n);
    this.memoVal = new Uint8Array(n);
    this.g = new Float64Array(n);
    this.from = new Int32Array(n);
    this.heap = new Int32Array(1024);
    this.heapF = new Float64Array(1024);
  }

  private cellOf(v: number): number {
    const c = Math.floor((v - this.origin) / NAV_CELL);
    return c < 0 ? 0 : c >= this.dim ? this.dim - 1 : c;
  }

  private center(c: number): number {
    return this.origin + (c + 0.5) * NAV_CELL;
  }

  rebuild(prints: readonly Footprint[]): void {
    this.count.fill(0);
    this.near.fill(0);
    const d = this.dim;
    for (const p of prints) {
      const r = Math.sqrt(p.halfWidth * p.halfWidth + p.halfDepth * p.halfDepth);
      const x0 = this.cellOf(p.x - r), x1 = this.cellOf(p.x + r);
      const z0 = this.cellOf(p.z - r), z1 = this.cellOf(p.z + r);
      for (let cz = z0; cz <= z1; cz++) {
        const wz = this.center(cz) - p.z;
        for (let cx = x0; cx <= x1; cx++) {
          const wx = this.center(cx) - p.x;
          // Local coordinates: lateral along (cosF, -sinF), forward along (sinF, cosF). Half a cell of slack.
          const lat = wx * p.cosF - wz * p.sinF, fwd = wx * p.sinF + wz * p.cosF;
          if (Math.abs(lat) > p.halfWidth + NAV_CELL / 2 || Math.abs(fwd) > p.halfDepth + NAV_CELL / 2) continue;
          const c = cz * d + cx;
          const k = this.count[c];
          if (k === 0) this.owner0[c] = p.index;
          else if (k === 1) this.owner1[c] = p.index;
          if (k < 255) this.count[c] = k + 1;
        }
      }
    }
    for (let cz = 0; cz < d; cz++)
      for (let cx = 0; cx < d; cx++) {
        if (this.count[cz * d + cx] === 0) continue;
        for (let z = Math.max(0, cz - MAX_CLEAR); z <= Math.min(d - 1, cz + MAX_CLEAR); z++)
          this.near.fill(1, z * d + Math.max(0, cx - MAX_CLEAR), z * d + Math.min(d - 1, cx + MAX_CLEAR) + 1);
      }
  }

  /** True when the cell holds a footprint of a unit other than the mover and its target. */
  private occupied(c: number): boolean {
    const k = this.count[c];
    if (k === 0) return false;
    if (k > 2) return true;
    const a = this.owner0[c];
    if (a !== this.ignoreA && a !== this.ignoreB) return true;
    if (k === 1) return false;
    const b = this.owner1[c];
    return b !== this.ignoreA && b !== this.ignoreB;
  }

  /** Whether a mover centered on cell c would overlap another footprint. Memoized per plan. */
  private blocked(c: number): boolean {
    if (this.near[c] === 0) return false;
    if (this.memo[c] === this.stamp) return this.memoVal[c] === 1;
    const d = this.dim, cx = c % d, cz = (c - cx) / d, r = this.clear;
    let hit = false;
    for (let z = Math.max(0, cz - r); z <= Math.min(d - 1, cz + r) && !hit; z++) {
      const dz = z - cz;
      for (let x = Math.max(0, cx - r); x <= Math.min(d - 1, cx + r); x++) {
        const dx = x - cx;
        if (dx * dx + dz * dz > r * r + r) continue;
        if (this.occupied(z * d + x)) {
          hit = true;
          break;
        }
      }
    }
    this.memo[c] = this.stamp;
    this.memoVal[c] = hit ? 1 : 0;
    return hit;
  }

  /** Near the start or goal the mover is allowed through blocked cells at a price: it may already be touching others. */
  private inZone(c: number): boolean {
    const d = this.dim, x = this.center(c % d), z = this.center(Math.floor(c / d));
    return sq(x - this.sx) + sq(z - this.sz) < this.startZone2 || sq(x - this.gx) + sq(z - this.gz) < this.goalZone2;
  }

  /** Step cost into cell c, or -1 when impassable. */
  private cost(c: number): number {
    if (!this.blocked(c)) return 1;
    return this.inZone(c) ? ZONE_PENALTY : -1;
  }

  private push(c: number, f: number): void {
    if (this.heapSize === this.heap.length) {
      const h = new Int32Array(this.heap.length * 2), hf = new Float64Array(this.heap.length * 2);
      h.set(this.heap);
      hf.set(this.heapF);
      this.heap = h;
      this.heapF = hf;
    }
    let i = this.heapSize++;
    const { heap, heapF } = this;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] < f || (heapF[p] === f && heap[p] < c)) break;
      heap[i] = heap[p];
      heapF[i] = heapF[p];
      i = p;
    }
    heap[i] = c;
    heapF[i] = f;
  }

  private pop(): number {
    const { heap, heapF } = this;
    const top = heap[0];
    const n = --this.heapSize;
    const c = heap[n], f = heapF[n];
    let i = 0;
    for (;;) {
      let m = 2 * i + 1;
      if (m >= n) break;
      if (m + 1 < n && (heapF[m + 1] < heapF[m] || (heapF[m + 1] === heapF[m] && heap[m + 1] < heap[m]))) m++;
      if (heapF[m] > f || (heapF[m] === f && heap[m] > c)) break;
      heap[i] = heap[m];
      heapF[i] = heapF[m];
      i = m;
    }
    heap[i] = c;
    heapF[i] = f;
    return top;
  }

  /**
   * Plans from (sx, sz) to (gx, gz) for a mover needing `clearance` meters on each side.
   * Writes waypoints as x,z pairs into `out` (the last is the goal) and returns how many,
   * or -1 when no path exists.
   */
  plan(sx: number, sz: number, gx: number, gz: number, clearance: number, ignoreA: number, ignoreB: number, out: Float32Array): number {
    this.stamp++;
    this.heapSize = 0;
    this.clear = Math.min(MAX_CLEAR, Math.ceil(clearance / NAV_CELL));
    this.ignoreA = ignoreA;
    this.ignoreB = ignoreB;
    this.sx = sx;
    this.sz = sz;
    this.gx = gx;
    this.gz = gz;
    const d = this.dim;
    const start = this.cellOf(sz) * d + this.cellOf(sx);
    const goal = this.cellOf(gz) * d + this.cellOf(gx);
    // Escape zones only exist where the mover is already pressed against others; elsewhere blocked means blocked.
    this.startZone2 = 0;
    this.goalZone2 = 0;
    const zone = sq(clearance + 2 * NAV_CELL);
    if (this.blocked(start)) this.startZone2 = zone;
    if (this.blocked(goal)) this.goalZone2 = zone;
    const gcx = goal % d, gcz = (goal - gcx) / d;
    const h = (c: number): number => {
      const dx = Math.abs((c % d) - gcx), dz = Math.abs(Math.floor(c / d) - gcz);
      return Math.max(dx, dz) + 0.41421356 * Math.min(dx, dz);
    };
    this.g[start] = 0;
    this.seen[start] = this.stamp;
    this.from[start] = -1;
    this.push(start, h(start));
    let found = -1, expansions = 0;
    while (this.heapSize > 0 && expansions < MAX_EXPANSIONS) {
      const c = this.pop();
      if (this.closed[c] === this.stamp) continue;
      this.closed[c] = this.stamp;
      if (c === goal) {
        found = c;
        break;
      }
      expansions++;
      const cx = c % d, cz = (c - cx) / d;
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], nz = cz + DZ[k];
        if (nx < 0 || nz < 0 || nx >= d || nz >= d) continue;
        const n = nz * d + nx;
        if (this.closed[n] === this.stamp) continue;
        const step = this.cost(n);
        if (step < 0) continue;
        // No corner cutting past a blocked cell.
        if (k >= 4 && (this.cost(cz * d + nx) < 0 || this.cost(nz * d + cx) < 0)) continue;
        const ng = this.g[c] + step * (k >= 4 ? 1.41421356 : 1);
        if (this.seen[n] === this.stamp && ng >= this.g[n]) continue;
        this.seen[n] = this.stamp;
        this.g[n] = ng;
        this.from[n] = c;
        this.push(n, ng + h(n));
      }
    }
    if (found < 0) return -1;
    return this.smooth(found, gx, gz, out);
  }

  /** String-pulls the cell chain ending at `end` into as few straight legs as stay clear. */
  private smooth(end: number, gx: number, gz: number, out: Float32Array): number {
    const chain: number[] = [];
    for (let c = end; c >= 0; c = this.from[c]) chain.push(c);
    chain.reverse();
    const d = this.dim;
    const px = (k: number): number => (k === chain.length - 1 ? gx : this.center(chain[k] % d));
    const pz = (k: number): number => (k === chain.length - 1 ? gz : this.center(Math.floor(chain[k] / d)));
    let n = 0;
    let i = 0;
    let ax = this.sx, az = this.sz;
    const max = out.length / 2;
    while (i < chain.length - 1 && n < max - 1) {
      let j = chain.length - 1;
      while (j > i + 1 && !this.lineClear(ax, az, px(j), pz(j))) j--;
      ax = px(j);
      az = pz(j);
      out[2 * n] = ax;
      out[2 * n + 1] = az;
      n++;
      i = j;
    }
    if (n === 0 || out[2 * n - 2] !== gx || out[2 * n - 1] !== gz) {
      out[2 * n] = gx;
      out[2 * n + 1] = gz;
      n++;
    }
    return n;
  }

  /** True when a straight leg crosses no cell that is more expensive than open ground. */
  private lineClear(x0: number, z0: number, x1: number, z1: number): boolean {
    const len = Math.sqrt(sq(x1 - x0) + sq(z1 - z0));
    const steps = Math.max(1, Math.ceil(len / (NAV_CELL * 0.5)));
    const d = this.dim;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const c = this.cellOf(z0 + (z1 - z0) * t) * d + this.cellOf(x0 + (x1 - x0) * t);
      // Straight legs may end in the goal zone but never cut through the start zone: that is how corners get cut.
      if (this.blocked(c) && !(this.goalZone2 > 0 && sq(this.center(c % d) - this.gx) + sq(this.center(Math.floor(c / d)) - this.gz) < this.goalZone2)) return false;
    }
    return true;
  }

  /** Whether a straight leg is open for this mover, using the last plan's query settings. */
  legOpen(x0: number, z0: number, x1: number, z1: number, clearance: number, ignoreA: number, ignoreB: number): boolean {
    this.stamp++;
    this.clear = Math.min(MAX_CLEAR, Math.ceil(clearance / NAV_CELL));
    this.ignoreA = ignoreA;
    this.ignoreB = ignoreB;
    this.sx = x0;
    this.sz = z0;
    this.gx = x1;
    this.gz = z1;
    this.startZone2 = 0;
    this.goalZone2 = 0;
    return this.lineClear(x0, z0, x1, z1);
  }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];
