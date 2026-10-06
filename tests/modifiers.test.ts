import { describe, expect, it } from 'vitest';
import { Battle } from '../src/sim/battle';
import { makeTerrain } from '../src/sim/terrain';
import type { Rng } from '../src/sim/math';
import { makeCustomBattle } from '../src/sim/setup';
import type { Command } from '../src/sim/types';
import { PI, attack, duel, runFor, unit } from './helpers';

describe('state hash', () => {
  it('changes when only the random generator state differs', () => {
    const setup = makeCustomBattle({ seed: 9, unitScale: 0.25 });
    const a = new Battle(setup), b = new Battle(setup);
    a.step([]);
    b.step([]);
    expect(b.hash()).toBe(a.hash());
    (b as unknown as { rng: Rng }).rng.next();
    expect(b.hash()).not.toBe(a.hash());
  });
});

describe('morale and fatigue modifiers', () => {
  it("the general's death shakes a distant unit and emits generalDied", () => {
    const b = duel(
      1,
      [{ defId: 'rome_hastati', x: 0, z: -200, facing: 0 }, { defId: 'rome_general', x: 0, z: 100, facing: 0, men: 3 }],
      [{ defId: 'gaul_cavalry', x: 0, z: 160, facing: PI }, { defId: 'gaul_general', x: 30, z: 160, facing: PI }],
    );
    // Units are 0 hastati, 1 general, 2 cavalry, 3 chieftain.
    b.step([attack(1, 2, 1, true), attack(1, 3, 1, true), { type: 'order', side: 0, units: [1], order: { kind: 'halt' } }]);
    let died = false;
    runFor(b, 60, () => (died = b.view().events.some((e) => e.type === 'generalDied' && e.side === 0)));
    expect(died).toBe(true);
    const before = unit(b, 0).morale;
    runFor(b, 4);
    expect(unit(b, 0).morale).toBeLessThan(before - 10);
  }, 60000);

  it('tired men are slower than fresh men, and rest restores them', () => {
    const lap = (b: Battle, z: number): Command => ({ type: 'order', side: 0, units: [0], order: { kind: 'move', x: 0, z, facing: 0, run: true } });
    const speed = (tire: boolean): { covered: number; state: string; b: Battle } => {
      const b = duel(1, [{ defId: 'rome_hastati', x: 0, z: -60, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 390, facing: PI }]);
      if (tire) for (let k = 0; k < 9; k++) runFor(b, 20, () => false, [lap(b, k % 2 === 0 ? 60 : -60)]);
      const state = unit(b, 0).fatigueState;
      runFor(b, 1, () => false, [lap(b, -100)]);
      const z0 = unit(b, 0).z;
      runFor(b, 8);
      return { covered: z0 - unit(b, 0).z, state, b };
    };
    const fresh = speed(false), tired = speed(true);
    expect(fresh.state).toBe('fresh');
    expect(['tired', 'exhausted']).toContain(tired.state);
    expect(tired.covered).toBeLessThan(fresh.covered * 0.95);
    runFor(tired.b, 120, () => false, [{ type: 'order', side: 0, units: [0], order: { kind: 'halt' } }]);
    expect(['fresh', 'active']).toContain(unit(tired.b, 0).fatigueState);
  }, 120000);

  it('holding higher ground than the nearest enemy raises morale', () => {
    const t = makeTerrain(7);
    let best = { dh: 0, ax: 0, az: 0, bx: 0, bz: 0 };
    for (let x = -300; x <= 300; x += 20)
      for (let z = -300; z <= 300; z += 20) {
        const dh = t.height(x, z) - t.height(x, z + 100);
        if (Math.abs(dh) > Math.abs(best.dh)) best = { dh, ax: x, az: z, bx: x, bz: z + 100 };
      }
    expect(Math.abs(best.dh)).toBeGreaterThan(8);
    const [hi, lo] = best.dh > 0 ? [{ x: best.ax, z: best.az }, { x: best.bx, z: best.bz }] : [{ x: best.bx, z: best.bz }, { x: best.ax, z: best.az }];
    const moraleAt = (me: { x: number; z: number }, them: { x: number; z: number }): number => {
      const b = duel(1, [{ defId: 'rome_hastati', x: me.x, z: me.z, facing: 0 }], [{ defId: 'gaul_spearmen', x: them.x, z: them.z, facing: PI }]);
      runFor(b, 3);
      return unit(b, 0).morale;
    };
    expect(moraleAt(hi, lo)).toBeGreaterThan(moraleAt(lo, hi) + 8);
  }, 60000);
});
