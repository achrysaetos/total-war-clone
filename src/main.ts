import { App } from './app';
import { Stage } from './render/stage';
import { LIGHTING } from './render/world';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;

if (params.get('dev') === 'crowd') {
  const stage = new Stage(canvas, 7, LIGHTING.golden);
  stage.cam.lookAt(0, -60, 0, 90, 0.5);
  const { devCrowd } = await import('./devcrowd');
  const devTick = await devCrowd(stage, Number(params.get('n') ?? 6400));
  const t0 = performance.now();
  let last = t0;
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    devTick((now - t0) / 1000);
    stage.render(dt, (now - t0) / 1000);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  Object.assign(window, { stage, devTick });
} else {
  const app = new App(canvas);
  app.showSetup();
  if (import.meta.env.DEV || params.has('driver')) (await import('./dev/driver')).installDriver(app);
  Object.assign(window, { app, stage: app.stage });
}
