import { Battle } from '../src/sim/battle';
import { BattleAI } from '../src/sim/ai';
import type { AbilityId, BattleSetup, Command, DeployedUnit, Side, UnitView } from '../src/sim/types';
import { DT } from '../src/sim/types';

export const PI = 3.141592653589793;

/** Side 0 (Rome) units first, then side 1 (Gaul). Unit indices follow that order. A *_general unit is its army's general. */
export function duel(seed: number, rome: DeployedUnit[], gaul: DeployedUnit[]): Battle {
  const general = (units: DeployedUnit[]): number => units.findIndex((u) => u.defId.endsWith('_general'));
  const setup: BattleSetup = {
    seed,
    mapSeed: 7,
    halfSize: 400,
    timeLimit: 600,
    armies: [
      { faction: 'rome', units: rome, general: general(rome) },
      { faction: 'gaul', units: gaul, general: general(gaul) },
    ],
  };
  return new Battle(setup);
}

export const attack = (side: Side, unit: number, target: number, run: boolean): Command => ({
  type: 'order',
  side,
  units: [unit],
  order: { kind: 'attack', target, run },
});

/** Steps until `until` returns true or `seconds` of sim time pass. Returns the sim time reached. */
export function runFor(b: Battle, seconds: number, until: () => boolean = () => false, commands: Command[] = []): number {
  const ticks = Math.round(seconds / DT);
  b.step(commands);
  for (let t = 1; t < ticks && !until() && !b.view().result; t++) b.step([]);
  return b.view().seconds;
}

export const unit = (b: Battle, index: number): UnitView => b.view().units[index];
export const lost = (u: UnitView): number => u.startMen - u.alive;
export const fleeing = (u: UnitView): boolean => u.moraleState === 'routing' || u.moraleState === 'shattered' || u.gone;

export function runAiBattle(b: Battle, maxTicks = Infinity, onTick?: (b: Battle) => void): void {
  const ais = [new BattleAI(0), new BattleAI(1)];
  for (let t = 0; t < maxTicks && !b.view().result; t++) {
    const v = b.view();
    b.step([...ais[0].think(v, b), ...ais[1].think(v, b)]);
    onTick?.(b);
  }
}

export const ability = (side: Side, unit: number, id: AbilityId): Command => ({ type: 'ability', side, units: [unit], ability: id });

/** Mean distance of a unit's living men from its centroid. */
export function spreadOf(b: Battle, index: number): number {
  const s = b.view().soldiers;
  let x = 0, z = 0, n = 0;
  for (let i = 0; i < s.count; i++) if (s.unit[i] === index && s.alive[i]) { x += s.x[i]; z += s.z[i]; n++; }
  x /= n;
  z /= n;
  let d = 0;
  for (let i = 0; i < s.count; i++) if (s.unit[i] === index && s.alive[i]) d += Math.sqrt((s.x[i] - x) ** 2 + (s.z[i] - z) ** 2);
  return d / n;
}
