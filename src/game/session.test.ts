import { describe, expect, it } from 'vitest';
import { BattleSession } from './session';
import { makeCustomBattle } from '../sim/setup';

describe('BattleSession replay', () => {
  it('reproduces an AI-vs-AI battle exactly from its command log', () => {
    const setup = makeCustomBattle({ seed: 42, unitScale: 0.25 });
    const live = new BattleSession(setup, 0, true);
    for (let i = 0; i < 1200; i++) live.advance(0.05);
    expect(live.log.length).toBeGreaterThan(0);

    const replay = new BattleSession(setup, 0, false, live.log);
    while (replay.view.tick < live.view.tick) replay.advance(0.05);
    expect(replay.view.tick).toBe(live.view.tick);
    expect(replay.battle.hash()).toBe(live.battle.hash());
  }, 120_000);

  it('diverges when a command is dropped from the log', () => {
    const setup = makeCustomBattle({ seed: 42, unitScale: 0.25 });
    const live = new BattleSession(setup, 0, true);
    for (let i = 0; i < 1200; i++) live.advance(0.05);
    const tampered = live.log.filter((_, k) => k !== Math.floor(live.log.length / 2));
    const replay = new BattleSession(setup, 0, false, tampered);
    while (replay.view.tick < live.view.tick) replay.advance(0.05);
    expect(replay.battle.hash()).not.toBe(live.battle.hash());
  }, 120_000);
});
