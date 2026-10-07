import {
  Anim,
  DT,
  type BattleEvent,
  type BattleResult,
  type BattleSetup,
  type BattleView,
  type Command,
  type AbilityId,
  type FatigueState,
  type MoraleState,
  type Order,
  type ProjectileView,
  type Side,
  type SoldierView,
  type UnitDef,
  type UnitView,
} from './types';
import { unitDef } from './units';
import { AbilitySlot, INSPIRE_RADIUS, RALLY_RADIUS, WARCRY_RADIUS, stanceOf, type Stance } from './abilities';
import { makeTerrain, type Terrain } from './terrain';
import { SpatialGrid } from './grid';
import { NavGrid, type Footprint } from './nav';
import { Rng, clamp, cos, facingOf, sin, sq, turnToward, wrapAngle } from './math';

const G = 9.81;
const CELL = 2;
const DIE_TIME = 1.2;
const SWING_TIME = 0.9;
const THROW_TIME = 0.8;
const CHARGE_TIME = 8;
const MAX_PROJECTILES = 16384;
const PROJECTILE_KIND = { javelin: 0, arrow: 1, sling: 2 } as const;
const HIT_RADIUS = 0.45;
/** Global damage scale that sets how long melee lasts; 1 kills in seconds, Rome II fights last about a minute. */
const DAMAGE_SCALE = 0.5;
const BODY_HEIGHT = 1.8;
const GENERAL_HP_MULT = 3;
/** Skirmishers start falling back when enemy melee troops come this close. */
const SKIRMISH_DISTANCE = 55;
const MAX_WAYPOINTS = 32;
/** Ticks between rebuilds of the navigation grid, and the most route plans run in one tick. */
const NAV_REBUILD_TICKS = 10;
const PLANS_PER_TICK = 3;

const FATIGUE_LIMITS = [0.2, 0.4, 0.6, 0.8] as const;
const FATIGUE_STATES: readonly FatigueState[] = ['fresh', 'active', 'winded', 'tired', 'exhausted'];
const FATIGUE_COMBAT = [1, 1, 0.94, 0.86, 0.76] as const;
const FATIGUE_SPEED = [1, 1, 0.95, 0.88, 0.8] as const;
const FATIGUE_MORALE = [0, 0, -3, -7, -12] as const;

const HALT: Order = { kind: 'halt' };

/** Decay per tick so that a counter forgets with the given time constant. */
const decay = (tau: number): number => 1 - DT / tau;
const RATE_DECAY = decay(10);
const HIT_DECAY = decay(4);

class UnitState implements UnitView {
  readonly index: number;
  readonly def: UnitDef;
  readonly side: Side;
  readonly isGeneral: boolean;
  readonly startMen: number;
  readonly start: number;
  readonly end: number;
  alive: number;
  kills = 0;
  x: number;
  z: number;
  facing: number;
  files: number;
  morale: number;
  moraleState: MoraleState = 'steady';
  fatigue = 0;
  fatigueState: FatigueState = 'fresh';
  ammo: number;
  order: Order = HALT;
  engaged = false;
  fireAtWill: boolean;
  skirmish = false;
  guard = false;
  gone = false;

  // Formation anchor: where the block's center is meant to be and which way it faces.
  ax: number;
  az: number;
  sinF = 0;
  cosF = 1;
  anchorSpeed = 0;
  slotOwner: Int32Array;
  slotCount: number;

  radius: number;
  readonly abilities: AbilitySlot[];
  stance: Stance;
  /** Set each morale pass: a friendly general's inspire covers this unit. */
  inspired = false;
  /** Skirmish withdrawal runs under the visible order instead of replacing it. */
  retreatT = 0;
  retreatX = 0;
  retreatZ = 0;
  /** Planned route as x,z waypoints; the last one is the goal it was planned for. */
  readonly path = new Float32Array(2 * MAX_WAYPOINTS);
  pathLen = 0;
  pathIdx = 0;
  /** Goal of the last plan attempt, successful or not. */
  planGX = 1e9;
  planGZ = 1e9;
  /** How far a man may leave his slot to fight. */
  readonly leash: number;
  readonly reach: number;
  readonly accel: number;
  readonly turnRate: number;
  readonly isCav: boolean;
  readonly brace: boolean;
  readonly encourage: boolean;
  readonly frighten: boolean;
  readonly spear: boolean;

  fatigueIdx = 0;
  speed = 0;
  fighting = 0;
  slotError = 0;
  slotErrSum = 0;
  fireTarget = -1;
  inRange = false;
  lastVolley = -1e9;
  chargeReady = false;
  chargeArmed = 0;
  chargeSerial = 0;
  chargeT = 0;
  chargeWindow = 0;
  routCount = 0;
  routT = 0;
  rallyT = 0;
  lossRate = 0;
  killRate = 0;
  flankHits = 0;
  rearHits = 0;
  moraleTarget: number;
  fleeX = 0;
  fleeZ = 0;
  leftCount = 0;
  wasEngaged = false;

  constructor(index: number, def: UnitDef, side: Side, isGeneral: boolean, men: number, start: number, x: number, z: number, facing: number, files: number) {
    this.index = index;
    this.def = def;
    this.side = side;
    this.isGeneral = isGeneral;
    this.startMen = men;
    this.alive = men;
    this.start = start;
    this.end = start + men;
    this.x = this.ax = x;
    this.z = this.az = z;
    this.facing = facing;
    this.files = files;
    this.morale = this.moraleTarget = def.leadership;
    this.ammo = def.missile ? def.missile.ammo : 0;
    this.fireAtWill = def.cls === 'missile';
    this.slotOwner = new Int32Array(men);
    this.slotCount = men;
    this.isCav = def.cls === 'cavalry';
    this.abilities = (def.abilities ?? []).map((id) => new AbilitySlot(id));
    this.stance = stanceOf(def, this.abilities);
    this.radius = this.stance.radius;
    this.leash = this.isCav ? 9 : 5;
    this.spear = def.role === 'spear';
    this.reach = this.spear ? 1.1 : this.isCav ? 1.0 : 0.75;
    this.accel = this.isCav ? 5 : 7;
    this.turnRate = this.isCav ? 3.5 : 7;
    this.brace = def.attributes.includes('brace');
    this.encourage = def.attributes.includes('encourage');
    this.frighten = def.attributes.includes('frighten');
  }

  get fleeing(): boolean {
    return this.moraleState === 'routing' || this.moraleState === 'shattered';
  }

  get ranks(): number {
    return Math.max(1, Math.ceil(this.slotCount / this.files));
  }

  get depth(): number {
    return this.ranks * this.stance.spacing[1];
  }

  get width(): number {
    return Math.min(this.files, this.slotCount) * this.stance.spacing[0];
  }

  /** Radius of a circle around the formation, for pathing around it. */
  get footprint(): number {
    return Math.sqrt(this.width * this.width + this.depth * this.depth) / 2;
  }

  chargeBonusNow(): number {
    return this.chargeT > 0 ? (this.def.chargeBonus * this.stance.chargeMul * this.chargeT) / CHARGE_TIME : 0;
  }

  ability(id: AbilityId): AbilitySlot | undefined {
    return this.abilities.find((a) => a.id === id);
  }
}

/** 0 below lo, 1 above hi, linear between. */
function ramp(v: number, lo: number, hi: number): number {
  return v <= lo ? 0 : v >= hi ? 1 : (v - lo) / (hi - lo);
}

export function defaultFiles(def: UnitDef, men: number): number {
  const depth = def.cls === 'cavalry' ? 3 : def.cls === 'missile' ? 4 : 5;
  return Math.max(1, Math.ceil(men / depth));
}

/** Bilinear height cache: terrain.height costs ~0.17 us, too slow for every projectile every tick. */
class HeightField {
  private readonly data: Float32Array;
  private readonly dim: number;
  private readonly origin: number;
  private static readonly STEP = 4;
  constructor(terrain: Terrain, halfSize: number) {
    const step = HeightField.STEP;
    this.origin = -halfSize - 2 * step;
    this.dim = Math.ceil((2 * halfSize + 4 * step) / step) + 1;
    this.data = new Float32Array(this.dim * this.dim);
    for (let j = 0; j < this.dim; j++)
      for (let i = 0; i < this.dim; i++) this.data[j * this.dim + i] = terrain.height(this.origin + i * step, this.origin + j * step);
  }
  at(x: number, z: number): number {
    const fx = clamp((x - this.origin) / HeightField.STEP, 0, this.dim - 1.001);
    const fz = clamp((z - this.origin) / HeightField.STEP, 0, this.dim - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const d = this.data, k = j * this.dim + i;
    const a = d[k] + (d[k + 1] - d[k]) * tx;
    const b = d[k + this.dim] + (d[k + this.dim + 1] - d[k + this.dim]) * tx;
    return a + (b - a) * tz;
  }
}

interface MutableBattleView {
  tick: number;
  seconds: number;
  soldiers: SoldierView;
  projectiles: ProjectileView & { count: number };
  units: readonly UnitView[];
  events: BattleEvent[];
  result: BattleResult | null;
  strength: [number, number];
}

export class Battle {
  readonly setup: BattleSetup;
  readonly terrain: Terrain;
  readonly halfSize: number;
  private readonly heights: HeightField;
  private readonly rng: Rng;
  private readonly grid: SpatialGrid;
  private readonly units: UnitState[] = [];
  private readonly generalSoldier: [number, number] = [-1, -1];
  private readonly generalAlive: [boolean, boolean] = [false, false];
  private readonly out: MutableBattleView;
  private tick = 0;
  private readonly nav: NavGrid;
  private plansLeft = 0;
  private startStrength: [number, number] = [1, 1];

  // Soldiers, struct of arrays. x/z/facing/anim/animTime/unit/alive/left are shared with the view.
  readonly n: number;
  private readonly sx: Float32Array;
  private readonly sz: Float32Array;
  private readonly svx: Float32Array;
  private readonly svz: Float32Array;
  private readonly sfacing: Float32Array;
  private readonly shp: Float32Array;
  private readonly sanim: Uint8Array;
  private readonly sanimT: Float32Array;
  private readonly sunit: Uint16Array;
  private readonly salive: Uint8Array;
  private readonly sleft: Uint8Array;
  private readonly starget: Int32Array;
  private readonly scd: Float32Array;
  private readonly sstun: Float32Array;
  private readonly smcd: Float32Array;
  private readonly sammo: Uint8Array;
  private readonly sslot: Int32Array;
  private readonly ssearch: Uint8Array;
  private readonly simpact: Uint16Array;
  private readonly srad: Float32Array;
  private readonly smass: Float32Array;

  // Projectiles, struct of arrays, packed in [0, pcount).
  private pcount = 0;
  private readonly px = new Float32Array(MAX_PROJECTILES);
  private readonly py = new Float32Array(MAX_PROJECTILES);
  private readonly pz = new Float32Array(MAX_PROJECTILES);
  private readonly pvx = new Float32Array(MAX_PROJECTILES);
  private readonly pvy = new Float32Array(MAX_PROJECTILES);
  private readonly pvz = new Float32Array(MAX_PROJECTILES);
  private readonly pkind = new Uint8Array(MAX_PROJECTILES);
  private readonly powner = new Uint16Array(MAX_PROJECTILES);
  private readonly page = new Uint16Array(MAX_PROJECTILES);

  constructor(setup: BattleSetup) {
    this.setup = setup;
    this.halfSize = setup.halfSize;
    this.terrain = makeTerrain(setup.mapSeed);
    this.heights = new HeightField(this.terrain, setup.halfSize);
    this.rng = new Rng(setup.seed);

    let total = 0;
    for (const army of setup.armies) for (const d of army.units) total += d.men ?? unitDef(d.defId).men;
    this.n = total;
    this.sx = new Float32Array(total);
    this.sz = new Float32Array(total);
    this.svx = new Float32Array(total);
    this.svz = new Float32Array(total);
    this.sfacing = new Float32Array(total);
    this.shp = new Float32Array(total);
    this.sanim = new Uint8Array(total);
    this.sanimT = new Float32Array(total);
    this.sunit = new Uint16Array(total);
    this.salive = new Uint8Array(total);
    this.sleft = new Uint8Array(total);
    this.starget = new Int32Array(total).fill(-1);
    this.scd = new Float32Array(total);
    this.sstun = new Float32Array(total);
    this.smcd = new Float32Array(total);
    this.sammo = new Uint8Array(total);
    this.sslot = new Int32Array(total);
    this.ssearch = new Uint8Array(total);
    this.simpact = new Uint16Array(total);
    this.srad = new Float32Array(total);
    this.smass = new Float32Array(total);
    this.grid = new SpatialGrid(setup.halfSize, CELL, total);
    this.nav = new NavGrid(setup.halfSize);

    let next = 0;
    setup.armies.forEach((army, s) => {
      const side = s as Side;
      army.units.forEach((d, k) => {
        const def = unitDef(d.defId);
        const men = Math.max(1, Math.round(d.men ?? def.men));
        const files = clamp(Math.round(d.files ?? defaultFiles(def, men)), 1, men);
        const u = new UnitState(this.units.length, def, side, army.general === k, men, next, d.x, d.z, wrapAngle(d.facing), files);
        this.units.push(u);
        this.updateAnchorTrig(u);
        for (let i = u.start; i < u.end; i++) {
          const slot = i - u.start;
          u.slotOwner[slot] = i;
          this.sslot[i] = slot;
          this.sunit[i] = u.index;
          this.srad[i] = u.radius;
          this.smass[i] = def.mass;
          this.salive[i] = 1;
          this.shp[i] = def.hp;
          this.sfacing[i] = u.facing;
          this.sammo[i] = def.missile ? def.missile.ammo : 0;
          this.scd[i] = this.rng.next() * 2;
          this.smcd[i] = this.rng.next() * 1.5;
          this.ssearch[i] = i & 7;
          this.slotPos(u, slot);
          this.sx[i] = this.slotX;
          this.sz[i] = this.slotZ;
        }
        if (u.isGeneral) {
          this.generalSoldier[side] = u.start;
          this.generalAlive[side] = true;
          this.shp[u.start] = def.hp * GENERAL_HP_MULT;
        }
        next = u.end;
      });
    });

    const soldiers: SoldierView = {
      count: this.n,
      x: this.sx,
      z: this.sz,
      facing: this.sfacing,
      anim: this.sanim,
      animTime: this.sanimT,
      unit: this.sunit,
      alive: this.salive,
      left: this.sleft,
    };
    this.out = {
      tick: 0,
      seconds: 0,
      soldiers,
      projectiles: { count: 0, x: this.px, y: this.py, z: this.pz, vx: this.pvx, vy: this.pvy, vz: this.pvz, kind: this.pkind },
      units: this.units,
      events: [],
      result: null,
      strength: [0, 0],
    };
    this.updateUnitAggregates();
    this.startStrength = this.computeStrength();
    this.out.strength = this.startStrength;
    for (const u of this.units) {
      u.morale = u.moraleTarget = this.moraleTarget(u);
      this.updateMoraleState(u);
    }
    this.out.strength = this.computeStrength();
  }

  view(): BattleView {
    return this.out;
  }

  /** Ground height used for projectiles, exposed so callers share the sim's notion of ground. */
  groundAt(x: number, z: number): number {
    return this.heights.at(x, z);
  }

  step(commands: readonly Command[]): void {
    if (this.out.result) return;
    this.out.events.length = 0;
    for (const c of commands) this.applyCommand(c);
    this.grid.build(this.sx, this.sz, this.salive, this.n);
    if (this.tick % NAV_REBUILD_TICKS === 0) this.rebuildNav();
    this.plansLeft = PLANS_PER_TICK;
    for (const u of this.units) this.unitPre(u);
    this.stepSoldiers();
    this.separate();
    this.stepProjectiles();
    this.tick++;
    this.out.tick = this.tick;
    this.out.seconds = this.tick * DT;
    this.updateUnitAggregates();
    for (const u of this.units) this.unitPost(u);
    this.out.strength = this.computeStrength();
    this.checkVictory();
  }

  // ---------------------------------------------------------------- commands

  private applyCommand(c: Command): void {
    for (const idx of c.units) {
      const u = this.units[idx];
      if (!u || u.side !== c.side || u.gone) continue;
      switch (c.type) {
        case 'fireAtWill':
          u.fireAtWill = c.value;
          break;
        case 'skirmish':
          u.skirmish = c.value;
          break;
        case 'guard':
          u.guard = c.value;
          break;
        case 'order':
          if (u.fleeing) break;
          this.applyOrder(u, c.order);
          break;
        case 'ability':
          this.useAbility(u, c.ability);
          break;
      }
    }
  }

  private applyOrder(u: UnitState, o: Order): void {
    if (o.kind === 'attack') {
      const t = this.units[o.target];
      if (!t || t.side === u.side || t.gone) return;
    }
    const prev = u.order;
    if (o.kind === 'move' && o.files !== undefined) {
      const files = clamp(Math.round(o.files), 1, Math.max(1, u.alive));
      if (files !== u.files) {
        u.files = files;
        this.compactSlots(u);
      }
    }
    if (o.kind === 'halt') this.reformHere(u);
    else if (prev.kind !== o.kind) this.compactSlots(u);
    u.order = o;
  }

  // ---------------------------------------------------------------- abilities

  private useAbility(u: UnitState, id: AbilityId): void {
    const slot = u.ability(id);
    if (!slot || u.fleeing) return;
    const wasActive = slot.active;
    if (!slot.use()) return;
    if (id === 'rally') {
      for (const f of this.units)
        if (f.side === u.side && f.moraleState === 'routing' && !f.gone && sq(f.x - u.x) + sq(f.z - u.z) < RALLY_RADIUS * RALLY_RADIUS) this.rally(f);
    }
    this.restance(u);
    if (!wasActive) this.out.events.push({ type: 'ability', unit: u.index, ability: id });
  }

  /** Recomputes a unit's stance after its abilities change, resizing men for tighter formations. */
  private restance(u: UnitState): void {
    u.stance = stanceOf(u.def, u.abilities);
    if (u.radius !== u.stance.radius) {
      u.radius = u.stance.radius;
      for (let i = u.start; i < u.end; i++) this.srad[i] = u.radius;
    }
  }

  // ---------------------------------------------------------------- formation

  private updateAnchorTrig(u: UnitState): void {
    u.sinF = sin(u.facing);
    u.cosF = cos(u.facing);
  }

  private slotX = 0;
  private slotZ = 0;

  /** Writes the world position of a formation slot into slotX/slotZ. */
  private slotPos(u: UnitState, slot: number): void {
    const [sf, sr] = u.stance.spacing;
    let lx: number, lz: number;
    if (u.stance.shape === 'wedge') {
      // Wedge with the point forward: rank r holds 2r + 3 men, so ranks 0..r-1 hold r(r + 2).
      const rank = Math.floor(Math.sqrt(slot + 1)) - 1;
      const pos = slot - rank * (rank + 2);
      const ranks = Math.floor(Math.sqrt(Math.max(1, u.slotCount))) ;
      lx = (pos - (rank + 1)) * sf;
      lz = ((ranks - 1) / 2 - rank) * sr * 0.8;
    } else {
      const file = slot % u.files;
      const rank = Math.floor(slot / u.files);
      lx = (file - (u.files - 1) / 2) * sf;
      lz = ((u.ranks - 1) / 2 - rank) * sr;
    }
    this.slotX = u.ax + lx * u.cosF + lz * u.sinF;
    this.slotZ = u.az - lx * u.sinF + lz * u.cosF;
  }

  /** Halts the formation where its men now stand, so a scattered fight closes back into a block. */
  private reformHere(u: UnitState): void {
    if (u.alive > 0) {
      u.ax = u.x;
      u.az = u.z;
    }
    this.updateAnchorTrig(u);
    this.compactSlots(u);
  }

  /** Re-packs living soldiers into slots 0..alive-1, preserving their front-to-back order. */
  private compactSlots(u: UnitState): void {
    let k = 0;
    const owners = u.slotOwner;
    for (let s = 0; s < owners.length; s++) {
      const o = owners[s];
      if (o < 0) continue;
      owners[s] = -1;
      owners[k] = o;
      this.sslot[o] = k;
      k++;
    }
    u.slotCount = Math.max(1, k);
  }

  /** The man behind steps forward into a fallen man's slot, so holes drift to the rear rank. */
  private vacateSlot(u: UnitState, i: number): void {
    let s = this.sslot[i];
    const owners = u.slotOwner;
    if (owners[s] !== i) return;
    owners[s] = -1;
    const f = u.files;
    while (s + f < owners.length && owners[s + f] >= 0) {
      const o = owners[s + f];
      owners[s] = o;
      this.sslot[o] = s;
      owners[s + f] = -1;
      s += f;
    }
  }

  // ---------------------------------------------------------------- units, before soldiers move

  private unitPre(u: UnitState): void {
    if (u.gone) return;
    u.fatigueIdx = FATIGUE_STATES.indexOf(u.fatigueState);
    const fs = FATIGUE_SPEED[u.fatigueIdx];
    u.fighting = 0;
    u.slotErrSum = 0;
    u.chargeWindow -= DT;
    if (u.chargeT > 0) u.chargeT -= u.engaged ? DT : 3 * DT;
    let changed = false;
    for (const a of u.abilities) changed = a.tick(DT) || changed;
    if (changed) this.restance(u);
    const oldAx = u.ax, oldAz = u.az;

    if (u.fleeing) {
      if ((this.tick + u.index) % 10 === 0 || (u.fleeX === 0 && u.fleeZ === 0)) this.updateFleeDir(u);
      u.speed = u.def.runSpeed * fs;
      u.chargeReady = false;
      u.fireTarget = -1;
      u.anchorSpeed = 0;
      return;
    }

    if ((this.tick + u.index) % 10 === 0) this.skirmishCheck(u);
    const o = u.order;
    let run = false;
    if (u.retreatT > 0) {
      u.retreatT -= DT;
      run = true;
      // Skirmishers slide the block straight back; each man turns and runs on his own.
      this.moveAnchor(u, u.retreatX, u.retreatZ, u.facing, true, fs, false);
    } else if (o.kind === 'move') {
      run = o.run;
      this.pathTo(u, o.x, o.z, o.facing, run, fs, !u.engaged, -1);
    } else if (o.kind === 'attack') {
      run = o.run;
      const t = this.units[o.target];
      if (t.gone) {
        u.order = HALT;
        this.reformHere(u);
      } else {
        const dx = t.x - u.ax, dz = t.z - u.az;
        const dist = Math.sqrt(dx * dx + dz * dz);
        const face = facingOf(dx, dz);
        const shooter = u.def.cls === 'missile' && u.def.missile && u.ammo > 0;
        if (shooter) {
          const r = u.def.missile!.range;
          u.inRange = u.inRange ? dist < r * 0.95 : dist < r * 0.85;
          if (u.inRange) this.moveAnchor(u, u.ax, u.az, face, false, fs, false);
          else this.pathTo(u, t.x, t.z, face, run, fs, false, t.index);
        } else {
          const stop = t.fleeing ? 0 : u.depth / 2 + t.depth / 2 + 0.5;
          if (dist > stop && !(u.engaged && !t.fleeing)) this.pathTo(u, t.x - (dx / (dist || 1)) * stop, t.z - (dz / (dist || 1)) * stop, face, run, fs, false, t.index);
          else u.facing = turnToward(u.facing, face, 0.6 * DT);
        }
      }
    }
    const mdx = u.ax - oldAx, mdz = u.az - oldAz;
    u.anchorSpeed = Math.sqrt(mdx * mdx + mdz * mdz) / DT;
    // A charge stays armed for a moment after the anchor stops, since the men arrive after it.
    if (u.stance.walkOnly) run = false;
    if (run && o.kind === 'attack' && u.stance.canCharge && u.anchorSpeed > 0.5 * u.def.walkSpeed) u.chargeArmed = 2;
    else u.chargeArmed -= DT;
    const ready = u.chargeArmed > 0 && u.chargeT <= 0 && u.chargeWindow <= 0;
    if (ready && !u.chargeReady) u.chargeSerial = (u.chargeSerial + 1) & 0xffff;
    u.chargeReady = ready;
    u.speed = (run ? u.def.runSpeed : u.def.walkSpeed) * fs * u.stance.speedMul;
    this.updateAnchorTrig(u);
    if ((this.tick + u.index) % 5 === 0) this.chooseFireTarget(u);
    if (u.retreatT > 0) u.fireTarget = -1;
    if (!u.engaged && u.slotCount > u.alive && (this.tick + u.index) % 40 === 0) this.compactSlots(u);
  }

  private moveAnchor(u: UnitState, dx: number, dz: number, finalFacing: number, run: boolean, fs: number, marchTurn: boolean): void {
    const ex = dx - u.ax, ez = dz - u.az;
    const dist = Math.sqrt(ex * ex + ez * ez);
    const turn = (u.isCav ? 0.9 : 0.55) * DT;
    if (dist < 0.3) {
      u.facing = turnToward(u.facing, finalFacing, turn);
      return;
    }
    const nx = ex / dist, nz = ez / dist;
    const travel = facingOf(nx, nz);
    // Long marches toward a point well off the final facing wheel the block first, like Rome II.
    let want = finalFacing;
    if (marchTurn && dist > 25 && Math.abs(wrapAngle(travel - finalFacing)) > 1.2) want = travel;
    u.facing = turnToward(u.facing, want, turn);
    if (Math.abs(wrapAngle(u.facing - want)) > 0.6 && want === travel) return;
    const slope = this.terrain.slope(u.ax, u.az);
    const uphill = -(slope.dx * nx + slope.dz * nz);
    const slopeMul = clamp(1 + uphill * 1.5, 0.55, 1.1);
    const cohesion = u.slotError > 3 ? 0.5 : 1;
    const v = (run && !u.stance.walkOnly ? u.def.runSpeed : u.def.walkSpeed) * fs * slopeMul * cohesion * u.stance.speedMul * 0.92;
    const stepLen = Math.min(dist, v * DT);
    u.ax += nx * stepLen;
    u.az += nz * stepLen;
  }

  /**
   * Moves the anchor toward (tx, tz) along a planned route around other formations.
   * `ignore` is the attack target, which the unit means to reach. Close goals go straight.
   */
  private pathTo(u: UnitState, tx: number, tz: number, facing: number, run: boolean, fs: number, marchTurn: boolean, ignore: number): void {
    // Close in, or already fighting, units go straight: planning there is costly and pointless.
    const far = !u.engaged && sq(tx - u.ax) + sq(tz - u.az) > 40 * 40;
    if (!far) u.pathLen = 0;
    else {
      const goalMoved = sq(tx - u.planGX) + sq(tz - u.planGZ) > 8 * 8;
      // Re-plan when the goal moves, and every 2 s in case the field changed; stagger by unit.
      // A failed plan is not retried until one of those happens.
      if ((goalMoved || (this.tick + u.index * 7) % 40 === 0) && this.plansLeft > 0) {
        this.plansLeft--;
        u.planGX = tx;
        u.planGZ = tz;
        const n = this.nav.plan(u.ax, u.az, tx, tz, u.width / 2 + 5, u.index, ignore, u.path);
        u.pathLen = n > 0 ? n : 0;
        u.pathIdx = 0;
      }
    }
    if (u.pathLen > 1) {
      while (u.pathIdx < u.pathLen - 1 && sq(u.path[2 * u.pathIdx] - u.ax) + sq(u.path[2 * u.pathIdx + 1] - u.az) < 25) u.pathIdx++;
      if (u.pathIdx < u.pathLen - 1) {
        const wx = u.path[2 * u.pathIdx], wz = u.path[2 * u.pathIdx + 1];
        this.moveAnchor(u, wx, wz, facingOf(wx - u.ax, wz - u.az), run, fs, true);
        return;
      }
    }
    this.moveAnchor(u, tx, tz, facing, run, fs, marchTurn);
  }

  private rebuildNav(): void {
    const prints: Footprint[] = [];
    for (const u of this.units) {
      if (u.gone || u.alive === 0 || u.fleeing) continue;
      const [sf, sr] = u.stance.spacing;
      // A fighting block bulges past its slots by about its mean slot error.
      const bulge = u.slotError;
      prints.push({ index: u.index, x: u.x, z: u.z, sinF: u.sinF, cosF: u.cosF, halfWidth: u.width / 2 + sf + bulge, halfDepth: u.depth / 2 + sr + bulge });
    }
    this.nav.rebuild(prints);
  }

  private updateFleeDir(u: UnitState): void {
    const edge = u.side === 0 ? -1 : 1;
    let fx = 0, fz = edge;
    const e = this.nearestEnemyUnit(u, false);
    if (e) {
      const dx = u.x - e.x, dz = u.z - e.z;
      const d = Math.sqrt(dx * dx + dz * dz) || 1;
      if (d < 80) {
        fx += (dx / d) * 1.2;
        fz += (dz / d) * 1.2;
      }
    }
    const l = Math.sqrt(fx * fx + fz * fz) || 1;
    u.fleeX = fx / l;
    u.fleeZ = fz / l;
  }

  private skirmishCheck(u: UnitState): void {
    // Out of ammunition there is nothing to skirmish for, and endless kiting would stall the battle.
    if (!u.skirmish || !u.def.missile || u.def.cls !== 'missile' || u.ammo <= 0 || u.engaged || u.retreatT > 0) return;
    let best: UnitState | null = null, bestD = SKIRMISH_DISTANCE;
    for (const e of this.units) {
      if (e.side === u.side || e.gone || e.fleeing || e.def.cls === 'missile') continue;
      const d = Math.sqrt(sq(e.x - u.x) + sq(e.z - u.z));
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) return;
    const dx = u.x - best.x, dz = u.z - best.z;
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    const back = 45;
    const tx = clamp(u.x + (dx / d) * back, -this.halfSize + 20, this.halfSize - 20);
    const tz = clamp(u.z + (dz / d) * back, -this.halfSize + 20, this.halfSize - 20);
    // Pinned against the map edge there is nowhere left to run: stand and fight.
    if (sq(tx - u.x) + sq(tz - u.z) < 15 * 15) return;
    u.retreatX = tx;
    u.retreatZ = tz;
    u.retreatT = 8;
  }

  private chooseFireTarget(u: UnitState): void {
    u.fireTarget = -1;
    const w = u.def.missile;
    if (!w || u.ammo <= 0) return;
    const o = u.order;
    if (o.kind === 'attack') {
      const t = this.units[o.target];
      const d = Math.sqrt(sq(t.x - u.x) + sq(t.z - u.z));
      const minRange = u.def.cls === 'missile' ? 0 : 8;
      if (u.def.cls !== 'missile' && u.engaged) return;
      if (d <= w.range + 5 && d >= minRange) u.fireTarget = t.index;
      return;
    }
    if (!u.fireAtWill || u.def.cls !== 'missile' || u.anchorSpeed > 0.2) return;
    let bestD = w.range;
    for (const t of this.units) {
      if (t.side === u.side || t.gone || t.alive === 0) continue;
      const d = Math.sqrt(sq(t.x - u.x) + sq(t.z - u.z));
      if (d < bestD) {
        bestD = d;
        u.fireTarget = t.index;
      }
    }
  }

  // ---------------------------------------------------------------- soldiers

  private stepSoldiers(): void {
    const { salive, sleft, sanim, sanimT } = this;
    for (let i = 0; i < this.n; i++) {
      if (sleft[i]) continue;
      if (!salive[i]) {
        if (sanim[i] === Anim.Die && sanimT[i] >= DIE_TIME) {
          sanim[i] = Anim.Dead;
          sanimT[i] = 0;
        }
        sanimT[i] += DT;
        continue;
      }
      sanimT[i] += DT;
      const u = this.units[this.sunit[i]];
      if (u.fleeing) this.fleeSoldier(i, u);
      else this.fightSoldier(i, u);
    }
  }

  /** Accelerates soldier i toward (gx, gz), slowing on arrival unless `ram` (a charge keeps its speed into contact). */
  private steer(i: number, u: UnitState, gx: number, gz: number, cap: number, ram = false): void {
    const ex = gx - this.sx[i], ez = gz - this.sz[i];
    const dist = Math.sqrt(ex * ex + ez * ez);
    let dvx = -this.svx[i], dvz = -this.svz[i];
    if (dist > 0.05) {
      const v = ram ? cap : Math.min(cap, dist * 2.5);
      dvx += (ex / dist) * v;
      dvz += (ez / dist) * v;
    }
    const dl = Math.sqrt(dvx * dvx + dvz * dvz);
    const maxDv = u.accel * DT;
    if (dl > maxDv) {
      dvx *= maxDv / dl;
      dvz *= maxDv / dl;
    }
    this.svx[i] += dvx;
    this.svz[i] += dvz;
    this.sx[i] += this.svx[i] * DT;
    this.sz[i] += this.svz[i] * DT;
  }

  private setMoveAnim(i: number, u: UnitState): void {
    const a = this.sanim[i];
    if (a === Anim.Attack && this.sanimT[i] < SWING_TIME) return;
    if (a === Anim.Throw && this.sanimT[i] < THROW_TIME) return;
    const sp = Math.sqrt(this.svx[i] * this.svx[i] + this.svz[i] * this.svz[i]);
    const next = sp > (u.def.walkSpeed + u.def.runSpeed) * 0.5 ? Anim.Run : sp > 0.3 ? Anim.Walk : Anim.Idle;
    if (next !== a) {
      this.sanim[i] = next;
      this.sanimT[i] = 0;
    }
  }

  private fleeSoldier(i: number, u: UnitState): void {
    this.starget[i] = -1;
    if (this.sstun[i] > 0) this.sstun[i] -= DT;
    // A per-man spread so routers scatter instead of running as a block.
    const jitter = (((i * 2654435761) >>> 0) / 4294967296 - 0.5) * 0.8;
    const fx = u.fleeX + -u.fleeZ * jitter, fz = u.fleeZ + u.fleeX * jitter;
    this.steer(i, u, this.sx[i] + fx * 20, this.sz[i] + fz * 20, u.speed);
    this.sfacing[i] = turnToward(this.sfacing[i], facingOf(this.svx[i], this.svz[i]), u.turnRate * DT);
    this.setMoveAnim(i, u);
    const h = this.halfSize;
    if (Math.abs(this.sx[i]) >= h || Math.abs(this.sz[i]) >= h) {
      this.sleft[i] = 1;
      this.salive[i] = 0;
      this.sanim[i] = Anim.Idle;
      u.leftCount++;
      this.vacateSlot(u, i);
      if (i === this.generalSoldier[u.side]) this.generalAlive[u.side] = false;
    }
  }

  /** Nearest living enemy within `radius` of soldier i that also stands within `fromSlot` of (slotX, slotZ). */
  private findEnemy(i: number, u: UnitState, radius: number, slotX: number, slotZ: number, fromSlot: number): number {
    const leash2 = fromSlot * fromSlot;
    const g = this.grid;
    const xi = this.sx[i], zi = this.sz[i];
    const r = Math.ceil(radius / CELL);
    const cx = g.cx(xi), cz = g.cx(zi);
    let best = -1, bestD = radius * radius;
    for (let gz = Math.max(0, cz - r); gz <= Math.min(g.dim - 1, cz + r); gz++) {
      for (let gx = Math.max(0, cx - r); gx <= Math.min(g.dim - 1, cx + r); gx++) {
        for (let j = g.head[gz * g.dim + gx]; j >= 0; j = g.next[j]) {
          if (!this.salive[j] || this.units[this.sunit[j]].side === u.side) continue;
          if (sq(this.sx[j] - slotX) + sq(this.sz[j] - slotZ) > leash2) continue;
          const dx = this.sx[j] - xi, dz = this.sz[j] - zi;
          const d = dx * dx + dz * dz;
          if (d < bestD || (d === bestD && j < best)) {
            bestD = d;
            best = j;
          }
        }
      }
    }
    return best;
  }

  private fightSoldier(i: number, u: UnitState): void {
    const { sx, sz, svx, svz } = this;
    this.slotPos(u, this.sslot[i]);
    const slotX = this.slotX, slotZ = this.slotZ;
    const sdx = slotX - sx[i], sdz = slotZ - sz[i];
    const slotDist = Math.sqrt(sdx * sdx + sdz * sdz);
    u.slotErrSum += slotDist;
    // A move order pulls men out of the fight once their slot has moved away.
    const disengaging = u.order.kind === 'move' && slotDist > 4;
    // Cohesion: men fight only enemies at their own formation's edge and never stray far from their slot.
    // Chasing routers is a unit decision (an attack order moves the anchor), not something individuals do.
    const fromSlot = u.leash + u.reach + 1.5;
    let tgt = this.starget[i];
    if (tgt >= 0) {
      if (!this.salive[tgt] || disengaging || slotDist > u.leash + 1) tgt = -1;
      else {
        const dx = sx[tgt] - slotX, dz = sz[tgt] - slotZ;
        if (dx * dx + dz * dz > fromSlot * fromSlot) tgt = -1;
      }
    }
    if (tgt < 0) {
      if (this.ssearch[i] > 0) this.ssearch[i]--;
      else {
        this.ssearch[i] = 6 + (i & 3);
        tgt = this.findEnemy(i, u, this.searchRadius(u), slotX, slotZ, fromSlot);
      }
    }
    this.starget[i] = tgt;

    if (this.sstun[i] > 0) {
      this.sstun[i] -= DT;
      svx[i] *= 0.85;
      svz[i] *= 0.85;
      sx[i] += svx[i] * DT;
      sz[i] += svz[i] * DT;
      return;
    }

    let contact = false;

    if (tgt >= 0) {
      const t = this.units[this.sunit[tgt]];
      const dx = sx[tgt] - sx[i], dz = sz[tgt] - sz[i];
      const dist = Math.sqrt(dx * dx + dz * dz) || 0.001;
      const reach = u.radius + t.radius + u.reach;
      contact = dist <= reach + 0.15;
      if (dist <= reach + 0.6) u.fighting++;
      const stand = reach - 0.2;
      const speed = Math.sqrt(svx[i] * svx[i] + svz[i] * svz[i]);
      const charging = (u.chargeReady || u.chargeWindow > 0) && this.simpact[i] !== u.chargeSerial;
      if (charging) this.steer(i, u, sx[tgt], sz[tgt], u.def.runSpeed * FATIGUE_SPEED[u.fatigueIdx], true);
      else this.steer(i, u, sx[tgt] - (dx / dist) * stand, sz[tgt] - (dz / dist) * stand, dist > 4 ? u.speed * 1.15 : u.def.walkSpeed);
      this.sfacing[i] = turnToward(this.sfacing[i], facingOf(dx, dz), u.turnRate * DT);
      if (contact) {
        if (u.chargeReady || u.chargeWindow > 0) this.tryImpact(i, u, tgt, t, speed);
        this.scd[i] -= DT * FATIGUE_SPEED[u.fatigueIdx];
        if (this.scd[i] <= 0 && this.salive[tgt]) {
          this.scd[i] = 1.6 + 0.8 * this.rng.next();
          this.sanim[i] = Anim.Attack;
          this.sanimT[i] = 0;
          this.strike(i, tgt, 0, 0);
        }
      }
    } else {
      const cap = slotDist > 2 ? u.speed * 1.3 : u.speed;
      this.steer(i, u, slotX, slotZ, cap);
      const sp = svx[i] * svx[i] + svz[i] * svz[i];
      const want = sp > 0.5 && slotDist > 1 ? facingOf(svx[i], svz[i]) : u.facing;
      this.sfacing[i] = turnToward(this.sfacing[i], want, u.turnRate * DT);
    }

    if (!contact && u.fireTarget >= 0 && this.sammo[i] > 0) this.tryFire(i, u);
    this.setMoveAnim(i, u);
  }

  private searchRadius(u: UnitState): number {
    const o = u.order;
    if (o.kind === 'move') return 1.6;
    if (u.guard) return 2.5;
    if (u.engaged) return 7;
    if (o.kind === 'attack' && !(u.def.cls === 'missile' && u.ammo > 0)) {
      const t = this.units[o.target];
      const d = Math.sqrt(sq(t.x - u.x) + sq(t.z - u.z));
      if (d < u.depth + t.depth + 12) return 7;
    }
    return 3.5;
  }

  // ---------------------------------------------------------------- melee

  /** True when `from` lies within the front arc (about +-70 degrees) of soldier j. */
  private inFront(j: number, fromX: number, fromZ: number): boolean {
    const dx = fromX - this.sx[j], dz = fromZ - this.sz[j];
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    const f = this.sfacing[j];
    return (dx * sin(f) + dz * cos(f)) / d > 0.34;
  }

  /** One melee blow from soldier i at soldier j. */
  private strike(i: number, j: number, extraAttack: number, extraDamage: number, scale = DAMAGE_SCALE): void {
    const a = this.units[this.sunit[i]], d = this.units[this.sunit[j]];
    const ad = a.def, dd = d.def;
    const charge = a.chargeBonusNow();
    const vsLarge = a.spear && d.isCav ? 1 : 0;
    const front = this.inFront(j, this.sx[i], this.sz[i]);
    const ma = (ad.meleeAttack + charge + extraAttack + vsLarge * 12 + a.stance.maAdd) * a.stance.maMul * FATIGUE_COMBAT[a.fatigueIdx];
    let md = (dd.meleeDefense + d.stance.mdAdd) * FATIGUE_COMBAT[d.fatigueIdx] + (front ? dd.shield * 0.25 : 0);
    if (d.fleeing) md *= 0.4;
    if (this.sstun[j] > 0) md -= 15;
    this.recordAttackDirection(d, a.x, a.z);
    if (this.rng.next() * 100 >= clamp(35 + ma - md, 8, 90)) return;
    const mitigation = Math.min(0.9, (dd.armor / 100) * this.rng.range(0.5, 1));
    const dmg = (ad.weaponDamage + charge + extraDamage + vsLarge * 12) * (1 - mitigation) + ad.apDamage;
    this.damage(j, dmg * scale, a);
  }

  /** Flank and rear are judged unit to unit, as in Rome II: where the attacking unit stands relative to the defender's facing. */
  private recordAttackDirection(d: UnitState, fromX: number, fromZ: number): void {
    const dx = fromX - d.x, dz = fromZ - d.z;
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    const c = (dx * d.sinF + dz * d.cosF) / len;
    if (c < -0.5) d.rearHits += 1;
    else if (c < 0.3) d.flankHits += 1;
  }

  private damage(j: number, dmg: number, by: UnitState): void {
    this.shp[j] -= dmg;
    if (this.shp[j] > 0) return;
    const v = this.units[this.sunit[j]];
    this.salive[j] = 0;
    this.sanim[j] = Anim.Die;
    this.sanimT[j] = 0;
    this.svx[j] = 0;
    this.svz[j] = 0;
    this.starget[j] = -1;
    v.lossRate += 1;
    by.kills++;
    by.killRate += 1;
    this.vacateSlot(v, j);
    if (j === this.generalSoldier[v.side] && this.generalAlive[v.side]) {
      this.generalAlive[v.side] = false;
      this.out.events.push({ type: 'generalDied', side: v.side });
    }
  }

  /** First contact of a running man. Braced spears facing him turn the charge back on him. */
  private tryImpact(i: number, u: UnitState, j: number, t: UnitState, speed: number): void {
    if (this.simpact[i] === u.chargeSerial || speed < 0.45 * u.def.runSpeed) return;
    this.simpact[i] = u.chargeSerial;
    if (u.chargeReady) {
      u.chargeReady = false;
      u.chargeT = CHARGE_TIME;
      u.chargeWindow = 2.5;
      this.out.events.push({ type: 'charge', unit: u.index, target: t.index });
    }
    const braced = t.brace && !t.fleeing && t.anchorSpeed < 0.3 && this.sstun[j] <= 0 && this.inFront(j, this.sx[i], this.sz[i]);
    if (braced) {
      u.chargeT = 0;
      this.svx[i] *= 0.2;
      this.svz[i] *= 0.2;
      this.sstun[i] = 0.8;
      this.braceStrikes(i, j, t, u.def.chargeBonus + 20);
      return;
    }
    const p = u.isCav && !t.isCav ? clamp(((u.def.mass / t.def.mass) * speed) / u.def.runSpeed * 0.12, 0, 0.85) : 0;
    if (p > 0) this.knock(i, j, p);
    // The impact itself lands at full weight; DAMAGE_SCALE only slows the grind that follows.
    const impact = u.def.chargeBonus * u.stance.chargeMul;
    this.strike(i, j, 0, impact, 1);
    if (u.stance.penetrate > 0) this.penetrate(i, j, t, u.stance.penetrate, p, impact);
  }

  /** A wedge rider drives on past his first victim, bowling over the next men in his path. */
  private penetrate(i: number, first: number, t: UnitState, count: number, knockP: number, impact: number): void {
    const g = this.grid;
    const xi = this.sx[i], zi = this.sz[i];
    const vx = this.svx[i], vz = this.svz[i];
    const cx = g.cx(xi), cz = g.cx(zi);
    for (let k = 0; k < count; k++) {
      let best = -1, bestD = 2.2 * 2.2;
      for (let gz = Math.max(0, cz - 1); gz <= Math.min(g.dim - 1, cz + 1); gz++)
        for (let gx = Math.max(0, cx - 1); gx <= Math.min(g.dim - 1, cx + 1); gx++)
          for (let j = g.head[gz * g.dim + gx]; j >= 0; j = g.next[j]) {
            if (j === first || !this.salive[j] || this.sunit[j] !== t.index || this.sstun[j] > 0) continue;
            const dx = this.sx[j] - xi, dz = this.sz[j] - zi;
            if (dx * vx + dz * vz <= 0) continue;
            const d = dx * dx + dz * dz;
            if (d < bestD || (d === bestD && j < best)) {
              bestD = d;
              best = j;
            }
          }
      if (best < 0) return;
      if (knockP > 0) this.knock(i, best, knockP);
      else this.sstun[best] = Math.max(this.sstun[best], 0.5);
      this.strike(i, best, 0, impact, 1);
    }
  }

  /** The braced man and one braced neighbour set their spears against the charger. */
  private braceStrikes(i: number, j: number, t: UnitState, extraDamage: number): void {
    this.strike(j, i, 25 + t.stance.braceBonus, extraDamage, 1);
    const g = this.grid;
    const cx = g.cx(this.sx[i]), cz = g.cx(this.sz[i]);
    let helper = -1, bestD = 2.5 * 2.5;
    for (let gz = Math.max(0, cz - 1); gz <= Math.min(g.dim - 1, cz + 1); gz++)
      for (let gx = Math.max(0, cx - 1); gx <= Math.min(g.dim - 1, cx + 1); gx++)
        for (let k = g.head[gz * g.dim + gx]; k >= 0; k = g.next[k]) {
          if (k === j || !this.salive[k] || this.sunit[k] !== t.index || this.sstun[k] > 0) continue;
          const d = sq(this.sx[k] - this.sx[i]) + sq(this.sz[k] - this.sz[i]);
          if (d < bestD || (d === bestD && k < helper)) {
            bestD = d;
            helper = k;
          }
        }
    if (helper >= 0 && this.salive[i]) this.strike(helper, i, 25 + t.stance.braceBonus, extraDamage, 1);
  }

  private knock(i: number, j: number, p: number): void {
    if (this.rng.next() >= p) return;
    const dx = this.sx[j] - this.sx[i], dz = this.sz[j] - this.sz[i];
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    this.sstun[j] = 1 + this.rng.next();
    this.svx[j] = (dx / d) * 3;
    this.svz[j] = (dz / d) * 3;
    this.starget[j] = -1;
    this.sanim[j] = Anim.Idle;
    this.sanimT[j] = 0;
  }

  // ---------------------------------------------------------------- missiles

  private tryFire(i: number, u: UnitState): void {
    const w = u.def.missile!;
    this.smcd[i] -= DT * FATIGUE_SPEED[u.fatigueIdx];
    if (this.smcd[i] > 0 || this.sstun[i] > 0) return;
    const t = this.units[u.fireTarget];
    if (t.alive === 0 || this.pcount >= MAX_PROJECTILES) return;
    const xi = this.sx[i], zi = this.sz[i];
    if (sq(t.x - xi) + sq(t.z - zi) > sq(w.range + 5)) return;
    let v = t.start + Math.floor(this.rng.next() * (t.end - t.start));
    for (let k = 0; k < 16 && !this.salive[v]; k++) v = v + 1 < t.end ? v + 1 : t.start;
    if (!this.salive[v]) return;

    let dx = this.sx[v] - xi, dz = this.sz[v] - zi;
    let dist = Math.sqrt(dx * dx + dz * dz);
    const hs = w.speed * 0.82;
    let T = Math.max(dist / hs, 0.9);
    const err = dist * (1 - w.accuracy) * 0.07 + 0.4;
    const tx = this.sx[v] + this.svx[v] * T + this.rng.tri() * err;
    const tz = this.sz[v] + this.svz[v] * T + this.rng.tri() * err;
    dx = tx - xi;
    dz = tz - zi;
    dist = Math.sqrt(dx * dx + dz * dz) || 0.001;
    T = Math.max(dist / hs, 0.9);
    const h0 = this.heights.at(xi, zi) + 1.5;
    const h1 = this.heights.at(tx, tz) + 1.0;
    const p = this.pcount++;
    this.px[p] = xi;
    this.py[p] = h0;
    this.pz[p] = zi;
    this.pvx[p] = dx / T;
    this.pvz[p] = dz / T;
    this.pvy[p] = (h1 - h0 + 0.5 * G * T * T) / T;
    this.pkind[p] = PROJECTILE_KIND[w.kind];
    this.powner[p] = u.index;
    this.page[p] = 0;

    this.sammo[i]--;
    this.smcd[i] = w.reload * (0.9 + 0.2 * this.rng.next());
    this.sanim[i] = Anim.Throw;
    this.sanimT[i] = 0;
    this.sfacing[i] = facingOf(dx, dz);
    if (this.out.seconds - u.lastVolley > w.reload * 0.75) {
      u.lastVolley = this.out.seconds;
      this.out.events.push({ type: 'volley', unit: u.index });
    }
  }

  private stepProjectiles(): void {
    const h = this.halfSize;
    let p = 0;
    while (p < this.pcount) {
      const x0 = this.px[p], y0 = this.py[p], z0 = this.pz[p];
      this.pvy[p] -= G * DT;
      const x1 = x0 + this.pvx[p] * DT, y1 = y0 + this.pvy[p] * DT, z1 = z0 + this.pvz[p] * DT;
      this.px[p] = x1;
      this.py[p] = y1;
      this.pz[p] = z1;
      this.page[p]++;
      const ground = this.heights.at(x1, z1);
      let remove = Math.abs(x1) > h || Math.abs(z1) > h;
      if (!remove && y1 - ground < BODY_HEIGHT && this.page[p] > 4) {
        const victim = this.projectileHit(p, x0, y0, z0, x1, y1, z1);
        if (victim >= 0) {
          this.resolveMissileHit(p, victim);
          remove = true;
        } else if (y1 <= ground) remove = true;
      }
      if (remove) {
        const last = --this.pcount;
        if (p !== last) this.copyProjectile(last, p);
      } else p++;
    }
    this.out.projectiles.count = this.pcount;
  }

  private copyProjectile(from: number, to: number): void {
    this.px[to] = this.px[from];
    this.py[to] = this.py[from];
    this.pz[to] = this.pz[from];
    this.pvx[to] = this.pvx[from];
    this.pvy[to] = this.pvy[from];
    this.pvz[to] = this.pvz[from];
    this.pkind[to] = this.pkind[from];
    this.powner[to] = this.powner[from];
    this.page[to] = this.page[from];
  }

  /** Nearest living man within HIT_RADIUS of this tick's flight segment, at body height. */
  private projectileHit(p: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
    const g = this.grid;
    const cx = g.cx((x0 + x1) * 0.5), cz = g.cx((z0 + z1) * 0.5);
    const segx = x1 - x0, segz = z1 - z0;
    const len2 = segx * segx + segz * segz || 1e-6;
    const owner = this.powner[p];
    const young = this.page[p] < 16;
    let best = -1, bestD = HIT_RADIUS * HIT_RADIUS;
    for (let gz = Math.max(0, cz - 1); gz <= Math.min(g.dim - 1, cz + 1); gz++) {
      for (let gx = Math.max(0, cx - 1); gx <= Math.min(g.dim - 1, cx + 1); gx++) {
        for (let j = g.head[gz * g.dim + gx]; j >= 0; j = g.next[j]) {
          if (!this.salive[j] || (young && this.sunit[j] === owner)) continue;
          const t = clamp(((this.sx[j] - x0) * segx + (this.sz[j] - z0) * segz) / len2, 0, 1);
          const qx = x0 + segx * t - this.sx[j], qz = z0 + segz * t - this.sz[j];
          const d = qx * qx + qz * qz;
          if (d >= bestD) continue;
          const rel = y0 + (y1 - y0) * t - this.heights.at(this.sx[j], this.sz[j]);
          if (rel > BODY_HEIGHT || rel < -0.5) continue;
          bestD = d;
          best = j;
        }
      }
    }
    return best;
  }

  private resolveMissileHit(p: number, j: number): void {
    const owner = this.units[this.powner[p]];
    const w = owner.def.missile!;
    const d = this.units[this.sunit[j]];
    const vx = this.pvx[p], vz = this.pvz[p];
    const front = this.inFront(j, this.sx[j] - vx, this.sz[j] - vz);
    this.recordAttackDirection(d, owner.x, owner.z);
    const block = d.stance.missileBlock > 0 ? d.stance.missileBlock * 100 : front ? d.def.shield : 0;
    if (this.rng.next() * 100 < block) return;
    const mitigation = Math.min(0.9, (d.def.armor / 100) * this.rng.range(0.5, 1));
    this.damage(j, (w.damage * (1 - mitigation) + w.ap) * DAMAGE_SCALE, owner);
  }

  // ---------------------------------------------------------------- units, after soldiers move

  /** Pushes overlapping men apart, heavier bodies moving less. Each pair is resolved once, by its lower index. */
  private separate(): void {
    const g = this.grid;
    const { sx, sz, salive, srad, smass } = this;
    const { head, next, dim } = g;
    const maxR = 0.75;
    for (let i = 0; i < this.n; i++) {
      if (!salive[i]) continue;
      let xi = sx[i], zi = sz[i];
      const ri = srad[i], mi = smass[i];
      const reach = ri + maxR;
      const gx0 = g.cx(xi - reach), gx1 = g.cx(xi + reach);
      const gz0 = g.cx(zi - reach), gz1 = g.cx(zi + reach);
      for (let gz = gz0; gz <= gz1; gz++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let j = head[gz * dim + gx]; j >= 0; j = next[j]) {
            if (j <= i || !salive[j]) continue;
            const r = ri + srad[j];
            const dx = sx[j] - xi, dz = sz[j] - zi;
            const d2 = dx * dx + dz * dz;
            if (d2 >= r * r) continue;
            const d = Math.sqrt(d2);
            let nx: number, nz: number;
            if (d > 1e-4) {
              nx = dx / d;
              nz = dz / d;
            } else {
              nx = (i & 1) === 0 ? 1 : -1;
              nz = 0;
            }
            const overlap = (r - d) * 0.8;
            const mj = smass[j];
            const wi = (mj / (mi + mj)) * overlap, wj = (mi / (mi + mj)) * overlap;
            xi -= nx * wi;
            zi -= nz * wi;
            sx[j] += nx * wj;
            sz[j] += nz * wj;
          }
        }
      }
      sx[i] = xi;
      sz[i] = zi;
    }
  }

  private updateUnitAggregates(): void {
    for (const u of this.units) {
      if (u.gone) continue;
      let n = 0, mx = 0, mz = 0, ammo = 0;
      for (let i = u.start; i < u.end; i++) {
        if (!this.salive[i]) continue;
        n++;
        mx += this.sx[i];
        mz += this.sz[i];
        ammo += this.sammo[i];
      }
      u.alive = n;
      if (n > 0) {
        u.x = mx / n;
        u.z = mz / n;
        u.ammo = ammo / n;
        u.slotError = u.slotErrSum / n;
      } else u.ammo = 0;
    }
  }

  private unitPost(u: UnitState): void {
    if (u.gone) return;
    if (u.alive === 0) {
      u.gone = true;
      u.engaged = false;
      u.fireTarget = -1;
      return;
    }
    u.engaged = u.fighting > 0;
    if (u.wasEngaged && !u.engaged && u.order.kind === 'halt' && !u.fleeing) this.reformHere(u);
    u.wasEngaged = u.engaged;
    u.lossRate *= RATE_DECAY;
    u.killRate *= RATE_DECAY;
    u.flankHits *= HIT_DECAY;
    u.rearHits *= HIT_DECAY;
    this.updateFatigue(u);
    if ((this.tick + u.index) % 5 === 0) u.moraleTarget = this.moraleTarget(u);
    const m = u.moraleTarget;
    u.morale += clamp(m - u.morale, -8 * DT, 5 * DT);
    this.updateMoraleState(u);
  }

  private updateFatigue(u: UnitState): void {
    const runShare = u.anchorSpeed > u.def.walkSpeed * 1.3 || (u.fleeing && u.alive > 0) ? 1 : 0;
    const fightShare = u.fighting / u.alive;
    let rate = runShare * (u.isCav ? 0.004 : 0.006) + fightShare * 0.008;
    if (rate === 0) rate = u.anchorSpeed > 0.2 ? 0.0006 : -0.006;
    u.fatigue = clamp(u.fatigue + rate * DT, 0, 1);
    let k = 0;
    while (k < FATIGUE_LIMITS.length && u.fatigue >= FATIGUE_LIMITS[k]) k++;
    u.fatigueState = FATIGUE_STATES[k];
  }

  private moraleTarget(u: UnitState): number {
    const men = u.startMen;
    let m = u.def.leadership + 10;
    m -= (1 - u.alive / men) * 50;
    m -= Math.min(30, (u.lossRate / men) * 120);
    if (u.engaged) m += clamp(((u.killRate - u.lossRate) / men) * 100, -8, 8);
    // Every modifier below ramps in over a range instead of switching at a threshold: hard steps made
    // whole armies flip between holding and breaking on tiny stat changes.
    m -= Math.max(35 * ramp(u.rearHits, 0.5, 5), 15 * ramp(u.flankHits, 0.5, 5));
    const gen = this.generalSoldier[u.side];
    if (this.generalAlive[u.side]) {
      if (!u.isGeneral) m += 12 * (1 - ramp(Math.sqrt(sq(this.sx[gen] - u.x) + sq(this.sz[gen] - u.z)), 50, 90));
    } else if (gen >= 0) m -= 15;
    m += u.stance.moraleAdd;
    // An army that has lost most of its strength loses heart everywhere, as in Rome II.
    // Measured on men still on the field, not on who is routing right now, so one wave of routs does not feed the next.
    const kept = this.fieldStrength(u.side) / (this.startStrength[u.side] || 1);
    m -= 35 * ramp(0.45 - kept, 0, 0.4);
    let encouraged = false, frightened = 0, warcried = false, routers = 0;
    u.inspired = false;
    let nearestEnemy: UnitState | null = null, nearestD = 120 * 120;
    for (const o of this.units) {
      if (o === u || o.gone) continue;
      const d2 = sq(o.x - u.x) + sq(o.z - u.z);
      if (o.side === u.side) {
        if (o.fleeing && d2 < 50 * 50) routers += 1 - ramp(Math.sqrt(d2), 20, 50);
        else if (!o.fleeing && o.encourage && !o.isGeneral && d2 < 35 * 35) encouraged = true;
        if (!o.fleeing && o.ability('inspire')?.active && d2 < INSPIRE_RADIUS * INSPIRE_RADIUS) u.inspired = true;
      } else if (!o.fleeing) {
        if (o.frighten && !u.frighten && d2 < 40 * 40) frightened = Math.max(frightened, 1 - ramp(Math.sqrt(d2), 20, 40));
        if (o.ability('warcry')?.active && d2 < WARCRY_RADIUS * WARCRY_RADIUS) warcried = true;
        if (d2 < nearestD) {
          nearestD = d2;
          nearestEnemy = o;
        }
      }
    }
    if (encouraged) m += 6;
    m -= 10 * frightened;
    if (warcried) m -= 6;
    if (u.inspired || u.ability('inspire')?.active) {
      u.inspired = true;
      m += 10;
    }
    m -= Math.min(2, routers) * 4;
    m += FATIGUE_MORALE[u.fatigueIdx];
    if (nearestEnemy) {
      const dh = this.heights.at(u.x, u.z) - this.heights.at(nearestEnemy.x, nearestEnemy.z);
      m += 5 * clamp(dh / 6, -1, 1);
    }
    return m;
  }

  private updateMoraleState(u: UnitState): void {
    const st = u.moraleState;
    if (st === 'shattered') return;
    if (st === 'routing') {
      u.routT += DT;
      if (u.alive < u.startMen * 0.3) return this.shatter(u);
      if (u.routT > 10 && !this.enemyNear(u, 60)) this.rally(u);
      return;
    }
    if (st === 'rallying') {
      u.rallyT += DT;
      // Rallying lasts until the men have regrouped around the new formation, up to 20 s.
      if (u.rallyT < 6 || (u.slotError > 4 && u.rallyT < 20)) {
        if (u.morale < 0) this.rout(u);
        return;
      }
    }
    // Inspired units cannot waver, so cannot break either.
    const m = u.inspired ? Math.max(u.morale, 25) : u.morale;
    if (m < 0) return this.rout(u);
    u.moraleState = m >= 65 ? 'eager' : m >= 45 ? 'confident' : m >= 25 ? 'steady' : 'wavering';
  }

  /** A routing unit stops, turns to face the enemy and re-forms where it stands. */
  private rally(u: UnitState): void {
    u.moraleState = 'rallying';
    u.rallyT = 0;
    u.morale = Math.max(u.morale, 20);
    u.moraleTarget = Math.max(u.moraleTarget, 20);
    u.ax = u.x;
    u.az = u.z;
    const e = this.nearestEnemyUnit(u, true);
    if (e) u.facing = facingOf(e.x - u.x, e.z - u.z);
    this.updateAnchorTrig(u);
    u.order = HALT;
    this.compactSlots(u);
    this.out.events.push({ type: 'rally', unit: u.index });
  }

  private rout(u: UnitState): void {
    let dropped = false;
    for (const a of u.abilities) dropped = a.cancel() || dropped;
    if (dropped) this.restance(u);
    u.retreatT = 0;
    u.pathLen = 0;
    u.routCount++;
    if (u.routCount >= 2 || u.alive < u.startMen * 0.3) return this.shatter(u);
    u.moraleState = 'routing';
    u.routT = 0;
    u.order = HALT;
    u.engaged = false;
    this.updateFleeDir(u);
    this.out.events.push({ type: 'rout', unit: u.index });
  }

  private shatter(u: UnitState): void {
    u.moraleState = 'shattered';
    u.order = HALT;
    u.engaged = false;
    this.updateFleeDir(u);
    this.out.events.push({ type: 'shattered', unit: u.index });
  }

  private enemyNear(u: UnitState, r: number): boolean {
    for (const o of this.units)
      if (o.side !== u.side && !o.gone && !o.fleeing && sq(o.x - u.x) + sq(o.z - u.z) < r * r) return true;
    return false;
  }

  private nearestEnemyUnit(u: UnitState, activeOnly: boolean): UnitState | null {
    let best: UnitState | null = null, bestD = Infinity;
    for (const o of this.units) {
      if (o.side === u.side || o.gone || (activeOnly && o.fleeing)) continue;
      const d = sq(o.x - u.x) + sq(o.z - u.z);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- outcome

  private fieldStrength(side: Side): number {
    let s = 0;
    for (const u of this.units) if (u.side === side && !u.gone && u.moraleState !== 'shattered') s += (u.alive * u.def.cost) / u.def.men;
    return s;
  }

  private computeStrength(): [number, number] {
    const s: [number, number] = [0, 0];
    for (const u of this.units) {
      if (u.gone || u.moraleState === 'shattered') continue;
      const v = (u.alive * u.def.cost) / u.def.men;
      s[u.side] += u.moraleState === 'routing' ? v * 0.5 : v;
    }
    return s;
  }

  private checkVictory(): void {
    const active = [false, false];
    const men = [0, 0];
    for (const u of this.units) {
      men[u.side] += u.alive;
      if (!u.gone && !u.fleeing) active[u.side] = true;
    }
    const seconds = this.out.seconds;
    if (!active[0] || !active[1]) {
      const winner: Side | null = active[0] ? 0 : active[1] ? 1 : null;
      const loser = winner === null ? -1 : 1 - winner;
      const reason = loser >= 0 && men[loser] === 0 ? 'annihilation' : 'rout';
      this.out.result = { winner, reason, seconds };
    } else if (seconds >= this.setup.timeLimit) {
      const [a, b] = this.out.strength;
      this.out.result = { winner: a > b ? 0 : b > a ? 1 : null, reason: 'time', seconds };
    }
  }

  // ---------------------------------------------------------------- determinism

  hash(): number {
    let h = 0x811c9dc5 | 0;
    const mix = (v: number): void => {
      h = Math.imul(h ^ v, 16777619);
      h ^= h >>> 13;
    };
    const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
    const num = (v: number): void => {
      f64[0] = v;
      mix(u32[0]);
      mix(u32[1]);
    };
    const arr = (a: Float32Array | Int32Array | Uint8Array | Uint16Array, len: number): void => {
      if (a instanceof Float32Array) {
        const v = new Int32Array(a.buffer, a.byteOffset, len);
        for (let i = 0; i < len; i++) mix(v[i]);
      } else for (let i = 0; i < len; i++) mix(a[i]);
    };
    const n = this.n;
    arr(this.sx, n);
    arr(this.sz, n);
    arr(this.svx, n);
    arr(this.svz, n);
    arr(this.sfacing, n);
    arr(this.shp, n);
    arr(this.sanim, n);
    arr(this.sanimT, n);
    arr(this.salive, n);
    arr(this.sleft, n);
    arr(this.starget, n);
    arr(this.scd, n);
    arr(this.sstun, n);
    arr(this.smcd, n);
    arr(this.sammo, n);
    arr(this.sslot, n);
    arr(this.ssearch, n);
    arr(this.simpact, n);
    const pc = this.pcount;
    mix(pc);
    arr(this.px, pc);
    arr(this.py, pc);
    arr(this.pz, pc);
    arr(this.pvx, pc);
    arr(this.pvy, pc);
    arr(this.pvz, pc);
    arr(this.pkind, pc);
    arr(this.powner, pc);
    arr(this.page, pc);
    for (const u of this.units) {
      for (const v of [u.alive, u.kills, u.x, u.z, u.ax, u.az, u.facing, u.files, u.morale, u.moraleTarget, u.fatigue, u.ammo, u.chargeT, u.chargeWindow, u.chargeArmed, u.chargeSerial, u.routCount, u.routT, u.rallyT, u.lossRate, u.killRate, u.flankHits, u.rearHits, u.fireTarget, u.slotCount, u.leftCount, u.anchorSpeed, u.retreatT, u.retreatX, u.retreatZ, u.radius, u.pathLen, u.pathIdx, u.planGX, u.planGZ])
        num(v);
      mix(MORALE_CODE[u.moraleState]);
      mix((u.engaged ? 1 : 0) | (u.wasEngaged ? 128 : 0) | (u.fireAtWill ? 2 : 0) | (u.skirmish ? 4 : 0) | (u.guard ? 8 : 0) | (u.gone ? 16 : 0) | (u.chargeReady ? 32 : 0) | (u.inRange ? 64 : 0) | (u.inspired ? 512 : 0));
      arr(u.path, 2 * u.pathLen);
      for (const a of u.abilities) {
        mix(ABILITY_PHASE_CODE[a.phase]);
        num(a.remaining);
      }
      const o = u.order;
      if (o.kind === 'move') {
        num(o.x);
        num(o.z);
        num(o.facing);
        mix(o.run ? 2 : 1);
      } else if (o.kind === 'attack') {
        mix(o.target + 100);
        mix(o.run ? 4 : 3);
      } else mix(0);
      arr(u.slotOwner, u.slotOwner.length);
    }
    mix(this.rng.state);
    mix(this.tick);
    mix(this.generalAlive[0] ? 1 : 0);
    mix(this.generalAlive[1] ? 1 : 0);
    return h >>> 0;
  }
}

const ABILITY_PHASE_CODE = { ready: 1, active: 2, cooldown: 3 } as const;
const MORALE_CODE: Record<MoraleState, number> = { eager: 1, confident: 2, steady: 3, wavering: 4, routing: 5, rallying: 6, shattered: 7 };
