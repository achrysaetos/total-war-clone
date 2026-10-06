import { describe, expect, it } from 'vitest';
import { Anim } from '../src/sim/types';
import { PI, attack, duel, fleeing, runFor, unit } from './helpers';

describe('melee', () => {
  it('hastati beat skirmishers in melee in nearly every seed', () => {
    let wins = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const b = duel(seed, [{ defId: 'rome_hastati', x: 0, z: -20, facing: 0 }], [{ defId: 'gaul_skirmishers', x: 0, z: 20, facing: PI }]);
      runFor(b, 300, () => false, [
        { type: 'fireAtWill', side: 1, units: [1], value: false },
        attack(0, 0, 1, true),
        attack(1, 1, 0, true),
      ]);
      const r = b.view().result;
      if (r?.winner === 0 && !fleeing(unit(b, 0))) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(8);
  }, 60000);

  it('kills on both sides; the fallen stay where they fell and finish dying', () => {
    const b = duel(1, [{ defId: 'rome_triarii', x: 0, z: -20, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 20, facing: PI }]);
    runFor(b, 30, () => false, [attack(0, 0, 1, false), attack(1, 1, 0, false)]);
    expect(unit(b, 0).kills).toBeGreaterThan(0);
    expect(unit(b, 1).kills).toBeGreaterThan(0);
    const s = b.view().soldiers;
    const dead = [...s.alive.keys()].filter((i) => s.alive[i] === 0);
    const before = dead.map((i) => [s.x[i], s.z[i]]);
    runFor(b, 3);
    expect(dead.map((i) => [s.x[i], s.z[i]])).toEqual(before);
    expect(dead.every((i) => s.anim[i] === Anim.Dead)).toBe(true);
  }, 60000);
});
