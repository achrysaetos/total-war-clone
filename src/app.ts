import { Stage } from './render/stage';
import { LIGHTING } from './render/world';
import { BattleRenderer } from './render/battlerender';
import { BattleSession } from './game/session';
import { BattleInput, Selection } from './game/input';
import { Hud } from './ui/hud';
import { showResults, showSetup, type BattleChoice } from './ui/menus';
import { makeCustomBattle } from './sim/setup';
import { Sound } from './audio/sound';
import type { BattleEvent, BattleSetup, Command, DeployedUnit, Side } from './sim/types';

type Phase =
  | { readonly kind: 'setup' }
  | { readonly kind: 'deploy'; readonly choice: BattleChoice; setup: BattleSetup }
  | { readonly kind: 'battle'; readonly choice: BattleChoice }
  | { readonly kind: 'results'; readonly choice: BattleChoice };

const HELP = `<b>Camera</b> WASD / arrows move · Q E rotate · wheel zoom · middle-drag tilt<br>
<b>Select</b> click · shift-click add · drag box · double-click all of type · Ctrl+A all<br>
<b>Orders</b> right-click move · right-drag set formation · right-click enemy attack · double right-click run<br>
<b>Keys</b> Space pause · Backspace halt · R run · F fire at will · X skirmish · G guard · Ctrl+1-9 groups · M mute`;

/** Top-level flow: custom battle setup, deployment, battle, results. Owns the long-lived stage. */
export class App {
  readonly stage: Stage;
  readonly renderer: BattleRenderer;
  readonly selection = new Selection();
  readonly sound = new Sound();
  private phase: Phase = { kind: 'setup' };
  private session: BattleSession | null = null;
  private input: BattleInput | null = null;
  private hud: Hud | null = null;
  private overlay: HTMLElement | null = null;
  private help: HTMLElement | null = null;
  private resultShownAt = 0;
  private readonly ui = document.getElementById('ui')!;
  readonly t0 = performance.now();
  private last = performance.now();
  private lastChoice: BattleChoice | null = null;
  private lastLog: { tick: number; command: Command }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas, 7, LIGHTING.golden);
    this.renderer = new BattleRenderer(this.stage);
    this.renderer.extraMarkers = () => {
      this.input?.drawGhosts();
      const b = this.phase.kind === 'deploy' ? this.input?.deployBounds : null;
      if (!b) return;
      const m = this.renderer.markers, H = (x: number, z: number) => this.stage.world.height(x, z);
      for (let x = -b.xMax; x <= b.xMax; x += 5) for (const z of [b.zMin, b.zMax]) m.add(x, H(x, z), z, 1.4, 0xe8c56a);
      for (let z = b.zMin; z <= b.zMax; z += 5) for (const x of [-b.xMax, b.xMax]) m.add(x, H(x, z), z, 1.4, 0xe8c56a);
    };
    this.stage.cam.lookAt(0, -40, 0.3, 160, 0.35);
    this.selection.onChange(() => this.sound.click());
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyM') this.sound.setMuted(!this.sound.muted);
      if (e.code === 'Escape' && (this.phase.kind === 'battle' || this.phase.kind === 'deploy')) this.togglePause();
    });
    requestAnimationFrame((t) => this.frame(t));
  }

  get playerSide(): Side {
    return this.phase.kind === 'setup' ? 0 : this.phase.choice.faction === 'rome' ? 0 : 1;
  }

  showSetup(): void {
    this.teardown();
    this.phase = { kind: 'setup' };
    this.stage.cam.enabled = false;
    showSetup(this.ui, this.lastChoice, (choice) => { void this.startDeploy(choice); });
  }

  async startDeploy(choice: BattleChoice): Promise<void> {
    this.teardown();
    this.lastChoice = choice;
    const mapSeed = choice.mapSeed ?? 7;
    this.stage.setMap(mapSeed, LIGHTING[choice.lighting]);
    this.stage.world.setLighting(LIGHTING[choice.lighting]);
    this.stage.setQuality(choice.quality ?? 'medium');
    const setup = makeCustomBattle({ seed: choice.seed, mapSeed, rome: choice.armies.rome, gaul: choice.armies.gaul, unitScale: choice.unitScale });
    this.phase = { kind: 'deploy', choice, setup };
    const side = this.playerSide;
    const session = new BattleSession(setup, side, choice.spectate);
    session.paused = true;
    const loading = document.createElement('div');
    loading.className = 'screen';
    loading.innerHTML = '<div class="loading">Marshalling the legions…</div>';
    this.ui.appendChild(loading);
    await this.renderer.attach(session);
    loading.remove();
    this.session = session;
    this.input = new BattleInput(this.stage, session, this.renderer, this.selection, 'deploy');
    this.input.onOrder = () => this.sound.order();
    this.input.deployBounds = { xMax: setup.halfSize - 60, zMin: side === 0 ? -setup.halfSize + 40 : 80, zMax: side === 0 ? -80 : setup.halfSize - 40 };
    this.input.onDeployMove = (u, x, z, facing, files) => this.redeploy(u, x, z, facing, files);
    this.hud = new Hud(this.stage, session, this.input, this.selection, setup.halfSize);
    const army = setup.armies[side].units;
    const cz = army.reduce((s, u) => s + u.z, 0) / army.length;
    this.stage.cam.lookAt(0, cz - (side === 0 ? 40 : -40), side === 0 ? 0 : Math.PI, 150, 0.5);
    this.stage.cam.enabled = true;
    const bar = document.createElement('div');
    bar.className = 'deploy-bar';
    bar.innerHTML = `<span class="title">Deployment</span><span>Right-drag to place selected units inside your zone.</span><button class="btn big">Start Battle</button>`;
    bar.querySelector('button')!.onclick = () => this.startBattle();
    this.ui.appendChild(bar);
    this.overlay = bar;
    this.addHelp();
    if (choice.spectate) this.startBattle();
  }

  private redeploy(unit: number, x: number, z: number, facing: number, files: number): void {
    if (this.phase.kind !== 'deploy' || !this.session) return;
    const side = this.playerSide;
    const offset = side === 0 ? 0 : this.phase.setup.armies[0].units.length;
    const k = unit - offset;
    const armies = this.phase.setup.armies.map((a, s) => s !== side ? a : {
      ...a, units: a.units.map((u, i): DeployedUnit => (i === k ? { ...u, x, z, facing, files } : u)),
    }) as unknown as BattleSetup['armies'];
    this.phase.setup = { ...this.phase.setup, armies };
    const session = new BattleSession(this.phase.setup, side, this.phase.choice.spectate);
    session.paused = true;
    this.swapSession(session);
  }

  private swapSession(session: BattleSession): void {
    this.session = session;
    this.input?.setSession(session);
    this.hud?.setSession(session);
  }

  private startBattle(): void {
    if (this.phase.kind !== 'deploy' || !this.session) return;
    this.phase = { kind: 'battle', choice: this.phase.choice };
    this.overlay?.remove();
    this.overlay = null;
    this.input!.phase = 'battle';
    this.session.paused = false;
    this.resultShownAt = 0;
    this.hud?.showToast('The battle begins!');
    this.sound.horn();
  }

  private replay(): void {
    const choice = this.lastChoice!;
    const setup = this.session!.setup;
    this.teardown();
    const session = new BattleSession(setup, choice.faction === 'rome' ? 0 : 1, false, this.lastLog);
    this.phase = { kind: 'battle', choice };
    void this.renderer.attach(session).then(() => {
      this.session = session;
      this.input = new BattleInput(this.stage, session, this.renderer, this.selection, 'battle');
      this.hud = new Hud(this.stage, session, this.input, this.selection, setup.halfSize);
      this.hud.showToast('Replay');
      this.addHelp();
    });
  }

  private pauseMenu: HTMLElement | null = null;

  private togglePause(): void {
    if (this.pauseMenu) { this.pauseMenu.remove(); this.pauseMenu = null; if (this.session && this.phase.kind === 'battle') this.session.paused = false; return; }
    if (this.session) this.session.paused = true;
    const m = document.createElement('div');
    m.className = 'screen';
    m.innerHTML = `<div class="sheet" style="width:360px;text-align:center"><h1 style="font-size:26px">Paused</h1>
      <div class="actions" style="flex-direction:column;align-items:stretch">
        <button class="btn big" data-p="resume">Resume</button>
        <button class="btn big" data-p="restart">Restart Battle</button>
        ${this.phase.kind === 'battle' ? '<button class="btn big" data-p="concede">Concede</button>' : ''}
        <button class="btn big" data-p="quit">Quit to Setup</button>
      </div></div>`;
    m.onclick = (e) => {
      const a = (e.target as HTMLElement).dataset.p;
      if (!a) return;
      this.togglePause();
      const choice = this.lastChoice!;
      if (a === 'restart') void this.startDeploy(choice);
      if (a === 'quit') { this.session = null; this.showSetup(); }
      if (a === 'concede' && this.session) {
        const v = this.session.view;
        (this.session as { view: BattleSession['view'] }).view = { ...v, result: { winner: this.session.playerSide === 0 ? 1 : 0, reason: 'rout', seconds: v.seconds } };
        this.finish();
      }
    };
    this.ui.appendChild(m);
    this.pauseMenu = m;
  }

  private addHelp(): void {
    this.help = document.createElement('div');
    this.help.className = 'help';
    this.help.innerHTML = HELP;
    this.help.onclick = () => this.help?.remove();
    this.ui.appendChild(this.help);
  }

  private teardown(): void {
    this.hud?.destroy();
    this.hud = null;
    this.overlay?.remove();
    this.overlay = null;
    this.help?.remove();
    this.help = null;
    this.selection.clear();
    this.input?.dispose();
    this.input = null;
    this.renderer.highlight.clear();
  }

  events(events: readonly BattleEvent[]): void {
    if (!this.hud || !this.session) return;
    const units = this.session.view.units;
    const mine = (u: number) => units[u].side === this.session!.playerSide;
    for (const e of events) {
      if (e.type === 'rout') this.hud.showToast(`${mine(e.unit) ? 'Our' : 'Enemy'} ${units[e.unit].def.name} ${mine(e.unit) ? 'are routing!' : 'are fleeing!'}`);
      if (e.type === 'generalDied') this.hud.showToast(e.side === this.session.playerSide ? 'Our general has fallen!' : 'The enemy general is dead!');
      if (e.type === 'rally' && mine(e.unit)) this.hud.showToast(`${units[e.unit].def.name} have rallied`);
      if (e.type === 'ability' && (e.ability === 'warcry' || e.ability === 'rally' || e.ability === 'inspire')) {
        this.hud.showToast(`${mine(e.unit) ? '' : 'Enemy '}${units[e.unit].def.name}: ${e.ability === 'warcry' ? 'War Cry!' : e.ability === 'rally' ? 'Rally!' : 'Inspire!'}`);
        if (e.ability !== 'warcry') this.sound.horn();
      }
    }
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const seconds = (now - this.t0) / 1000;
    const s = this.session;
    if (s) {
      const before = s.view.tick;
      s.advance(dt);
      if (s.view.tick !== before) this.events(s.view.events);
      this.input?.updateHighlights();
      this.renderer.update(s, seconds);
      this.hud?.update(now);
      const cam = this.stage.cam;
      this.sound.update(s.view, cam.target.x, cam.target.z, cam.camera.position.y - cam.target.y, dt);
      if (s.view.result && this.phase.kind === 'battle') {
        if (!this.resultShownAt) this.resultShownAt = now;
        if (now - this.resultShownAt > 2500) this.finish();
      }
    } else {
      this.stage.cam.yaw += dt * 0.03;
    }
    this.stage.render(dt, seconds);
    requestAnimationFrame((t) => this.frame(t));
  }

  private finish(): void {
    if (this.phase.kind !== 'battle' || !this.session) return;
    const choice = this.phase.choice;
    this.phase = { kind: 'results', choice };
    if (!this.session.isReplay) this.lastLog = [...this.session.log];
    const view = this.session.view;
    this.sound.stinger(choice.spectate || view.result?.winner === this.session.playerSide);
    this.hud?.destroy();
    this.hud = null;
    this.help?.remove();
    showResults(this.ui, view, this.session.playerSide, choice.spectate, {
      again: () => { void this.startDeploy({ ...choice, seed: choice.seed + 1 }); },
      replay: () => this.replay(),
      setup: () => { this.session = null; this.showSetup(); },
    });
  }

  /** Verification hook: everything the driver needs, without reaching into private state. */
  debug() {
    const app = this;
    return {
      phase: this.phase.kind, session: this.session, renderer: this.renderer, stage: this.stage, selection: this.selection, input: this.input,
      start: () => this.startBattle(),
      finish: () => this.finish(),
      /** Advances the battle by `seconds` of sim time without waiting for animation frames, then draws one frame. */
      simulate(seconds: number) {
        const s = app.session;
        if (!s) return;
        const wasPaused = s.paused, speed = s.speed;
        s.paused = false; s.speed = 1;
        for (let t = 0; t < seconds && !s.view.result; t += 0.05) {
          const before = s.view.tick;
          s.advance(0.05);
          if (s.view.tick !== before) app.events(s.view.events);
        }
        s.paused = wasPaused; s.speed = speed;
        app.input?.updateHighlights();
        app.renderer.update(s, (performance.now() - app.t0) / 1000);
        app.hud?.update(performance.now() + 1000);
      },
    };
  }
}
