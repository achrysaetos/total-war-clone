import { describe, expect, it } from 'vitest';
import { Rng, atan2, cos, sin } from '../src/sim/math';

describe('deterministic math', () => {
  it('matches the platform trig functions closely over many turns', () => {
    for (let a = -20; a <= 20; a += 0.0137) {
      expect(Math.abs(sin(a) - Math.sin(a))).toBeLessThan(1e-6);
      expect(Math.abs(cos(a) - Math.cos(a))).toBeLessThan(1e-6);
    }
    for (let y = -3; y <= 3; y += 0.25)
      for (let x = -3; x <= 3; x += 0.25) expect(Math.abs(atan2(y, x) - Math.atan2(y, x))).toBeLessThan(2e-5);
  });

  it('seeded rng repeats exactly and spreads over [0, 1)', () => {
    const a = new Rng(42), b = new Rng(42);
    const xs = Array.from({ length: 1000 }, () => a.next());
    expect(Array.from({ length: 1000 }, () => b.next())).toEqual(xs);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(xs.reduce((s, x) => s + x, 0) / xs.length).toBeCloseTo(0.5, 1);
  });
});
