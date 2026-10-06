import { describe, expect, it } from 'vitest';
import { PI, attack, duel, lost, runFor, unit } from './helpers';

function volleyAt(seed: number, warbandFacing: number) {
  const b = duel(seed, [{ defId: 'rome_archers', x: 0, z: -110, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 0, facing: warbandFacing }]);
  let volleys = 0;
  runFor(b, 30, () => {
    volleys += b.view().events.filter((e) => e.type === 'volley' && e.unit === 0).length;
    return false;
  }, [attack(0, 0, 1, false), { type: 'guard', side: 1, units: [1], value: true }]);
  const archers = unit(b, 0);
  const arrows = (30 - archers.ammo) * archers.alive;
  return { lost: lost(unit(b, 1)), ammo: archers.ammo, arrows, volleys, archersLost: lost(archers) };
}

describe('missiles', () => {
  it('archers kill standing warriors and spend arrows', () => {
    const r = volleyAt(1, PI);
    expect(r.lost).toBeGreaterThan(0);
    expect(r.ammo).toBeLessThan(30);
    expect(r.volleys).toBeGreaterThan(1);
    expect(r.archersLost).toBe(0);
  }, 60000);

  it('shields stop more arrows from the front than from behind', () => {
    // Kills per arrow, since shooting a unit in the back also breaks it sooner and ends the volley early.
    const rate = (facing: number): number => {
      let killed = 0, arrows = 0;
      for (const seed of [1, 2, 3]) {
        const r = volleyAt(seed, facing);
        killed += r.lost;
        arrows += r.arrows;
      }
      return killed / arrows;
    };
    expect(rate(0)).toBeGreaterThan(rate(PI) * 1.25);
  }, 60000);

  it('out of ammo, archers stop shooting', () => {
    const b = duel(5, [{ defId: 'rome_archers', x: 0, z: -110, facing: 0, men: 20 }], [{ defId: 'gaul_spearmen', x: 0, z: 0, facing: PI }]);
    runFor(b, 200, () => unit(b, 0).ammo === 0, [attack(0, 0, 1, false), { type: 'guard', side: 1, units: [1], value: true }]);
    expect(unit(b, 0).ammo).toBe(0);
    runFor(b, 4);
    let fired = 0;
    runFor(b, 20, () => {
      fired += b.view().projectiles.count + b.view().events.filter((e) => e.type === 'volley').length;
      return false;
    });
    expect(fired).toBe(0);
  }, 60000);
});
