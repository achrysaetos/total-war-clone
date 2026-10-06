import { loadModel, type ClipName } from './render/assets';
import { ModelCrowd } from './render/crowd';
import type { Stage } from './render/stage';

/** Dev harness: a static army cycling every clip, for checking VAT playback and crowd cost. */
export async function devCrowd(stage: Stage, count: number): Promise<(seconds: number) => void> {
  const ids = ['rome_hastati', 'gaul_swordsman'];
  const crowds = await Promise.all(ids.map(async (id) => new ModelCrowd(await loadModel(id), count, stage.scene)));
  const clips: ClipName[] = ['idle', 'walk', 'run', 'attack', 'throw', 'die'];
  const cam = stage.cam.camera.position;
  return (seconds) => {
    for (const c of crowds) c.begin();
    const perSide = count / 2, files = 40;
    for (let side = 0; side < 2; side++) {
      const crowd = crowds[side];
      for (let i = 0; i < perSide; i++) {
        const unit = Math.floor(i / 160), k = i % 160;
        const x = (unit % 10) * 45 - 225 + (k % files) * 1.0, z = (side ? 1 : -1) * (3 + Math.floor(unit / 10) * 15 + Math.floor(k / files) * 1.2);
        const y = stage.world.height(x, z);
        const d = Math.hypot(x - cam.x, z - cam.z);
        crowd.push(d < 30 ? 0 : 1, x, y, z, side ? Math.PI : 0, clips[unit % clips.length], seconds + k * 0.037, 0.85 + (k % 7) * 0.04);
      }
    }
    for (const c of crowds) c.end();
  };
}
