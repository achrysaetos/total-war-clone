import { describe, expect, it } from 'vitest';
import { PI, attack, duel, lost, runFor, unit } from './helpers';

describe('pathing and skirmish', () => {
  it('cavalry rides around a formation in its way instead of through it', () => {
    for (const seed of [1, 2]) {
      const b = duel(seed, [{ defId: 'rome_equites', x: 0, z: -120, facing: 0 }], [{ defId: 'gaul_spearmen', x: 0, z: 0, facing: PI }, { defId: 'gaul_warband', x: 300, z: 390, facing: PI }]);
      let touched = false;
      runFor(b, 60, () => {
        touched ||= unit(b, 0).engaged;
        return Math.hypot(unit(b, 0).x, unit(b, 0).z - 120) < 8;
      }, [{ type: 'order', side: 0, units: [0], order: { kind: 'move', x: 0, z: 120, facing: 0, run: true } }, { type: 'guard', side: 1, units: [1], value: true }]);
      expect(Math.hypot(unit(b, 0).x, unit(b, 0).z - 120)).toBeLessThan(8);
      expect(touched).toBe(false);
      expect(lost(unit(b, 0)) + lost(unit(b, 1))).toBe(0);
    }
  }, 60000);

  it('skirmishers fall back from approaching infantry without losing their visible order', () => {
    const b = duel(1, [{ defId: 'rome_velites', x: 0, z: -50, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 30, facing: PI }]);
    runFor(b, 1, () => false, [{ type: 'skirmish', side: 0, units: [0], value: true }, attack(0, 0, 1, false), attack(1, 1, 0, true)]);
    const z0 = unit(b, 0).z;
    let kept = true;
    runFor(b, 16, () => {
      const o = unit(b, 0).order;
      kept &&= o.kind === 'attack' && o.target === 1;
      return false;
    });
    expect(kept).toBe(true);
    expect(unit(b, 0).z).toBeLessThan(z0 - 15);
  }, 60000);
});
