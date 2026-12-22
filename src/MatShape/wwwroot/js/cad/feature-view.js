/* MatShape – what features make besides parts, sketches and planes, in the 3D view: axes, points and curves in space (they go into the layer of the sketches, so they are picked, lit up and
   marked like the curves of a sketch: view-sketch.js), threads that are only drawn (fine lines on the face) and the places of a pattern while its dialog is open. */

import * as THREE from '../../lib/three/three.module.js';
import { segments } from './view-parts.js';
import { v3 } from './geom.js';

/** A polyline as segments, six numbers each. */
const chain = points => { const out = new Float32Array(Math.max(0, points.length - 1) * 6); for (let i = 1; i < points.length; i++) { out.set(points[i - 1], (i - 1) * 6); out.set(points[i], (i - 1) * 6 + 3); } return out; };

/** The two ends an axis is drawn between: a little over the parts, wherever they are. */
function reach({ o, d }, parts) {
  let lo = Infinity, hi = -Infinity;
  for (const { box: { min, max } } of parts) for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) { const s = v3.dot(v3.sub([x, y, z], o), d); lo = Math.min(lo, s); hi = Math.max(hi, s); }
  if (lo > hi) { lo = -25; hi = 25; }
  const more = Math.max(5, (hi - lo) * 0.12), n = v => Math.round(v * 100) / 100;
  return [n(lo - more), n(hi + more)].map(s => v3.add(o, v3.scale(d, s)));
}

/** The axes, points and curves of a result for viewport.setSketches(); shown(thing) says which of them ({ fid, used }). */
export function spaceThings(result, shown = () => true) {
  const out = [];
  for (const a of result.axes || []) if (shown(a)) { const ends = reach(a, result.parts); out.push({ fid: a.fid, space: 'axis', key: ends, curves: [{ id: 'axis', positions: chain(ends) }], points: [] }); }
  for (const c of result.curves || []) if (shown(c)) { const points = c.closed && c.points.length ? [...c.points, c.points[0]] : c.points; out.push({ fid: c.fid, space: 'curve', key: points, curves: [{ id: 'curve', positions: chain(points) }], points: [] }); }
  for (const p of result.points || []) if (shown(p)) out.push({ fid: p.fid, space: 'point', key: p.o, curves: [], points: [{ key: 'point.p', at: p.o }] });
  return out;
}

/** Segments a turn of a drawn thread has; with thousands of turns fewer, so that the view stays quick. */
const STEPS = 40, MOST = 60000;

/** The line of a drawn thread on its face: { o, a, x, r, pitch, length, left } (result.threads), and the ring where it ends. */
function threadLine(t, steps) {
  const y = v3.cross(t.a, t.x), turns = t.length / t.pitch, n = Math.max(steps, Math.ceil(turns * steps)), r = t.r * (t.out ? 1.0004 : 0.9996), w = t.left ? -1 : 1;
  const at = (angle, s) => v3.add(v3.add(t.o, v3.scale(t.a, s)), v3.add(v3.scale(t.x, r * Math.cos(angle)), v3.scale(y, r * Math.sin(angle))));
  const line = Array.from({ length: n + 1 }, (_, i) => at(w * 2 * Math.PI * turns * i / n, t.length * i / n)), ring = Array.from({ length: steps + 1 }, (_, i) => at(2 * Math.PI * i / steps, t.length));
  return [chain(line), chain(ring)];
}

/** Draws the threads of the parts that can be seen. */
export function showThreads(viewport, threads, hidden = new Set()) {
  const list = (threads || []).filter(t => !hidden.has(t.part) && t.pitch > 0 && t.length > 0), turns = list.reduce((s, t) => s + t.length / t.pitch, 0), steps = Math.max(12, Math.min(STEPS, Math.floor(MOST / Math.max(1, turns))));
  const key = list.length ? JSON.stringify([steps, list, viewport.palette.edge, viewport.palette.edgeOpacity]) : null;
  if (viewport.threadsKey === key) return;
  viewport.threadsKey = key;
  if (!key) { viewport.extra('threads', null); return; }
  const runs = list.flatMap(t => threadLine(t, steps)), all = new Float32Array(runs.reduce((n, r) => n + r.length, 0));
  let at = 0;
  for (const r of runs) { all.set(r, at); at += r.length; }
  viewport.extra('threads', segments(all, viewport.materials.line(viewport.palette.edge, 1, { opacity: viewport.palette.edgeOpacity * 0.6, clip: true }), 2));
}

/** The places of the copies of a pattern: a dot each, hollow where a copy is left out; over: the one under the pointer. */
export function showPlaces(viewport, places, over = null) {
  if (!places.length) { if (viewport.extras.has('places')) viewport.extra('places', null); return; }
  const { palette, materials: M } = viewport, group = new THREE.Group();
  const dots = (some, material) => { if (!some.length) return; const o = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(some.flatMap(p => p.at), 3)), material); o.renderOrder = 11; o.frustumCulled = false; group.add(o); };
  dots(places.filter(p => !p.skipped && p !== over), M.dot(palette.select, 13, palette.halo));
  dots(places.filter(p => p.skipped && p !== over), M.dot(palette.halo, 13, palette.cons));
  dots(places.filter(p => p === over), M.dot(over?.skipped ? palette.halo : palette.hover, 17, over?.skipped ? palette.hover : palette.halo));
  viewport.extra('places', group);
}
