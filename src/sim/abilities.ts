import type { AbilityId, AbilityPhase, AbilityState, UnitDef } from './types';

type AbilityKind = 'toggle' | 'timed' | 'instant';

interface AbilitySpec {
  readonly kind: AbilityKind;
  /** Seconds active, for timed abilities. */
  readonly duration: number;
  /** Seconds before reuse: after a timed ability ends, after an instant one fires, after a toggle switches off. */
  readonly cooldown: number;
}

export const ABILITY_SPECS: Readonly<Record<AbilityId, AbilitySpec>> = {
  testudo: { kind: 'toggle', duration: 0, cooldown: 2 },
  shield_wall: { kind: 'toggle', duration: 0, cooldown: 2 },
  wedge: { kind: 'toggle', duration: 0, cooldown: 2 },
  warcry: { kind: 'timed', duration: 20, cooldown: 60 },
  rally: { kind: 'instant', duration: 0, cooldown: 90 },
  inspire: { kind: 'timed', duration: 25, cooldown: 70 },
};

/** Area effects, in meters. */
export const WARCRY_RADIUS = 40;
export const RALLY_RADIUS = 60;
export const INSPIRE_RADIUS = 50;

export class AbilitySlot implements AbilityState {
  readonly id: AbilityId;
  phase: AbilityPhase = 'ready';
  remaining = 0;
  constructor(id: AbilityId) {
    this.id = id;
  }

  get active(): boolean {
    return this.phase === 'active';
  }

  /** Advances timers by dt. Returns true when the slot changed phase. */
  tick(dt: number): boolean {
    if (this.phase === 'ready' || (this.phase === 'active' && ABILITY_SPECS[this.id].kind === 'toggle')) return false;
    this.remaining -= dt;
    if (this.remaining > 0) return false;
    if (this.phase === 'active') {
      this.phase = 'cooldown';
      this.remaining = ABILITY_SPECS[this.id].cooldown;
    } else {
      this.phase = 'ready';
      this.remaining = 0;
    }
    return true;
  }

  /** Switches on (or off, for an active toggle). Returns false when the slot is cooling down. */
  use(): boolean {
    const spec = ABILITY_SPECS[this.id];
    if (spec.kind === 'toggle' && this.phase === 'active') {
      this.phase = 'cooldown';
      this.remaining = spec.cooldown;
      return true;
    }
    if (this.phase !== 'ready') return false;
    if (spec.kind === 'instant') {
      this.phase = 'cooldown';
      this.remaining = spec.cooldown;
    } else {
      this.phase = 'active';
      this.remaining = spec.kind === 'timed' ? spec.duration : 0;
    }
    return true;
  }

  /** Drops an active toggle without starting its cooldown, e.g. when the unit routs. */
  cancel(): boolean {
    if (this.phase !== 'active' || ABILITY_SPECS[this.id].kind !== 'toggle') return false;
    this.phase = 'ready';
    this.remaining = 0;
    return true;
  }
}

/** What a unit's own active abilities do to its formation, movement and fighting. */
export interface Stance {
  readonly shape: 'block' | 'wedge';
  readonly spacing: readonly [number, number];
  readonly radius: number;
  readonly speedMul: number;
  readonly walkOnly: boolean;
  /** Chance a missile is blocked from any direction; 0 means the normal front-arc shield roll. */
  readonly missileBlock: number;
  readonly maMul: number;
  readonly maAdd: number;
  readonly mdAdd: number;
  readonly chargeMul: number;
  readonly canCharge: boolean;
  /** Extra melee attack for braced men striking a charger. */
  readonly braceBonus: number;
  /** Extra men a charging rider knocks into and strikes on impact. */
  readonly penetrate: number;
  readonly moraleAdd: number;
}

export function stanceOf(def: UnitDef, slots: readonly AbilitySlot[]): Stance {
  const on = (id: AbilityId): boolean => slots.some((s) => s.id === id && s.active);
  const cav = def.cls === 'cavalry';
  const base: Stance = {
    shape: 'block',
    spacing: def.spacing,
    radius: cav ? 0.75 : 0.38,
    speedMul: 1,
    walkOnly: false,
    missileBlock: 0,
    maMul: 1,
    maAdd: 0,
    mdAdd: 0,
    chargeMul: 1,
    canCharge: true,
    braceBonus: 0,
    penetrate: 0,
    moraleAdd: 0,
  };
  let s = base;
  if (on('testudo')) s = { ...s, spacing: [0.7, 0.75], radius: 0.33, speedMul: 0.6, walkOnly: true, missileBlock: 0.85, maMul: 0.7, canCharge: false };
  if (on('shield_wall')) s = { ...s, spacing: [0.8, 0.95], radius: 0.36, speedMul: 0.5, mdAdd: 12, braceBonus: 15 };
  if (on('wedge')) s = { ...s, shape: 'wedge', chargeMul: 1.4, penetrate: 2, mdAdd: s.mdAdd - 6 };
  if (on('warcry')) s = { ...s, maAdd: s.maAdd + 8, moraleAdd: s.moraleAdd + 10 };
  return s;
}
