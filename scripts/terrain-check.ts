import { makeTerrain } from '../src/sim/terrain';
import { makeCustomBattle } from '../src/sim/setup';

for (const seed of [7, 21, 42]) {
  const t = makeTerrain(seed);
  const s = makeCustomBattle({ mapSeed: seed });
  let maxSlope = 0, minH = Infinity, maxH = -Infinity;
  for (const army of s.armies) for (const u of army.units) {
    const g = t.slope(u.x, u.z);
    maxSlope = Math.max(maxSlope, Math.hypot(g.dx, g.dz));
    const h = t.height(u.x, u.z);
    minH = Math.min(minH, h);
    maxH = Math.max(maxH, h);
  }
  const flank = t.height(450, 0) - t.height(0, 0);
  console.log(`map ${seed}: deploy slope max ${maxSlope.toFixed(3)}, deploy height ${minH.toFixed(1)}..${maxH.toFixed(1)}, flank rise at x=450 ${flank.toFixed(1)} m`);
}
