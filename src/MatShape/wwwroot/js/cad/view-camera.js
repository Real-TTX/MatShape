/* MatShape – the camera of the 3D view: which way one looks (a turn), at which point (target) and how many millimetres fit into the height of the view there. The same three numbers
   serve the parallel projection of a CAD view and the perspective, so changing between them keeps the picture. Named views are plain data: { q, target, height, perspective }.
   Every move is one animation: a new one takes over where the last one was and goes on to what that one still had to do (turn to a face, then fit). */

import * as THREE from '../../lib/three/three.module.js';

const FOV = 30;                          // degrees; narrow, so that shapes stay true
const TAN = Math.tan(FOV * Math.PI / 360);
const MIN = 0.05, MAX = 1e6;
const Z = new THREE.Vector3(0, 0, 1);
const quat = q => (q.isQuaternion ? q : new THREE.Quaternion().fromArray(q));
const vec = p => (p.isVector3 ? p : new THREE.Vector3().fromArray(p));

/** Directions to look from, and what is up then. */
export const VIEWS = {
  iso: [[1, -1, 0.8], [0, 0, 1]], top: [[0, 0, 1], [0, 1, 0]], bottom: [[0, 0, -1], [0, -1, 0]], front: [[0, -1, 0], [0, 0, 1]], back: [[0, 1, 0], [0, 0, 1]], right: [[1, 0, 0], [0, 0, 1]], left: [[-1, 0, 0], [0, 0, 1]],
};

/** The turn of a camera that looks from a direction with a given up. */
export function turnOf(from, up) {
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(...from).normalize(), new THREE.Vector3(), new THREE.Vector3(...up).normalize()));
}

export class Camera {
  constructor(changed) {
    this.changed = changed;
    this.parallel = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1000);
    this.central = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1000);
    this.perspective = false;
    this.quaternion = turnOf(...VIEWS.iso);
    this.target = new THREE.Vector3();
    this.height = 200;
    this.width = this.pixels = 1;          // the size of the view on the screen
    this.radius = 150;                     // how far the drawn things reach from their middle
    this.middle = new THREE.Vector3();
    this.free = null;                      // () => what the forms over the view leave of it (see viewport.js), for around()
    this.run = null;
  }

  get active() { return this.perspective ? this.central : this.parallel; }

  /** From the eye to the target (perspective). */
  get distance() { return this.height / 2 / TAN; }

  axis(x, y, z) { return new THREE.Vector3(x, y, z).applyQuaternion(this.quaternion); }

  update() {
    const c = this.active, aspect = this.width / this.pixels, h = this.height / 2, reach = (Math.max(this.radius, this.height * 3) + this.target.distanceTo(this.middle)) * 1.2;
    if (this.perspective) {
      const d = this.distance;
      c.aspect = aspect;
      c.near = Math.max(d / 200, d - reach);
      c.far = d + reach;
      this.back = d;
    } else {
      c.left = -h * aspect; c.right = h * aspect; c.top = h; c.bottom = -h;
      c.near = 0;
      c.far = 2 * reach;
      this.back = reach;
    }
    c.quaternion.copy(this.quaternion);
    c.position.copy(this.target).add(this.axis(0, 0, this.back));
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.changed();
  }

  // ---- between the screen and the world ------------------------------------------------------------------------------------------------------------------------

  /** The ray through a place of the view ({ x, y } from -1 to 1): { o, d } with d of length 1. */
  ray(ndc) {
    const h = this.height / 2, x = ndc.x * this.width / this.pixels, back = this.axis(0, 0, 1);
    const onView = this.target.clone().add(this.axis(x * h, ndc.y * h, 0));
    if (!this.perspective) return { o: onView.addScaledVector(back, this.back).toArray(), d: back.negate().toArray() };
    const eye = this.target.clone().addScaledVector(back, this.back);
    return { o: eye.toArray(), d: onView.sub(eye).normalize().toArray() };
  }

  /** The millimetres of a pixel at a distance along a ray. */
  perPixel(t) { return this.perspective ? 2 * Math.max(0, t) * TAN / this.pixels : this.height / this.pixels; }

  /** The millimetres of a pixel at a point. */
  perPixelAt(point) { return this.perPixel(this.perspective ? this.axis(0, 0, -1).dot(vec(point).clone().sub(this.active.position)) : 0); }

  /** The four planes of a rectangle of the view (two corners in ndc): [nx, ny, nz, d], inside where n·p + d >= 0. */
  volume(a, b) {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    const rays = [[x0, y1], [x1, y1], [x1, y0], [x0, y0]].map(([x, y]) => this.ray({ x, y })), middle = this.ray({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }), inner = vec(middle.o).addScaledVector(vec(middle.d), 1);
    return rays.map((r, i) => {
      const s = rays[(i + 1) % 4], n = this.perspective ? vec(r.d).cross(vec(s.d)) : vec(s.o).sub(vec(r.o)).cross(vec(r.d));
      n.normalize();
      let d = -n.dot(vec(r.o));
      if (n.dot(inner) + d < 0) { n.negate(); d = -d; }
      return [n.x, n.y, n.z, d];
    });
  }

  /** The point of the plane through the target that faces the viewer, under a place of the view. */
  onView(ndc) { return this.target.clone().add(this.axis(ndc.x * this.height / 2 * this.width / this.pixels, ndc.y * this.height / 2, 0)); }

  // ---- moves by hand (they stop an animation) --------------------------------------------------------------------------------------------------------------------

  stop() { this.run = null; }

  /** Turns about a point (the target when none is given) by angles about the vertical of the world and the horizontal of the screen. */
  orbit(yaw, pitch, pivot = this.target) {
    this.stop();
    const turn = new THREE.Quaternion().setFromAxisAngle(this.axis(1, 0, 0), pitch).multiply(new THREE.Quaternion().setFromAxisAngle(Z, yaw));
    this.turn(turn, pivot);
  }

  turn(turn, pivot = this.target) {
    if (pivot !== this.target) this.target.sub(pivot).applyQuaternion(turn).add(pivot);
    this.quaternion.premultiply(turn).normalize();
    this.update();
  }

  /** Moves the picture by pixels. */
  pan(dx, dy) {
    this.stop();
    const s = this.height / this.pixels;
    this.target.add(this.axis(-dx * s, dy * s, 0));
    this.update();
  }

  /** Zooms by a factor (> 1 out) and keeps the point under a place of the view where it is. depth: how far in front of the target the thing under it lies (perspective only). */
  zoomAt(factor, ndc, depth = 0) {
    this.stop();
    if (this.perspective && depth) {
      // the target goes to the depth of what one looks at, so that one can come near to it
      const d = Math.max(this.distance * 0.02, this.distance - depth);
      this.target.add(this.axis(0, 0, this.distance - d));
      this.height = d * 2 * TAN;
    }
    const before = this.onView(ndc);
    this.height = Math.min(MAX, Math.max(MIN, this.height * factor));
    this.target.add(before.sub(this.onView(ndc)));
    this.update();
  }

  // ---- animated moves ----------------------------------------------------------------------------------------------------------------------------------------------

  /** Where a running animation goes (or where the camera is). */
  get goal() { return this.run?.to || { q: this.quaternion, target: this.target, height: this.height }; }

  /** Goes to { q?, target?, height? }; what is not named goes on to where it was going. */
  go(to, animate = true, ms = 260) {
    const goal = { q: quat(to.q || this.goal.q).clone().normalize(), target: vec(to.target || this.goal.target).clone(), height: Math.min(MAX, Math.max(MIN, to.height || this.goal.height)) };
    const still = typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!animate || still) {
      this.stop();
      this.quaternion.copy(goal.q); this.target.copy(goal.target); this.height = goal.height;
      this.update();
      return;
    }
    const run = this.run = { to: goal }, q = this.quaternion.clone(), target = this.target.clone(), height = this.height, start = performance.now();
    const step = now => {
      if (this.run !== run) return;
      const k = Math.min(1, Math.max(0, (now - start) / ms)), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.quaternion.slerpQuaternions(q, goal.q, e);
      this.target.lerpVectors(target, goal.target, e);
      this.height = height * Math.pow(goal.height / height, e);
      if (k === 1) this.run = null;
      this.update();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** What to go to so that points ([x, y, z] …) fill the view – what is free of it –, seen the way the camera looks at the end of its move.
      margin: the air around them, least: the smallest height of the view (one point has no size). */
  around(points, margin = 1.25, least = MIN) {
    const q = this.goal.q, back = q.clone().invert(), lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity), seen = points.map(p => new THREE.Vector3(...p).applyQuaternion(back));
    for (const p of seen) { lo.min(p); hi.max(p); }
    const middle = lo.clone().add(hi).multiplyScalar(0.5), aspect = this.width / this.pixels, free = this.free?.() || { x: 0.5, y: 0.5, w: 1, h: 1 };
    let height = Math.max((hi.y - lo.y) / free.h, (hi.x - lo.x) / aspect / free.w);
    if (this.perspective) for (const p of seen) height = Math.max(height, 2 * TAN * (Math.max(Math.abs(p.y - middle.y) / free.h, Math.abs(p.x - middle.x) / aspect / free.w) / TAN + p.z - middle.z));
    height = Math.max(height * margin, least);
    middle.x -= (free.x - 0.5) * height * aspect;
    middle.y += (free.y - 0.5) * height;
    return { target: middle.applyQuaternion(q), height };
  }

  /** The view as data (to come back to it, to give it a name). */
  save() { return { q: this.quaternion.toArray(), target: this.target.toArray(), height: this.height, perspective: this.perspective }; }
}
