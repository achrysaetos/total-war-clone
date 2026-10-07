import { describe, expect, it } from 'vitest';
import { cpus, loadavg } from 'node:os';

/** Timing is only meaningful when other work is not competing for the CPU. */
const busy = loadavg()[0] > cpus().length;
import { Battle } from '../src/sim/battle';
import { makeCustomBattle } from '../src/sim/setup';
import { BattleAI } from '../src/sim/ai';

/**
 * 20 v 20 units of 160 men (6400 soldiers). Reports ms/tick over the ticks where at least ten units
 * are in melee. The threshold is loose because vitest runs other test files in parallel; run this
 * file alone (npx vitest run tests/perf.test.ts) for clean numbers.
 */
describe('performance', () => {
  it.skipIf(busy)('steps full armies in melee well under the frame budget', () => {
    const b = new Battle(makeCustomBattle({ seed: 1, rome: Array(20).fill('rome_hastati'), gaul: Array(20).fill('gaul_warband'), gap: 120 }));
    const ais = [new BattleAI(0), new BattleAI(1)];
    const clash: number[] = [];
    for (let t = 0; t < 1600 && !b.view().result; t++) {
      const v = b.view();
      const cmds = [...ais[0].think(v, b), ...ais[1].think(v, b)];
      const t0 = performance.now();
      b.step(cmds);
      const ms = performance.now() - t0;
      if (t > 100 && b.view().units.filter((u) => u.engaged).length >= 10) clash.push(ms);
    }
    const mean = clash.reduce((s, x) => s + x, 0) / clash.length;
    const p95 = [...clash].sort((a, c) => a - c)[Math.floor(clash.length * 0.95)];
    console.log(`perf: ${b.n} soldiers, ${clash.length} melee ticks, mean ${mean.toFixed(2)} ms/tick, p95 ${p95.toFixed(2)} ms/tick`);
    expect(b.n).toBe(6400);
    expect(clash.length).toBeGreaterThan(200);
    expect(mean).toBeLessThan(15);
  }, 120000);
});
