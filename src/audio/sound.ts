import { Anim, type BattleView } from '../sim/types';

/** Procedural battle soundscape. Every sound is synthesised, so the game ships no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private wind!: GainNode;
  private march!: GainNode;
  private crowd!: GainNode;
  private crowdFilter!: BiquadFilterNode;
  private clashBudget = 0;
  muted = false;

  constructor() {
    const unlock = () => { this.start(); removeEventListener('pointerdown', unlock); removeEventListener('keydown', unlock); };
    addEventListener('pointerdown', unlock);
    addEventListener('keydown', unlock);
  }

  private start(): void {
    if (this.ctx) return;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.wind = this.loop(this.filter('lowpass', 500, 0.3), 0.12);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.06;
    lfo.connect(lfoGain).connect(this.wind.gain); lfo.start();
    this.march = this.loop(this.filter('lowpass', 160, 1.2), 0);
    this.crowdFilter = this.filter('bandpass', 480, 2.5);
    this.crowd = this.loop(this.crowdFilter, 0);
  }

  private filter(type: BiquadFilterType, f: number, q: number): BiquadFilterNode {
    const n = this.ctx!.createBiquadFilter();
    n.type = type; n.frequency.value = f; n.Q.value = q;
    return n;
  }

  private loop(filter: BiquadFilterNode, gain: number): GainNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const g = this.ctx!.createGain(); g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start();
    return g;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.1);
  }

  /** A single metallic hit: short filtered noise burst plus a decaying inharmonic ring. */
  private clash(volume: number): void {
    const ctx = this.ctx!, t = ctx.currentTime + Math.random() * 0.05;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = this.filter('bandpass', 1800 + Math.random() * 2500, 3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.15);
    const ring = ctx.createOscillator(); ring.type = 'triangle';
    ring.frequency.value = 900 + Math.random() * 1400;
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(volume * 0.25, t); rg.gain.exponentialRampToValueAtTime(0.0005, t + 0.35);
    ring.connect(rg).connect(this.master); ring.start(t); ring.stop(t + 0.4);
  }

  whoosh(volume = 0.25): void {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = this.filter('bandpass', 600, 1.5);
    bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(2400, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 1);
  }

  horn(): void {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.05;
    for (const [f, d] of [[98, 0], [146.8, 0.9], [196, 1.6]] as const) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = f * 1.005;
      const lp = this.filter('lowpass', 900, 2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.12, t + d + 0.15);
      g.gain.setValueAtTime(0.12, t + d + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.3);
      o.connect(lp); o2.connect(lp); lp.connect(g).connect(this.master);
      o.start(t + d); o2.start(t + d); o.stop(t + d + 1.4); o2.stop(t + d + 1.4);
    }
  }

  /** Brass chord rising for victory, falling minor for defeat. */
  stinger(victory: boolean): void {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime + 0.1;
    const notes = victory ? [[130.8, 164.8, 196], [146.8, 185, 220], [196, 246.9, 293.7]] : [[146.8, 174.6, 220], [130.8, 155.6, 196], [110, 130.8, 164.8]];
    notes.forEach((chord, k) => chord.forEach((f) => {
      const t = t0 + k * 0.7;
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const lp = this.filter('lowpass', 1100, 1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.12);
      g.gain.setValueAtTime(0.05, t + (k === 2 ? 1.6 : 0.55)); g.gain.exponentialRampToValueAtTime(0.0001, t + (k === 2 ? 2.4 : 0.75));
      o.connect(lp).connect(g).connect(this.master);
      o.start(t); o.stop(t + 2.5);
    }));
  }

  click(): void {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 220;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(this.filter('lowpass', 1200, 1)).connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.07);
  }

  /** Drum roll for an order acknowledgement. */
  order(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    for (let i = 0; i < 2; i++) {
      const t = ctx.currentTime + i * 0.11;
      const o = ctx.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.15);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.22);
    }
  }

  /** Mixes the soundscape from what is happening near the camera's focus. */
  update(view: BattleView, fx: number, fz: number, cameraHeight: number, dt: number): void {
    if (!this.ctx || this.muted) return;
    const s = view.soldiers;
    let moving = 0, fighting = 0;
    const R = 60 + cameraHeight * 1.2;
    for (let i = 0; i < s.count; i += 3) {
      if (!s.alive[i]) continue;
      const dx = s.x[i] - fx, dz = s.z[i] - fz;
      const d2 = dx * dx + dz * dz;
      if (d2 > R * R) continue;
      const w = 1 - Math.sqrt(d2) / R;
      const a = s.anim[i];
      if (a === Anim.Walk || a === Anim.Run) moving += w * (a === Anim.Run ? 1.6 : 1);
      if (a === Anim.Attack) fighting += w;
    }
    const near = Math.max(0.15, 1 - cameraHeight / 400);
    const t = this.ctx.currentTime;
    this.march.gain.setTargetAtTime(Math.min(0.5, moving / 400) * near, t, 0.4);
    this.crowd.gain.setTargetAtTime(Math.min(0.3, fighting / 250) * near, t, 0.5);
    this.crowdFilter.frequency.setTargetAtTime(380 + Math.random() * 300, t, 0.2);
    this.wind.gain.setTargetAtTime(0.08 + Math.min(0.12, cameraHeight / 1500), t, 1);
    this.clashBudget += Math.min(30, fighting * 0.12) * dt * 3;
    while (this.clashBudget >= 1) { this.clashBudget -= 1; this.clash(0.05 + Math.random() * 0.12 * near); }
    for (const e of view.events) if (e.type === 'volley' && Math.random() < 0.5) this.whoosh(0.12 * near);
  }
}
