/**
 * Uniform spatial grid over the square battlefield. Each cell holds a singly linked list of
 * soldier indices (head/next), rebuilt every tick. Rebuilding in index order keeps iteration
 * order a pure function of state, which determinism needs.
 */
export class SpatialGrid {
  readonly cell: number;
  readonly inv: number;
  readonly dim: number;
  readonly origin: number;
  readonly head: Int32Array;
  readonly next: Int32Array;

  constructor(halfSize: number, cell: number, capacity: number) {
    this.cell = cell;
    this.inv = 1 / cell;
    this.origin = -halfSize - 2 * cell;
    this.dim = Math.ceil((2 * halfSize + 4 * cell) / cell);
    this.head = new Int32Array(this.dim * this.dim);
    this.next = new Int32Array(capacity);
  }

  cx(x: number): number {
    const c = Math.floor((x - this.origin) * this.inv);
    return c < 0 ? 0 : c >= this.dim ? this.dim - 1 : c;
  }

  /** Inserts every index whose include flag is 1. Later indices end up first in their cell. */
  build(x: Float32Array, z: Float32Array, include: Uint8Array, count: number): void {
    this.head.fill(-1);
    const { head, next, dim } = this;
    for (let i = 0; i < count; i++) {
      if (include[i] === 0) continue;
      const c = this.cx(z[i]) * dim + this.cx(x[i]);
      next[i] = head[c];
      head[c] = i;
    }
  }
}
