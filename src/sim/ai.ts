import type { Battle } from './battle';
import type { AbilityId, BattleView, Command, Order, Side, UnitView } from './types';
import { clamp, cos, facingOf, sin, sq } from './math';

const THINK_INTERVAL = 0.5;
const ENGAGE_RANGE = 70;
const CHARGE_RANGE = 35;
const MAX_MISSILE_WAIT = 150;
const CAV_MELEE_LIMIT = 15;
const CAV_WITHDRAW = 6;

type Role = 'line' | 'missile' | 'cavalry' | 'general';

interface Frame {
  readonly fx: number;
  readonly fz: number;
  /** Right of the facing direction, for lateral offsets along the line. */
  readonly rx: number;
  readonly rz: number;
  readonly cx: number;
  readonly cz: number;
}

const active = (u: UnitView): boolean => !u.gone && u.moraleState !== 'routing' && u.moraleState !== 'shattered';
const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.sqrt(sq(a.x - b.x) + sq(a.z - b.z));

function roleOf(u: UnitView): Role {
  if (u.isGeneral) return 'general';
  if (u.def.cls === 'cavalry') return 'cavalry';
  if (u.def.cls === 'missile') return 'missile';
  return 'line';
}

function centroid(units: readonly UnitView[]): { x: number; z: number } | null {
  let x = 0, z = 0, n = 0;
  for (const u of units) {
    x += u.x * u.alive;
    z += u.z * u.alive;
    n += u.alive;
  }
  return n > 0 ? { x: x / n, z: z / n } : null;
}

/**
 * Rome II style battle AI. Holds a line, lets missiles work when it out-shoots the enemy,
 * otherwise advances; cavalry hunts missiles and hits engaged units in the rear.
 * Deterministic: no randomness, iterates units in index order.
 */
export class BattleAI {
  readonly side: Side;
  private nextThink = 0;
  private lateral: number[] = [];
  private depth: number[] = [];
  private engagedSince: number[] = [];
  private withdrawUntil: number[] = [];
  private initialized = false;

  constructor(side: Side) {
    this.side = side;
  }

  think(view: BattleView, battle: Battle): Command[] {
    if (view.result || view.seconds < this.nextThink) return [];
    this.nextThink = view.seconds + THINK_INTERVAL;
    const cmds: Command[] = [];
    const mine = view.units.filter((u) => u.side === this.side);
    const enemies = view.units.filter((u) => u.side !== this.side && active(u));
    if (enemies.length === 0 || !mine.some(active)) return cmds;

    const frame = this.frame(mine, enemies);
    if (!this.initialized) this.init(view, mine, frame, cmds);

    const myMissiles = mine.filter((u) => active(u) && roleOf(u) === 'missile' && u.ammo > 0);
    const enemyMissiles = enemies.filter((u) => roleOf(u) === 'missile' && u.ammo > 0);
    const power = (us: readonly UnitView[]): number => us.reduce((s, u) => s + u.alive * (u.def.missile?.range ?? 0), 0);
    const enemyMelee = enemies.filter((u) => roleOf(u) === 'line' || roleOf(u) === 'cavalry');
    const closest = enemyMelee.reduce((m, e) => Math.min(m, dist(e, { x: frame.cx, z: frame.cz })), Infinity);
    const hold = power(myMissiles) > power(enemyMissiles) * 1.15 && view.seconds < MAX_MISSILE_WAIT && closest > 110;

    for (const u of mine) {
      if (!active(u) || u.moraleState === 'rallying') continue;
      switch (roleOf(u)) {
        case 'line':
          this.line(u, enemies, frame, hold, cmds, battle);
          break;
        case 'missile':
          this.missile(u, enemies, frame, cmds, battle);
          break;
        case 'cavalry':
          this.cavalry(u, view, enemies, frame, cmds, battle);
          break;
        case 'general':
          this.general(u, mine, enemies, frame, cmds, battle);
          break;
      }
      // A unit that was just given a new order is judged again next think, against that order.
      if (!cmds.some((c) => c.type === 'order' && c.units.includes(u.index))) this.abilities(u, mine, enemies, view, cmds);
    }
    return cmds;
  }

  private frame(mine: readonly UnitView[], enemies: readonly UnitView[]): Frame {
    const line = mine.filter((u) => active(u) && roleOf(u) === 'line');
    const me = centroid(line.length ? line : mine.filter(active)) ?? { x: 0, z: 0 };
    const them = centroid(enemies) ?? { x: 0, z: 0 };
    let fx = them.x - me.x, fz = them.z - me.z;
    const l = Math.sqrt(fx * fx + fz * fz) || 1;
    fx /= l;
    fz /= l;
    // The line's anchor is where its deployment center would be: when only the left wing survives,
    // the center lies to its right, not on top of it. Otherwise lateral slots drift the survivors sideways.
    const used = line.length ? line : mine.filter(active);
    let lat = 0, dep = 0, n = 0;
    if (this.initialized)
      for (const u of used) {
        lat += this.lateral[u.index] * u.alive;
        dep += this.depth[u.index] * u.alive;
        n += u.alive;
      }
    if (n > 0) {
      lat /= n;
      dep /= n;
    }
    return { fx, fz, rx: fz, rz: -fx, cx: me.x - fz * lat - fx * dep, cz: me.z + fx * lat - fz * dep };
  }

  private init(view: BattleView, mine: readonly UnitView[], f: Frame, cmds: Command[]): void {
    this.initialized = true;
    const n = view.units.length;
    this.lateral = new Array<number>(n).fill(0);
    this.depth = new Array<number>(n).fill(0);
    this.engagedSince = new Array<number>(n).fill(-1);
    this.withdrawUntil = new Array<number>(n).fill(-1);
    for (const u of mine) {
      const dx = u.x - f.cx, dz = u.z - f.cz;
      this.lateral[u.index] = dx * f.rx + dz * f.rz;
      this.depth[u.index] = dx * f.fx + dz * f.fz;
    }
    const missiles = mine.filter((u) => roleOf(u) === 'missile').map((u) => u.index);
    if (missiles.length) {
      cmds.push({ type: 'fireAtWill', side: this.side, units: missiles, value: true });
      cmds.push({ type: 'skirmish', side: this.side, units: missiles, value: true });
    }
  }

  /** Issues an order only when it differs meaningfully from the last one, so units are not reset every think. */
  private order(u: UnitView, o: Order, cmds: Command[], battle: Battle): void {
    let next = o;
    if (next.kind === 'move') {
      const h = battle.halfSize - 25;
      next = { ...next, x: clamp(next.x, -h, h), z: clamp(next.z, -h, h) };
    }
    const prev = u.order;
    if (prev.kind === next.kind) {
      if (next.kind === 'halt') return;
      if (next.kind === 'attack' && prev.kind === 'attack' && prev.target === next.target && prev.run === next.run) return;
      if (next.kind === 'move' && prev.kind === 'move' && prev.run === next.run && sq(prev.x - next.x) + sq(prev.z - next.z) < 9 && Math.abs(prev.facing - next.facing) < 0.2) return;
    }
    cmds.push({ type: 'order', side: this.side, units: [u.index], order: next });
  }

  /** Rome II AI habits: formations against the threat in front of them, timed abilities at the moment of contact. */
  private abilities(u: UnitView, mine: readonly UnitView[], enemies: readonly UnitView[], view: BattleView, cmds: Command[]): void {
    const slot = (id: AbilityId) => u.abilities.find((a) => a.id === id);
    const toggle = (id: AbilityId, on: boolean): void => {
      const a = slot(id);
      if (a && (a.phase === 'active') !== on && a.phase !== 'cooldown') cmds.push({ type: 'ability', side: this.side, units: [u.index], ability: id });
    };
    const fire = (id: AbilityId): void => {
      if (slot(id)?.phase === 'ready') cmds.push({ type: 'ability', side: this.side, units: [u.index], ability: id });
    };
    const near = (list: readonly UnitView[], r: number): UnitView[] => list.filter((e) => dist(u, e) < r);
    const target = u.order.kind === 'attack' ? view.units[u.order.target] : null;

    if (slot('testudo')) {
      const shooters = enemies.filter((e) => e.ammo > 0 && e.def.cls === 'missile' && dist(u, e) < (e.def.missile?.range ?? 0) + 10);
      const melee = near(enemies.filter((e) => e.def.cls !== 'missile'), 45);
      toggle('testudo', !u.engaged && melee.length === 0 && shooters.reduce((n, e) => n + e.alive, 0) >= 60);
    }
    if (slot('shield_wall')) toggle('shield_wall', near(enemies.filter((e) => e.def.cls === 'cavalry'), slot('shield_wall')!.phase === 'active' ? 90 : 70).length > 0);
    if (slot('wedge')) {
      const k = u.index;
      const grinding = u.engaged && this.engagedSince[k] >= 0 && view.seconds - this.engagedSince[k] > 4;
      toggle('wedge', !!target && !grinding && (u.engaged || dist(u, target) < 120));
    }
    if (slot('warcry') && target && !u.engaged && dist(u, target) < 35) fire('warcry');
    if (slot('inspire') && near(mine.filter((m) => m !== u && active(m) && m.engaged), 50).length >= 2) fire('inspire');
    if (slot('rally') && near(mine.filter((m) => m.moraleState === 'routing'), 60).length >= 2) fire('rally');
  }

  /** Our line is gone but we are still the stronger army: everything left goes forward. */
  private mopUp(battle: Battle): boolean {
    const v = battle.view();
    const line = v.units.some((m) => m.side === this.side && active(m) && roleOf(m) === 'line');
    return !line && v.strength[this.side] > v.strength[1 - this.side];
  }

  private facing(f: Frame): number {
    return facingOf(f.fx, f.fz);
  }

  private nearest(u: UnitView, list: readonly UnitView[], score: (e: UnitView, d: number) => number = (_, d) => d): UnitView | null {
    let best: UnitView | null = null, bestS = Infinity;
    for (const e of list) {
      const s = score(e, dist(u, e));
      if (s < bestS) {
        bestS = s;
        best = e;
      }
    }
    return best;
  }

  private line(u: UnitView, enemies: readonly UnitView[], f: Frame, hold: boolean, cmds: Command[], battle: Battle): void {
    const cur = u.order.kind === 'attack' ? battle.view().units[u.order.target] : null;
    if (u.engaged && cur && active(cur)) return;
    if (u.engaged) {
      // Never walk away from a fight: switch to whoever is closest.
      const foe = this.nearest(u, enemies);
      if (foe) this.order(u, { kind: 'attack', target: foe.index, run: false }, cmds, battle);
      return;
    }
    const target = this.nearest(u, enemies, (e, d) => d - (e.def.cls === 'infantry' ? 12 : 0) + (e.def.cls === 'cavalry' ? 15 : 0));
    if (target && (dist(u, target) < ENGAGE_RANGE || !hold && enemies.every((e) => e.def.cls !== 'infantry'))) {
      this.order(u, { kind: 'attack', target: target.index, run: dist(u, target) < CHARGE_RANGE }, cmds, battle);
      return;
    }
    if (hold) return;
    const step = 40;
    const x = f.cx + f.fx * (step + this.depth[u.index]) + f.rx * this.lateral[u.index];
    const z = f.cz + f.fz * (step + this.depth[u.index]) + f.rz * this.lateral[u.index];
    this.order(u, { kind: 'move', x, z, facing: this.facing(f), run: false }, cmds, battle);
  }

  private missile(u: UnitView, enemies: readonly UnitView[], f: Frame, cmds: Command[], battle: Battle): void {
    const range = u.def.missile?.range ?? 0;
    const threat = enemies.some((e) => e.def.cls !== 'missile' && dist(u, e) < 55);
    if (u.ammo > 0) {
      if (threat) return; // skirmish mode is pulling us back
      // With no battle line left on either side, the stronger army closes in to finish it.
      const finish = this.mopUp(battle) ? this.nearest(u, enemies) : null;
      const target = this.nearest(u, enemies.filter((e) => !e.engaged && dist(u, e) < range), (e, d) => d - e.def.cost / 30) ?? finish;
      if (target) {
        this.order(u, { kind: 'attack', target: target.index, run: false }, cmds, battle);
        return;
      }
      const enemyNear = enemies.some((e) => e.def.cls !== 'missile' && dist(e, { x: f.cx, z: f.cz }) < 90);
      const ahead = enemyNear ? -30 : 25;
      const x = f.cx + f.fx * ahead + f.rx * this.lateral[u.index];
      const z = f.cz + f.fz * ahead + f.rz * this.lateral[u.index];
      this.order(u, { kind: 'move', x, z, facing: this.facing(f), run: false }, cmds, battle);
      return;
    }
    const winning = battle.view().strength[this.side] > battle.view().strength[1 - this.side];
    const fighting = this.nearest(u, enemies.filter((e) => e.engaged && dist(u, e) < 150)) ?? (winning ? this.nearest(u, enemies) : null);
    if (fighting) {
      this.order(u, { kind: 'attack', target: fighting.index, run: true }, cmds, battle);
      return;
    }
    const x = f.cx - f.fx * 35 + f.rx * this.lateral[u.index];
    const z = f.cz - f.fz * 35 + f.rz * this.lateral[u.index];
    this.order(u, { kind: 'move', x, z, facing: this.facing(f), run: false }, cmds, battle);
  }

  private cavalry(u: UnitView, view: BattleView, enemies: readonly UnitView[], f: Frame, cmds: Command[], battle: Battle): void {
    const now = view.seconds;
    const k = u.index;
    if (now < this.withdrawUntil[k]) return;
    if (u.engaged) {
      if (this.engagedSince[k] < 0) this.engagedSince[k] = now;
      const cur = u.order.kind === 'attack' ? view.units[u.order.target] : null;
      // Cycle charge: pull out of a grinding melee and hit again to regain the charge bonus.
      if (cur && active(cur) && now - this.engagedSince[k] > CAV_MELEE_LIMIT && u.fatigueState !== 'exhausted') {
        const dx = u.x - cur.x, dz = u.z - cur.z;
        const d = Math.sqrt(dx * dx + dz * dz) || 1;
        this.withdrawUntil[k] = now + CAV_WITHDRAW;
        this.engagedSince[k] = -1;
        this.order(u, { kind: 'move', x: u.x + (dx / d) * 60, z: u.z + (dz / d) * 60, facing: facingOf(-dx, -dz), run: true }, cmds, battle);
      }
      return;
    }
    this.engagedSince[k] = -1;

    const braced = enemies.filter((e) => e.def.attributes.includes('brace') && !e.engaged);
    const guarded = (e: UnitView): boolean => braced.some((b) => b !== e && dist(b, e) < 25);
    const target = this.nearest(u, enemies, (e, d) => {
      if (e.def.attributes.includes('brace') && !e.engaged) return Infinity;
      let base: number;
      if (e.def.cls === 'missile') base = guarded(e) ? Infinity : 0;
      else if (e.engaged) base = 30;
      else if (e.def.cls === 'cavalry') base = e.isGeneral ? 50 : 70;
      else base = 160;
      return base + d * 0.5;
    });
    const winning = view.strength[this.side] > view.strength[1 - this.side];
    if ((!target || dist(u, target) > 400) && winning) {
      // Mopping up: ride down whatever is left, even if it is braced.
      const any = this.nearest(u, enemies);
      if (any) {
        this.order(u, { kind: 'attack', target: any.index, run: dist(u, any) < 80 }, cmds, battle);
        return;
      }
    }
    if (!target || dist(u, target) > 400) {
      const x = f.cx + f.fx * this.depth[k] + f.rx * this.lateral[k];
      const z = f.cz + f.fz * this.depth[k] + f.rz * this.lateral[k];
      this.order(u, { kind: 'move', x, z, facing: this.facing(f), run: false }, cmds, battle);
      return;
    }
    if (target.engaged || target.def.cls === 'infantry') {
      // Go around to the target's rear, then charge.
      const tfx = sin(target.facing), tfz = cos(target.facing);
      const behind = (u.x - target.x) * tfx + (u.z - target.z) * tfz;
      const rearX = target.x - tfx * 40, rearZ = target.z - tfz * 40;
      if (behind > -15 && dist(u, { x: rearX, z: rearZ }) > 20) {
        const side = (u.x - target.x) * tfz - (u.z - target.z) * tfx >= 0 ? 1 : -1;
        const wx = target.x + tfz * side * 45 - tfx * 10, wz = target.z - tfx * side * 45 - tfz * 10;
        const goal = behind > 5 ? { x: wx, z: wz } : { x: rearX, z: rearZ };
        this.order(u, { kind: 'move', x: goal.x, z: goal.z, facing: facingOf(target.x - goal.x, target.z - goal.z), run: true }, cmds, battle);
        return;
      }
    }
    this.order(u, { kind: 'attack', target: target.index, run: true }, cmds, battle);
  }

  private general(u: UnitView, mine: readonly UnitView[], enemies: readonly UnitView[], f: Frame, cmds: Command[], battle: Battle): void {
    if (u.engaged) {
      if (this.engagedSince[u.index] < 0) this.engagedSince[u.index] = battle.view().seconds;
      return;
    }
    this.engagedSince[u.index] = -1;
    const lastStand = !mine.some((m) => m !== u && active(m)) || this.mopUp(battle);
    const threat = this.nearest(u, enemies.filter((e) => dist(u, e) < 30 || lastStand));
    if (threat) {
      this.order(u, { kind: 'attack', target: threat.index, run: true }, cmds, battle);
      return;
    }
    const fighting = mine.filter((m) => m !== u && active(m) && m.engaged);
    const c = centroid(fighting) ?? { x: f.cx, z: f.cz };
    const x = c.x - f.fx * 35, z = c.z - f.fz * 35;
    this.order(u, { kind: 'move', x, z, facing: this.facing(f), run: dist(u, { x, z }) > 60 }, cmds, battle);
  }
}
