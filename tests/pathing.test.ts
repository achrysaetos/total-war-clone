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

describe('route planning through crowds', () => {
  /** Six hastati blocks side by side at z = 0, 4 m apart: a 212 m wall from x = -106 to 106. */
  const wall = [-90, -54, -18, 18, 54, 90].map((x) => ({ defId: 'rome_hastati', x, z: 0, facing: 0 }));

  function cross(from: { x: number; z: number }, to: { x: number; z: number }) {
    const b = duel(1, [...wall, { defId: 'rome_equites', x: from.x, z: from.z, facing: 0 }], [{ defId: 'gaul_warband', x: 300, z: 390, facing: PI }]);
    const mover = 6;
    const s = b.view().soldiers;
    let travelled = 0, closest = Infinity;
    let px = unit(b, mover).x, pz = unit(b, mover).z;
    runFor(b, 150, () => {
      const u = unit(b, mover);
      travelled += Math.hypot(u.x - px, u.z - pz);
      px = u.x;
      pz = u.z;
      if (b.view().tick % 5 === 0)
        for (let i = 0; i < s.count; i++) {
          if (s.unit[i] !== mover) continue;
          for (let j = 0; j < s.count; j++) if (s.unit[j] < mover) closest = Math.min(closest, Math.hypot(s.x[i] - s.x[j], s.z[i] - s.z[j]));
        }
      return Math.hypot(u.x - to.x, u.z - to.z) < 6;
    }, [{ type: 'order', side: 0, units: [mover], order: { kind: 'move', x: to.x, z: to.z, facing: 0, run: true } }]);
    return { arrived: Math.hypot(unit(b, mover).x - to.x, unit(b, mover).z - to.z) < 6, travelled, closest };
  }

  it('cavalry riding along behind a dense friendly line goes straight, touching nobody', () => {
    const r = cross({ x: -170, z: -45 }, { x: 170, z: -45 });
    expect(r.arrived).toBe(true);
    expect(r.travelled).toBeLessThan(340 * 1.3);
    expect(r.closest).toBeGreaterThan(1.5);
  }, 120000);

  it('cavalry ordered through a dense friendly line goes round its end instead of through the gaps', () => {
    // Shortest clear route for a 34 m wide block: round the inflated wall corners at (126, +-23).
    const shortest = 2 * Math.hypot(126, 60 - 23) + 46;
    const r = cross({ x: 0, z: 60 }, { x: 0, z: -60 });
    expect(r.arrived).toBe(true);
    expect(r.travelled).toBeLessThan(shortest * 1.3);
    expect(r.closest).toBeGreaterThan(1.5);
  }, 120000);
});
