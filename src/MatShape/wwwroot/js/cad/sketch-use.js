/* MatShape – curves a sketch takes from somewhere else: edges, corners and whole faces of the model (Use: they remember where they come from and follow the model), cuts and outlines of the
   parts (taken again when the model has changed), and drawings from files (DXF, SVG). */

import { entityPolyline, toLocal } from './geom.js';
import { ORIGIN, adoptSketch, solveSketch, valuesOf } from './sketchsolve.js';
import { curvesAlong, without } from './sketchtools.js';
import { importDxf, importSvg } from './sketchimport.js';
import { meshIndex } from './picking.js';
import { nameHit } from './hits.js';
import { Tool } from './sketch-tool.js';
import { t } from './util.js';

/** The points of segments of the edges of a mesh in their order: { points, closed } for every run. */
function runs(mesh, segments) {
  const { verts, pos } = mesh.edges, at = new Map();
  for (const i of segments) for (const v of [verts[i * 2], verts[i * 2 + 1]]) { if (!at.has(v)) at.set(v, []); at.get(v).push(i); }
  const point = v => { const i = at.get(v)[0], k = i * 6 + (verts[i * 2] === v ? 0 : 3); return [pos[k], pos[k + 1], pos[k + 2]]; }, used = new Set(), out = [];
  const walk = from => {
    const list = [from];
    for (let v = from; ;) {
      const i = at.get(v).find(j => !used.has(j));
      if (i === undefined) break;
      used.add(i);
      v = verts[i * 2] === v ? verts[i * 2 + 1] : verts[i * 2];
      list.push(v);
    }
    const closed = list.length > 2 && list[list.length - 1] === list[0];
    out.push({ points: (closed ? list.slice(0, -1) : list).map(point), closed });
  };
  for (const [v, list] of at) if (list.length !== 2 && list.some(i => !used.has(i))) walk(v);
  for (const [v, list] of at) if (list.some(i => !used.has(i))) walk(v);
  return out;
}

/** One curve for a run of points: an edge of the model is one curve of the sketch, whatever it is. */
function curveOf({ points, closed }, frame) {
  const flat = points.map(p => toLocal(frame, p)), curves = curvesAlong(flat, closed);
  if (curves.length < 2) return curves[0] || null;
  // neither a line nor a circle: a spline through some of its points
  const all = closed ? [...flat, flat[0]] : flat, n = Math.min(all.length, 40);
  return { t: 'spline', pts: Array.from({ length: n }, (_, i) => all[Math.round(i * (all.length - 1) / (n - 1))]) };
}

const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-3;
/** Do two curves lie on each other? A line may run the other way. */
const sameCurve = (a, b) => a.t === b.t && (a.t === 'line' ? (near(a.a, b.a) && near(a.b, b.b)) || (near(a.a, b.b) && near(a.b, b.a)) : valuesOf(a).length === valuesOf(b).length && valuesOf(a).every((v, i) => Math.abs(v - valuesOf(b)[i]) < 1e-3));

/** What Use takes from under the pointer: [{ from, curve }] (from is missing when the names of the model are not known); input: the model before the sketch. */
function takeHit(hit, input, frame) {
  const part = input?.parts.find(p => p.id === hit.partId) || null, mesh = part?.mesh;
  if (!mesh) return [];
  if (hit.kind === 'vertex') return [{ from: nameHit(hit, input)?.ref, curve: { t: 'point', p: toLocal(frame, hit.local) } }];
  const { edges } = meshIndex(mesh), chains = new Set();
  if (hit.kind === 'edge') chains.add(edges.chain[hit.index]);
  else for (let i = 0; i < mesh.edges.count; i++) if (mesh.edges.faces[i * 2] === hit.faceId || mesh.edges.faces[i * 2 + 1] === hit.faceId) chains.add(edges.chain[i]);
  return [...chains].flatMap(chain => {
    const segments = edges.chains.get(chain), i = segments[segments.length >> 1], { pos, faces } = mesh.edges, at = [0, 1, 2].map(k => (pos[i * 6 + k] + pos[i * 6 + 3 + k]) / 2);
    const from = nameHit({ kind: 'edge', partId: part.id, faces: [faces[i * 2], faces[i * 2 + 1]], segments, local: at }, input)?.ref;
    return runs(mesh, segments).map(run => ({ from, curve: curveOf(run, frame) })).filter(x => x.curve);
  });
}

/** Use (U): an edge, a corner or a whole face of the model lights up; a click takes it into the sketch, projected onto its plane. */
export class UseTool extends Tool {
  hit(e) {
    const { vp } = this.sk, near = vp.hitsAt(e.ndc, { kinds: ['vertex', 'edge'] }).find(h => h.visible);
    return near || vp.hitsAt(e.ndc, { kinds: ['face'] }).find(h => h.visible) || null;
  }

  move(e) {
    const { sk } = this, hit = this.hit(e);
    this.shown = hit ? takeHit(hit, sk.input, sk.frame) : [];
    sk.vp.canvas.style.cursor = this.shown.length ? 'pointer' : '';
  }

  click(e) {
    const { sk } = this, hit = this.hit(e), found = hit ? takeHit(hit, sk.input, sk.frame) : [];
    // a face at a right angle to the sketch gives lines of no length
    const real = found.filter(x => x.curve.t === 'point' || entityPolyline(x.curve).some((p, i, l) => Math.hypot(p[0] - l[0][0], p[1] - l[0][1]) > 1e-6));
    const there = x => sk.entities.find(u => u.use && !u.of && sameCurve(u, x.curve)), fresh = real.filter(x => !there(x)), link = new Map(real.filter(x => x.from).map(x => [there(x), x.from]).filter(([u]) => u && !u.from && !u.cut));
    if (!fresh.length && !link.size) { sk.say(real.length ? 'Sketch.UseThere' : 'Sketch.UseNothing'); return; }
    sk.change(() => {
      // a curve that was taken when curves did not yet remember their edge learns it now
      if (link.size) sk.entities = sk.entities.map(e => (link.has(e) ? { ...e, from: link.get(e) } : e));
      sk.entities = [...sk.entities, ...fresh.map(x => ({ ...x.curve, id: sk.newId(), use: true, ...(x.from ? { from: x.from } : {}) }))];
    });
    sk.say('Sketch.Hint.use');
  }

  preview() { return (this.shown || []).map((x, i) => ({ id: '~u' + i, ...x.curve })); }
  stop() { this.sk.vp.canvas.style.cursor = ''; }
}

// ---- cuts and outlines ------------------------------------------------------------------------------------------------------------------------------

const round = v => Math.round(v * 1e3);
const signature = e => e.t + valuesOf(e).map(round);

/** Are these the curves the sketch has already? */
export const isCurrent = (old, fresh) => old.length === fresh.length && old.map(signature).sort().join() === fresh.map(signature).sort().join();

/** The curves of a cut as they are now in the place of the old ones: one that is much like an old one keeps its id, so that dimensions and constraints to it stay. */
export function renewed(entities, cons, kind, fresh, newId) {
  const old = entities.filter(e => e.cut === kind), left = new Set(old), take = [];
  const apart = (a, b) => { const x = valuesOf(a), y = valuesOf(b); return a.t !== b.t || x.length !== y.length ? Infinity : Math.max(...x.map((v, i) => Math.abs(v - y[i]))); };
  const pairs = fresh.flatMap((f, i) => old.map(o => ({ i, o, d: apart(o, f) }))).filter(p => p.d < Infinity).sort((a, b) => a.d - b.d), done = new Map();
  for (const { i, o } of pairs) if (!done.has(i) && left.has(o)) { done.set(i, o); left.delete(o); }
  fresh.forEach((f, i) => { const o = done.get(i); take.push({ ...f, id: o?.id || newId(), use: true, cut: kind, ...(o?.cons ? { cons: true } : {}) }); });
  const now = new Map(take.map(e => [e.id, e])), kept = entities.map(e => now.get(e.id) || e), known = new Set(entities.map(e => e.id));
  const all = [...kept, ...take.filter(e => !known.has(e.id))];
  return left.size ? without(all, cons, [...left].map(e => e.id), newId) : { entities: all, cons };
}

// ---- drawings from files ----------------------------------------------------------------------------------------------------------------------------------

/**
 * A DXF or SVG drawing as curves of the sketch: { entities, cons, skipped, problem, moved }. Ends that meet are joined, level lines are level; a drawing far away from the origin (site plans)
 * is moved to it.
 */
export function readDrawing(name, text, newId) {
  const svg = /\.svg$/i.test(name) || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text), read = (svg ? importSvg : importDxf)(text, { newId }), { skipped, problem } = read;
  if (problem) return { entities: [], cons: [], skipped, problem };
  let { entities } = read, moved = false;
  const points = entities.flatMap(e => (e.t === 'point' ? [e.p] : entityPolyline(e))), low = [0, 1].map(i => points.reduce((m, p) => Math.min(m, p[i]), Infinity)), high = [0, 1].map(i => points.reduce((m, p) => Math.max(m, p[i]), -Infinity)), size = Math.hypot(high[0] - low[0], high[1] - low[1]);
  if (Math.max(...low.map(Math.abs)) > 4 * size + 1) {
    moved = true;
    const by = q => [q[0] - low[0], q[1] - low[1]];
    entities = entities.map(e => ({ ...e, ...Object.fromEntries(['a', 'b', 'c', 'p'].filter(k => Array.isArray(e[k])).map(k => [k, by(e[k])])), ...(e.pts ? { pts: e.pts.map(by) } : {}) }));
  }
  const made = adoptSketch(entities, [], { infer: true, near: 0.01, id: newId });
  if (entities.length > FREE) {
    // what is fixed is not solved any more: the ends that miss each other by the rounding of the file meet now, or no outline would be closed
    const joints = made.cons.filter(c => c.type === 'coincident' && c.refs.every(r => r.e !== ORIGIN)), met = solveSketch(made.entities, joints, () => 0, { analyse: false });
    return { entities: met.entities.map(e => ({ ...e, use: true })), cons: [], skipped, problem, moved, fixed: true };
  }
  return { entities: made.entities, cons: made.cons, skipped, problem, moved };
}

/** A drawing with more curves than this comes in fixed: nobody dimensions a thousand loose lines, and fixed they cost the solver nothing. */
const FREE = 400;

/** What was left out of a file, in words. */
export const leftOut = skipped => { const n = Object.values(skipped || {}).reduce((a, b) => a + b, 0); return n ? ' ' + t('Sketch.Import.Skipped', n, Object.keys(skipped).slice(0, 4).join(', ')) : ''; };

