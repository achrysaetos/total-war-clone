import { describe, expect, it } from 'vitest';
import { Battle } from '../src/sim/battle';
import { makeCustomBattle } from '../src/sim/setup';
import type { AbilityId, UnitView } from '../src/sim/types';
import { runAiBattle } from './helpers';

const near = (a: UnitView, b: UnitView, r: number): boolean => Math.hypot(a.x - b.x, a.z - b.z) < r;

describe('battle AI abilities', () => {
  it('uses formations and timed abilities, each in the situation it is meant for', () => {
    const b = new Battle(makeCustomBattle({ seed: 2 }));
    const used = new Map<AbilityId, number>();
    const misuse: string[] = [];
    runAiBattle(b, 9000, (bb) => {
      const v = bb.view();
      for (const e of v.events) {
        if (e.type !== 'ability') continue;
        used.set(e.ability, (used.get(e.ability) ?? 0) + 1);
        const u = v.units[e.unit];
        const enemies = v.units.filter((o) => o.side !== u.side && !o.gone);
        const target = u.order.kind === 'attack' ? v.units[u.order.target] : null;
        const bad =
          (e.ability === 'testudo' && u.engaged) ||
          (e.ability === 'shield_wall' && !enemies.some((o) => o.def.cls === 'cavalry' && near(u, o, 80))) ||
          (e.ability === 'wedge' && !target) ||
          (e.ability === 'warcry' && !(target && near(u, target, 45))) ||
          (e.ability === 'inspire' && v.units.filter((o) => o.side === u.side && o !== u && o.engaged && near(u, o, 55)).length < 2) ||
          (e.ability === 'rally' && v.units.filter((o) => o.side === u.side && o.moraleState === 'rallying' && near(u, o, 65)).length < 1);
        if (bad) misuse.push(`${e.ability} by ${u.def.id} at ${v.seconds.toFixed(1)}s`);
      }
    });
    for (const id of ['testudo', 'shield_wall', 'wedge', 'warcry', 'inspire'] as const) expect(used.get(id) ?? 0, id).toBeGreaterThan(0);
    expect(misuse).toEqual([]);
  }, 300000);
});
