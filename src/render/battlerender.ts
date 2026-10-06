import * as THREE from 'three';
import { Anim, DT, type BattleView, type UnitDef } from '../sim/types';
import type { BattleSession } from '../game/session';
import { loadModel, type ClipName } from './assets';
import { ModelCrowd } from './crowd';
import type { Stage } from './stage';
import { canvasTexture } from './textures';
import { Particles } from './particles';

const CLIP: Record<number, ClipName> = {
  [Anim.Idle]: 'idle', [Anim.Walk]: 'walk', [Anim.Run]: 'run', [Anim.Attack]: 'attack',
  [Anim.Throw]: 'throw', [Anim.Die]: 'die', [Anim.Dead]: 'die',
};
const LOOPED = new Set<ClipName>(['idle', 'walk', 'run']);
/** LOD switch distances in metres; Stage quality presets tune them. */
export const LOD = { near: 30, mid: 95 };

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Instanced flat discs on the ground: selection, hover and order previews. */
export class GroundMarkers {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private readonly m = new THREE.Matrix4();
  private readonly c = new THREE.Color();

  constructor(scene: THREE.Scene, capacity: number) {
    const tex = canvasTexture(64, 64, (g) => {
      const gr = g.createRadialGradient(32, 32, 14, 32, 32, 31);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    });
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, this.c);
    scene.add(this.mesh);
  }

  begin(): void { this.n = 0; }

  add(x: number, y: number, z: number, size: number, color: THREE.ColorRepresentation): void {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    this.m.makeScale(size, 1, size).setPosition(x, y + 0.08, z);
    this.mesh.setMatrixAt(this.n, this.m);
    this.mesh.setColorAt(this.n, this.c.set(color));
    this.n++;
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

class Projectiles {
  private readonly meshes: THREE.InstancedMesh[];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, roughness: 0.7 });
    const stone = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.9 });
    const javelin = new THREE.CylinderGeometry(0.012, 0.012, 1.8, 5);
    const arrow = new THREE.CylinderGeometry(0.006, 0.006, 0.8, 4);
    const sling = new THREE.IcosahedronGeometry(0.04, 0);
    this.meshes = [javelin, arrow, sling].map((g, k) => {
      const mesh = new THREE.InstancedMesh(g, k === 2 ? stone : wood, 4000);
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      return mesh;
    });
  }

  update(view: BattleView, alpha: number): void {
    const p = view.projectiles;
    const counts = [0, 0, 0];
    for (let i = 0; i < p.count; i++) {
      const k = p.kind[i];
      const mesh = this.meshes[k];
      if (!mesh || counts[k] >= 4000) continue;
      const t = alpha * DT;
      this.v.set(p.vx[i], p.vy[i] - 9.81 * t, p.vz[i]).normalize();
      this.q.setFromUnitVectors(this.up, this.v);
      this.m.compose(new THREE.Vector3(p.x[i] + p.vx[i] * t, p.y[i] + p.vy[i] * t, p.z[i] + p.vz[i] * t), this.q, new THREE.Vector3(1, 1, 1));
      mesh.setMatrixAt(counts[k]++, this.m);
    }
    this.meshes.forEach((m, k) => { m.count = counts[k]; m.instanceMatrix.needsUpdate = true; });
  }
}

/** Turns sim state into instanced soldiers, cavalry, projectiles and ground markers each frame. */
export class BattleRenderer {
  private readonly crowds = new Map<string, ModelCrowd>();
  private unitModels: ModelCrowd[][] = [];
  readonly markers: GroundMarkers;
  private readonly projectiles: Projectiles;
  private readonly particles: Particles;
  private lastSeconds = 0;
  private trampleAt = 0;
  private readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private ready = false;
  /** Units to highlight: index -> colour. Written by input/UI. */
  highlight = new Map<number, number>();
  /** Extra ground markers (order previews) drawn into this frame's marker batch. */
  extraMarkers: (() => void) | null = null;
  stats = { drawn: 0, culled: 0, lod: [0, 0, 0] };

  constructor(private readonly stage: Stage) {
    this.markers = new GroundMarkers(stage.scene, 12000);
    this.projectiles = new Projectiles(stage.scene);
    this.particles = new Particles(stage.scene);
  }

  async attach(session: BattleSession): Promise<void> {
    const units = session.view.units;
    const capacity = new Map<string, number>();
    for (const u of units) for (const id of u.def.models) capacity.set(id, (capacity.get(id) ?? 0) + u.startMen);
    await Promise.all([...capacity.keys()].map(async (id) => {
      if (!this.crowds.has(id)) this.crowds.set(id, new ModelCrowd(await loadModel(id), capacity.get(id)!, this.stage.scene));
    }));
    this.unitModels = units.map((u) => u.def.models.map((id) => this.crowds.get(id)!));
    this.stage.world.clearTrample();
    this.trampleAt = 0;
    this.ready = true;
  }

  placeholders(): string[] {
    return [...this.crowds.values()].filter((c) => c.asset.placeholder).map((c) => c.asset.meta.id);
  }

  update(session: BattleSession, seconds: number): void {
    if (!this.ready) return;
    const view = session.view;
    const s = view.soldiers;
    const prev = session.prev;
    const a = session.alpha;
    const cam = this.stage.cam.camera;
    this.projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
    for (const c of this.crowds.values()) c.begin();
    this.markers.begin();
    const stats = { drawn: 0, culled: 0, lod: [0, 0, 0] };
    const H = (x: number, z: number) => this.stage.world.heightFast(x, z);

    for (let i = 0; i < s.count; i++) {
      if (s.left && s.left[i]) continue;
      const u = s.unit[i];
      const x = prev.x[i] + (s.x[i] - prev.x[i]) * a;
      const z = prev.z[i] + (s.z[i] - prev.z[i]) * a;
      const y = H(x, z);
      const unitView = view.units[u];
      const def: UnitDef = unitView.def;
      const big = def.cls === 'cavalry';
      this.sphere.center.set(x, y + 1, z);
      this.sphere.radius = big ? 2.2 : 1.2;
      const hl = this.highlight.get(u);
      if (hl !== undefined && s.alive[i]) this.markers.add(x, y, z, big ? 2.2 : 1.1, hl);
      if (!this.frustum.intersectsSphere(this.sphere)) { stats.culled++; continue; }
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const scaleD = big ? 1.4 : 1;
      const lod = d < LOD.near * scaleD ? 0 : d < LOD.mid * scaleD ? 1 : 2;
      const facing = lerpAngle(prev.facing[i], s.facing[i], a);
      const anim = s.anim[i];
      const clip = CLIP[anim] ?? 'idle';
      const t = anim === Anim.Dead ? 100 : LOOPED.has(clip) ? seconds + (i % 97) * 0.173 : s.animTime[i] + a * DT;
      const tint = 0.88 + ((i * 2654435761) >>> 0) % 1000 / 1000 * 0.22;
      for (const crowd of this.unitModels[u]) crowd.push(lod, x, y, z, facing, clip, t, tint);
      stats.drawn++;
      stats.lod[lod]++;
    }
    for (const c of this.crowds.values()) c.end();
    this.extraMarkers?.();
    this.markers.end();
    this.projectiles.update(view, a);
    const dt = Math.min(0.1, Math.max(0, seconds - this.lastSeconds));
    this.lastSeconds = seconds;
    if (!session.paused) this.particles.update(view, H, seconds, dt, innerHeight);
    if (view.seconds - this.trampleAt >= 1) {
      const span = view.seconds - this.trampleAt;
      this.trampleAt = view.seconds;
      for (let i = 0; i < s.count; i += 2) {
        const an = s.anim[i];
        if (!s.alive[i] || (an !== Anim.Run && an !== Anim.Attack && an !== Anim.Walk)) continue;
        const cav = view.units[s.unit[i]].def.cls === 'cavalry';
        const w = (an === Anim.Attack ? 18 : an === Anim.Run ? 9 : 2.5) * (cav ? 2 : 1) * Math.min(span, 5);
        this.stage.world.trample(s.x[i], s.z[i], cav ? 2 : 1.4, w);
      }
      this.stage.world.flushTrample();
    }
    this.stats = stats;
  }
}
