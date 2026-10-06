import { Stage } from './render/stage';
import { LIGHTING } from './render/world';

const params = new URLSearchParams(location.search);
const lighting = LIGHTING[(params.get('light') as keyof typeof LIGHTING) ?? 'golden'] ?? LIGHTING.golden;
const stage = new Stage(document.getElementById('view') as HTMLCanvasElement, 7, lighting);
stage.cam.lookAt(0, -60, 0, 90, 0.5);

let devTick: ((s: number) => void) | null = null;
if (params.get('dev') === 'crowd') {
  const { devCrowd } = await import('./devcrowd');
  devTick = await devCrowd(stage, Number(params.get('n') ?? 6400));
}

let last = performance.now();
const t0 = last;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  devTick?.((now - t0) / 1000);
  stage.render(dt, (now - t0) / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

Object.assign(window, { stage, devTick: (s: number) => devTick?.(s) });
