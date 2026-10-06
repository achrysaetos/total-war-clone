import type { App } from '../app';
import type { UnitView } from '../sim/types';
import { BattleSession } from '../game/session';

/** Dev-only automation used by the verification runs: start battles, give orders, frame shots. */
export function installDriver(app: App): void {
  const d = () => app.debug();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const driver = {
    async newBattle(opts: { spectate?: boolean; scale?: number; faction?: 'rome' | 'gaul'; lighting?: 'golden' | 'midday' | 'overcast' } = {}) {
      const start = document.querySelector<HTMLElement>('[data-start]');
      if (!start) app.showSetup();
      if (opts.faction) document.querySelector<HTMLElement>(`[data-faction="${opts.faction}"]`)?.click();
      if (opts.spectate) document.querySelector<HTMLElement>('[data-spectate]')?.click();
      if (opts.scale) document.querySelector<HTMLElement>(`[data-scale="${opts.scale}"]`)?.click();
      if (opts.lighting) document.querySelector<HTMLElement>(`[data-light="${opts.lighting}"]`)?.click();
      document.querySelector<HTMLElement>('[data-start]')!.click();
      for (let i = 0; i < 100 && !d().session; i++) await wait(100);
      return d().phase;
    },
    start() { d().start(); },
    /** Every melee unit attacks its nearest enemy; missiles fire at will. */
    attackAll() {
      const s = d().session!, side = s.playerSide;
      const v = s.view;
      const foes = v.units.filter((u) => u.side !== side && !u.gone);
      const near = (u: UnitView) => foes.reduce((b, f) => (Math.hypot(f.x - u.x, f.z - u.z) < Math.hypot(b.x - u.x, b.z - u.z) ? f : b));
      for (const u of v.units.filter((x) => x.side === side && !x.gone)) {
        if (u.def.cls === 'missile') s.issue({ type: 'fireAtWill', side, units: [u.index], value: true });
        else s.issue({ type: 'order', side, units: [u.index], order: { kind: 'attack', target: near(u).index, run: false } });
      }
    },
    simulate(seconds: number) { d().simulate(seconds); return driver.summary(); },
    summary() {
      const v = d().session!.view;
      const anims: Record<number, number> = {};
      for (let i = 0; i < v.soldiers.count; i++) anims[v.soldiers.anim[i]] = (anims[v.soldiers.anim[i]] ?? 0) + 1;
      return {
        phase: d().phase, t: Math.round(v.seconds), strength: v.strength, projectiles: v.projectiles.count,
        engaged: v.units.filter((u) => u.engaged).length, routing: v.units.filter((u) => u.moraleState === 'routing').map((u) => u.def.id),
        result: v.result, anims, render: d().renderer.stats,
      };
    },
    /** Points the camera at the biggest melee and captures a frame. */
    async shotFight(name: string, distance = 40, pitch = 0.35) {
      const v = d().session!.view;
      const eng = v.units.filter((u) => u.engaged && !u.gone);
      const pool = eng.length ? eng : v.units.filter((u) => !u.gone);
      const pick = pool.reduce((b, u) => (u.alive > b.alive ? u : b));
      const cx = pick.x, cz = pick.z;
      const st = d().stage;
      st.cam.lookAt(cx, cz, st.cam.yaw, distance, pitch);
      d().simulate(0);
      await st.capture(name);
    },
    async shot(name: string, x: number, z: number, yaw: number, distance: number, pitch: number) {
      const st = d().stage;
      st.cam.lookAt(x, z, yaw, distance, pitch);
      d().simulate(0);
      await st.capture(name);
    },
    /** Re-runs the finished battle from its command log and compares sim hashes. */
    replayCheck() {
      const s = d().session!;
      const replay = new BattleSession(s.setup, s.playerSide, false, s.log);
      while (replay.view.tick < s.view.tick) replay.advance(0.05);
      return { ticks: s.view.tick, original: s.battle.hash(), replay: replay.battle.hash(), same: s.battle.hash() === replay.battle.hash() };
    },
    finish() { d().finish(); },
    /** Frames the nearest unit of a given def id. */
    async shotUnit(name: string, defId: string, distance = 12, pitch = 0.2, yawOffset = 0) {
      const v = d().session!.view;
      const u = v.units.find((x) => x.def.id === defId && !x.gone);
      if (!u) return 'none';
      const st = d().stage;
      st.cam.lookAt(u.x, u.z, u.facing + Math.PI + yawOffset, distance, pitch);
      d().simulate(0);
      await st.capture(name);
      return u.def.id;
    },
    bench(n = 10) {
      return d().stage.bench(n, () => d().renderer.update(d().session!, performance.now() / 1000));
    },
  };
  Object.assign(window, { driver });
}
