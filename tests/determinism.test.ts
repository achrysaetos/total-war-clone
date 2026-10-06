import { describe, expect, it } from 'vitest';
import { Battle } from '../src/sim/battle';
import { makeCustomBattle } from '../src/sim/setup';
import { runAiBattle } from './helpers';

function hashes(seed: number): number[] {
  const b = new Battle(makeCustomBattle({ seed, unitScale: 0.5, gap: 200 }));
  const out: number[] = [];
  runAiBattle(b, 2000, (bb) => {
    if (bb.view().tick % 100 === 0) out.push(bb.hash());
  });
  return out;
}

describe('determinism', () => {
  it('replays the same seed and commands to identical state every 100 ticks', () => {
    const a = hashes(3);
    const b = hashes(3);
    expect(a).toHaveLength(20);
    expect(b).toEqual(a);
    expect(new Set(a).size).toBe(a.length);
  }, 120000);

  it('diverges for a different seed', () => {
    const a = hashes(3);
    const c = hashes(4);
    expect(c[c.length - 1]).not.toBe(a[a.length - 1]);
  }, 120000);
});
