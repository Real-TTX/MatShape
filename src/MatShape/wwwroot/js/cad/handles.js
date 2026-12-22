/* MatShape – handles in the 3D view: arrows and arcs over the model that are dragged with the mouse or a finger instead of typing a number (the depth of an extrude, the angle of a
   revolve, the radius of a fillet, the place of a part). They keep their size on the screen, lie over everything, light up under the pointer and snap to round values, whose steps get
   finer the nearer one is; with Shift the value is free. Esc or a second finger puts the value back.

     const h = view.handles.add({ kind: 'distance', at, axis, value, changed(value), ended(value) });   h.set({ value: 12 });   h.remove();

   kinds:  distance  an arrow at `at + axis · value · factor` that is pulled along the axis
           radius    the same with two heads and never below 0 (at: a place on the edge, axis: where the rounding grows to, factor: how far the arrow goes per millimetre of radius)
           angle     an arc about `axis` through `at`, counted from the direction `x`; values in degrees
           triad     arrows, planes and arcs in a frame { o, x, y, n }: moves and turns freely; values { matrix, kind: 'move' | 'turn', move: [x, y, z], axis: 0 | 1 | 2 | null, angle }
   also:   min, max, step (0 = free; default: round steps), unit (millimetres of a unit, 1), color ('add' | 'remove' | 'new' | 'x' | 'y' | 'z' | a number), label(value) -> text beside
           the handle while it is used, started(), both (a head at each end), oneWay (the arrow points along the axis also for values below 0) */

import * as THREE from '../../lib/three/three.module.js';
import { frameFromNormal, frameMatrix, rotationMatrix, v3 } from './geom.js';
import { aboutAxis, along, onAxis, onPlane, roundStep, snapped, toLine } from './view-drag.js';

const ARROW = 74, SHAFT = 2, HEAD = 20, HEAD_R = 7.5;       // pixels
const RING = 74, TRIAD = 78, ARC = 58, QUAD = [20, 38];
const NEAR = { mouse: 9, touch: 24 };
const FINGER = 1.4;                                          // handles are larger for fingers
const DEG = Math.PI / 180;
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const times = (a, b) => new THREE.Matrix4().fromArray(a).multiply(new THREE.Matrix4().fromArray(b)).toArray();
/** The matrix that puts +X on a direction. */
const toward = (o, dir) => { const f = frameFromNormal(o, dir); return new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.n), new THREE.Vector3(...f.x), new THREE.Vector3(...f.y)); };

const shapes = {};
/** Shapes in pixels, made once: an arrow along +X (its head at the end; two: one at each end), a ball. */
function shape(name, make) { return shapes[name] ||= make(); }
const shaft = l => shape('shaft' + l, () => new THREE.CylinderGeometry(SHAFT, SHAFT, l, 12).rotateZ(-Math.PI / 2).translate(l / 2, 0, 0));
const head = () => shape('head', () => new THREE.ConeGeometry(HEAD_R, HEAD, 20).rotateZ(-Math.PI / 2).translate(HEAD / 2, 0, 0));
const ball = () => shape('ball', () => new THREE.SphereGeometry(6, 20, 14));

export class Handles {
  constructor(view) {
    this.view = view;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a93a3, 2.2));
    this.lamp = new THREE.DirectionalLight(0xffffff, 1.6);
    this.scene.add(this.lamp, this.lamp.target);
    this.list = [];
    this.materials = new Map();
    this.hot = null;                  // { handle, grip } under the pointer
    this.held = null;                 // the one being dragged
  }

  add(spec) {
    const Kind = { distance: Pull, radius: Pull, angle: Turn, triad: Triad }[spec.kind];
    const h = new Kind(this, spec);
    this.list.push(h);
    this.scene.add(h.group);
    this.view.invalidate();
    return h;
  }

  drop(h) {
    if (this.held?.handle === h) this.held = null;
    if (this.hot?.handle === h) this.hot = null;
    this.list = this.list.filter(x => x !== h);
    this.scene.remove(h.group);
    this.view.invalidate();
  }

  clear() { [...this.list].forEach(h => h.remove()); }

  material(colour, lit, opacity = 1) {
    const key = `${colour}/${lit}/${opacity}`;
    if (!this.materials.has(key)) {
      const c = new THREE.Color(colour);
      if (lit) c.lerp(new THREE.Color(0xffffff), 0.35);
      const m = opacity < 1 ? new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }) : new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: lit ? 0.45 : 0.18 });
      this.materials.set(key, m);
    }
    return this.materials.get(key);
  }

  get scale() { return this.view.touch ? FINGER : 1; }

  colour(name) { const p = this.view.palette; return typeof name === 'number' ? name : p.axes[name] ?? p[name] ?? p.hover; }

  /** Before a frame is drawn: every handle to its place and size. */
  update(camera) {
    this.lamp.target.position.copy(camera.target);
    this.lamp.position.copy(camera.target).add(camera.axis(-0.4, 0.8, 1).multiplyScalar(camera.height));
    for (const h of this.list) h.update(camera);
  }

  // ---- the pointer (called by the viewport before anything else gets it) -----------------------------------------------------------------------------------------------

  find(e) {
    const p = [e.x, e.y], reach = e.touch ? NEAR.touch : NEAR.mouse, step = reach / 3;
    let best = null, near = Infinity;
    for (const handle of this.list) for (const grip of handle.grips(q => { const s = this.view.project(q); return [s.x, s.y]; })) {
      const d = grip.area && within(p, grip.area) ? 0 : toLine(p, grip.line || grip.area);
      if (d <= (grip.area ? step : reach) && d + grip.rank * step < near) { near = d + grip.rank * step; best = { handle, grip }; }
    }
    return best;
  }

  light(hot) {
    if (this.hot?.handle === hot?.handle && this.hot?.grip.id === hot?.grip.id) return;
    this.hot?.handle.mark(null);
    this.hot = hot;
    hot?.handle.mark(hot.grip.id);
    this.view.invalidate();
  }

  /** Is the pointer over a handle? */
  hover(e) { if (!this.list.length) return false; this.light(this.find(e)); return !!this.hot; }

  leave() { if (!this.held) this.light(null); }

  down(e) {
    const hit = this.list.length ? this.find(e) : null;
    if (!hit) return false;
    this.light(hit);
    this.held = hit;
    hit.handle.start(hit.grip.id, e.ray);
    hit.handle.spec.started?.();
    return true;
  }

  move(e) { this.held?.handle.drag(e.ray, e.shift); this.view.invalidate(); }

  up(e) {
    const h = this.held?.handle;
    this.held = null;
    if (e.touch) this.light(null);
    h?.finish();
    this.view.invalidate();
  }

  cancel() {
    const h = this.held?.handle;
    this.held = null;
    this.light(null);
    h?.back();
    this.view.invalidate();
  }
}

function within(p, area) {
  let odd = false;
  for (let i = 0, j = area.length - 1; i < area.length; j = i++) if (area[i][1] > p[1] !== area[j][1] > p[1] && p[0] < (area[j][0] - area[i][0]) * (p[1] - area[i][1]) / (area[j][1] - area[i][1]) + area[i][0]) odd = !odd;
  return odd;
}

/** What all handles have in common: a value that is changed by a drag, a label beside it. */
class Handle {
  constructor(owner, spec) {
    this.owner = owner;
    this.spec = { ...spec };
    this.group = new THREE.Group();
    this.lit = null;
    this.px = 1;
  }

  get value() { return this.spec.value; }

  /** New values from outside (a typed number, the model was made anew); the one being dragged keeps what the hand says. */
  set(spec) {
    if (this.owner.held?.handle === this) { const { value, matrix, ...rest } = spec; spec = rest; }
    Object.assign(this.spec, spec);
    this.owner.view.invalidate();
  }

  remove() {
    this.tag?.remove();
    this.tag = null;
    this.owner.drop(this);
  }

  mark(id) { this.lit = id; if (!id) { this.tag?.remove(); this.tag = null; } }

  /** The value beside the handle, while it is used. */
  label(camera, at) {
    if (!this.spec.label || !this.lit) return;
    const host = this.owner.view.canvas.parentElement;
    if (!this.tag) { this.tag = document.createElement('div'); this.tag.className = 'ms-handletag'; host.append(this.tag); }
    const s = this.owner.view.project(at);
    this.tag.textContent = this.spec.label(this.value);
    // whole inside the view, also beside its borders
    const half = this.tag.offsetWidth / 2 + 4, high = this.tag.offsetHeight + 4;
    this.tag.style.left = Math.round(Math.max(half, Math.min(camera.width - half, s.x))) + 'px';
    this.tag.style.top = Math.round(Math.max(high, Math.min(host.clientHeight - 4, s.y - 22))) + 'px';
  }

  tell(value) { this.spec.value = value; this.spec.changed?.(value); }

  finish() { this.spec.ended?.(this.value); }

  /** The value of before the drag. */
  back() { this.tell(this.before); this.spec.ended?.(this.value); }

  mesh(geometry, colour, id, opacity) {
    const m = new THREE.Mesh(geometry, this.owner.material(colour, false, opacity));
    m.userData = { colour, id, opacity };
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    this.group.add(m);
    return m;
  }

  paint() { for (const m of this.group.children) m.material = this.owner.material(m.userData.colour, this.lit === m.userData.id && !!this.lit, m.userData.opacity); }
}

/** An arrow that is pulled along its axis. */
class Pull extends Handle {
  constructor(owner, spec) {
    super(owner, { value: 0, factor: 1, unit: 1, ...spec, min: spec.min ?? (spec.kind === 'radius' ? 0 : -Infinity) });
    const colour = owner.colour(spec.color ?? 'hover');
    this.parts = [this.mesh(shaft(ARROW - HEAD), colour, 'pull'), this.mesh(head(), colour, 'pull')];
    if (spec.kind === 'radius' || spec.both) this.parts.push(this.mesh(head(), colour, 'pull'));
  }

  get axis() { return v3.norm(this.spec.axis); }
  get point() { return along(this.spec.at, this.axis, this.value * this.spec.factor); }
  /** The arrow points the way the value grows, on the other side of 0 the other way. */
  get way() { return this.value < 0 && !this.spec.oneWay ? v3.scale(this.axis, -1) : this.axis; }

  update(camera) {
    const at = this.point, way = this.way, px = this.px = camera.perPixelAt(at) * this.owner.scale, base = toward(at, way);
    // seen along the axis there is nothing to pull
    this.group.visible = Math.abs(v3.dot(camera.ray(this.owner.view.ndcOf(at)).d, way)) < 0.99;
    const place = (m, from, back) => { m.matrix.copy(base).scale(new THREE.Vector3(back ? -px : px, px, back ? -px : px)).setPosition(...along(at, way, from * px)); m.matrixWorldNeedsUpdate = true; };
    const two = this.parts.length > 2;
    place(this.parts[0], two ? HEAD + 4 : 4);
    place(this.parts[1], ARROW - HEAD + (two ? HEAD : 0) + 4);
    if (two) place(this.parts[2], HEAD + 4, true);
    this.paint();
    this.label(camera, along(at, way, ARROW * px));
  }

  grips(project) {
    if (!this.group.visible) return [];
    const at = this.point;
    return [{ id: 'pull', rank: 0, line: [project(at), project(along(at, this.way, (ARROW + (this.parts.length > 2 ? HEAD : 0) + 4) * this.px))] }];
  }

  start(id, ray) {
    this.before = this.value;
    this.offset = (onAxis(ray, this.spec.at, this.axis) ?? 0) - this.value * this.spec.factor;
  }

  drag(ray, free) {
    const s = this.spec, t = onAxis(ray, s.at, this.axis);
    if (t === null) return;
    const step = free ? 0 : s.step ?? roundStep(this.px * 4 / Math.abs(s.factor) / s.unit) * s.unit, value = snapped((t - this.offset) / s.factor, step, s.min, s.max);
    if (value !== this.value) this.tell(value);
  }
}

/** An arc about an axis with a grip at its end; the value is the angle in degrees. */
class Turn extends Handle {
  constructor(owner, spec) {
    super(owner, { value: 0, ...spec });
    const colour = owner.colour(spec.color ?? 'hover');
    this.circle = this.mesh(shape('circle', () => new THREE.TorusGeometry(RING, 0.7, 6, 96)), colour, '', 0.35);
    this.arc = this.mesh(ball(), colour, 'turn');
    this.pie = this.mesh(ball(), colour, '', 0.16);
    this.ends = [this.mesh(head(), colour, 'turn'), this.mesh(head(), colour, 'turn')];
  }

  frame() {
    const n = v3.norm(this.spec.axis), f = frameFromNormal(this.spec.at, n, this.spec.x);
    return { o: this.spec.at, x: f.x, y: f.y, n };
  }

  /** The arc and the filled angle are made for this handle alone. */
  clean() { for (const m of [this.arc, this.pie]) if (m.geometry !== ball()) m.geometry.dispose(); }

  remove() { this.clean(); super.remove(); }

  rim(f, degrees) { const a = degrees * DEG; return v3.add(v3.scale(f.x, Math.cos(a)), v3.scale(f.y, Math.sin(a))); }

  update(camera) {
    const f = this.frame(), px = this.px = camera.perPixelAt(f.o) * this.owner.scale, base = new THREE.Matrix4().fromArray(frameMatrix(f)).scale(new THREE.Vector3(px, px, px));
    if (this.drawn !== this.value) {
      this.drawn = this.value;
      this.clean();
      const a = Math.max(-360, Math.min(360, this.value)) * DEG, n = Math.max(3, Math.ceil(Math.abs(a) * 16)), size = Math.max(1e-4, Math.abs(a));
      this.arc.geometry = new THREE.TorusGeometry(RING, SHAFT, 8, n, size);
      this.pie.geometry = new THREE.CircleGeometry(RING, n, 0, size);
      if (a < 0) { this.arc.geometry.rotateX(Math.PI); this.pie.geometry.rotateX(Math.PI); }
    }
    for (const m of [this.circle, this.arc, this.pie]) { m.matrix.copy(base); m.matrixWorldNeedsUpdate = true; }
    const out = this.rim(f, this.value), way = v3.cross(f.n, out), at = along(f.o, out, RING * px);
    this.ends.forEach((m, i) => { const w = i ? v3.scale(way, -1) : way; m.matrix.copy(toward(at, w)).scale(new THREE.Vector3(px, px, px)).setPosition(...along(at, w, 3 * px)); m.matrixWorldNeedsUpdate = true; });
    this.paint();
    this.label(camera, along(f.o, out, (RING + 14) * px));
  }

  grips(project) {
    const f = this.frame(), out = this.rim(f, this.value), way = v3.cross(f.n, out), at = along(f.o, out, RING * this.px);
    return [{ id: 'turn', rank: 0, line: [-1, 0, 1].map(k => project(along(at, way, k * (HEAD + 3) * this.px))) }];
  }

  start(id, ray) {
    const f = this.frame();
    this.before = this.value;
    this.last = aboutAxis(ray, f.o, f.n, f.x, f.y, this.value * DEG, RING * this.px);
    this.offset = this.last - this.value * DEG;
  }

  drag(ray, free) {
    const f = this.frame(), s = this.spec;
    this.last = aboutAxis(ray, f.o, f.n, f.x, f.y, this.last, RING * this.px);
    const value = snapped((this.last - this.offset) / DEG, free ? 0.1 : s.step ?? 5, s.min, s.max);
    if (value !== this.value) this.tell(value);
  }
}

const NAMES = ['x', 'y', 'z'];

/** A frame that is moved along its axes and in its planes and turned about its axes. */
class Triad extends Handle {
  constructor(owner, spec) {
    super(owner, { unit: 1, move: true, planes: true, turn: true, matrix: I, ...spec });
    this.pieces = [];
    NAMES.forEach((name, i) => {
      const colour = owner.colour(name);
      if (this.spec.move) this.pieces.push({ axis: i, meshes: [this.mesh(shaft(TRIAD - HEAD - 8), colour, 'm' + i), this.mesh(head(), colour, 'm' + i)], kind: 'arrow' });
      // the plane and the arc of an axis lie in the plane of the other two
      if (this.spec.planes) this.pieces.push({ axis: i, meshes: [this.mesh(shape('quad', () => new THREE.PlaneGeometry(QUAD[1] - QUAD[0], QUAD[1] - QUAD[0]).translate((QUAD[0] + QUAD[1]) / 2, (QUAD[0] + QUAD[1]) / 2, 0)), colour, 'p' + i, 0.5)], kind: 'flat' });
      if (this.spec.turn) this.pieces.push({ axis: i, meshes: [this.mesh(shape('arc', () => new THREE.TorusGeometry(ARC, 1.4, 8, 24, Math.PI / 2 - 0.3).rotateZ(0.15)), colour, 't' + i), this.mesh(shape('knob', () => new THREE.SphereGeometry(5, 18, 12).translate(ARC * Math.SQRT1_2, ARC * Math.SQRT1_2, 0)), colour, 't' + i)], kind: 'flat' });
    });
    this.centre = this.mesh(ball(), owner.colour('dim'), 'c');
  }

  /** The frame as it stands now: the one that was given, moved by the matrix of all drags. */
  frame(matrix = this.spec.matrix) {
    const f = this.spec.frame, m = matrix, dir = v => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]], o = dir(f.o);
    return { o: [o[0] + m[12], o[1] + m[13], o[2] + m[14]], axes: [dir(f.x), dir(f.y), dir(f.n)] };
  }

  get value() { return this.spec.value || { matrix: this.spec.matrix, kind: 'move', move: [0, 0, 0], axis: null, angle: 0 }; }

  update(camera) {
    const f = this.frame(), px = this.px = camera.perPixelAt(f.o) * this.owner.scale, look = camera.ray(this.owner.view.ndcOf(f.o)).d;
    this.seen = {};
    for (const { axis, meshes, kind } of this.pieces) {
      const a = f.axes[axis], facing = Math.abs(v3.dot(look, a)), arrow = kind === 'arrow';
      // an arrow one looks along and a plane one sees from its edge cannot be used
      const shown = arrow ? facing < 0.985 : facing > 0.12;
      const m = arrow ? toward(f.o, a).setPosition(...along(f.o, a, 8 * px)) : new THREE.Matrix4().makeBasis(...[f.axes[(axis + 1) % 3], f.axes[(axis + 2) % 3], a].map(v => new THREE.Vector3(...v))).setPosition(...f.o);
      meshes.forEach((mesh, i) => {
        mesh.visible = shown;
        mesh.matrix.copy(m).scale(new THREE.Vector3(px, px, px));
        if (arrow && i) mesh.matrix.setPosition(...along(f.o, a, (TRIAD - HEAD) * px));
        mesh.matrixWorldNeedsUpdate = true;
        this.seen[mesh.userData.id] = shown;
      });
    }
    this.centre.matrix.makeScale(px, px, px).setPosition(...f.o);
    this.centre.matrixWorldNeedsUpdate = true;
    this.paint();
    this.label(camera, along(f.o, f.axes[2], (TRIAD + 8) * px));
  }

  grips(project) {
    const f = this.frame(), px = this.px, out = [{ id: 'c', rank: 0, line: [project(f.o)] }], at = (i, u, v) => project(along(along(f.o, f.axes[(i + 1) % 3], u * px), f.axes[(i + 2) % 3], v * px)), [q0, q1] = QUAD;
    if (!this.spec.move) out.length = 0;
    for (let i = 0; i < 3; i++) {
      if (this.seen?.['m' + i]) out.push({ id: 'm' + i, rank: 1, line: [project(along(f.o, f.axes[i], 14 * px)), project(along(f.o, f.axes[i], TRIAD * px))] });
      if (this.seen?.['p' + i]) out.push({ id: 'p' + i, rank: 2, area: [at(i, q0, q0), at(i, q1, q0), at(i, q1, q1), at(i, q0, q1)] });
      if (this.seen?.['t' + i]) out.push({ id: 't' + i, rank: 1.5, line: [0.15, 0.5, 0.785, 1.07, 1.42].map(a => at(i, ARC * Math.cos(a), ARC * Math.sin(a))) });
    }
    return out;
  }

  start(id, ray) {
    const from = this.from = { matrix: this.spec.matrix, ...this.frame() };
    this.before = this.value;
    this.grip = { what: id[0], axis: id === 'c' ? null : Number(id[1]) };
    const { what, axis } = this.grip;
    if (what === 'm') this.offset = onAxis(ray, from.o, from.axes[axis]) ?? 0;
    else if (what === 't') { this.last = this.offset = this.angle(ray, 0); }
    else { this.normal = what === 'c' ? ray.d : from.axes[axis]; this.offset = onPlane(ray, from.o, this.normal) || from.o; }
  }

  angle(ray, was) { const { o, axes } = this.from, i = this.grip.axis; return aboutAxis(ray, o, axes[i], axes[(i + 1) % 3], axes[(i + 2) % 3], was, ARC * this.px); }

  drag(ray, free) {
    const { what, axis } = this.grip, { from, spec } = this, step = free ? 0 : spec.step ?? roundStep(this.px * 4 / spec.unit) * spec.unit;
    let move = [0, 0, 0], angle = 0, by;
    if (what === 't') {
      this.last = this.angle(ray, this.last);
      angle = snapped((this.last - this.offset) / DEG, free ? 0.1 : spec.angleStep ?? 5);
      by = rotationMatrix(from.axes[axis], angle, from.o);
    } else {
      if (what === 'm') {
        const t = onAxis(ray, from.o, from.axes[axis]);
        if (t === null) return;
        move[axis] = snapped(t - this.offset, step);
      } else {
        const p = onPlane(ray, from.o, this.normal);
        if (!p) return;
        const d = v3.sub(p, this.offset);
        move = from.axes.map((a, i) => (i === axis ? 0 : snapped(v3.dot(d, a), step)));
      }
      const d = from.axes.reduce((s, a, i) => v3.add(s, v3.scale(a, move[i])), [0, 0, 0]);
      by = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...d, 1];
    }
    const matrix = times(by, from.matrix);
    if (matrix.every((v, i) => Math.abs(v - spec.matrix[i]) < 1e-12)) return;
    spec.matrix = matrix;
    this.tell({ matrix, kind: what === 't' ? 'turn' : 'move', move, axis, angle });
  }

  back() { this.spec.matrix = this.from.matrix; super.back(); }
}
