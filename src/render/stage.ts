import * as THREE from 'three';
import { World, LIGHTING, type Lighting } from './world';
import { BattleCamera } from './camera';
import { installGrade } from './post';
import { LOD } from './battlerender';

/** Owns the WebGL context, the scene, the camera and the post chain. Everything else draws into `scene`. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  world: World;
  readonly cam: BattleCamera;
  private readonly frameTimes: number[] = [];

  constructor(readonly canvas: HTMLCanvasElement, mapSeed: number, lighting: Lighting = LIGHTING.golden, pixelRatio = Math.min(devicePixelRatio, 1.25)) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    installGrade();
    this.renderer.toneMapping = THREE.CustomToneMapping;
    this.renderer.toneMappingExposure = lighting.exposure;
    this.world = new World(this.scene, this.renderer, mapSeed, lighting);
    this.cam = new BattleCamera(canvas, (x, z) => this.world.height(x, z), 1100);
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  private resize(): void {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.cam.resize(innerWidth, innerHeight);
  }

  private seconds = 0;

  render(dt: number, seconds: number): void {
    this.seconds = seconds;
    this.cam.update(dt);
    const c = this.cam.camera.position, t = this.cam.target;
    const grassAt = new THREE.Vector3(c.x + (t.x - c.x) * 0.5, 0, c.z + (t.z - c.z) * 0.5);
    const toward = new THREE.Vector3(t.x - c.x, 0, t.z - c.z);
    if (toward.length() > 30) grassAt.set(c.x, 0, c.z).addScaledVector(toward.normalize(), 30);
    this.world.update(t, c.y - t.y, seconds, grassAt, c);
    this.renderer.render(this.scene, this.cam.camera);
    if (dt > 0) this.frameTimes.push(dt * 1000);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
  }

  /** Renders n frames back to back, waiting for the GPU each time. Works while the page is hidden. */
  bench(n: number, before?: (i: number) => void): { msPerFrame: number; triangles: number; calls: number } {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    this.render(0, this.seconds); sync();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) { before?.(i); this.render(0, this.seconds + i / 60); sync(); }
    let triangles = 0, calls = 0;
    this.renderer.info.autoReset = false; this.renderer.info.reset();
    this.render(0, this.seconds); sync();
    triangles = this.renderer.info.render.triangles; calls = this.renderer.info.render.calls;
    this.renderer.info.autoReset = true;
    const msPerFrame = (performance.now() - t0) / n;
    return { msPerFrame, triangles, calls };
  }

  /** Rome II-style graphics preset: resolution scale, shadow resolution and grass density. */
  setQuality(q: 'high' | 'medium' | 'low'): void {
    const pr = { high: Math.min(devicePixelRatio, 1.25), medium: 1, low: 0.75 }[q];
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(innerWidth, innerHeight, false);
    const size = { high: 4096, medium: 2048, low: 1024 }[q];
    const sh = this.world.sun.shadow;
    if (sh.mapSize.x !== size) { sh.mapSize.set(size, size); sh.map?.dispose(); sh.map = null; }
    this.world.setGrassDensity({ high: 1, medium: 0.55, low: 0.25 }[q]);
    Object.assign(LOD, { high: { near: 30, mid: 95 }, medium: { near: 20, mid: 65 }, low: { near: 12, mid: 40 } }[q]);
  }

  /** Rebuilds the battlefield for another map seed, keeping camera, renderer and units. */
  setMap(mapSeed: number, lighting: Lighting): void {
    if (this.world.terrain.seed === mapSeed) return;
    this.world.dispose();
    this.world = new World(this.scene, this.renderer, mapSeed, lighting);
  }

  fps(): number {
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / Math.max(1, this.frameTimes.length);
    return avg > 0 ? 1000 / avg : 0;
  }

  /** Renders one frame and posts it to the dev server's capture endpoint. Used by the verification driver. */
  async capture(name: string, seconds = this.seconds, dir = ''): Promise<void> {
    this.render(0, seconds);
    const blob = await new Promise<Blob>((res) => this.canvas.toBlob((b) => res(b!), 'image/jpeg', 0.92));
    await fetch(`/__shot?name=${encodeURIComponent(name)}${dir ? `&dir=${dir}` : ''}`, { method: 'POST', body: blob });
  }
}
