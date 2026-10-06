import { describe, expect, it } from 'vitest';
import { Battle as BattleCtor } from '../src/sim/battle';
import { makeCustomBattle } from '../src/sim/setup';
import { PI, attack, duel, fleeing, runAiBattle, runFor, unit } from './helpers';

/** Mean and 95th-percentile distance of a unit's living men from its centroid. */
function spread(b: BattleCtor, index: number): { mean: number; p95: number } {
  const s = b.view().soldiers;
  const xs: number[] = [], zs: number[] = [];
  for (let i = 0; i < s.count; i++) {
    if (s.unit[i] !== index || !s.alive[i]) continue;
    xs.push(s.x[i]);
    zs.push(s.z[i]);
  }
  const cx = xs.reduce((a, v) => a + v, 0) / xs.length, cz = zs.reduce((a, v) => a + v, 0) / zs.length;
  const d = xs.map((x, k) => Math.sqrt((x - cx) ** 2 + (zs[k] - cz) ** 2)).sort((a, c) => a - c);
  return { mean: d.reduce((a, v) => a + v, 0) / d.length, p95: d[Math.floor(d.length * 0.95)] };
}

describe('cohesion', () => {
  it('infantry stay a compact block through a long melee and re-form once the enemy breaks', () => {
    for (const seed of [1, 2]) {
      // A distant reserve keeps the battle going after the first unit routs.
      const b = duel(seed, [{ defId: 'rome_hastati', x: 0, z: -15, facing: 0 }], [
        { defId: 'gaul_warband', x: 0, z: 15, facing: PI },
        { defId: 'gaul_warband', x: 300, z: 380, facing: PI },
      ]);
      const start = [spread(b, 0), spread(b, 1)];
      let worst = [0, 0], worstP95 = [0, 0], fought = 0;
      runFor(b, 1, () => false, [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(0, 0, 1, false), attack(1, 1, 0, false)]);
      for (let t = 0; t < 150 && !fleeing(unit(b, 0)) && !fleeing(unit(b, 1)); t++) {
        runFor(b, 1);
        if (unit(b, 0).engaged) fought++;
        for (const k of [0, 1]) {
          const sp = spread(b, k);
          worst[k] = Math.max(worst[k], sp.mean / start[k].mean);
          worstP95[k] = Math.max(worstP95[k], sp.p95 - start[k].p95);
        }
      }
      expect(fought).toBeGreaterThan(20);
      const winner = fleeing(unit(b, 1)) ? 0 : 1;
      expect(fleeing(unit(b, 1 - winner))).toBe(true);
      for (const k of [0, 1]) {
        expect(worst[k]).toBeLessThan(1.35);
        expect(worstP95[k]).toBeLessThan(6);
      }
      runFor(b, 10, () => false, [{ type: 'order', side: winner as 0 | 1, units: [winner], order: { kind: 'halt' } }]);
      // Compare with a freshly deployed block of the survivors at the same frontage.
      const w = unit(b, winner);
      const fresh = duel(1, [{ defId: w.def.id, x: 0, z: 0, facing: 0, men: w.alive, files: w.files }], [{ defId: 'gaul_warband', x: 0, z: 390, facing: PI }]);
      expect(spread(b, winner).mean).toBeLessThan(spread(fresh, 0).mean * 1.25);
    }
  }, 120000);

  it('in a full AI battle, fighting infantry never dissolve into scattered individuals', () => {
    const b = new BattleCtor(makeCustomBattle({ seed: 1 }));
    const start = b.view().units.map((u) => spread(b, u.index));
    let worstMean = 0, worstFar = 0, samples = 0;
    runAiBattle(b, Infinity, (bb) => {
      if (bb.view().tick % 100 !== 0) return;
      for (const u of bb.view().units) {
        if (u.gone || u.def.cls !== 'infantry' || fleeing(u) || u.moraleState === 'rallying' || u.alive < 20) continue;
        const s = bb.view().soldiers;
        let far = 0;
        for (let i = 0; i < s.count; i++)
          if (s.unit[i] === u.index && s.alive[i] && Math.sqrt((s.x[i] - u.x) ** 2 + (s.z[i] - u.z) ** 2) > start[u.index].p95 + 8) far++;
        worstFar = Math.max(worstFar, far / u.alive);
        worstMean = Math.max(worstMean, spread(bb, u.index).mean / start[u.index].mean);
        samples++;
      }
    });
    expect(samples).toBeGreaterThan(100);
    expect(worstFar).toBeLessThan(0.08);
    expect(worstMean).toBeLessThan(1.5);
  }, 400000);
});
