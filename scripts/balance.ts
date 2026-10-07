/**
 * Balance sensitivity: AI vs AI with the default armies over many seeds, at baseline and with one
 * faction's melee attack, melee defence or hit points scaled by +-5%.
 *
 *   npx vite-node scripts/balance.ts [--seeds=20] [--jobs=8] [--only=baseline]
 *
 * Each battle runs in its own process, since perturbing a stat mutates the shared unit table.
 */
import { spawn } from 'node:child_process';
import { Battle } from '../src/sim/battle';
import { BattleAI } from '../src/sim/ai';
import { makeCustomBattle } from '../src/sim/setup';
import { UNITS } from '../src/sim/units';
import type { FactionId, UnitDef } from '../src/sim/types';

type Stat = 'meleeAttack' | 'meleeDefense' | 'hp';
interface Config {
  readonly name: string;
  readonly faction?: FactionId;
  readonly stat?: Stat;
  readonly scale?: number;
}

const CONFIGS: Config[] = [{ name: 'baseline' }];
for (const faction of ['rome', 'gaul'] as const)
  for (const stat of ['meleeAttack', 'meleeDefense', 'hp'] as const)
    for (const scale of [1.05, 0.95]) CONFIGS.push({ name: `${faction} ${stat} ${scale > 1 ? '+5%' : '-5%'}`, faction, stat, scale });

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

interface Outcome {
  readonly config: string;
  readonly seed: number;
  readonly winner: number | null;
  readonly reason: string;
  readonly seconds: number;
  /** Most units of one side that broke inside any 10 s window. */
  readonly cascade: number;
}

function runOne(config: Config, seed: number): Outcome {
  if (config.faction && config.stat && config.scale) {
    for (const def of UNITS) if (def.faction === config.faction) (def as { -readonly [K in keyof UnitDef]: UnitDef[K] })[config.stat] = def[config.stat] * config.scale;
  }
  const b = new Battle(makeCustomBattle({ seed }));
  const ais = [new BattleAI(0), new BattleAI(1)];
  const breaks: number[][] = [[], []];
  while (!b.view().result) {
    const v = b.view();
    b.step([...ais[0].think(v, b), ...ais[1].think(v, b)]);
    for (const e of b.view().events) if (e.type === 'rout' || e.type === 'shattered') breaks[b.view().units[e.unit].side].push(b.view().seconds);
  }
  const cascade = Math.max(
    ...breaks.map((ts) => {
      let best = 0;
      for (let i = 0; i < ts.length; i++) {
        let n = 0;
        for (let j = i; j < ts.length && ts[j] - ts[i] <= 10; j++) n++;
        best = Math.max(best, n);
      }
      return best;
    }),
  );
  const r = b.view().result!;
  return { config: config.name, seed, winner: r.winner, reason: r.reason, seconds: r.seconds, cascade };
}

async function drive(): Promise<void> {
  const seeds = Number(arg('seeds') ?? 20);
  const jobs = Number(arg('jobs') ?? 8);
  const only = arg('only');
  const configs = only ? CONFIGS.filter((c) => c.name === only) : CONFIGS;
  const queue: Array<[number, number]> = [];
  for (let c = 0; c < configs.length; c++) for (let s = 1; s <= seeds; s++) queue.push([CONFIGS.indexOf(configs[c]), s]);
  const results: Outcome[] = [];
  const worker = async (): Promise<void> => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [c, s] = job;
      const out = await new Promise<string>((resolve, reject) => {
        const p = spawn('npx', ['vite-node', 'scripts/balance.ts', '--', `--worker=${c}:${s}`], { stdio: ['ignore', 'pipe', 'inherit'] });
        let buf = '';
        p.stdout.on('data', (d: Buffer) => (buf += d.toString()));
        p.on('close', (code) => (code === 0 ? resolve(buf) : reject(new Error(`job ${c}:${s} exited ${code}`))));
      });
      const line = out.split('\n').find((l) => l.startsWith('{'));
      if (line) results.push(JSON.parse(line) as Outcome);
      process.stderr.write('.');
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  process.stderr.write('\n');
  const rate = (name: string): { gaul: number; n: number; time: number; cascade: number; secs: number } => {
    const rs = results.filter((r) => r.config === name);
    return {
      gaul: rs.filter((r) => r.winner === 1).length,
      n: rs.length,
      time: rs.filter((r) => r.reason === 'time').length,
      cascade: Math.max(0, ...rs.map((r) => r.cascade)),
      secs: rs.reduce((a, r) => a + r.seconds, 0) / Math.max(1, rs.length),
    };
  };
  const base = rate('baseline');
  console.log('config\tgaul wins\tgaul %\tdelta pts\ttime-outs\tworst 10s cascade\tmean battle s');
  for (const c of configs) {
    const r = rate(c.name);
    const pct = (100 * r.gaul) / Math.max(1, r.n);
    const delta = pct - (100 * base.gaul) / Math.max(1, base.n);
    console.log(`${c.name}\t${r.gaul}/${r.n}\t${pct.toFixed(0)}\t${c.name === 'baseline' ? '' : (delta >= 0 ? '+' : '') + delta.toFixed(0)}\t${r.time}\t${r.cascade}\t${r.secs.toFixed(0)}`);
  }
}

const workerArg = arg('worker');
if (workerArg) {
  const [c, s] = workerArg.split(':').map(Number);
  console.log(JSON.stringify(runOne(CONFIGS[c], s)));
} else {
  await drive();
}
