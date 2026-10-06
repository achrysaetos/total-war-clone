import * as THREE from 'three';
import type { Stage } from '../render/stage';
import type { BattleRenderer } from '../render/battlerender';
import type { BattleSession } from './session';
import type { Command, Order, UnitIndex, UnitView } from '../sim/types';

export type Phase = 'deploy' | 'battle';

/** Which of the player's units are selected, plus control groups. HUD and input both read it. */
export class Selection {
  readonly units = new Set<UnitIndex>();
  readonly groups = new Map<number, UnitIndex[]>();
  private listeners: (() => void)[] = [];

  onChange(fn: () => void): void { this.listeners.push(fn); }
  private emit(): void { for (const f of this.listeners) f(); }

  set(units: Iterable<UnitIndex>): void { this.units.clear(); for (const u of units) this.units.add(u); this.emit(); }
  add(units: Iterable<UnitIndex>): void { for (const u of units) this.units.add(u); this.emit(); }
  toggle(u: UnitIndex): void { if (this.units.has(u)) this.units.delete(u); else this.units.add(u); this.emit(); }
  clear(): void { if (this.units.size) { this.units.clear(); this.emit(); } }
  list(): UnitIndex[] { return [...this.units].sort((a, b) => a - b); }
}

interface DragState { kind: 'box' | 'line'; start: { x: number; y: number }; ground: THREE.Vector3 | null; moved: boolean }

const SELECT_COLOR = 0x9be06a;
const HOVER_COLOR = 0xfff1a8;
const ENEMY_COLOR = 0xff5a3c;
const GHOST_COLOR = 0x9be06a;

/**
 * Translates mouse and keyboard into selection changes and sim commands, Rome II style:
 * left click/drag selects, right click moves, right drag sets the formation line, right click
 * on an enemy attacks, double right click runs.
 */
export class BattleInput {
  private drag: DragState | null = null;
  hover: UnitIndex | null = null;
  mouse = { x: 0, y: 0 };
  private lastRight = { t: 0, x: 0, y: 0 };
  private lastLeft = { t: 0, unit: -1 };
  private ghost: { x: number; z: number; facing: number; files: number; unit: UnitIndex }[] = [];
  private readonly box: HTMLDivElement;
  runDefault = false;
  /** Called with (unit, x, z, facing, files) when a unit is repositioned during deployment. */
  onDeployMove: ((u: UnitIndex, x: number, z: number, facing: number, files: number) => void) | null = null;
  deployBounds: { zMin: number; zMax: number; xMax: number } | null = null;

  constructor(
    private readonly stage: Stage,
    private session: BattleSession,
    private readonly renderer: BattleRenderer,
    readonly selection: Selection,
    public phase: Phase,
  ) {
    this.box = document.createElement('div');
    this.box.className = 'select-box';
    document.getElementById('ui')!.appendChild(this.box);
    const dom = stage.canvas;
    const signal = this.abort.signal;
    dom.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    dom.addEventListener('pointerdown', (e) => this.down(e), { signal });
    addEventListener('pointermove', (e) => this.move(e), { signal });
    addEventListener('pointerup', (e) => this.up(e), { signal });
    addEventListener('keydown', (e) => this.key(e), { signal });
  }

  private readonly abort = new AbortController();

  dispose(): void {
    this.abort.abort();
    this.box.remove();
  }

  setSession(session: BattleSession): void { this.session = session; }

  private get side() { return this.session.playerSide; }
  private units(): readonly UnitView[] { return this.session.view.units; }
  private mine(u: UnitView): boolean { return u.side === this.side && !u.gone && u.alive > 0; }

  /** Ray-marches the terrain height function from the camera through a screen point. */
  groundAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const cam = this.stage.cam.camera;
    const ndc = new THREE.Vector2((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, cam);
    const o = ray.ray.origin, d = ray.ray.direction;
    const H = (p: THREE.Vector3) => this.stage.world.height(p.x, p.z);
    let t = 0, step = 0.5;
    const p = new THREE.Vector3();
    for (let i = 0; i < 600 && t < 4000; i++) {
      p.copy(o).addScaledVector(d, t + step);
      if (p.y < H(p)) {
        let lo = t, hi = t + step;
        for (let k = 0; k < 18; k++) { const mid = (lo + hi) / 2; p.copy(o).addScaledVector(d, mid); if (p.y < H(p)) hi = mid; else lo = mid; }
        return p.copy(o).addScaledVector(d, lo);
      }
      t += step;
      step = Math.min(step * 1.12, 25);
    }
    return null;
  }

  /** Unit whose projected soldier is nearest the cursor, within a pixel radius that grows as men get closer. */
  unitAt(clientX: number, clientY: number): UnitIndex | null {
    const cam = this.stage.cam.camera;
    cam.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    const s = this.session.view.soldiers;
    const units = this.units();
    const W = innerWidth, H = innerHeight;
    const unitY = units.map((u) => this.stage.world.heightFast(u.x, u.z) + (u.def.cls === 'cavalry' ? 1.4 : 0.9));
    let best = -1, bestD = Infinity;
    for (let i = 0; i < s.count; i++) {
      if (!s.alive[i]) continue;
      const x = s.x[i], z = s.z[i];
      const y = unitY[s.unit[i]];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0.1) continue;
      const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * W;
      const sy = (-(m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5) * H;
      const dx = sx - clientX, dy = sy - clientY;
      const d = (dx * dx + dy * dy) * w * 0.02;
      if (d < bestD && dx * dx + dy * dy < Math.max(64, (900 / w) ** 2)) { bestD = d; best = s.unit[i]; }
    }
    return best >= 0 ? best : null;
  }

  private down(e: PointerEvent): void {
    if (e.button === 0) this.drag = { kind: 'box', start: { x: e.clientX, y: e.clientY }, ground: null, moved: false };
    if (e.button === 2 && this.selection.units.size) {
      this.drag = { kind: 'line', start: { x: e.clientX, y: e.clientY }, ground: this.groundAt(e.clientX, e.clientY), moved: false };
    }
  }

  private move(e: PointerEvent): void {
    this.mouse = { x: e.clientX, y: e.clientY };
    const d = this.drag;
    if (d && Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) > 8) d.moved = true;
    if (d?.kind === 'box' && d.moved) {
      const x0 = Math.min(d.start.x, e.clientX), y0 = Math.min(d.start.y, e.clientY);
      Object.assign(this.box.style, { display: 'block', left: `${x0}px`, top: `${y0}px`, width: `${Math.abs(e.clientX - d.start.x)}px`, height: `${Math.abs(e.clientY - d.start.y)}px` });
    }
    if (d?.kind === 'line' && d.moved && d.ground) {
      const end = this.groundAt(e.clientX, e.clientY);
      if (end) this.ghost = this.lineFormation(d.ground, end);
    }
    if (!d) this.hover = e.target === this.stage.canvas ? this.unitAt(e.clientX, e.clientY) : null;
  }

  private up(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    this.box.style.display = 'none';
    if (!d) return;
    if (e.button === 0 && d.kind === 'box') {
      if (d.moved) this.boxSelect(d.start, { x: e.clientX, y: e.clientY }, e.shiftKey);
      else this.clickSelect(e);
    }
    if (e.button === 2 && d.kind === 'line') {
      const now = performance.now();
      const dbl = now - this.lastRight.t < 350 && Math.hypot(e.clientX - this.lastRight.x, e.clientY - this.lastRight.y) < 12;
      this.lastRight = { t: now, x: e.clientX, y: e.clientY };
      const run = this.runDefault || dbl;
      if (d.moved && this.ghost.length) {
        for (const g of this.ghost) this.place(g.unit, g.x, g.z, g.facing, g.files, run);
      } else {
        const target = this.unitAt(e.clientX, e.clientY);
        if (target !== null && this.units()[target].side !== this.side && this.phase === 'battle') this.attack(target, run);
        else { const g = this.groundAt(e.clientX, e.clientY); if (g) this.groupMove(g, run); }
      }
      this.ghost = [];
    }
  }

  private clickSelect(e: PointerEvent): void {
    const u = this.unitAt(e.clientX, e.clientY);
    if (u === null || !this.mine(this.units()[u])) { if (!e.shiftKey) this.selection.clear(); return; }
    const now = performance.now();
    if (now - this.lastLeft.t < 350 && this.lastLeft.unit === u) {
      const def = this.units()[u].def.id;
      this.selection.set(this.units().filter((v) => this.mine(v) && v.def.id === def).map((v) => v.index));
    } else if (e.shiftKey) this.selection.add([u]);
    else if (e.ctrlKey || e.metaKey) this.selection.toggle(u);
    else this.selection.set([u]);
    this.lastLeft = { t: now, unit: u };
  }

  private boxSelect(a: { x: number; y: number }, b: { x: number; y: number }, additive: boolean): void {
    const cam = this.stage.cam.camera;
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    const v = new THREE.Vector3();
    const hits = this.units().filter((u) => {
      if (!this.mine(u)) return false;
      v.set(u.x, this.stage.world.height(u.x, u.z) + 1, u.z).project(cam);
      const sx = (v.x * 0.5 + 0.5) * innerWidth, sy = (-v.y * 0.5 + 0.5) * innerHeight;
      return v.z < 1 && sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1;
    }).map((u) => u.index);
    if (additive) this.selection.add(hits); else this.selection.set(hits);
  }

  private selectedMine(): UnitView[] {
    return this.selection.list().map((i) => this.units()[i]).filter((u) => this.mine(u));
  }

  /** Lays the selected units side by side along the dragged line, ordered by their current lateral position. */
  private lineFormation(a: THREE.Vector3, b: THREE.Vector3) {
    const units = this.selectedMine();
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.max(1, Math.hypot(dx, dz));
    const ux = dx / len, uz = dz / len;
    let nx = -uz, nz = ux;
    const cam = this.stage.cam.camera.position;
    const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    if ((mid.x - cam.x) * nx + (mid.z - cam.z) * nz < 0) { nx = -nx; nz = -nz; }
    const facing = Math.atan2(nx, nz);
    const sorted = [...units].sort((p, q) => (p.x * ux + p.z * uz) - (q.x * ux + q.z * uz));
    const minWidth = sorted.map((u) => Math.min(u.alive, 6) * u.def.spacing[0]);
    const natural = sorted.map((u) => u.files * u.def.spacing[0]);
    const gap = 3;
    const usable = Math.max(len - gap * (sorted.length - 1), minWidth.reduce((s, w) => s + w, 0));
    const naturalSum = natural.reduce((s, w) => s + w, 0);
    let along = -Math.max(len, usable + gap * (sorted.length - 1)) / 2;
    return sorted.map((u, k) => {
      const w = Math.max(minWidth[k], (natural[k] / naturalSum) * usable);
      const files = Math.max(1, Math.min(u.alive, Math.round(w / u.def.spacing[0])));
      const c = along + w / 2;
      along += w + gap;
      return { unit: u.index, x: mid.x + ux * c, z: mid.z + uz * c, facing, files };
    });
  }

  private groupMove(g: THREE.Vector3, run: boolean): void {
    const units = this.selectedMine();
    if (!units.length) return;
    const cx = units.reduce((s, u) => s + u.x, 0) / units.length, cz = units.reduce((s, u) => s + u.z, 0) / units.length;
    const dist = Math.hypot(g.x - cx, g.z - cz);
    const groupFacing = Math.atan2(units.reduce((s, u) => s + Math.sin(u.facing), 0), units.reduce((s, u) => s + Math.cos(u.facing), 0));
    const facing = units.length === 1 && dist < 2 ? units[0].facing : dist > 4 ? Math.atan2(g.x - cx, g.z - cz) : groupFacing;
    const rot = facing - groupFacing;
    const c = Math.cos(rot), s = Math.sin(rot);
    for (const u of units) {
      const ox = u.x - cx, oz = u.z - cz;
      const rx = ox * c + oz * s, rz = -ox * s + oz * c;
      this.place(u.index, g.x + rx, g.z + rz, units.length === 1 ? facing : u.facing + rot, u.files, run);
    }
  }

  private place(unit: UnitIndex, x: number, z: number, facing: number, files: number, run: boolean): void {
    if (this.phase === 'deploy') {
      const b = this.deployBounds;
      if (b) { x = Math.max(-b.xMax, Math.min(b.xMax, x)); z = Math.max(b.zMin, Math.min(b.zMax, z)); }
      this.onDeployMove?.(unit, x, z, facing, files);
      this.onOrder?.();
      return;
    }
    const order: Order = { kind: 'move', x, z, facing, files, run };
    this.issue({ type: 'order', side: this.side, units: [unit], order });
  }

  private attack(target: UnitIndex, run: boolean): void {
    const units = this.selectedMine().map((u) => u.index);
    this.issue({ type: 'order', side: this.side, units, order: { kind: 'attack', target, run } });
  }

  onOrder: (() => void) | null = null;

  issue(command: Command): void {
    this.session.issue(command);
    this.onOrder?.();
    this.lastOrderAt = performance.now();
  }
  lastOrderAt = 0;

  private key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    const sel = this.selectedMine().map((u) => u.index);
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.code === 'KeyA') { e.preventDefault(); this.selection.set(this.units().filter((u) => this.mine(u)).map((u) => u.index)); return; }
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (digit) {
      const n = Number(digit[1]);
      if (ctrl) { e.preventDefault(); this.selection.groups.set(n, sel); } else if (this.selection.groups.has(n)) this.selection.set(this.selection.groups.get(n)!);
      return;
    }
    if (this.phase !== 'battle') return;
    if (e.code === 'Backspace') { e.preventDefault(); if (sel.length) this.issue({ type: 'order', side: this.side, units: sel, order: { kind: 'halt' } }); }
    if (e.code === 'KeyF' && sel.length) this.toggle('fireAtWill', sel);
    if (e.code === 'KeyX' && sel.length) this.toggle('skirmish', sel);
    if (e.code === 'KeyG' && sel.length) this.toggle('guard', sel);
  }

  toggle(flag: 'fireAtWill' | 'skirmish' | 'guard', units: UnitIndex[]): void {
    const views = units.map((u) => this.units()[u]);
    const value = !views.every((v) => v[flag]);
    this.issue({ type: flag, side: this.side, units, value });
  }

  /** Writes selection, hover and order-preview markers for this frame. */
  updateHighlights(): void {
    const hl = this.renderer.highlight;
    hl.clear();
    for (const u of this.selection.units) hl.set(u, SELECT_COLOR);
    if (this.hover !== null && !hl.has(this.hover)) {
      const u = this.units()[this.hover];
      hl.set(this.hover, u.side === this.side ? HOVER_COLOR : ENEMY_COLOR);
    }
  }

  /** Ghost slot markers for a formation being dragged, and destinations of selected units' move orders. */
  drawGhosts(): void {
    const m = this.renderer.markers;
    const targets = this.selectedMine().flatMap((u) => u.order.kind === 'move' && Math.hypot(u.order.x - u.x, u.order.z - u.z) > 3
      ? [{ unit: u.index, x: u.order.x, z: u.order.z, facing: u.order.facing, files: u.order.files ?? u.files, dim: true }] : []);
    for (const g of [...this.ghost.map((x) => ({ ...x, dim: false })), ...targets]) {
      const u = this.units()[g.unit];
      const files = g.files, ranks = Math.ceil(u.alive / files);
      const [sx, sz] = u.def.spacing;
      const c = Math.cos(g.facing), s = Math.sin(g.facing);
      for (let r = 0; r < ranks; r += Math.max(1, Math.floor(ranks / 4))) for (let f = 0; f < files; f += Math.max(1, Math.floor(files / 24))) {
        const lx = (f - (files - 1) / 2) * sx, lz = -r * sz;
        const x = g.x + lx * c + lz * s, z = g.z - lx * s + lz * c;
        m.add(x, this.stage.world.heightFast(x, z), z, g.dim ? 0.55 : 0.8, g.dim ? 0x6f9a4e : GHOST_COLOR);
      }
    }
  }
}

