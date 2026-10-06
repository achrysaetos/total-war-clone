import { describe, expect, it } from 'vitest';
import { PI, ability, attack, duel, fleeing, lost, runFor, spreadOf, unit } from './helpers';
import type { Battle } from '../src/sim/battle';
import type { AbilityId, Command } from '../src/sim/types';

const phase = (b: Battle, u: number, id: AbilityId) => unit(b, u).abilities.find((a) => a.id === id)!;
const events = (b: Battle, seconds: number, type: string): number => {
  let n = 0;
  runFor(b, seconds, () => {
    n += b.view().events.filter((e) => e.type === type).length;
    return false;
  });
  return n;
};

describe('abilities', () => {
  it('testudo toggles on and off: tight block, event on use, normal formation after', () => {
    const b = duel(1, [{ defId: 'rome_hastati', x: 0, z: 0, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 300, facing: PI }]);
    runFor(b, 1);
    const open = spreadOf(b, 0);
    b.step([ability(0, 0, 'testudo')]);
    expect(b.view().events).toContainEqual({ type: 'ability', unit: 0, ability: 'testudo' });
    expect(phase(b, 0, 'testudo').phase).toBe('active');
    runFor(b, 8);
    expect(spreadOf(b, 0)).toBeLessThan(open * 0.85);
    b.step([ability(0, 0, 'testudo')]);
    expect(phase(b, 0, 'testudo').phase).toBe('cooldown');
    runFor(b, 8);
    expect(phase(b, 0, 'testudo').phase).toBe('ready');
    expect(Math.abs(spreadOf(b, 0) - open)).toBeLessThan(open * 0.05);
  }, 60000);

  it('testudo cuts arrow casualties and slows the march to a walk', () => {
    const shot = (testudo: boolean): number => {
      let killedPerArrow = 0;
      for (const seed of [1, 2, 3]) {
        // Hastati face the slingers, so without testudo their shields already cover the front.
        const c = duel(seed, [{ defId: 'rome_hastati', x: 0, z: 0, facing: 0 }], [{ defId: 'gaul_slingers', x: 0, z: 90, facing: PI }]);
        const cmds: Command[] = [attack(1, 1, 0, false), { type: 'guard', side: 0, units: [0], value: true }];
        if (testudo) cmds.push(ability(0, 0, 'testudo'));
        runFor(c, 40, () => false, cmds);
        const s = unit(c, 1);
        killedPerArrow += lost(unit(c, 0)) / ((s.def.missile!.ammo - s.ammo) * s.alive);
      }
      return killedPerArrow;
    };
    expect(shot(true)).toBeLessThan(shot(false) * 0.5);

    const march = (testudo: boolean): number => {
      const b = duel(1, [{ defId: 'rome_hastati', x: 0, z: 0, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 390, facing: PI }]);
      const cmds: Command[] = [{ type: 'order', side: 0, units: [0], order: { kind: 'move', x: 0, z: 200, facing: 0, run: true } }];
      if (testudo) cmds.unshift(ability(0, 0, 'testudo'));
      runFor(b, 15, () => false, cmds);
      return unit(b, 0).z;
    };
    expect(march(true)).toBeLessThan(march(false) * 0.3);
  }, 120000);

  it('shield wall makes spearmen lose fewer men to the same attackers', () => {
    const losses = (wall: boolean): number => {
      let n = 0;
      for (const seed of [1, 2, 3]) {
        const b = duel(seed, [{ defId: 'rome_hastati', x: 0, z: -20, facing: 0 }], [{ defId: 'gaul_spearmen', x: 0, z: 20, facing: PI }]);
        const cmds: Command[] = [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(0, 0, 1, false), { type: 'guard', side: 1, units: [1], value: true }];
        if (wall) cmds.push(ability(1, 1, 'shield_wall'));
        runFor(b, 40, () => false, cmds);
        n += lost(unit(b, 1));
      }
      return n;
    };
    expect(losses(true)).toBeLessThan(losses(false) * 0.8);
  }, 120000);

  it('wedge makes a cavalry charge kill more on impact', () => {
    const kills = (wedge: boolean): number => {
      let n = 0;
      for (const seed of [1, 2, 3]) {
        const b = duel(seed, [{ defId: 'rome_hastati', x: 0, z: 0, facing: PI }], [{ defId: 'gaul_cavalry', x: 0, z: 90, facing: PI }]);
        const cmds: Command[] = [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(1, 1, 0, true)];
        if (wedge) cmds.push(ability(1, 1, 'wedge'));
        runFor(b, 60, () => unit(b, 1).engaged, cmds);
        runFor(b, 4);
        n += lost(unit(b, 0));
      }
      return n;
    };
    expect(kills(true)).toBeGreaterThan(kills(false) * 1.15);
  }, 120000);

  it('warcry lifts the warband, shakes enemies within 40 m, and cools down before reuse', () => {
    const run = (cry: boolean) => {
      const b = duel(1, [{ defId: 'rome_hastati', x: 0, z: -15, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 15, facing: PI }]);
      runFor(b, 2, () => false, [{ type: 'guard', side: 0, units: [0], value: true }, { type: 'guard', side: 1, units: [1], value: true }]);
      if (cry) b.step([ability(1, 1, 'warcry')]);
      runFor(b, 3);
      return { self: unit(b, 1).morale, enemy: unit(b, 0).morale, b };
    };
    const off = run(false), on = run(true);
    expect(on.self).toBeGreaterThan(off.self + 5);
    expect(on.enemy).toBeLessThan(off.enemy - 3);
    expect(phase(on.b, 1, 'warcry').phase).toBe('active');
    expect(events(on.b, 1, 'ability')).toBe(0);
    on.b.step([ability(1, 1, 'warcry')]);
    expect(on.b.view().events.filter((e) => e.type === 'ability')).toHaveLength(0);
    runFor(on.b, 20);
    expect(phase(on.b, 1, 'warcry').phase).toBe('cooldown');
  }, 60000);

  /** Hastati engaged with a warband get charged in the rear and break; a general waits on their line of flight. */
  function routedNearGeneral(seed: number): Battle {
    const b = duel(
      seed,
      [{ defId: 'rome_hastati', x: 0, z: -10, facing: 0 }, { defId: 'rome_general', x: 25, z: -60, facing: 0 }],
      [{ defId: 'gaul_warband', x: 0, z: 14, facing: PI }, { defId: 'gaul_cavalry', x: 0, z: -140, facing: 0 }],
    );
    runFor(b, 6, () => false, [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(0, 0, 2, false), attack(1, 2, 0, false), { type: 'guard', side: 0, units: [1], value: true }]);
    runFor(b, 60, () => fleeing(unit(b, 0)), [attack(1, 3, 0, true)]);
    return b;
  }

  it('rally stops a routing unit near the general; routing units cannot use abilities', () => {
    const b = routedNearGeneral(1);
    expect(unit(b, 0).moraleState).toBe('routing');
    b.step([ability(0, 0, 'testudo')]);
    expect(b.view().events.some((e) => e.type === 'ability')).toBe(false);
    runFor(b, 30, () => Math.hypot(unit(b, 0).x - unit(b, 1).x, unit(b, 0).z - unit(b, 1).z) < 50);
    expect(unit(b, 0).moraleState).toBe('routing');
    b.step([ability(0, 1, 'rally')]);
    expect(b.view().events).toContainEqual({ type: 'ability', unit: 1, ability: 'rally' });
    expect(unit(b, 0).moraleState).toBe('rallying');
    expect(phase(b, 1, 'rally').phase).toBe('cooldown');
  }, 60000);

  it('inspire keeps nearby units from wavering and lifts their morale', () => {
    const morale = (inspire: boolean) => {
      const b = duel(2, [{ defId: 'rome_velites', x: 0, z: 0, facing: 0 }, { defId: 'rome_general', x: 0, z: -30, facing: 0 }], [{ defId: 'gaul_warband', x: 0, z: 300, facing: PI }]);
      runFor(b, 3, () => false, inspire ? [ability(0, 1, 'inspire')] : []);
      return unit(b, 0).morale;
    };
    expect(morale(true)).toBeGreaterThan(morale(false) + 5);

    // Velites fight a warband, then cavalry hits their rear; the general stands within inspire range.
    const held = (inspire: boolean): number => {
      const b = duel(
        1,
        [{ defId: 'rome_velites', x: 0, z: -10, facing: 0 }, { defId: 'rome_general', x: 30, z: -35, facing: 0 }],
        [{ defId: 'gaul_warband', x: 0, z: 14, facing: PI }, { defId: 'gaul_cavalry', x: 0, z: -140, facing: 0 }],
      );
      runFor(b, 12, () => false, [{ type: 'fireAtWill', side: 0, units: [0], value: false }, attack(0, 0, 2, false), attack(1, 2, 0, false), { type: 'guard', side: 0, units: [1], value: true }]);
      const start = b.view().seconds;
      runFor(b, 24, () => fleeing(unit(b, 0)), [attack(1, 3, 0, true), ...(inspire ? [ability(0, 1, 'inspire')] : [])]);
      return b.view().seconds - start;
    };
    expect(held(false)).toBeLessThan(20);
    expect(held(true)).toBeGreaterThanOrEqual(24);
  }, 120000);
});
