/* MatShape – the 3D view: the parts with their edges, the planes, the sketches, what is lit up and chosen, the section view and the handles. This class puts the layers together and
   gives the rest of the editor one thing to talk to; the layers are modules of their own:
     view-camera.js  where one looks from (parallel or perspective, animated moves)      view-parts.js     the parts: what stays on the graphics card, display modes, colours
     view-section.js the cut faces                                                        view-sketch.js    sketches, the one being edited
     view-marks.js   hover and selection                                                  view-light.js     lamp and shadow on the ground
     picking.js      what lies under the pointer or in a box                              handles.js        arrows and arcs to drag
   It draws only when something changed. Mouse: left drag on empty space or right drag turns, middle drag or Shift + drag pans, the wheel zooms to the pointer. Touch: one finger
   turns, two fingers pan and pinch, a long press is the right click. The colours and line widths come from the view theme (setTheme). */

import * as THREE from '../../lib/three/three.module.js';
import { STANDARD_PLANES, toLocal, toWorld, v3 } from './geom.js';
import { inOrder, inside, meshIndex, raySegment } from './picking.js';
import { Camera, VIEWS, turnOf } from './view-camera.js';
import { Handles } from './handles.js';
import { GroundShadow, Light } from './view-light.js';
import { Marks, segmentPositions } from './view-marks.js';
import { Materials, dispose } from './view-materials.js';
import { FLAT_EDGE, boxOf } from './view-mesh.js';
import { DISPLAY_MODES, PartLayer, SHADOWED, segments } from './view-parts.js';
import { SectionLayer } from './view-section.js';
import { showThreads } from './feature-view.js';
import { SketchLayer } from './view-sketch.js';
import { VIEW_THEMES, isDark, paletteOf } from './view-theme.js';

export { DISPLAY_MODES, VIEW_THEMES, isDark };

/** How many pixels beside a thing still mean it. */
const NEAR = { mouse: { vertex: 8, point: 9, edge: 7, curve: 7, moved: 4 }, touch: { vertex: 18, point: 20, edge: 18, curve: 18, moved: 10 } };
const LONG_PRESS = 550;
/** Planes, axes and hatching have this size for models up to that one, smaller models are drawn like that one from nearer by. */
const SMALL = { model: 10, scene: 50 };
const sceneOf = v => (v >= SMALL.model || !v ? Math.max(SMALL.scene, v) : v * SMALL.scene / SMALL.model);
/** What may lie over a large part of the view: the form of a feature or a sketch, on a phone the panel too; in a view narrower than NARROW the tools of the view count as well. */
const FORMS = '.ms-dialog:not([hidden]), .ms-panel:not([hidden])', NARROW = 600;
const ORBIT = 0.008;                    // radians per pixel
/** Models above this many triangles (a part counts at least like a few hundred of them) get the shadow on the ground only when nothing moves. */
const HEAVY = 400000;

const inner = ({ o, d }, m) => ({
  o: [m[0] * o[0] + m[4] * o[1] + m[8] * o[2] + m[12], m[1] * o[0] + m[5] * o[1] + m[9] * o[2] + m[13], m[2] * o[0] + m[6] * o[1] + m[10] * o[2] + m[14]],
  d: [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]],
});
const placed = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
const turned = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];
/** Planes of the world as a part sees them that stands at a matrix. */
const planesInside = (planes, m) => planes.map(f => [f[0] * m[0] + f[1] * m[1] + f[2] * m[2], f[0] * m[4] + f[1] * m[5] + f[2] * m[6], f[0] * m[8] + f[1] * m[9] + f[2] * m[10], f[0] * m[12] + f[1] * m[13] + f[2] * m[14] + f[3]]);
const at = (ray, t) => [ray.o[0] + ray.d[0] * t, ray.o[1] + ray.d[1] * t, ray.o[2] + ray.d[2] * t];
/** The box of a box that was moved by a matrix (none: where it is). */
const boxAt = (b, m) => { if (!b || !m) return b || [0, 0, 0, 0, 0, 0]; const c = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5])).applyMatrix4(m); return [...c.min.toArray(), ...c.max.toArray()]; };
const corners = b => Array.from({ length: 8 }, (_, i) => [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]]);
const refsOf = x => (!x ? [] : (Array.isArray(x) ? x : [x]).filter(Boolean).map(y => y.ref || y));

export class Viewport {
  constructor(canvas, triad) {
    this.canvas = canvas;
    this.triad = triad;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.localClippingEnabled = true;
    this.renderer.info.autoReset = false;
    this.theme = 'auto';
    this.palette = paletteOf('auto');
    this.listeners = {};
    this.navigationOnly = false;       // true while a sketch tool draws: left drag draws, not turns
    this.boxSelect = false;            // 'ctrl': Ctrl + left drag opens a selection box ('box' event), 'always': every left drag
    this.shadow = true;
    this.showPlanes = true;
    this.datumPlanes = [];
    this.sceneSize = 100;              // how large the model is …
    this.extent = 100;                 // … and how far it reaches from the origin
    this.hiddenIds = new Set();
    this.touch = window.matchMedia('(pointer: coarse)').matches;   // the last pointer was a finger
    this.frame = 0;
    this.opening = null;

    this.scene = new THREE.Scene();
    this.view = new Camera(() => { this.materials.setScale(this.view.height / this.view.pixels); this.light.follow(this.view); this.invalidate(); });
    this.view.free = () => this.free();
    this.materials = new Materials();
    this.light = new Light(this.scene);
    this.parts = new PartLayer(this.materials);
    this.cut = new SectionLayer(this.materials);
    this.sketches = new SketchLayer(this.materials, () => this.invalidate());
    const find = { part: id => this.pickable.get(id) || this.parts.map.get(id), sketch: ref => this.sketches.find(ref), cap: ref => this.cut.caps.find(c => c.partId === ref.part && c.plane === ref.cap) };
    this.hovered = new Marks(this.materials, { colour: 'hover', face: 0.42, width: 2.2, dot: 11 }, find);
    this.chosen = new Marks(this.materials, { colour: 'select', face: 0.5, width: 2.6, dot: 11 }, find);
    this.ground = new GroundShadow(this.renderer, this.materials.planes);
    this.planesGroup = new THREE.Group();
    this.overlayGroup = new THREE.Group();   // marks of edges, measurements, the preview, the frame of the section; others may hang their own marks here
    this.extras = new Map();            // name -> object in the overlay
    this.scene.add(this.parts.group, this.cut.group, this.planesGroup, this.sketches.group, this.sketches.edited, this.chosen.group, this.hovered.group, this.overlayGroup, this.ground.ground);
    this.handles = new Handles(this);

    this.bindPointer();
    canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { this.shade(true); this.invalidate(); });
    this.updatePlanes();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    // another monitor: the view is as large as before and has other pixels
    const watch = () => window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { this.resize(); this.emit('screen'); watch(); }, { once: true });
    watch();
  }

  on(name, fn) { (this.listeners[name] ||= []).push(fn); }

  emit(name, detail) { (this.listeners[name] || []).forEach(fn => fn(detail)); }

  invalidate() { this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.render(); }); }

  resize() {
    const box = this.canvas.parentElement.getBoundingClientRect(), width = Math.max(1, box.width), height = Math.max(1, box.height), ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (width === this.width && height === this.height && ratio === this.ratio) return;
    this.width = this.view.width = width;
    this.height = this.view.pixels = height;
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.view.update();
    // the canvas is empty now: draw before the page is painted, or it flickers
    this.render();
  }

  // ---- the camera ------------------------------------------------------------------------------------------------------------------------------------------------------

  get camera() { return this.view.active; }
  get target() { return this.view.target; }
  /** The height of the view in mm. */
  get viewHeight() { return this.view.height; }
  /** The millimetres one pixel of the screen is. */
  get mmPerPixel() { return this.view.height / this.view.pixels; }
  get perspective() { return this.view.perspective; }

  /** Perspective instead of the parallel projection; the picture stays where it is. */
  setPerspective(on) { this.view.perspective = !!on; this.view.update(); }

  /** A named view (iso, top, front, right, back, left, bottom) or a direction one looks from + up. */
  setView(name, animate = true, dir, up) {
    const [d, u] = dir ? [dir, up] : VIEWS[name] || VIEWS.iso;
    this.view.go({ q: turnOf(d, u) }, animate);
  }

  /** The view as data { q, target, height, perspective } (to come back to it after a sketch, to keep it under a name). */
  saveView() { return this.view.save(); }

  restoreView(view, animate = true) {
    if (!view) return;
    if (view.perspective !== undefined && view.perspective !== this.perspective) this.setPerspective(view.perspective);
    this.view.go({ q: view.q, target: view.target, height: view.height }, animate, 300);
  }

  /** Looks straight at a plane (a sketch), its y axis up. */
  normalTo(frame, animate = true) { this.setView(null, animate, frame.n, frame.y); }

  /**
   * Looks straight at a face (its frame, or a hit of pickAll) and brings it into the middle. Up stays up where that is possible; looked at from above the picture turns as little as it
   * can. A second time from the same place looks at it from behind.
   */
  lookAt(face, animate = true) {
    const o = face.o || face.point, q = this.view.goal.q;
    let n = face.n || face.normal;
    if (new THREE.Vector3(0, 0, 1).applyQuaternion(q).dot(new THREE.Vector3(...n)) > 0.99999) n = v3.scale(n, -1);
    let up = v3.sub([0, 0, 1], v3.scale(n, n[2]));
    if (v3.len(up) < 0.05) {
      const now = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      up = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]].sort((a, b) => now.dot(new THREE.Vector3(...b)) - now.dot(new THREE.Vector3(...a)))[0];
      up = v3.sub(up, v3.scale(n, v3.dot(up, n)));
    }
    this.view.go({ q: turnOf(n, up), target: o }, animate);
  }

  /** Zooms and pans so everything visible fits – or what is given: ids of parts or references (see view-marks.js). fit(false) and fit(what, false) go there at once.
      opening: while a tab is being opened, a function that may show something else instead (the view it was left with: viewing.js); true: it did. */
  fit(what = null, animate = true) {
    if (typeof what === 'boolean') { animate = what; what = null; }
    if (!what && this.opening?.(animate)) return;
    const points = what ? this.pointsOf(what) : [];
    if (!points.length) {
      for (const e of this.parts.map.values()) if (e.visible) points.push(...corners(e.box));
      for (const x of this.sketches.shown.values()) for (const c of this.sketches.things(x).curves) for (let i = 0; i < c.positions.length; i += 3) points.push(c.positions.subarray(i, i + 3));
      for (const e of this.editing?.entities || []) points.push(...entityEnds(this.editing.frame, e));
      if (!points.length) points.push(...corners([-60, -60, -60, 60, 60, 60]));
    }
    this.view.go(this.view.around(points, 1.25, this.sceneSize * 0.02), animate);
  }

  /** Is every visible part in the free piece of the view already, and not tiny there? Then nothing has to move under the pointer to show it. */
  shows() {
    const { x, y, w, h } = this.free() || { x: 0.5, y: 0.5, w: 1, h: 1 }, seen = [...this.parts.map.values()].filter(e => e.visible).flatMap(e => corners(e.box)).map(p => this.project(p));
    if (!seen.length) return false;
    const { width, height } = this.canvas.getBoundingClientRect(), [xs, ys] = [seen.map(p => (p.x / width - x) / w), seen.map(p => (p.y / height - y) / h)], reach = Math.max(...[xs, ys].map(l => Math.max(...l) - Math.min(...l)));
    return [...xs, ...ys].every(v => Math.abs(v) <= 0.5) && reach > 0.2;
  }

  /** What the forms that lie over the view leave of it: the largest strip beside, above or below them, as { x, y (its middle), w, h } in shares of the view; null: nothing covers it. */
  free() {
    const host = this.canvas.parentElement, v = host.getBoundingClientRect();
    let [l, t, r, b] = [0, 0, 1, 1];
    const forms = [...host.parentElement.querySelectorAll(FORMS)];
    // the tools of the view at its edge count where there is little room: on a phone, and beside a form
    if (v.width < NARROW || forms.length) forms.push(...host.parentElement.querySelectorAll('.ms-viewtools'));
    for (const form of forms) {
      const d = form.getBoundingClientRect(), [x0, y0, x1, y1] = [(d.left - v.left) / v.width, (d.top - v.top) / v.height, (d.right - v.left) / v.width, (d.bottom - v.top) / v.height];
      if (!d.width || x0 >= r || x1 <= l || y0 >= b || y1 <= t) continue;
      [l, t, r, b] = [[l, t, x0, b], [x1, t, r, b], [l, t, r, y0], [l, y1, r, b]].sort((p, q) => (q[2] - q[0]) * (q[3] - q[1]) - (p[2] - p[0]) * (p[3] - p[1]))[0];
    }
    const [w, h] = [r - l, b - t];
    // a form that takes nearly everything leaves nothing to fit into
    return w * h === 1 || w * h < 0.15 ? null : { x: (l + r) / 2, y: (t + b) / 2, w, h };
  }

  /** The points that things reach to: ids of parts, references, hits. */
  pointsOf(what) {
    const out = [];
    for (const x of what instanceof Set || Array.isArray(what) ? what : [what]) {
      const ref = typeof x === 'string' ? { part: x } : x.ref || x;
      if (ref.sketch !== undefined) { const p = this.sketches.find(ref) || []; for (let i = 0; i < p.length; i += 3) out.push([p[i], p[i + 1], p[i + 2]]); continue; }
      const e = this.pickable.get(ref.part) || this.parts.map.get(ref.part);
      if (!e) continue;
      const { mesh } = e.part, index = meshIndex(mesh), add = p => out.push(placed(e.matrix, p));
      if (ref.face !== undefined) (index.faces.get(ref.face) || []).forEach(t => index.triangle(t).forEach(add));
      else if (ref.edge !== undefined || ref.segments) { const p = segmentPositions(mesh, ref.segments || index.edges.list.get(ref.edge) || []); for (let i = 0; i < p.length; i += 3) add([p[i], p[i + 1], p[i + 2]]); }
      else if (ref.vertex !== undefined) add(Array.isArray(ref.vertex) ? ref.vertex : index.corners.list[ref.vertex].point);
      else out.push(...corners(e.box));
    }
    return out;
  }

  /** Turns the model by pixels the pointer moved, about a point (default: the middle of the view). */
  orbit(dx, dy, pivot) { this.view.orbit(-dx * ORBIT, -dy * ORBIT, pivot); }

  pan(dx, dy) { this.view.pan(dx, dy); }

  /** The point a drag turns about: what is under the pointer, else what is in the middle of the view, else the middle of the parts, when it can be seen. */
  pivotAt(ndc) {
    for (const p of [ndc, { x: 0, y: 0 }]) { const ray = this.view.ray(p), hit = this.first(ray, this.solids()); if (hit) return new THREE.Vector3(...at(ray, hit.t)); }
    const b = this.parts.bounds(), middle = b && new THREE.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2), s = middle && this.ndcOf(middle.toArray());
    return s && Math.abs(s.x) < 1 && Math.abs(s.y) < 1 ? middle : undefined;
  }

  /**
   * One frame of a 3D mouse (spacemouse.js motionOf): turn = the turn of the camera about the middle of the screen (screen axes, radians per second), pan = the
   * move of the middle (view heights per second), zoom = the change of the view height (e^(zoom · seconds)). All at once, as the cap is moved.
   */
  navigate(motion, seconds) {
    const v = this.view, angle = Math.hypot(...motion.turn) * seconds, move = v.height * seconds;
    v.stop();
    v.target.add(v.axis(motion.pan[0] * move, motion.pan[1] * move, 0));
    v.height = Math.min(1e6, Math.max(0.05, v.height * Math.exp(motion.zoom * seconds)));
    v.turn(angle > 1e-9 ? new THREE.Quaternion().setFromAxisAngle(v.axis(...motion.turn).normalize(), angle) : new THREE.Quaternion());
  }

  /** Zooms by a factor (> 1 out) and keeps the point under the pointer where it is. */
  zoomAt(factor, clientX, clientY) {
    const ndc = this.ndc(clientX, clientY);
    let depth = 0;
    if (this.perspective) { const ray = this.view.ray(ndc), hit = this.first(ray, this.solids()); if (hit) depth = this.view.axis(0, 0, 1).dot(new THREE.Vector3(...at(ray, hit.t)).sub(this.view.target)); }
    this.view.zoomAt(factor, ndc, depth);
  }

  /** The next left drag opens a window that is zoomed to; done() is called after it or when it is given up (cancelTool). */
  zoomWindow(done) { this.cancelTool(); this.tool = { zoom: true, done }; this.canvas.style.cursor = 'zoom-in'; }

  /** Gives up the zoom window or the drag of a handle; true when there was one. */
  cancelTool() {
    const tool = this.tool, held = this.handles.held;
    if (held) this.handles.cancel();
    this.tool = null;
    if (tool) { this.canvas.style.cursor = ''; tool.done?.(); }
    return !!tool || !!held;
  }

  /** Zooms to a rectangle of the page (two corners in client coordinates). */
  zoomTo(a, b, animate = true) {
    const p = this.ndc(a.x, a.y), q = this.ndc(b.x, b.y), share = Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) / 2;
    if (share > 0.005) this.view.go({ target: this.view.onView({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }), height: this.view.height * share * 1.02 }, animate);
  }

  /** The arrow keys (like OnShape): turns the model about the vertical of the world (yaw) or the horizontal of the screen (pitch), in degrees, animated. */
  turn(yaw, pitch) {
    const q = this.view.goal.q, right = new THREE.Vector3(1, 0, 0).applyQuaternion(q), rad = Math.PI / 180;
    this.view.go({ q: new THREE.Quaternion().setFromAxisAngle(right, -pitch * rad).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -yaw * rad)).multiply(q) }, true, 160);
  }

  /** Turns the view about the direction one looks in (degrees; positive = counter-clockwise on the screen). */
  roll(degrees) {
    const q = this.view.goal.q, forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    this.view.go({ q: new THREE.Quaternion().setFromAxisAngle(forward, -degrees * Math.PI / 180).multiply(q) }, true, 220);
  }

  // ---- places on the screen and in space ---------------------------------------------------------------------------------------------------------------------------------

  ndc(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  }

  ndcOf(p) { const v = new THREE.Vector3(...p).project(this.camera); return { x: v.x, y: v.y, z: v.z }; }

  /** Where a point of the world is on the screen, in pixels from the top left of the view. In perspective a point behind the eye would come out mirrored: it is far outside. */
  project(p) { const v = this.ndcOf(p); return this.perspective && v.z > 1 ? { x: -1e5, y: -1e5 } : { x: (v.x + 1) / 2 * this.width, y: (1 - v.y) / 2 * this.height }; }

  /** The point where the pointer meets a plane (frame), in world coordinates, or null. */
  rayOnPlane(ndc, frame) {
    const ray = this.view.ray(ndc), k = v3.dot(ray.d, frame.n), t = k && v3.dot(v3.sub(frame.o, ray.o), frame.n) / k;
    return Math.abs(k) < 1e-9 || (this.perspective && t < 0) ? null : at(ray, t);
  }

  eventInfo(e) {
    const ndc = this.ndc(e.clientX, e.clientY);
    return { clientX: e.clientX, clientY: e.clientY, ndc, x: (ndc.x + 1) / 2 * this.width, y: (1 - ndc.y) / 2 * this.height, ray: this.view.ray(ndc), shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, touch: e.pointerType === 'touch' };
  }

  // ---- pointer --------------------------------------------------------------------------------------------------------------------------------------------------------------

  bindPointer() {
    const c = this.canvas, pointers = new Map();
    let drag = null, pinch = null, over = false, press = 0;

    // handles are drawn larger for a finger
    const finger = e => { const was = this.touch; this.touch = e.pointerType === 'touch'; if (was !== this.touch && this.handles.list.length) this.invalidate(); };
    const stop = () => { clearTimeout(press); if (drag?.mode === 'grab') this.handles.cancel(); if (drag?.mode === 'box') this.rubber(null); drag = null; };
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => {
      c.focus({ preventScroll: true });
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      c.setPointerCapture(e.pointerId);
      finger(e);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
        stop();
        this.emit('cancel', {});
        return;
      }
      const info = this.eventInfo(e);
      let mode = e.button === 1 || (e.button === 0 && e.shiftKey) || (e.button === 2 && e.shiftKey) ? 'pan' : e.button === 2 ? 'orbit' : 'left';
      if (e.button === 0) {
        if (this.tool) mode = 'box';
        else if (this.handles.down(info)) mode = 'grab';
        else if (mode === 'left' && !this.touch && !this.navigationOnly && (this.boxSelect === 'always' || (this.boxSelect === 'ctrl' && info.ctrl))) mode = 'box';
      }
      drag = { mode, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, button: e.button, start: info };
      if (mode === 'left') this.emit('down', info);
      if (mode === 'left' && this.touch) {
        const mine = drag;
        // the finger may still go on and turn the view, but lifting it is no click any more
        press = setTimeout(() => { if (drag !== mine || mine.moved || this.navigationOnly) return; mine.long = true; this.emit('cancel', {}); this.emit('context', { ...info, long: true }); }, LONG_PRESS);
      }
    });
    c.addEventListener('pointermove', e => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        this.pan(cx - pinch.cx, cy - pinch.cy);
        if (pinch.d > 0 && d > 0) this.zoomAt(pinch.d / d, cx, cy);
        pinch = { d, cx, cy };
        return;
      }
      if (!drag) {
        finger(e);
        const info = this.eventInfo(e), on = !this.tool && this.handles.hover(info);
        if (on) { if (!over) this.emit('leave', {}); c.style.cursor = 'grab'; } else if (!this.tool) { if (over) c.style.cursor = ''; this.emit('hover', info); }
        over = on;
        return;
      }
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > NEAR[this.touch ? 'touch' : 'mouse'].moved) {
        drag.moved = true;
        clearTimeout(press);
        // a left drag turns the model, unless a tool wants the drag (sketching)
        if (drag.mode === 'left' && !this.navigationOnly) { drag.mode = 'orbit'; this.emit('cancel', {}); }
        if (drag.mode === 'orbit') drag.pivot = this.pivotAt(drag.start.ndc);
        if (drag.mode === 'box') this.emit('leave', {});
      }
      if (drag.mode === 'grab') { c.style.cursor = 'grabbing'; this.handles.move(this.eventInfo(e)); }
      else if (drag.moved) {
        if (drag.mode === 'orbit') this.orbit(dx, dy, drag.pivot);
        else if (drag.mode === 'pan') this.pan(dx, dy);
        else if (drag.mode === 'box') this.rubber(drag.start, e, !this.tool && e.clientX < drag.sx);
        else if (drag.mode === 'left') this.emit('drag', this.eventInfo(e));
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const up = e => {
      pointers.delete(e.pointerId);
      clearTimeout(press);
      if (pinch) { if (pointers.size < 2) pinch = null; return; }
      if (!drag) return;
      const was = drag, info = this.eventInfo(e);
      drag = null;
      if (was.long && !was.moved) return;
      if (was.mode === 'grab') { c.style.cursor = ''; over = false; this.handles.up(info); }
      else if (was.mode === 'box') {
        this.rubber(null);
        const a = { x: was.sx, y: was.sy }, b = { x: e.clientX, y: e.clientY };
        if (this.tool) { if (was.moved) this.zoomTo(a, b); this.cancelTool(); }
        else if (was.moved) this.emit('box', { a, b, crossing: b.x < a.x, shift: e.shiftKey, ctrl: info.ctrl });
        else this.emit('click', { ...info, button: 0 });
      }
      else if (was.mode === 'left') this.emit(was.moved ? 'dragend' : 'click', { ...info, button: was.button });
      else if (was.mode === 'pan' && !was.moved && was.button === 0) this.emit('click', { ...info, button: 0, shift: true });
      else if (!was.moved && was.button === 2) this.emit('context', info);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); stop(); pinch = null; });
    c.addEventListener('pointerleave', () => { if (drag) return; this.handles.leave(); this.emit('leave', {}); });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      // two fingers that spread on a trackpad come as a wheel with Ctrl and small steps: 100 times the logarithm of how far they spread
      const pinched = e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaY) < 50;
      this.zoomAt(pinched ? Math.exp(e.deltaY / 100) : Math.pow(1.0015, e.deltaY * [1, 30, 300][e.deltaMode]), e.clientX, e.clientY);
    }, { passive: false });
    // Esc puts back what a hand is just changing, before it means anything else
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && this.cancelTool()) { stop(); e.preventDefault(); e.stopPropagation(); } }, true);
  }

  /** The rectangle that is drawn while a box is opened. */
  rubber(from, to, crossing) {
    if (!from) { this.box?.remove(); this.box = null; return; }
    const host = this.canvas.parentElement, r = host.getBoundingClientRect();
    if (!this.box) { this.box = document.createElement('div'); this.box.className = 'ms-selbox'; host.append(this.box); }
    this.box.classList.toggle('is-crossing', crossing);
    this.box.style.left = Math.min(from.clientX, to.clientX) - r.left + 'px';
    this.box.style.top = Math.min(from.clientY, to.clientY) - r.top + 'px';
    this.box.style.width = Math.abs(from.clientX - to.clientX) + 'px';
    this.box.style.height = Math.abs(from.clientY - to.clientY) + 'px';
  }

  // ---- picking ---------------------------------------------------------------------------------------------------------------------------------------------------------------

  /** The parts that clicks and the pointer pick (id -> { part, matrix, … }): the parts in the view, or the ones set by setPickParts. */
  get pickable() { return this.pickParts || this.parts.map; }

  /** Parts that are picked but not drawn (a fillet picks the edges of the parts before it while the view shows its preview), or null for the parts in the view. */
  setPickParts(parts) {
    this.pickParts = parts && new Map(parts.map(part => {
      const m = part.matrix && new THREE.Matrix4().fromArray(part.matrix);
      let box;
      return [part.id, { id: part.id, part, matrix: part.matrix || new THREE.Matrix4().elements, inverse: m?.clone().invert().elements, moved: !!m, get visible() { return !hidden().has(part.id); }, get box() { return box ||= boxAt(boxOf(part.mesh.positions), m); } }];
    }));
    const hidden = () => this.hiddenIds;
    this.warm();
  }

  solids() { return [...this.pickable.values()].filter(e => e.visible); }

  /**
   * What a ray meets first: { entry, t, triangle }, or { entry, t, cap: number of the plane } where it goes through a cut face of the section view, or null. A ray that comes from the
   * side that is cut away and meets the inside of a part first has come through its cut face.
   */
  first(ray, entries) {
    const { keep } = this.cut, slack = this.extent * 1e-6, accept = keep.length ? t => inside(at(ray, t), keep, slack) : undefined;
    let best = null;
    for (const entry of entries) {
      const r = entry.moved ? inner(ray, entry.inverse) : ray, index = meshIndex(entry.part.mesh), hit = index.ray(r.o, r.d, { accept, from: 0 });
      if (!hit) continue;
      const cap = keep.length && v3.dot(index.normal(hit.triangle), r.d) > 0 ? this.entrance(ray) : null, found = cap && cap.t < hit.t ? { entry, t: cap.t, cap: cap.plane } : { entry, ...hit };
      if (!best || found.t < best.t) best = found;
    }
    return best;
  }

  /** Where a ray comes into the part of the world that the section view keeps: { t, plane } or null. */
  entrance(ray) {
    let best = null;
    this.cut.keep.forEach((f, plane) => {
      const slope = v3.dot(f, ray.d), t = -(v3.dot(f, ray.o) + f[3]) / slope;
      if (slope > 1e-9 && t > 0 && (!best || t > best.t)) best = { t, plane };
    });
    return best;
  }

  /** Is a point of the world seen (nothing of the parts lies before it)? */
  seen(point, entries = this.solids()) {
    let ray, depth;
    const slack = d => this.extent * 2e-6 + this.view.perPixel(d) * 2;   // a point of an edge lies on its faces up to the rounding of the coordinates
    if (this.perspective) { const eye = this.camera.position.toArray(); depth = v3.dist(point, eye); ray = { o: eye, d: v3.norm(v3.sub(point, eye)) }; }
    else { ray = this.view.ray(this.ndcOf(point)); depth = v3.dot(v3.sub(point, ray.o), ray.d); }
    const to = depth - slack(depth);
    if (!this.cut.keep.length) return !entries.some(e => { const r = e.moved ? inner(ray, e.inverse) : ray; return meshIndex(e.part.mesh).ray(r.o, r.d, { from: 0, to }); });
    const hit = this.first(ray, entries);
    return !hit || hit.t >= to;
  }

  /**
   * Everything under a place of the page (clientX, clientY): first what one sees there – corners, points, edges and curves by how near they are, then faces and cut faces, then planes –, then
   * what is hidden, from the front to the back ("select other"). Each: { kind, ref (view-marks.js), point (world), local (in the part), depth, px (pixels beside it), visible } and
     face    { partId, faceId, normal, triangle }              cap    { partId, cap: number of the plane, frame, normal }
     edge    { partId, edge, index (a segment), segments (all of the edge), chain (all between the same two faces), faces: [number, number] }
     vertex  { partId, vertex, faces }                         curve  { sketch, curve }    point { sketch, point: 'entity.k' }    plane { plane: key, frame }
   * filter: { kinds: [...] (all), parts: ids (all), flat: only flat faces and planes, sharp: no edges that only run on smoothly, accept(hit), touch }.
   */
  pickAll(x, y, filter = {}) { return this.hitsAt(this.ndc(x, y), filter); }

  /** The first of pickAll or null. */
  pickBest(x, y, filter) { return this.pickAll(x, y, filter)[0] || null; }

  hitsAt(ndc, { kinds, parts, flat, sharp, accept, touch = this.touch, near = {} } = {}) {
    const ray = this.view.ray(ndc), want = k => !kinds || kinds.includes(k), { keep } = this.cut, tol = { ...NEAR[touch ? 'touch' : 'mouse'], ...near }, hits = [], slack = this.extent * 1e-6;
    const entries = this.solids(), only = parts && new Set(parts), front = this.first(ray, entries), limit = front ? front.t + this.view.perPixel(front.t) + slack : Infinity;
    for (const entry of entries) {
      if (only && !only.has(entry.id)) continue;
      const r = entry.moved ? inner(ray, entry.inverse) : ray, { mesh } = entry.part, index = meshIndex(mesh), partId = entry.id;
      const base = (kind, ref, point, local, depth) => ({ kind, ref: { part: partId, ...ref }, partId, point, local, depth, px: 0 });
      if (want('face')) {
        const found = new Map();
        index.ray(r.o, r.d, { from: 0, accept: keep.length ? t => inside(at(ray, t), keep, slack) : undefined, every: (t, triangle) => { const id = mesh.faceIds[triangle], was = found.get(id); if (!was || t < was.t) found.set(id, { t, triangle }); } });
        for (const [faceId, { t, triangle }] of found) {
          if (flat && !index.flat(faceId)) continue;
          const n = index.normal(triangle);
          hits.push({ ...base('face', { face: faceId }, at(ray, t), at(r, t), t), faceId, triangle, normal: entry.moved ? turned(entry.matrix, n) : n, visible: t <= limit });
        }
      }
      if (want('cap') && !this.pickParts && keep.length) {
        const own = this.first(ray, [entry]);
        if (own?.cap !== undefined) { const { frame } = this.cut.caps.find(c => c.plane === own.cap) || { frame: this.cut.frames[own.cap] }; hits.push({ ...base('cap', { cap: own.cap }, at(ray, own.t), at(r, own.t), own.t), cap: own.cap, frame, normal: frame.n, visible: own.t <= limit }); }
      }
      if (want('edge') || want('vertex')) this.linesAt(entry, r, tol, { want, sharp, entries, base, hits });
    }
    if (want('curve') || want('point')) for (const [sketch, x] of this.sketches.shown) {
      // sketches are drawn over the parts: they are always seen
      const { curves, points } = this.sketches.things(x);
      const add = (kind, name, id, c, point) => { const px = c.distance / this.view.perPixel(c.t); if (px <= tol[kind]) hits.push({ kind, ref: { sketch, [name]: id }, sketch, [name]: id, point, local: point, depth: c.t, px, visible: true }); };
      if (want('point')) for (const p of points) add('point', 'point', p.key, raySegment(ray.o, ray.d, p.at, p.at), p.at);
      if (want('curve')) for (const c of curves) {
        let best = null;
        for (let i = 0; i < c.positions.length; i += 6) { const a = c.positions.subarray(i, i + 3), b = c.positions.subarray(i + 3, i + 6), s = raySegment(ray.o, ray.d, a, b); if (!best || s.distance < best.distance) best = { ...s, point: [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * s.s) }; }
        if (best) add('curve', 'curve', c.id, best, best.point);
      }
    }
    if (want('plane') && this.showPlanes) for (const p of this.planes) {
      const k = v3.dot(ray.d, p.frame.n), t = v3.dot(v3.sub(p.frame.o, ray.o), p.frame.n) / k, point = Math.abs(k) > 1e-6 && t > 0 && at(ray, t), uv = point && toLocal(p.frame, point);
      if (uv && Math.max(Math.abs(uv[0]), Math.abs(uv[1])) <= this.planeSize / 2) hits.push({ kind: 'plane', ref: { plane: p.key }, plane: p.key, frame: p.frame, normal: p.frame.n, point, local: point, depth: t, px: 0, visible: t <= limit });
    }
    return inOrder(accept ? hits.filter(accept) : hits, touch ? 2 : 1);
  }

  /** The edges and corners of a part near a ray (r: as the part sees it). */
  linesAt(entry, r, tol, { want, sharp, entries, base, hits }) {
    const { mesh } = entry.part, index = meshIndex(mesh), { of, list, chain, chains } = index.edges, { keep } = this.cut, e = mesh.edges, near = new Map(), ends = new Map(), reach = Math.max(want('edge') ? tol.edge : 0, want('vertex') ? tol.vertex : 0);
    index.near(r.o, r.d, t => this.view.perPixel(t) * reach, (i, distance, t, s) => {
      const px = distance / this.view.perPixel(t), was = near.get(of[i]);
      if (want('edge') && px <= tol.edge && (!was || px < was.px) && !(sharp && e.angle[i] <= FLAT_EDGE)) near.set(of[i], { i, px, t, s });
      if (want('vertex')) for (let k = 0; k < 2; k++) { const v = index.corners.byVertex.get(e.verts[i * 2 + k]); if (v !== undefined) ends.set(v, i); }
    });
    const world = p => (entry.moved ? placed(entry.matrix, p) : p), there = p => !keep.length || inside(p, keep, this.extent * 1e-5), through = this.parts.through;
    const found = [];
    for (const [edge, { i, px, t, s }] of near) {
      const local = [0, 1, 2].map(k => e.pos[i * 6 + k] + (e.pos[i * 6 + 3 + k] - e.pos[i * 6 + k]) * s), point = world(local);
      if (there(point)) found.push({ ...base('edge', { edge }, point, local, t), px, edge, index: i, segments: list.get(edge), chain: chains.get(chain[i]), faces: [e.faces[i * 2], e.faces[i * 2 + 1]] });
    }
    for (const v of ends.keys()) {
      const { point: local, faces } = index.corners.list[v], c = raySegment(r.o, r.d, local, local), px = c.distance / this.view.perPixel(c.t), point = world(local);
      if (px <= tol.vertex && there(point)) found.push({ ...base('vertex', { vertex: v }, point, local, c.t), px, vertex: v, faces });
    }
    // in a tangle of edges only the nearest are asked whether they are seen
    found.sort((a, b) => a.px - b.px).slice(0, 40).forEach((h, i) => { h.visible = through || (i < 24 && this.seen(h.point, entries)); hits.push(h); });
  }

  /** The edge under the pointer (within a few pixels, not hidden behind a face): { partId, edge, index, faces: [left, right], point, segments: the whole edge } or null. */
  pickEdge(ndc, tolerance) {
    const hit = this.hitsAt(ndc, { kinds: ['edge'], near: tolerance ? { edge: tolerance } : {} })[0];
    // an edge is named by its two faces: everything that hangs together between them belongs to it
    return hit?.visible ? { ...hit, segments: hit.chain, ref: { part: hit.partId, segments: hit.chain } } : null;
  }

  /** What is under the pointer: a face of a part ({ partId, faceId, point, normal }; a cut face of the section view has cap and a faceId below 0) or null. */
  pick(ndc) {
    const ray = this.view.ray(ndc), hit = this.first(ray, this.solids());
    if (!hit || (hit.cap !== undefined && this.pickParts)) return null;
    const { entry, t, triangle, cap } = hit, point = at(ray, t);
    if (cap !== undefined) return { partId: entry.id, faceId: -1 - cap, cap, point, normal: this.cut.frames[cap].n, ref: { part: entry.id, cap } };
    const n = meshIndex(entry.part.mesh).normal(triangle), faceId = entry.part.mesh.faceIds[triangle];
    return { partId: entry.id, faceId, point, normal: entry.moved ? turned(entry.matrix, n) : n, triangle, ref: { part: entry.id, face: faceId } };
  }

  /** The normal of a flat face of a part in the world, null for a round one. */
  faceNormal(partId, faceId) {
    if (faceId < 0) return this.cut.frames[-1 - faceId]?.n || null;
    const e = this.pickable.get(partId), n = e && meshIndex(e.part.mesh).flat(faceId);
    return n && e.moved ? turned(e.matrix, n) : n || null;
  }

  /** The plane under the pointer (standard planes and datum planes), as { key, frame }, or null. */
  pickPlane(ndc) {
    const hit = this.hitsAt(ndc, { kinds: ['plane'] }).sort((a, b) => a.depth - b.depth)[0];
    return hit ? { key: hit.plane, frame: hit.frame } : null;
  }

  /**
   * What a rectangle of the page holds (a, b: two corners { x, y } in client coordinates), as references. kind: 'part' | 'face' | 'edge'; crossing: a piece inside is enough, else the whole
   * thing has to be; hidden: also faces and edges one does not see. What the section view cut away does not count.
   */
  pickBox(a, b, { kind = 'part', crossing = false, hidden = this.parts.through, parts } = {}) {
    const volume = this.view.volume(this.ndc(a.x, a.y), this.ndc(b.x, b.y)), out = [], only = parts && new Set(parts), entries = this.solids(), look = this.view.axis(0, 0, -1).toArray(), eye = this.camera.position.toArray();
    for (const e of entries) {
      if (only && !only.has(e.id)) continue;
      const index = meshIndex(e.part.mesh), own = p => (e.moved ? planesInside(p, e.matrix) : p), v = own(volume), keep = own(this.cut.keep), world = p => (e.moved ? placed(e.matrix, p) : p);
      if (kind === 'part') { if (index.held(v, keep, crossing)) out.push({ part: e.id }); continue; }
      const seen = p => this.seen(world(p), entries);
      if (kind === 'edge') { for (const edge of index.edgesHeld(v, keep, crossing, hidden ? {} : { seen })) out.push({ part: e.id, edge }); continue; }
      const facing = t => { const n = index.normal(t); return v3.dot(e.moved ? turned(e.matrix, n) : n, this.perspective ? v3.sub(world(index.triangle(t)[0]), eye) : look) < 0; };
      for (const face of index.facesHeld(v, keep, crossing, hidden ? {} : { facing, seen })) out.push({ part: e.id, face });
    }
    return out;
  }

  // ---- parts --------------------------------------------------------------------------------------------------------------------------------------------------------------------

  /**
   * The parts of the view: { id, color, mesh, matrix?, appearance?: { opacity, metalness, roughness }, faceColors?: { name of a face: colour } } (view-parts.js). Parts that come again
   * with the same mesh object cost nothing; instances share a mesh and differ by their matrix.
   */
  setParts(parts, hidden = new Set()) {
    this.hiddenIds = hidden;
    const changed = this.parts.set(parts, hidden);
    this.setHover(null);
    if (changed) this.moved(); else this.fillCaps();
    this.dress();
    this.chosen.set(this.chosen.refs, this.palette);
    this.warm();
    this.materials.sweep(this.scene);
    this.emit('parts');
  }

  /** Threads that are only drawn (result.threads): fine lines on the faces of the parts that can be seen. */
  setThreads(threads) { this.threads = threads || []; showThreads(this, this.threads, this.hiddenIds); }

  /** Parts may come with a matrix beside their mesh (instances of an assembly). */
  get supportsMatrix() { return true; }

  /** Only moves parts that are in the view (the instances of an assembly while a mate is dragged): [{ id, matrix }]. */
  setMatrices(list) {
    let changed = false;
    for (const { id, matrix } of list) { const e = this.parts.map.get(id); if (e) changed = this.parts.place(e, matrix) || changed; }
    if (!changed) return;
    this.moved();
    this.chosen.set(this.chosen.refs, this.palette);
    if (this.hovered.refs.length) this.hovered.set(this.hovered.refs, this.palette);
  }

  /** Shapes, places or the number of visible parts are new: everything that depends on them. */
  moved() {
    const b = this.parts.bounds(new Set(this.parts.map.keys())) || [0, 0, 0, 0, 0, 0], far = Math.max(...b.map(Math.abs));
    this.extent = sceneOf(far);
    this.sceneSize = sceneOf(Math.min(far, Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2])));
    this.reach();
    this.fillCaps();
    this.updatePlanes();
    this.shade(true);
    this.invalidate();
  }

  /** How far the drawn things lie from the origin (the depth the camera has to cover). */
  reach() {
    const v = this.view, e = this.editing;
    v.radius = Math.max(this.extent * 1.8, ...this.datumPlanes.map(p => v3.len(p.frame.o) + this.extent * 1.8), e ? v3.len(e.frame.o) + e.gridExtent * 1.6 : 0);
    v.update();
  }

  setHidden(hidden) {
    this.hiddenIds = hidden;
    for (const e of this.parts.map.values()) e.visible = !hidden.has(e.id);
    this.moved();
    this.dress();
    if (this.threads) this.setThreads(this.threads);
  }

  /** The names of face numbers (for the colours of single faces): n => name, like faceKey(result, n) of model.js. */
  setFaceNames(name) { this.parts.faceName = name; }

  /** How far the visible parts reach from a plane (frame) along its normal: [smallest, largest distance], or null when there is nothing (the range of a slider for the section view). */
  span(frame) {
    let lo = Infinity, hi = -Infinity;
    for (const e of this.parts.map.values()) if (e.visible) for (const p of corners(e.box)) { const d = v3.dot(v3.sub(p, frame.o), frame.n); lo = Math.min(lo, d); hi = Math.max(hi, d); }
    return lo <= hi ? [lo, hi] : null;
  }

  /** Prepares the search in the meshes while nobody waits for it: the first move of the pointer over a big part would stop for a moment. */
  warm() {
    if (this.warming) return;
    const idle = window.requestIdleCallback ? fn => window.requestIdleCallback(fn, { timeout: 600 }) : fn => setTimeout(fn, 60);
    const step = () => {
      const next = [...this.pickable.values()].find(e => e.visible && !meshIndex(e.part.mesh).made.edges);
      this.warming = !!next;
      if (next) { meshIndex(next.part.mesh).warm(); idle(step); }
    };
    this.warming = true;
    idle(step);
  }

  /** Materials for the display mode, the colours and the selection of now. */
  dress() {
    this.parts.dress(this.palette);
    this.invalidate();
  }

  // ---- the shadow on the ground ------------------------------------------------------------------------------------------------------------------------------------------------------

  setShadow(on) { this.shadow = !!on; this.shade(true); this.invalidate(); }

  /** The shadow is made with the next frame when the parts are new. */
  shade(fresh = false) { this.shadowOld ||= fresh; }

  drawShadow() {
    const on = this.shadow && this.palette.shadow > 0 && !this.editing && SHADOWED.includes(this.parts.mode), box = on ? this.parts.bounds() : null;
    this.ground.ground.visible = !!box;
    if (!box || !this.shadowOld) return;
    const weight = [...this.parts.map.values()].reduce((s, e) => s + (e.visible ? e.part.mesh.triangles + 400 : 0), 0);
    if (weight > HEAVY && !this.shadowDue) {
      // a heavy model shows the old shadow for a moment instead of a slow frame with every step of a drag
      this.ground.ground.visible = false;
      clearTimeout(this.shadowTimer);
      this.shadowTimer = setTimeout(() => { this.shadowDue = true; this.invalidate(); }, 160);
      return;
    }
    this.shadowOld = this.shadowDue = false;
    this.ground.strength = this.palette.shadow;
    this.ground.make(this.scene, box);
  }

  // ---- the section view ----------------------------------------------------------------------------------------------------------------------------------------------------------------

  /**
   * The section view (like OnShape): the parts are cut by a plane, what lies on the side its normal points to is not drawn, the cut faces are filled and hatched.
   * section: { frame: { o, x, y, n } } or { planes: [{ frame }, { frame }] } or null. With changed the plane gets an arrow to drag: { frame, axis (default frame.n), offset (where the plane
   * is now along the axis), changed(offset), ended(offset), label(offset), unit } – changed() is to call setSection again with the new frame.
   */
  setSection(section) {
    this.section = section;
    const planes = section ? section.planes || [section] : [];
    this.cut.setFrames(planes.map(p => p.frame));
    this.fillCaps();
    this.shade(true);
    this.sectionHandles ||= [];
    while (this.sectionHandles.length > planes.length || (this.sectionHandles.length && !planes[this.sectionHandles.length - 1]?.changed)) this.sectionHandles.pop().remove();
    const b = this.parts.bounds(), middle = b ? [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2] : [0, 0, 0], borders = [];
    planes.forEach((p, i) => {
      const { frame, changed, ended, label, unit, axis = frame.n, offset = 0 } = p;
      if (!changed) return;
      const [u, v] = toLocal(frame, middle), spec = { at: v3.sub(toWorld(frame, u, v), v3.scale(axis, offset)), axis, value: offset, changed, ended, label, unit: unit || 1 };
      if (this.sectionHandles[i]) this.sectionHandles[i].set(spec); else this.sectionHandles[i] = this.handles.add({ kind: 'distance', color: 'plane', oneWay: true, ...spec });
      const uv = b ? corners(b).map(c => toLocal(frame, c)) : [[-50, -50], [50, 50]], m = this.sceneSize * 0.06;
      const [x0, x1, y0, y1] = [Math.min(...uv.map(q => q[0])) - m, Math.max(...uv.map(q => q[0])) + m, Math.min(...uv.map(q => q[1])) - m, Math.max(...uv.map(q => q[1])) + m];
      const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(q => toWorld(frame, ...q));
      borders.push(...c.flatMap((q, k) => [...q, ...c[(k + 1) % 4]]));
    });
    this.extra('section', borders.length ? segments(borders, this.materials.line(this.palette.plane, 1.4, { opacity: 0.8 }), 2) : null);
    if (this.hovered.refs.some(r => r.cap !== undefined)) this.setHover(null);
  }

  fillCaps() { this.cut.fill([...this.parts.map.values()], this.sceneSize, this.palette); this.invalidate(); }

  // ---- how things look -------------------------------------------------------------------------------------------------------------------------------------------------------------------

  get display() { return this.parts.mode; }

  /** One of DISPLAY_MODES. */
  setDisplay(mode) {
    this.parts.mode = DISPLAY_MODES.includes(mode) ? mode : 'shaded';
    this.shade(true);
    this.dress();
  }

  get themeName() { return this.theme; }

  /** The colour scheme of the view (auto, contrast, dark, blueprint): the background, the colours and widths of the lines. */
  setTheme(name) {
    this.theme = VIEW_THEMES.includes(name) ? name : 'auto';
    this.applyDisplay();
    this.canvas.parentElement.style.background = this.palette.background || '';
    this.canvas.parentElement.dataset.viewTheme = this.theme;
  }

  /** Everything again in the colours of now (the theme or the light and dark mode of the app changed). */
  applyDisplay() {
    this.palette = paletteOf(this.theme);
    this.shade(true);
    this.dress();
    this.updatePlanes();
    this.chosen.set(this.chosen.refs, this.palette);
    this.hovered.set(this.hovered.refs, this.palette);
    this.sketches.setSketches([...this.sketches.shown.values()].map(x => x.sketch), this.palette);
    this.sketches.setOverlay(this.editing, this.palette);
    if (this.preview) this.setPreview(this.preview);
    if (this.threads) this.setThreads(this.threads);
    if (this.section) this.setSection(this.section);
  }

  /** The parts that are selected (ids). */
  setSelection(ids) {
    this.selection = new Set(ids);
    this.markParts();
  }

  /** Things that stay lit up as chosen: references (view-marks.js) or hits of pickAll. */
  setSelected(refs) {
    const list = refsOf(refs);
    this.chosen.set(list.filter(r => !wholePart(r)), this.palette);
    this.chosenParts = new Set(list.filter(wholePart).map(r => r.part));
    this.chosenPlanes = new Set(list.filter(r => r.plane !== undefined).map(r => r.plane));
    this.dressPlanes();
    this.markParts();
  }

  markParts() {
    this.parts.selected = new Set([...(this.selection || []), ...(this.chosenParts || [])]);
    this.dress();
  }

  /** Lights up what is under the pointer: a hit, a reference, several of them, or null. */
  setHover(what) {
    const refs = refsOf(what), key = refs.length ? JSON.stringify(refs) : '';
    if (key === (this.hoverKey || '')) return;
    this.hoverKey = key;
    const part = refs.find(wholePart)?.part ?? null, plane = refs.find(r => r.plane !== undefined)?.plane ?? null;
    this.hovered.set(refs.filter(r => !wholePart(r) && r.plane === undefined), this.palette);
    if (part !== this.parts.hovered) { this.parts.hovered = part; this.dress(); }
    if (plane !== this.hoverPlane) { this.hoverPlane = plane; this.dressPlanes(); }
    this.invalidate();
  }

  /** Lights up the face under the pointer (a result of pick, or null). */
  hover(pick) { this.setHover(pick); }

  clearHover() { this.setHover(null); }

  /** Edges drawn over the parts: the one under the pointer and the chosen ones (lists of points, two per segment). */
  setEdgeMarks(marks) {
    const lines = (points, colour) => segments(points.flat(), this.materials.line(colour, this.palette.edgeWidth + 2.6, { depthTest: false }), 9), group = new THREE.Group();
    if (marks?.selected?.length) group.add(lines(marks.selected, this.palette.select));
    if (marks?.hover?.length) group.add(lines(marks.hover, this.palette.hover));
    this.extra('edges', group.children.length ? group : null);
  }

  /** The body a feature is about to add ('add', green), take away ('remove', red) or make ('new', blue): { meshes, kind, matrix? } or null. What lies inside the parts shines through. */
  setPreview(preview) {
    this.preview = preview;
    const was = this.previewShapes || [];
    this.previewShapes = (preview?.meshes || []).map(mesh => this.parts.store.take(mesh));
    let group = null;
    if (preview) {
      const M = this.materials, color = this.palette[preview.kind] ?? this.palette.new;
      group = new THREE.Group();
      const add = (o, order) => { o.renderOrder = order; group.add(o); };
      for (const g of this.previewShapes) {
      add(new THREE.Mesh(g.surface, M.film({ color, opacity: 0.16, behind: true, over: false })), 3);
      add(new THREE.Mesh(g.surface, M.film({ color, opacity: 0.4 })), 4);
      if (g.sharp) { const l = segments(new Float32Array(6), M.line(color, this.palette.edgeWidth, { depthTest: false, clip: true, opacity: 0.8 })); l.geometry.dispose(); l.geometry = g.sharp; add(l, 5); }
      }
      if (preview.matrix) { group.matrixAutoUpdate = false; group.matrix.fromArray(preview.matrix); }
      group.userData.shared = true;
    }
    this.extra('preview', group);
    was.forEach(g => this.parts.store.drop(g));
  }

  /** The points of a measurement (or nothing). */
  setMarkers(points) {
    const group = points?.length ? new THREE.Group() : null, red = 0xef4444;
    if (group) {
      const p = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3)), this.materials.dot(red, 10, this.palette.halo));
      p.renderOrder = 10;
      group.add(p);
      if (points.length === 2) group.add(segments(points.flat(), this.materials.line(red, 1.6, { depthTest: false, dash: [6, 4] }), 9));
    }
    this.extra('markers', group);
  }

  /** An object of the overlay by its name; the one before it goes. */
  extra(name, object) {
    const was = this.extras.get(name);
    if (object) { this.overlayGroup.add(object); this.extras.set(name, object); } else this.extras.delete(name);
    if (was) { this.overlayGroup.remove(was); if (!was.userData.shared) dispose(was); }
    this.invalidate();
  }

  // ---- planes ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  setPlanes(datum, visible) {
    this.datumPlanes = datum || [];
    this.showPlanes = visible;
    this.reach();
    this.updatePlanes();
  }

  /** The planes and the origin; built again when a frame, the size or the colours are new. */
  updatePlanes() {
    this.planes = [...Object.entries(STANDARD_PLANES).map(([key, frame]) => ({ key, frame })), ...this.datumPlanes.map(p => ({ key: p.fid, frame: p.frame }))];
    // the size goes up in steps, so that a drag does not make it shiver
    const size = this.planeSize = 1.2 * Math.pow(1.25, Math.ceil(Math.log(this.extent) / Math.log(1.25) - 0.5));
    const key = JSON.stringify([this.showPlanes, size, this.planes, this.palette.plane]);
    if (key === this.planesKey) { this.dressPlanes(); return; }
    this.planesKey = key;
    this.planesGroup.children.forEach(dispose);
    this.planesGroup.clear();
    if (this.showPlanes) {
      const M = this.materials, h = size / 2, axis = size * 0.12;
      for (const { key: name, frame } of this.planes) {
        const c = [[-h, -h], [h, -h], [h, h], [-h, h]].map(([u, v]) => toWorld(frame, u, v)), fill = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(i => c[i]), 3)));
        fill.userData.plane = name;
        fill.renderOrder = 3;
        fill.add(segments(c.flatMap((p, i) => [...p, ...c[(i + 1) % 4]]), M.line(this.palette.plane, 1.2, { opacity: 0.55 }), 3));
        this.planesGroup.add(fill);
      }
      // the origin: three short axes
      [[axis, 0, 0], [0, axis, 0], [0, 0, axis]].forEach((p, i) => this.planesGroup.add(segments([0, 0, 0, ...p], M.line(this.palette.axes['xyz'[i]], 2, { depthTest: false }), 4)));
    }
    this.dressPlanes();
  }

  dressPlanes() {
    for (const fill of this.planesGroup.children) {
      const name = fill.userData.plane;
      if (name === undefined) continue;
      const lit = name === this.highlightPlane || name === this.hoverPlane, chosen = this.chosenPlanes?.has(name), M = this.materials, colour = chosen ? this.palette.select : this.palette.plane;
      fill.material = M.film({ color: colour, opacity: lit ? 0.28 : chosen ? 0.22 : 0.07, clip: false, over: false });
      fill.children[0].material = M.line(colour, lit || chosen ? 2 : 1.2, { opacity: lit || chosen ? 1 : 0.55 });
    }
    this.invalidate();
  }

  setPlaneHighlight(key) {
    if (this.highlightPlane === key) return;
    this.highlightPlane = key;
    this.dressPlanes();
  }

  // ---- sketches -----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  /** The sketches that are shown in the model (not the one being edited): [{ fid, frame, entities }]. */
  setSketches(sketches) { this.sketches.setSketches(sketches, this.palette); this.invalidate(); }

  /** The sketch being edited: its entities, what is selected and hovered, the preview of the tool and the filled profiles (view-sketch.js); null: none. */
  setSketchOverlay(state) {
    const opened = !!state !== !!this.editing, grown = state && this.editing?.gridExtent !== state.gridExtent;
    this.editing = state;
    this.sketches.setOverlay(state, this.palette);
    if (opened) this.shade(true);
    if (opened || grown) this.reach();
    this.invalidate();
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  render() {
    const r = this.renderer;
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; }
    r.info.reset();
    this.drawShadow();
    r.render(this.scene, this.camera);
    if (this.handles.list.length) {
      this.handles.update(this.view);
      r.autoClear = false;
      r.clearDepth();
      r.render(this.handles.scene, this.camera);
      r.autoClear = true;
    }
    this.drawTriad();
    this.onRender?.();
    this.emit('render');
  }

  /** The three axes in the corner; drawn when the view was turned. */
  drawTriad() {
    const c = this.triad, key = this.view.quaternion.toArray().join();
    if (!c || key === this.triadKey) return;
    this.triadKey = key;
    const ctx = c.getContext('2d'), s = c.width, inv = this.view.quaternion.clone().invert();
    ctx.clearRect(0, 0, s, s);
    const axes = [['X', [1, 0, 0], '#e5484d'], ['Y', [0, 1, 0], '#30a46c'], ['Z', [0, 0, 1], '#3b82f6']]
      .map(([name, v, color]) => ({ name, color, p: new THREE.Vector3(...v).applyQuaternion(inv) }))
      .sort((a, b) => a.p.z - b.p.z);
    const r = s * 0.32, m = s / 2;
    ctx.lineWidth = 2.5;
    ctx.font = `600 ${Math.round(s * 0.13)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const a of axes) {
      ctx.strokeStyle = ctx.fillStyle = a.color;
      ctx.beginPath();
      ctx.moveTo(m, m);
      ctx.lineTo(m + a.p.x * r, m - a.p.y * r);
      ctx.stroke();
      ctx.fillText(a.name, m + a.p.x * (r + s * 0.1), m - a.p.y * (r + s * 0.1));
    }
  }

  /** Draws once with only the model (no planes, sketches, marks, handles) and gives the canvas to take(); the view of the person is there again at once. */
  async bare(take) {
    const others = [this.planesGroup, this.sketches.group, this.sketches.edited, this.hovered.group, this.chosen.group, this.overlayGroup], seen = others.map(o => o.visible);
    others.forEach(o => { o.visible = false; });
    const { selected, hovered } = this.parts;
    this.parts.selected = new Set();
    this.parts.hovered = null;
    try { return take(); } finally {
      others.forEach((o, i) => { o.visible = seen[i]; });
      Object.assign(this.parts, { selected, hovered });
      this.dress();
      this.render();
    }
  }

  /**
   * The model in a canvas of w × h, nothing selected: whole as one looks at it, or from a view (saveView). frames: the planes of a section view, hidden: ids of parts that are left out,
   * mode: the display mode. Drawn at twice that size, so the lines stay lines.
   */
  async picture(w, h, { view = null, frames = [], hidden = null, mode = 'shaded' } = {}) {
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    await this.bare(() => {
      const v = this.view, r = this.renderer, was = v.save(), { run, free } = v, { width, height, opening } = this, before = { mode: this.parts.mode, frames: this.cut.frames }, entries = [...this.parts.map.values()], seen = entries.map(e => e.visible);
      const cut = list => { this.cut.setFrames(list); if (list.length || this.cut.caps.length) this.cut.fill(entries, this.sceneSize, this.palette); };
      Object.assign(v, { width: w, pixels: h });
      r.setPixelRatio(2);
      r.setSize(w, h, false);
      this.opening = v.free = null;
      if (hidden) entries.forEach(e => { e.visible = !hidden.has(e.id); });
      cut(frames);
      this.parts.mode = mode;
      this.dress();
      if (view) { v.perspective = !!view.perspective; v.go(view, false); } else this.fit(false);
      this.shade(true);
      this.drawShadow();
      this.renderer.render(this.scene, this.camera);
      const ctx = out.getContext('2d');
      ctx.fillStyle = isDark() ? '#1b1d21' : '#eef1f4';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.canvas, 0, 0, w, h);
      Object.assign(v, { width, pixels: height, perspective: was.perspective });
      r.setPixelRatio(this.ratio);
      r.setSize(width, height, false);
      if (hidden) entries.forEach((e, i) => { e.visible = seen[i]; });
      cut(before.frames);
      this.parts.mode = before.mode;
      this.opening = opening;
      v.free = free;
      this.shade(true);
      v.go(was, false);
      v.run = run;
    });
    return out;
  }

  /** A PNG of the whole model (for the list of models). */
  async snapshot(w = 320, h = 240) { const out = await this.picture(w, h); return new Promise(resolve => out.toBlob(resolve, 'image/png')); }

  /** A PNG of the view at the size of the screen (export), on the background it has there: white lines on nothing could not be seen in a document. */
  async image() {
    const out = document.createElement('canvas');
    out.width = this.canvas.width; out.height = this.canvas.height;
    const ctx = out.getContext('2d'), { backgroundImage, backgroundColor } = getComputedStyle(this.canvas.parentElement), colours = backgroundImage.match(/[a-z]+\([^()]*\)/g) || [backgroundColor], fill = ctx.createLinearGradient(0, 0, 0, out.height);
    colours.forEach((c, i) => fill.addColorStop(colours.length > 1 ? i / (colours.length - 1) : 0, c));
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, out.width, out.height);
    this.renderer.render(this.scene, this.camera);
    ctx.drawImage(this.canvas, 0, 0);
    this.render();
    return new Promise(resolve => out.toBlob(resolve, 'image/png'));
  }
}

const wholePart = r => r.part !== undefined && r.face === undefined && r.edge === undefined && r.vertex === undefined && !r.segments && r.cap === undefined;

/** The points an entity of a sketch reaches to, in the world. */
function entityEnds(frame, e) {
  const r = e.r ?? Math.max(e.rx || 0, e.ry || 0), list = e.t === 'spline' ? e.pts : e.c ? [[e.c[0] - r, e.c[1] - r], [e.c[0] + r, e.c[1] + r]] : [e.a, e.b, e.p].filter(Boolean);
  return list.map(p => toWorld(frame, p[0], p[1]));
}
