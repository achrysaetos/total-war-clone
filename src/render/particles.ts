import * as THREE from 'three';
import { Anim, type BattleView } from '../sim/types';

const CAP = 6000;

/** Ring buffer of soft billboard puffs: dust under running feet and hooves, blood when men fall. */
export class Particles {
  private readonly pos = new Float32Array(CAP * 3);
  private readonly born = new Float32Array(CAP).fill(-1e9);
  private readonly life = new Float32Array(CAP);
  private readonly size = new Float32Array(CAP);
  private readonly color = new Float32Array(CAP * 3);
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private head = 0;
  private wasAlive: Uint8Array | null = null;
  private dustBudget = 0;

  constructor(scene: THREE.Scene) {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('born', new THREE.BufferAttribute(this.born, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('life', new THREE.BufferAttribute(this.life, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('psize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('pcolor', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, scale: { value: 600 } },
      vertexShader: `
        attribute float born, life, psize; attribute vec3 pcolor; uniform float uTime, scale;
        varying float vA; varying vec3 vC;
        void main(){
          float age = (uTime - born) / life;
          vA = age < 0. || age > 1. ? 0. : (1. - age) * smoothstep(0., .08, age);
          vC = pcolor;
          vec4 mv = modelViewMatrix * vec4(position + vec3(0., age * psize * .5, 0.), 1.);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = vA > 0. ? psize * (0.6 + age) * scale / -mv.z : 0.;
        }`,
      fragmentShader: `
        varying float vA; varying vec3 vC;
        void main(){
          vec2 d = gl_PointCoord - .5; float r = length(d);
          float a = smoothstep(.5, .1, r) * vA * .55;
          if (a < .01) discard;
          gl_FragColor = vec4(vC, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const pts = new THREE.Points(this.geo, this.mat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    scene.add(pts);
  }

  private emit(x: number, y: number, z: number, life: number, size: number, r: number, g: number, b: number, now: number): void {
    const i = this.head;
    this.head = (this.head + 1) % CAP;
    this.pos.set([x, y, z], i * 3);
    this.born[i] = now; this.life[i] = life; this.size[i] = size;
    this.color.set([r, g, b], i * 3);
  }

  update(view: BattleView, height: (x: number, z: number) => number, now: number, dt: number, viewport: number): void {
    const s = view.soldiers;
    if (!this.wasAlive || this.wasAlive.length !== s.count) this.wasAlive = new Uint8Array(s.alive);
    this.dustBudget += dt * 260;
    const stride = 7;
    for (let i = (Math.random() * stride) | 0; i < s.count && this.dustBudget > 0; i += stride) {
      if (!s.alive[i] || s.anim[i] !== Anim.Run) continue;
      const cav = view.units[s.unit[i]].def.cls === 'cavalry';
      if (!cav && Math.random() < 0.6) continue;
      this.dustBudget--;
      const x = s.x[i] + (Math.random() - 0.5), z = s.z[i] + (Math.random() - 0.5);
      this.emit(x, height(x, z) + 0.3, z, cav ? 3.2 : 2.2, cav ? 4.5 : 2.6, 0.42, 0.36, 0.27, now);
    }
    this.dustBudget = Math.min(this.dustBudget, 40);
    for (let i = 0; i < s.count; i++) {
      if (this.wasAlive[i] && !s.alive[i] && !(s.left && s.left[i])) {
        const y = height(s.x[i], s.z[i]) + 1.1;
        for (let k = 0; k < 2; k++) this.emit(s.x[i] + (Math.random() - 0.5) * 0.4, y + Math.random() * 0.3, s.z[i] + (Math.random() - 0.5) * 0.4, 0.7, 0.9, 0.32, 0.03, 0.02, now);
      }
    }
    this.wasAlive.set(s.alive);
    this.mat.uniforms.uTime.value = now;
    this.mat.uniforms.scale.value = viewport * 0.6;
    for (const name of ['position', 'born', 'life', 'psize', 'pcolor']) (this.geo.attributes[name] as THREE.BufferAttribute).needsUpdate = true;
  }
}
