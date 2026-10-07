import { Battle } from '../src/sim/battle';
import { BattleAI } from '../src/sim/ai';
import { makeCustomBattle } from '../src/sim/setup';
import { DT, type BattleView, type Side } from '../src/sim/types';

const arg = (name: string, fallback: number): number => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : fallback;
};

const seed = arg('seed', 1);
const scale = arg('scale', 1);
const mapSeed = arg('map', 7);
const battle = new Battle(makeCustomBattle({ seed, unitScale: scale, mapSeed }));
const ais = [new BattleAI(0), new BattleAI(1)];

const sideSummary = (v: BattleView, side: Side): string => {
  const units = v.units.filter((u) => u.side === side);
  const men = units.reduce((s, u) => s + u.alive, 0);
  const start = units.reduce((s, u) => s + u.startMen, 0);
  const routing = units.filter((u) => !u.gone && (u.moraleState === 'routing' || u.moraleState === 'shattered')).length;
  const gone = units.filter((u) => u.gone).length;
  return `${men}/${start} men, ${routing} routing, ${gone} gone`;
};

console.log(`seed ${seed}, map ${mapSeed}, ${battle.n} soldiers, scale ${scale}`);
let simMs = 0;
let lastReport = 0;
while (!battle.view().result) {
  const v = battle.view();
  const cmds = [...ais[0].think(v, battle), ...ais[1].think(v, battle)];
  const t0 = performance.now();
  battle.step(cmds);
  simMs += performance.now() - t0;
  const now = battle.view().seconds;
  if (now - lastReport >= 30 - DT / 2) {
    lastReport = now;
    console.log(`t=${now.toFixed(0)}s  rome: ${sideSummary(battle.view(), 0)}  |  gaul: ${sideSummary(battle.view(), 1)}`);
  }
}
const v = battle.view();
const r = v.result!;
const winner = r.winner === null ? 'draw' : r.winner === 0 ? 'rome' : 'gaul';
console.log(`result: ${winner} by ${r.reason} after ${r.seconds.toFixed(1)} s sim time`);
console.log(`rome: ${sideSummary(v, 0)}  |  gaul: ${sideSummary(v, 1)}`);
console.log(`${v.tick} ticks, ${(simMs / v.tick).toFixed(3)} ms/tick (step only), hash ${battle.hash().toString(16)}`);
