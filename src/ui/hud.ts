import * as THREE from 'three';
import type { BattleSession } from '../game/session';
import type { BattleInput, Selection } from '../game/input';
import type { Stage } from '../render/stage';
import type { AbilityId, BattleView, MoraleState, UnitView } from '../sim/types';
import { FACTION_COLORS, cardUrl, unitIconSvg } from './icons';

const MORALE_LABEL: Record<MoraleState, string> = {
  eager: 'Eager', confident: 'Confident', steady: 'Steady', wavering: 'Wavering', routing: 'Routing', rallying: 'Rallying', shattered: 'Shattered',
};

export const ABILITY_INFO: Record<AbilityId, { name: string; icon: string; key: string; desc: string }> = {
  testudo: { name: 'Testudo', icon: '▦', key: 'KeyT', desc: 'Lock shields into a tortoise: nearly immune to missiles, slow, weak in melee.' },
  shield_wall: { name: 'Shield Wall', icon: '▥', key: 'KeyT', desc: 'Close ranks: stronger defence and bracing, slower movement.' },
  wedge: { name: 'Wedge', icon: '◭', key: 'KeyT', desc: 'Form a wedge: devastating charge, weaker defence.' },
  warcry: { name: 'War Cry', icon: '⚑', key: 'KeyY', desc: 'Roar before the clash: attack and morale up, nearby enemies shaken.' },
  inspire: { name: 'Inspire', icon: '✦', key: 'KeyY', desc: 'The general steadies nearby troops: morale up, no wavering.' },
  rally: { name: 'Rally', icon: '⚐', key: 'KeyU', desc: 'Call fleeing troops near the general back to the fight.' },
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
}

function fmtTime(s: number): string {
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, '0')}`;
}

interface Card { root: HTMLDivElement; men: HTMLSpanElement; hp: HTMLDivElement; ammo: HTMLDivElement; state: HTMLDivElement; unit: number }
interface Banner { root: HTMLDivElement; hp: HTMLDivElement }

/** Battle HUD in DOM: unit cards, info panel, balance of power, time controls, orders, banners, minimap. */
export class Hud {
  readonly root: HTMLDivElement;
  private readonly cards: Card[] = [];
  private readonly banners = new Map<number, Banner>();
  private readonly bop: HTMLDivElement;
  private readonly bopFill: HTMLDivElement;
  private readonly timer: HTMLDivElement;
  private readonly info: HTMLDivElement;
  private readonly speedButtons: HTMLButtonElement[] = [];
  private readonly orderButtons: Record<string, HTMLButtonElement> = {};
  private readonly minimap: HTMLCanvasElement;
  private minimapBg: ImageData | null = null;
  private readonly toast: HTMLDivElement;
  private readonly abilityBar: HTMLDivElement;
  private abilityKey = '';
  private readonly tip: HTMLDivElement;
  private lastDom = 0;
  private readonly v = new THREE.Vector3();

  constructor(private readonly stage: Stage, private session: BattleSession, private readonly input: BattleInput, private readonly selection: Selection, private readonly halfSize: number) {
    this.root = el('div', 'hud', document.getElementById('ui')!);
    const top = el('div', 'hud-top', this.root);
    this.bop = el('div', 'bop', top);
    this.bopFill = el('div', 'bop-fill', this.bop);
    this.timer = el('div', 'timer', top);
    const speeds = el('div', 'speeds', top);
    for (const [label, speed, title] of [['❚❚', 0, 'Pause (Space)'], ['▶', 1, 'Normal speed'], ['▶▶', 2, 'Fast'], ['▶▶▶', 4, 'Very fast']] as const) {
      const b = el('button', 'btn', speeds, label);
      b.title = title;
      b.onclick = () => this.setSpeed(speed);
      this.speedButtons.push(b);
    }
    const orders = el('div', 'orders', this.root);
    const mk = (key: string, label: string, title: string, fn: () => void) => {
      const b = el('button', 'btn order', orders, label);
      b.title = title; b.onclick = fn;
      this.orderButtons[key] = b;
    };
    mk('halt', '✋', 'Halt (Backspace)', () => this.withSel((u) => this.input.issue({ type: 'order', side: this.session.playerSide, units: u, order: { kind: 'halt' } })));
    mk('run', '🏃', 'Run by default (R)', () => { this.input.runDefault = !this.input.runDefault; });
    mk('fireAtWill', '🏹', 'Fire at will (F)', () => this.withSel((u) => this.input.toggle('fireAtWill', u)));
    mk('skirmish', '↶', 'Skirmish mode (X)', () => this.withSel((u) => this.input.toggle('skirmish', u)));
    mk('guard', '🛡', 'Guard mode (G)', () => this.withSel((u) => this.input.toggle('guard', u)));
    this.abilityBar = el('div', 'abilities', this.root);
    el('div', 'cards', this.root);
    this.info = el('div', 'info', this.root);
    this.minimap = el('canvas', 'minimap', this.root);
    this.minimap.width = this.minimap.height = 220;
    this.minimap.onpointerdown = (e) => this.minimapClick(e);
    this.toast = el('div', 'toast', this.root);
    this.tip = el('div', 'unit-tip', this.root);
    addEventListener('keydown', (e) => {
      if (!this.root.isConnected) return;
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') { e.preventDefault(); this.setSpeed(this.session.paused ? 1 : 0); }
      if (e.code === 'KeyR') this.input.runDefault = !this.input.runDefault;
      for (const [id, info] of Object.entries(ABILITY_INFO) as [AbilityId, (typeof ABILITY_INFO)[AbilityId]][]) {
        if (e.code === info.key && this.useAbility(id)) break;
      }
      if (e.code === 'Equal' || e.code === 'NumpadAdd') this.setSpeed(Math.min(4, (this.session.paused ? 0 : this.session.speed) * 2 || 1));
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') this.setSpeed(Math.max(1, this.session.speed / 2));
    });
    this.selection.onChange(() => this.refreshSelection());
    this.buildCards();
  }

  setSession(session: BattleSession): void {
    this.session = session;
    this.buildCards();
  }

  /** Triggers an ability for every selected unit that has it ready (or active, for toggles). */
  private useAbility(id: AbilityId): boolean {
    const v = this.session.view;
    const units = this.selection.list().filter((i) => v.units[i].abilities?.some((a) => a.id === id && a.phase !== 'cooldown'));
    if (!units.length) return false;
    this.input.issue({ type: 'ability', side: this.session.playerSide, units, ability: id });
    return true;
  }

  private updateAbilities(sel: UnitView[]): void {
    const ids = [...new Set(sel.flatMap((u) => (u.abilities ?? []).map((a) => a.id)))];
    const key = ids.join(',');
    if (key !== this.abilityKey) {
      this.abilityKey = key;
      this.abilityBar.innerHTML = '';
      for (const id of ids) {
        const info = ABILITY_INFO[id];
        const b = el('button', 'btn ability', this.abilityBar, `<span class="ab-icon">${info.icon}</span><span class="ab-cd"></span>`);
        b.dataset.id = id;
        b.title = `${info.name} (${info.key.replace('Key', '')})\n${info.desc}`;
        b.onclick = () => this.useAbility(id);
      }
    }
    for (const b of this.abilityBar.querySelectorAll<HTMLButtonElement>('.ability')) {
      const states = sel.flatMap((u) => (u.abilities ?? []).filter((a) => a.id === b.dataset.id));
      const active = states.some((a) => a.phase === 'active');
      const ready = states.some((a) => a.phase === 'ready');
      const cd = states.filter((a) => a.phase !== 'ready').reduce((m, a) => Math.max(m, a.remaining), 0);
      b.classList.toggle('active', active);
      b.classList.toggle('cooling', !ready && !active);
      (b.querySelector('.ab-cd') as HTMLElement).textContent = !ready && cd > 0 ? String(Math.ceil(cd)) : '';
    }
  }

  private withSel(fn: (units: number[]) => void): void {
    const u = this.selection.list();
    if (u.length) fn(u);
  }

  private setSpeed(speed: number): void {
    if (speed === 0) this.session.paused = true;
    else { this.session.paused = false; this.session.speed = speed; }
  }

  private buildCards(): void {
    const strip = this.root.querySelector('.cards') as HTMLDivElement;
    strip.innerHTML = '';
    this.cards.length = 0;
    for (const b of this.banners.values()) b.root.remove();
    this.banners.clear();
    for (const u of this.session.view.units) {
      this.banners.set(u.index, this.makeBanner(u));
      if (u.side !== this.session.playerSide) continue;
      const root = el('div', 'card', strip);
      const art = el('div', 'card-art', root, unitIconSvg(u.def));
      const img = new Image();
      img.onload = () => { art.innerHTML = ''; art.appendChild(img); };
      img.src = cardUrl(u.def);
      const men = el('span', 'card-men', root);
      const bars = el('div', 'card-bars', root);
      const hp = el('div', 'bar hp', el('div', 'bar-bg', bars));
      const ammo = el('div', 'bar ammo', el('div', 'bar-bg', bars));
      if (!u.def.missile) (ammo.parentElement as HTMLElement).style.visibility = 'hidden';
      const state = el('div', 'card-state', root);
      if (u.isGeneral) el('div', 'card-general', root, '★');
      root.title = `${u.def.name}\n${u.def.description}`;
      root.onclick = (e) => {
        if (e.shiftKey) this.selection.add([u.index]);
        else if (e.ctrlKey || e.metaKey) this.selection.toggle(u.index);
        else this.selection.set([u.index]);
      };
      root.ondblclick = () => { const v = this.session.view.units[u.index]; this.stage.cam.lookAt(v.x, v.z, this.stage.cam.yaw, 60); };
      this.cards.push({ root, men, hp, ammo, state, unit: u.index });
    }
    this.refreshSelection();
  }

  private makeBanner(u: UnitView): Banner {
    const c = FACTION_COLORS[u.def.faction];
    const root = el('div', `banner ${u.side === this.session.playerSide ? 'own' : 'enemy'}`, this.root);
    root.style.setProperty('--field', c.field);
    root.style.setProperty('--trim', c.trim);
    el('div', 'banner-icon', root, unitIconSvg(u.def));
    const hp = el('div', 'banner-hp', el('div', 'banner-hpbg', root));
    root.onclick = (e) => {
      if (u.side !== this.session.playerSide) return;
      if (e.shiftKey) this.selection.add([u.index]); else this.selection.set([u.index]);
    };
    return { root, hp };
  }

  private refreshSelection(): void {
    for (const c of this.cards) c.root.classList.toggle('selected', this.selection.units.has(c.unit));
    for (const [i, b] of this.banners) b.root.classList.toggle('selected', this.selection.units.has(i));
  }

  showToast(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.remove('show');
    void this.toast.offsetWidth;
    this.toast.classList.add('show');
  }

  update(now: number, force = false): void {
    const view = this.session.view;
    this.updateBanners(view);
    this.updateTip(view);
    if (!force && now - this.lastDom < 100) return;
    this.lastDom = now;
    const [a, b] = view.strength;
    const mine = this.session.playerSide === 0 ? a : b;
    this.bopFill.style.width = `${(100 * mine) / Math.max(1, a + b)}%`;
    this.timer.textContent = fmtTime(view.seconds);
    const speed = this.session.paused ? 0 : this.session.speed;
    this.speedButtons.forEach((btn, k) => btn.classList.toggle('active', [0, 1, 2, 4][k] === speed));
    this.orderButtons.run.classList.toggle('active', this.input.runDefault);
    const sel = this.selection.list().map((i) => view.units[i]);
    for (const flag of ['fireAtWill', 'skirmish', 'guard'] as const) {
      this.orderButtons[flag].classList.toggle('active', sel.length > 0 && sel.every((u) => u[flag]));
    }
    for (const c of this.cards) {
      const u = view.units[c.unit];
      c.men.textContent = String(u.alive);
      c.hp.style.width = `${(100 * u.alive) / u.startMen}%`;
      if (u.def.missile) c.ammo.style.width = `${(100 * u.ammo) / u.def.missile.ammo}%`;
      c.state.textContent = u.engaged && u.moraleState !== 'routing' ? '⚔' : '';
      c.root.dataset.morale = u.moraleState;
      c.root.classList.toggle('gone', u.gone || u.alive === 0);
    }
    this.updateInfo(sel);
    this.updateAbilities(sel);
    this.drawMinimap(view);
  }

  private updateBanners(view: BattleView): void {
    const cam = this.stage.cam.camera;
    for (const [i, b] of this.banners) {
      const u = view.units[i];
      if (u.gone || u.alive === 0) { b.root.style.display = 'none'; continue; }
      this.v.set(u.x, this.stage.world.heightFast(u.x, u.z) + (u.def.cls === 'cavalry' ? 5.5 : 4.2), u.z).project(cam);
      if (this.v.z > 1 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1) { b.root.style.display = 'none'; continue; }
      b.root.style.display = 'block';
      const dist = cam.position.distanceTo(new THREE.Vector3(u.x, cam.position.y, u.z));
      const scale = Math.max(0.55, Math.min(1, 140 / (dist + 40)));
      b.root.style.transform = `translate(${(this.v.x * 0.5 + 0.5) * innerWidth}px, ${(-this.v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -100%) scale(${scale})`;
      b.hp.style.width = `${(100 * u.alive) / u.startMen}%`;
      b.root.dataset.morale = u.moraleState;
    }
  }

  private updateTip(view: BattleView): void {
    const h = this.input.hover;
    if (h === null) { this.tip.style.display = 'none'; return; }
    const u = view.units[h];
    const own = u.side === this.session.playerSide;
    this.tip.style.display = 'block';
    this.tip.className = `unit-tip ${own ? 'own' : 'enemy'}`;
    this.tip.style.transform = `translate(${this.input.mouse.x + 16}px, ${this.input.mouse.y + 12}px)`;
    this.tip.innerHTML = `<b>${u.def.name}</b><span>${u.alive}/${u.startMen} · ${MORALE_LABEL[u.moraleState]}${u.engaged ? ' · Engaged' : ''}</span>`;
  }

  private updateInfo(sel: UnitView[]): void {
    if (sel.length !== 1) {
      this.info.style.display = sel.length ? 'block' : 'none';
      if (sel.length) this.info.innerHTML = `<h3>${sel.length} units selected</h3><p>${sel.reduce((s, u) => s + u.alive, 0)} men</p>`;
      return;
    }
    const u = sel[0], d = u.def;
    this.info.style.display = 'block';
    const stat = (k: string, v: number | string) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`;
    this.info.innerHTML = `<h3>${d.name}${u.isGeneral ? ' ★' : ''}</h3>
      <div class="info-row"><span class="pill ${u.moraleState}">${MORALE_LABEL[u.moraleState]}</span><span class="pill">${u.fatigueState}</span><span>${u.alive}/${u.startMen} · ${u.kills} kills</span></div>
      ${stat('Melee attack', d.meleeAttack)}${stat('Melee defence', d.meleeDefense)}${stat('Weapon damage', `${d.weaponDamage} (+${d.apDamage} AP)`)}
      ${stat('Charge bonus', d.chargeBonus)}${stat('Armour', d.armor)}${stat('Leadership', d.leadership)}
      ${d.missile ? stat('Missile', `${d.missile.damage} dmg · ${d.missile.range} m · ${u.ammo}/${d.missile.ammo}`) : ''}
      <p class="desc">${d.description}</p>`;
  }

  private drawMinimap(view: BattleView): void {
    const cv = this.minimap, g = cv.getContext('2d')!;
    const S = cv.width, H = this.halfSize;
    if (!this.minimapBg) {
      const img = g.createImageData(S, S);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const wx = (x / S - 0.5) * 2 * H, wz = (0.5 - y / S) * 2 * H;
        const h = this.stage.world.height(wx, wz);
        const hx = this.stage.world.height(wx + 4, wz) - h;
        const shade = 150 + h * 3 - hx * 30;
        const o = (y * S + x) * 4;
        img.data[o] = shade * 0.95; img.data[o + 1] = shade * 0.88; img.data[o + 2] = shade * 0.66; img.data[o + 3] = 255;
      }
      this.minimapBg = img;
    }
    g.putImageData(this.minimapBg, 0, 0);
    const toPx = (x: number, z: number) => [(x / (2 * H) + 0.5) * S, (0.5 - z / (2 * H)) * S] as const;
    for (const u of view.units) {
      if (u.gone || u.alive === 0) continue;
      const [px, py] = toPx(u.x, u.z);
      const own = u.side === this.session.playerSide;
      g.fillStyle = u.moraleState === 'routing' || u.moraleState === 'shattered' ? '#ffffff' : own ? '#4fd04a' : '#e2382b';
      const w = Math.max(3, (u.files * u.def.spacing[0] * S) / (2 * H));
      g.save(); g.translate(px, py); g.rotate(u.facing);
      g.fillRect(-w / 2, -2, w, 4);
      if (this.selection.units.has(u.index)) { g.strokeStyle = '#ffe9a0'; g.lineWidth = 1.5; g.strokeRect(-w / 2 - 2, -4, w + 4, 8); }
      g.restore();
    }
    const cam = this.stage.cam;
    const [cx, cy] = toPx(cam.camera.position.x, cam.camera.position.z);
    const [tx, ty] = toPx(cam.target.x, cam.target.z);
    g.strokeStyle = 'rgba(255,240,200,.9)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(tx, ty); g.stroke();
    g.beginPath(); g.arc(tx, ty, 4, 0, Math.PI * 2); g.stroke();
  }

  private minimapClick(e: PointerEvent): void {
    const r = this.minimap.getBoundingClientRect();
    const H = this.halfSize;
    const x = ((e.clientX - r.left) / r.width - 0.5) * 2 * H, z = (0.5 - (e.clientY - r.top) / r.height) * 2 * H;
    this.stage.cam.lookAt(x, z, this.stage.cam.yaw, this.stage.cam.distance);
  }

  destroy(): void {
    this.root.remove();
  }
}
