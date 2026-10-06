export type Side = 0 | 1;
export type FactionId = 'rome' | 'gaul';
export type UnitIndex = number;

export type UnitClass = 'infantry' | 'missile' | 'cavalry';
export type UnitRole = 'spear' | 'sword' | 'skirmisher' | 'archer' | 'slinger' | 'cavalry' | 'shock_cavalry' | 'general';
export type MissileKind = 'javelin' | 'arrow' | 'sling';
export type Attribute = 'brace' | 'encourage' | 'frighten' | 'charge_reflect' | 'guerrilla';

/**
 * Rome II unit abilities. Formation abilities (testudo, shield_wall, wedge) toggle on and off.
 * The rest are timed or instant and go on cooldown after use.
 */
export type AbilityId = 'testudo' | 'shield_wall' | 'wedge' | 'warcry' | 'rally' | 'inspire';
export type AbilityPhase = 'ready' | 'active' | 'cooldown';
export interface AbilityState {
  readonly id: AbilityId;
  readonly phase: AbilityPhase;
  /** Seconds left in the active or cooldown phase; 0 when ready. */
  readonly remaining: number;
}

export interface MissileWeapon {
  readonly kind: MissileKind;
  readonly range: number;
  readonly ammo: number;
  readonly damage: number;
  readonly ap: number;
  readonly reload: number;
  readonly accuracy: number;
  readonly speed: number;
}

/** Static stats for one unit type, the equivalent of Rome II's land_units row. */
export interface UnitDef {
  readonly id: string;
  readonly name: string;
  readonly faction: FactionId;
  readonly cls: UnitClass;
  readonly role: UnitRole;
  readonly men: number;
  readonly hp: number;
  readonly meleeAttack: number;
  readonly meleeDefense: number;
  readonly weaponDamage: number;
  readonly apDamage: number;
  readonly chargeBonus: number;
  readonly armor: number;
  readonly shield: number;
  readonly leadership: number;
  readonly walkSpeed: number;
  readonly runSpeed: number;
  readonly mass: number;
  readonly spacing: readonly [file: number, rank: number];
  readonly missile?: MissileWeapon;
  readonly attributes: readonly Attribute[];
  readonly abilities?: readonly AbilityId[];
  /** Asset model ids under public/assets/models. Cavalry use [rider, mount]. */
  readonly models: readonly string[];
  readonly cost: number;
  readonly description: string;
}

export type MoraleState = 'eager' | 'confident' | 'steady' | 'wavering' | 'routing' | 'rallying' | 'shattered';
export type FatigueState = 'fresh' | 'active' | 'winded' | 'tired' | 'exhausted';

export type Order =
  | { readonly kind: 'halt' }
  | { readonly kind: 'move'; readonly x: number; readonly z: number; readonly facing: number; readonly files?: number; readonly run: boolean }
  | { readonly kind: 'attack'; readonly target: UnitIndex; readonly run: boolean };

export type Command =
  | { readonly type: 'order'; readonly side: Side; readonly units: readonly UnitIndex[]; readonly order: Order }
  | { readonly type: 'fireAtWill'; readonly side: Side; readonly units: readonly UnitIndex[]; readonly value: boolean }
  | { readonly type: 'skirmish'; readonly side: Side; readonly units: readonly UnitIndex[]; readonly value: boolean }
  | { readonly type: 'guard'; readonly side: Side; readonly units: readonly UnitIndex[]; readonly value: boolean }
  | { readonly type: 'ability'; readonly side: Side; readonly units: readonly UnitIndex[]; readonly ability: AbilityId };

export interface DeployedUnit {
  readonly defId: string;
  readonly x: number;
  readonly z: number;
  /** Radians. 0 faces +z. */
  readonly facing: number;
  readonly files?: number;
  /** Overrides def.men, for unit size scaling. */
  readonly men?: number;
}

export interface ArmySetup {
  readonly faction: FactionId;
  readonly units: readonly DeployedUnit[];
  /** Index into units of the general, or -1 for none. */
  readonly general: number;
}

export interface BattleSetup {
  readonly seed: number;
  readonly mapSeed: number;
  /** Half-size of the square playable area in meters. Units leaving it are removed (routers escape). */
  readonly halfSize: number;
  readonly armies: readonly [ArmySetup, ArmySetup];
  /** Seconds. */
  readonly timeLimit: number;
}

/** Per-soldier animation state, mirrored by the renderer's baked clips. */
export const Anim = {
  Idle: 0,
  Walk: 1,
  Run: 2,
  Attack: 3,
  Throw: 4,
  Die: 5,
  Dead: 6,
} as const;
export type AnimId = (typeof Anim)[keyof typeof Anim];

/** Struct-of-arrays view of every soldier. Index i is one man. Renderer reads, never writes. */
export interface SoldierView {
  readonly count: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly facing: Float32Array;
  readonly anim: Uint8Array;
  /** Seconds since the current anim started. */
  readonly animTime: Float32Array;
  readonly unit: Uint16Array;
  /** 0 = dead (body stays on field), 1 = alive. */
  readonly alive: Uint8Array;
  /** 1 = fled off the map edge (alive is 0 too). The renderer should hide these, not draw a body. */
  readonly left?: Uint8Array;
}

export interface ProjectileView {
  readonly count: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly kind: Uint8Array;
}

export interface UnitView {
  readonly index: UnitIndex;
  readonly def: UnitDef;
  readonly side: Side;
  readonly isGeneral: boolean;
  readonly alive: number;
  readonly startMen: number;
  readonly kills: number;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly files: number;
  readonly morale: number;
  readonly moraleState: MoraleState;
  readonly fatigue: number;
  readonly fatigueState: FatigueState;
  readonly ammo: number;
  readonly order: Order;
  readonly engaged: boolean;
  readonly fireAtWill: boolean;
  readonly skirmish: boolean;
  readonly guard: boolean;
  /** Reached the map edge while routing, or every man dead. */
  readonly gone: boolean;
  readonly abilities: readonly AbilityState[];
}

export type BattleEvent =
  | { readonly type: 'charge'; readonly unit: UnitIndex; readonly target: UnitIndex }
  | { readonly type: 'rout'; readonly unit: UnitIndex }
  | { readonly type: 'rally'; readonly unit: UnitIndex }
  | { readonly type: 'shattered'; readonly unit: UnitIndex }
  | { readonly type: 'generalDied'; readonly side: Side }
  | { readonly type: 'volley'; readonly unit: UnitIndex }
  | { readonly type: 'ability'; readonly unit: UnitIndex; readonly ability: AbilityId };

export interface BattleResult {
  readonly winner: Side | null;
  readonly reason: 'rout' | 'annihilation' | 'time';
  readonly seconds: number;
}

export interface BattleView {
  readonly tick: number;
  readonly seconds: number;
  readonly soldiers: SoldierView;
  readonly projectiles: ProjectileView;
  readonly units: readonly UnitView[];
  /** Events produced by the most recent step only. */
  readonly events: readonly BattleEvent[];
  readonly result: BattleResult | null;
  /** Total remaining strength per side, for the balance of power bar. */
  readonly strength: readonly [number, number];
}

export const TICK_RATE = 20;
export const DT = 1 / TICK_RATE;
