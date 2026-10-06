import { describe, expect, it } from 'vitest';
import { PI, attack, duel, fleeing, runFor, unit } from './helpers';
import type { Battle } from '../src/sim/battle';

/** Hastati 40 files wide fight a 16-file warband; fresh cavalry then charges either their rear or their exposed front corner. */
function routTime(seed: number, from: 'rear' | 'front' | 'none'): number {
  const cavZ = from === 'rear' ? -150 : 150;
  const b: Battle = duel(
    seed,
    [{ defId: 'rome_hastati', x: 0, z: -10, facing: 0, files: 40 }],
    [
      { defId: 'gaul_warband', x: 0, z: 16, facing: PI, files: 16 },
      { defId: 'gaul_cavalry', x: from === 'front' ? 15 : 0, z: from === 'none' ? 390 : cavZ, facing: from === 'rear' ? 0 : PI, files: 6 },
    ],
  );
  runFor(b, 12, () => false, [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(0, 0, 1, false), attack(1, 1, 0, false)]);
  const start = b.view().seconds;
  const cmds = from === 'none' ? [] : [attack(1, 2, 0, true)];
  runFor(b, 120, () => fleeing(unit(b, 0)), cmds);
  return fleeing(unit(b, 0)) ? b.view().seconds - start : Infinity;
}

describe('morale', () => {
  it('an engaged unit charged in the rear routs sooner than one charged only from the front', () => {
    for (const seed of [1, 2, 3]) {
      const rear = routTime(seed, 'rear');
      const front = routTime(seed, 'front');
      expect(rear).toBeLessThan(front);
    }
  }, 120000);
});
