import { describe, expect, it } from 'vitest';
import { PI, attack, duel, fleeing, lost, runFor, unit } from './helpers';

describe('charges and brace', () => {
  it('cavalry charging braced triarii head-on loses more men than it kills', () => {
    for (const seed of [1, 2, 3]) {
      const b = duel(seed, [{ defId: 'rome_triarii', x: 0, z: 0, facing: 0 }], [{ defId: 'gaul_cavalry', x: 0, z: 90, facing: PI }]);
      let charged = false;
      runFor(b, 40, () => {
        charged ||= b.view().events.some((e) => e.type === 'charge' && e.unit === 1 && e.target === 0);
        return false;
      }, [attack(1, 1, 0, true)]);
      expect(charged).toBe(true);
      expect(lost(unit(b, 1))).toBeGreaterThan(lost(unit(b, 0)));
    }
  }, 60000);

  it('the same cavalry charging the rear of engaged hastati breaks them quickly', () => {
    for (const seed of [1, 2, 3]) {
      const b = duel(
        seed,
        [{ defId: 'rome_hastati', x: 0, z: -10, facing: 0 }],
        [{ defId: 'gaul_warband', x: 0, z: 14, facing: PI }, { defId: 'gaul_cavalry', x: 0, z: -140, facing: 0 }],
      );
      runFor(b, 12, () => false, [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(0, 0, 1, false), attack(1, 1, 0, false)]);
      expect(unit(b, 0).engaged).toBe(true);
      const startLost = lost(unit(b, 0));
      runFor(b, 30, () => fleeing(unit(b, 0)), [attack(1, 2, 0, true)]);
      const h = unit(b, 0);
      expect(fleeing(h) || lost(h) - startLost > h.startMen * 0.4).toBe(true);
    }
  }, 60000);
  /** Casualties in the first seconds after the cavalry reaches triarii standing still, facing it or with their backs to it. */
  function impact(seed: number, triariiFacing: 'toward' | 'away', cavRun: boolean, window: number) {
    const b = duel(seed, [{ defId: 'rome_triarii', x: 0, z: 0, facing: triariiFacing === 'toward' ? 0 : PI }], [{ defId: 'gaul_cavalry', x: 0, z: 90, facing: PI }]);
    runFor(b, 60, () => unit(b, 0).engaged, [attack(1, 1, 0, cavRun)]);
    runFor(b, window);
    return { cavLost: lost(unit(b, 1)), triariiLost: lost(unit(b, 0)) };
  }

  it('bracing is what breaks the charge: riders fall on impact only against braced spears they hit head-on', () => {
    let braced = 0, unbraced = 0;
    for (const seed of [1, 2, 3]) {
      braced += impact(seed, 'toward', true, 2).cavLost;
      unbraced += impact(seed, 'away', true, 2).cavLost;
    }
    expect(braced).toBeGreaterThan(unbraced * 2 + 3);
  }, 60000);

  it('a running charge hits harder than walking into contact', () => {
    let ran = 0, walked = 0;
    for (const seed of [1, 2, 3]) {
      ran += impact(seed, 'away', true, 4).triariiLost;
      walked += impact(seed, 'away', false, 4).triariiLost;
    }
    expect(ran).toBeGreaterThan(walked * 1.5 + 2);
  }, 60000);
});
