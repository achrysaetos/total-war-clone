import { describe, expect, it } from 'vitest';
import { Battle } from '../src/sim/battle';
import { makeCustomBattle } from '../src/sim/setup';
import { runAiBattle } from './helpers';

describe('victory', () => {
  it.each([1, 2, 3])('AI vs AI with full default armies ends in a decisive result (seed %i)', (seed) => {
    const setup = makeCustomBattle({ seed });
    const b = new Battle(setup);
    runAiBattle(b);
    const r = b.view().result;
    expect(r).not.toBeNull();
    expect(r!.reason).not.toBe('time');
    expect(r!.seconds).toBeLessThan(setup.timeLimit);
    const loser = r!.winner === 0 ? 1 : 0;
    expect(b.view().units.filter((u) => u.side === loser).every((u) => u.gone || u.moraleState === 'routing' || u.moraleState === 'shattered')).toBe(true);
    const tick = b.view().tick;
    b.step([]);
    expect(b.view().tick).toBe(tick);
  }, 300000);
});
