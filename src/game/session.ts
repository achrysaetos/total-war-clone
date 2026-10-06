import { Battle } from '../sim/battle';
import { BattleAI } from '../sim/ai';
import { DT, type BattleSetup, type BattleView, type Command, type Side } from '../sim/types';

/** Previous-tick soldier transforms, so the renderer can interpolate between 20 Hz sim ticks. */
export interface Snapshot {
  x: Float32Array;
  z: Float32Array;
  facing: Float32Array;
}

/**
 * One battle in progress: the sim, the AI opponent(s), the player's command queue and time control.
 * The renderer reads `view` plus `alpha` (0..1 between the previous and current tick).
 */
export class BattleSession {
  readonly battle: Battle;
  readonly playerSide: Side;
  private readonly ais: BattleAI[];
  private pending: Command[] = [];
  private accumulator = 0;
  readonly prev: Snapshot;
  speed = 1;
  paused = false;
  view: BattleView;
  /** Every command issued, by tick, for replays. */
  readonly log: { tick: number; command: Command }[] = [];

  private readonly replay: Map<number, Command[]> | null;

  /** `replay` replays a previous session's full command log instead of running any AI. */
  constructor(readonly setup: BattleSetup, playerSide: Side, aiBothSides = false, replay: readonly { tick: number; command: Command }[] | null = null) {
    this.battle = new Battle(setup);
    this.playerSide = playerSide;
    this.replay = replay ? new Map() : null;
    for (const r of replay ?? []) this.replay!.set(r.tick, [...(this.replay!.get(r.tick) ?? []), r.command]);
    this.ais = replay ? [] : aiBothSides ? [new BattleAI(0), new BattleAI(1)] : [new BattleAI(playerSide === 0 ? 1 : 0)];
    this.view = this.battle.view();
    const n = this.view.soldiers.count;
    this.prev = { x: new Float32Array(n), z: new Float32Array(n), facing: new Float32Array(n) };
    this.snapshot();
  }

  get isReplay(): boolean { return this.replay !== null; }

  get alpha(): number {
    return Math.min(1, this.accumulator / DT);
  }

  issue(command: Command): void {
    this.pending.push(command);
  }

  /** Advances wall-clock time; returns how many ticks ran. */
  advance(seconds: number): number {
    if (this.paused || this.view.result) return 0;
    this.accumulator += Math.min(seconds, 0.25) * this.speed;
    let ticks = 0;
    while (this.accumulator >= DT && ticks < 12) {
      this.accumulator -= DT;
      this.tick();
      ticks++;
    }
    if (ticks === 12) this.accumulator = 0;
    return ticks;
  }

  private tick(): void {
    this.snapshot();
    const commands = this.replay ? [...(this.replay.get(this.view.tick) ?? [])] : this.pending;
    this.pending = [];
    for (const ai of this.ais) commands.push(...ai.think(this.view, this.battle));
    for (const command of commands) this.log.push({ tick: this.view.tick, command });
    this.battle.step(commands);
    this.view = this.battle.view();
  }

  private snapshot(): void {
    const s = this.view.soldiers;
    this.prev.x.set(s.x);
    this.prev.z.set(s.z);
    this.prev.facing.set(s.facing);
  }
}
