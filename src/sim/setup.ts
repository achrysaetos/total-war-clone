import type { ArmySetup, BattleSetup, DeployedUnit, FactionId } from './types';
import { unitDef } from './units';
import { defaultFiles } from './battle';
import { PI } from './math';

export const DEFAULT_ARMIES: Readonly<Record<FactionId, readonly string[]>> = {
  rome: [
    'rome_general',
    'rome_hastati', 'rome_hastati', 'rome_hastati', 'rome_hastati', 'rome_hastati', 'rome_hastati',
    'rome_triarii', 'rome_triarii', 'rome_triarii', 'rome_triarii',
    'rome_velites', 'rome_velites', 'rome_velites',
    'rome_archers', 'rome_archers', 'rome_archers',
    'rome_equites', 'rome_equites', 'rome_equites',
  ],
  gaul: [
    'gaul_general',
    'gaul_warband', 'gaul_warband', 'gaul_warband', 'gaul_warband', 'gaul_warband', 'gaul_warband', 'gaul_warband',
    'gaul_spearmen', 'gaul_spearmen', 'gaul_spearmen', 'gaul_spearmen',
    'gaul_skirmishers', 'gaul_skirmishers', 'gaul_skirmishers',
    'gaul_slingers', 'gaul_slingers',
    'gaul_cavalry', 'gaul_cavalry', 'gaul_cavalry',
  ],
};

export interface CustomBattleOptions {
  readonly seed?: number;
  readonly mapSeed?: number;
  /** Unit def ids per side. Side 0 is Rome, side 1 is Gaul. Defaults to DEFAULT_ARMIES. */
  readonly rome?: readonly string[];
  readonly gaul?: readonly string[];
  /** Multiplier on every unit's men, clamped to 0.25..1. */
  readonly unitScale?: number;
  /** Distance in meters between the two main lines. */
  readonly gap?: number;
  readonly halfSize?: number;
  readonly timeLimit?: number;
}

/**
 * Deploys an army Rome II style: a main line of melee infantry, a second line behind it,
 * missiles screening in front, cavalry on the wings, the general behind the center.
 * `dir` is +1 when the army faces +z.
 */
function deploy(faction: FactionId, ids: readonly string[], scale: number, lineZ: number, dir: 1 | -1): ArmySetup {
  const facing = dir === 1 ? 0 : PI;
  const men = (id: string): number => Math.max(1, Math.round(unitDef(id).men * scale));
  const width = (id: string): number => {
    const def = unitDef(id);
    return defaultFiles(def, men(id)) * def.spacing[0];
  };
  const melee = ids.filter((id) => unitDef(id).cls === 'infantry');
  const missiles = ids.filter((id) => unitDef(id).cls === 'missile');
  const cavalry = ids.filter((id) => unitDef(id).cls === 'cavalry' && unitDef(id).role !== 'general');
  const general = ids.findIndex((id) => unitDef(id).role === 'general');

  const front = melee.filter((_, k) => k < Math.ceil(melee.length * 0.6));
  const second = melee.slice(front.length);
  const units: DeployedUnit[] = [];
  const row = (row: readonly string[], z: number, gapX: number): number => {
    const total = row.reduce((s, id) => s + width(id) + gapX, -gapX);
    let x = -total / 2;
    for (const id of row) {
      const w = width(id);
      units.push({ defId: id, x: (x + w / 2) * dir, z, facing, men: men(id) });
      x += w + gapX;
    }
    return total;
  };
  const lineWidth = row(front, lineZ, 4);
  row(second, lineZ - dir * 30, 8);
  row(missiles, lineZ + dir * 25, 6);
  cavalry.forEach((id, k) => {
    const sideSign = k % 2 === 0 ? 1 : -1;
    const slot = Math.floor(k / 2);
    const x = sideSign * (lineWidth / 2 + 25 + slot * (width(id) + 8));
    units.push({ defId: id, x: x * dir, z: lineZ - dir * 5, facing, men: men(id) });
  });
  let generalIndex = -1;
  if (general >= 0) {
    generalIndex = units.length;
    const id = ids[general];
    units.push({ defId: id, x: 0, z: lineZ - dir * 60, facing, men: men(id) });
  }
  return { faction, units, general: generalIndex };
}

export function makeCustomBattle(opts: CustomBattleOptions = {}): BattleSetup {
  const scale = Math.min(1, Math.max(0.25, opts.unitScale ?? 1));
  const gap = opts.gap ?? 320;
  return {
    seed: opts.seed ?? 1,
    mapSeed: opts.mapSeed ?? 7,
    halfSize: opts.halfSize ?? 450,
    timeLimit: opts.timeLimit ?? 1800,
    armies: [
      deploy('rome', opts.rome ?? DEFAULT_ARMIES.rome, scale, -gap / 2, 1),
      deploy('gaul', opts.gaul ?? DEFAULT_ARMIES.gaul, scale, gap / 2, -1),
    ],
  };
}
