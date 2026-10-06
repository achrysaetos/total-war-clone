import { UNITS } from '../sim/units';
import { DEFAULT_ARMIES } from '../sim/setup';
import type { BattleView, FactionId, Side } from '../sim/types';
import { cardUrl, unitIconSvg } from './icons';

export type LightingName = 'golden' | 'midday' | 'overcast';

export interface BattleChoice {
  readonly faction: FactionId;
  readonly armies: Record<FactionId, string[]>;
  readonly unitScale: number;
  readonly lighting: LightingName;
  readonly quality: 'high' | 'medium' | 'low';
  readonly mapSeed: number;
  readonly spectate: boolean;
  readonly seed: number;
}

export const MAPS = [
  { seed: 7, name: 'Etruscan Hills' },
  { seed: 21, name: 'Apennine Valley' },
  { seed: 42, name: 'Plain of the Arverni' },
] as const;

const FACTION_NAME: Record<FactionId, string> = { rome: 'Rome', gaul: 'The Arverni' };

function art(defId: string): string {
  const def = UNITS.find((u) => u.id === defId)!;
  return `<div class="art">${unitIconSvg(def)}<img src="${cardUrl(def)}" onload="this.previousElementSibling.remove()" onerror="this.remove()" alt=""></div>`;
}

/** Custom battle screen: pick a side, both armies' composition, unit size and time of day. */
export function showSetup(root: HTMLElement, initial: BattleChoice | null, onStart: (c: BattleChoice) => void): () => void {
  const state: BattleChoice = initial ?? {
    faction: 'rome', unitScale: 0.5, lighting: 'golden', quality: 'medium', mapSeed: 7, spectate: false, seed: 1 + Math.floor(Math.random() * 1e6),
    armies: { rome: [...DEFAULT_ARMIES.rome], gaul: [...DEFAULT_ARMIES.gaul] },
  };
  const screen = document.createElement('div');
  screen.className = 'screen';
  root.appendChild(screen);
  const render = () => {
    const count = (f: FactionId, id: string) => state.armies[f].filter((x) => x === id).length;
    const rosterHtml = (f: FactionId) => UNITS.filter((u) => u.faction === f).map((u) => `
      <div class="roster-item">${art(u.id)}<span class="name">${u.name}<br><small>${u.men} men · ${u.role.replace('_', ' ')}</small></span>
      <button data-f="${f}" data-id="${u.id}" data-d="-1">−</button><span class="count">${count(f, u.id)}</span><button data-f="${f}" data-id="${u.id}" data-d="1">+</button></div>`).join('');
    const total = (f: FactionId) => state.armies[f].length;
    screen.innerHTML = `<div class="sheet">
      <h1>Imperium · Field Battle</h1>
      <p class="sub">A Roman legion meets a Gallic war host in the hills of Italia.</p>
      <h2>Command</h2>
      <div class="row">
        ${(['rome', 'gaul'] as const).map((f) => `<div class="choice ${state.faction === f && !state.spectate ? 'on' : ''}" data-faction="${f}">${FACTION_NAME[f]}</div>`).join('')}
        <div class="choice ${state.spectate ? 'on' : ''}" data-spectate="1">Watch AI vs AI</div>
      </div>
      <h2>Battlefield</h2>
      <div class="row" style="margin-bottom:8px">
        ${MAPS.map((m) => `<div class="choice ${state.mapSeed === m.seed ? 'on' : ''}" data-map="${m.seed}">${m.name}</div>`).join('')}
      </div>
      <div class="row">
        ${(['golden', 'midday', 'overcast'] as const).map((l) => `<div class="choice ${state.lighting === l ? 'on' : ''}" data-light="${l}">${l === 'golden' ? 'Late afternoon' : l === 'midday' ? 'Midday' : 'Overcast'}</div>`).join('')}
        <span style="margin-left:24px">Unit size</span>
        ${[[0.25, 'Small'], [0.5, 'Medium'], [0.75, 'Large'], [1, 'Ultra']].map(([v, n]) => `<div class="choice ${state.unitScale === v ? 'on' : ''}" data-scale="${v}">${n}</div>`).join('')}
      </div>
      <div class="row" style="margin-top:8px"><span>Graphics</span>
        ${(['high', 'medium', 'low'] as const).map((q) => `<div class="choice ${state.quality === q ? 'on' : ''}" data-quality="${q}">${q[0].toUpperCase() + q.slice(1)}</div>`).join('')}
      </div>
      <h2>Legion of Rome · ${total('rome')}/20 units</h2>
      <div class="roster">${rosterHtml('rome')}</div>
      <h2>Arverni war host · ${total('gaul')}/20 units</h2>
      <div class="roster">${rosterHtml('gaul')}</div>
      <div class="actions"><button class="btn big" data-start="1">To Battle</button></div>
    </div>`;
  };
  screen.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('[data-faction],[data-spectate],[data-light],[data-scale],[data-quality],[data-map],[data-id],[data-start]') as HTMLElement | null;
    if (!t) return;
    const d = t.dataset;
    const s = state as { -readonly [K in keyof BattleChoice]: BattleChoice[K] };
    if (d.faction) { s.faction = d.faction as FactionId; s.spectate = false; }
    if (d.spectate) s.spectate = !s.spectate;
    if (d.light) s.lighting = d.light as LightingName;
    if (d.scale) s.unitScale = Number(d.scale);
    if (d.map) s.mapSeed = Number(d.map);
    if (d.quality) s.quality = d.quality as BattleChoice['quality'];
    if (d.id && d.f) {
      const list = s.armies[d.f as FactionId];
      if (d.d === '1' && list.length < 20) list.push(d.id);
      if (d.d === '-1') { const k = list.lastIndexOf(d.id); if (k >= 0) list.splice(k, 1); }
    }
    if (d.start) {
      if (!state.armies.rome.some((id) => !id.endsWith('general')) || !state.armies.gaul.some((id) => !id.endsWith('general'))) return;
      screen.remove();
      onStart(state);
      return;
    }
    render();
  });
  render();
  return () => screen.remove();
}

/** Post-battle summary with per-unit kills and losses, Rome II style. */
export function showResults(root: HTMLElement, view: BattleView, playerSide: Side, spectate: boolean, actions: { again: () => void; replay: () => void; setup: () => void }): () => void {
  const screen = document.createElement('div');
  screen.className = 'screen results';
  const r = view.result!;
  const won = r.winner === playerSide;
  const lossOf = (side: Side) => {
    const us = view.units.filter((u) => u.side === side);
    return us.reduce((s, u) => s + u.startMen - u.alive, 0) / Math.max(1, us.reduce((s, u) => s + u.startMen, 0));
  };
  const grade = (winner: Side) => {
    const own = lossOf(winner), foe = lossOf((1 - winner) as Side);
    return own < 0.25 && foe > 0.4 ? 'Decisive Victory' : own < 0.55 ? 'Close Victory' : 'Pyrrhic Victory';
  };
  const verdict = r.winner === null ? 'Draw'
    : spectate ? `${r.winner === 0 ? 'Roman' : 'Gallic'} ${grade(r.winner)}`
    : won ? grade(playerSide)
    : lossOf(r.winner) > 0.5 ? 'Valiant Defeat' : lossOf(playerSide) > 0.8 ? 'Crushing Defeat' : 'Defeat';
  const rows = (side: Side) => view.units.filter((u) => u.side === side).map((u) =>
    `<tr><td>${u.def.name}${u.isGeneral ? ' ★' : ''}</td><td>${u.startMen}</td><td>${u.startMen - u.alive}</td><td>${u.kills}</td><td>${u.gone && u.alive > 0 ? 'Fled' : u.alive === 0 ? 'Destroyed' : u.moraleState}</td></tr>`).join('');
  const sum = (side: Side, f: (u: BattleView['units'][number]) => number) => view.units.filter((u) => u.side === side).reduce((s, u) => s + f(u), 0);
  const table = (side: Side, name: string) => `<h2>${name} · ${sum(side, (u) => u.startMen)} men, ${sum(side, (u) => u.startMen - u.alive)} lost, ${sum(side, (u) => u.kills)} kills</h2>
    <table class="stats"><tr><th>Unit</th><th>Men</th><th>Lost</th><th>Kills</th><th>State</th></tr>${rows(side)}</table>`;
  screen.innerHTML = `<div class="sheet">
    <div class="verdict ${spectate || r.winner === null ? '' : won ? 'win' : 'loss'}">${verdict}</div>
    <p class="sub">${r.reason === 'time' ? 'The day ended before either army broke.' : r.reason === 'annihilation' ? 'One army was destroyed to the last man.' : 'The enemy army broke and fled the field.'} Battle lasted ${Math.floor(r.seconds / 60)} min ${Math.floor(r.seconds % 60)} s.</p>
    ${table(0, 'Legion of Rome')}${table(1, 'Arverni war host')}
    <div class="actions"><button class="btn big" data-a="replay">Watch Replay</button><button class="btn big" data-a="again">Fight Again</button><button class="btn big" data-a="setup">New Battle</button></div>
  </div>`;
  screen.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).dataset.a;
    if (!a) return;
    screen.remove();
    if (a === 'again') actions.again();
    if (a === 'replay') actions.replay();
    if (a === 'setup') actions.setup();
  });
  root.appendChild(screen);
  return () => screen.remove();
}
