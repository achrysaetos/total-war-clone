import * as THREE from 'three';

/** Rome II-style battle camera: WASD pans, Q/E rotate, wheel zooms, middle-drag orbits and tilts. */
export class BattleCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly target = new THREE.Vector3();
  yaw = 0;
  pitch = 0.62;
  distance = 70;
  private wantDistance = 70;
  private readonly keys = new Set<string>();
  private orbiting = false;
  private last = { x: 0, y: 0 };
  enabled = true;
  /** Pans when the mouse rests at a screen edge, as in Rome II. */
  edgePan = true;
  private mouse = { x: -1, y: -1, inside: false };

  constructor(private readonly dom: HTMLElement, private readonly groundHeight: (x: number, z: number) => number, private readonly limit: number) {
    this.camera = new THREE.PerspectiveCamera(42, dom.clientWidth / dom.clientHeight, 0.3, 12000);
    addEventListener('keydown', (e) => { if (!(e.target instanceof HTMLInputElement)) this.keys.add(e.code); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wantDistance = THREE.MathUtils.clamp(this.wantDistance * Math.exp(e.deltaY * 0.0012), 4, 900);
    }, { passive: false });
    addEventListener('pointermove', (e) => { this.mouse = { x: e.clientX, y: e.clientY, inside: true }; });
    document.addEventListener('mouseleave', () => { this.mouse.inside = false; });
    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 1) return;
      this.orbiting = true; this.last = { x: e.clientX, y: e.clientY };
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (!this.orbiting) return;
      this.yaw -= (e.clientX - this.last.x) * 0.005;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.last.y) * 0.004, 0.05, 1.45);
      this.last = { x: e.clientX, y: e.clientY };
    });
    dom.addEventListener('pointerup', (e) => { if (e.button === 1) this.orbiting = false; });
  }

  lookAt(x: number, z: number, yaw: number, distance: number, pitch = this.pitch): void {
    this.target.set(x, this.groundHeight(x, z), z);
    this.yaw = yaw; this.distance = distance; this.wantDistance = distance; this.pitch = pitch;
    this.apply();
  }

  update(dt: number): void {
    if (this.enabled) {
      const k = this.keys;
      const speed = (k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1) * (12 + this.distance * 0.9) * dt;
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      let mx = 0, mz = 0;
      if (k.has('KeyW') || k.has('ArrowUp')) { mx += fx; mz += fz; }
      if (k.has('KeyS') || k.has('ArrowDown')) { mx -= fx; mz -= fz; }
      if (k.has('KeyA') || k.has('ArrowLeft')) { mx += fz; mz -= fx; }
      if (k.has('KeyD') || k.has('ArrowRight')) { mx -= fz; mz += fx; }
      if (this.edgePan && this.mouse.inside && !this.orbiting) {
        const m = 6;
        if (this.mouse.y <= m) { mx += fx; mz += fz; }
        if (this.mouse.y >= innerHeight - m) { mx -= fx; mz -= fz; }
        if (this.mouse.x <= m) { mx += fz; mz -= fx; }
        if (this.mouse.x >= innerWidth - m) { mx -= fz; mz += fx; }
      }
      this.target.x = THREE.MathUtils.clamp(this.target.x + mx * speed, -this.limit, this.limit);
      this.target.z = THREE.MathUtils.clamp(this.target.z + mz * speed, -this.limit, this.limit);
      if (k.has('KeyQ')) this.yaw += 1.6 * dt;
      if (k.has('KeyE')) this.yaw -= 1.6 * dt;
    }
    this.distance += (this.wantDistance - this.distance) * Math.min(1, dt * 10);
    this.target.y += (this.groundHeight(this.target.x, this.target.z) - this.target.y) * Math.min(1, dt * 8);
    this.apply();
  }

  private apply(): void {
    const close = THREE.MathUtils.smoothstep(this.distance, 4, 40);
    const pitch = this.pitch * (0.35 + 0.65 * close);
    const c = this.camera;
    const horiz = Math.cos(pitch) * this.distance;
    c.position.set(this.target.x - Math.sin(this.yaw) * horiz, this.target.y + Math.sin(pitch) * this.distance, this.target.z - Math.cos(this.yaw) * horiz);
    const floor = this.groundHeight(c.position.x, c.position.z) + 1.4;
    if (c.position.y < floor) c.position.y = floor;
    const look = this.target.clone();
    look.y += 1.4 * (1 - close);
    c.lookAt(look);
  }

  resize(w: number, h: number): void {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
