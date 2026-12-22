/* MatShape – between the 3D view and the references of features, without DOM (tested in Node). The view knows numbers (face 17 of a mesh, segment 204 of its edges); a feature keeps
   names that survive a change of the model ({ part, face: 'f1:end', at }). nameHit() turns what the pointer met into names, viewRef() finds a named thing in the meshes of now. */

import { faceKey } from './model.js';
import { meshIndex } from './picking.js';
import { pointAt } from './sketcheq.js';
import { STANDARD_PLANES, frameFromNormal, pointInPolygon, toLocal, toWorld, upwards, v3 } from './geom.js';

const round = (p, places = 1e4) => p.map(x => Math.round(x * places) / places + 0);

const shapes = new WeakMap();
const once = (mesh, key, make) => { let m = shapes.get(mesh); if (!m) shapes.set(mesh, m = new Map()); if (!m.has(key)) m.set(key, make()); return m.get(key); };

/** The axis of a round face (cylinder, cone): { o, d }; null: it has none. Its normals all lean the same way against one direction. */
function axisOfRound(mesh, face) {
  return once(mesh, 'f' + face, () => {
    const index = meshIndex(mesh), all = index.faces.get(face) || [], step = Math.max(1, Math.floor(all.length / 150)), list = Array.from(all).filter((_, i) => i % step === 0), normals = list.map(t => index.normal(t));
    const far = from => normals.reduce((best, n) => (v3.dist(n, from) > v3.dist(best, from) ? n : best), from), a = normals[0], b = a && far(a);
    if (!b || v3.dist(a, b) < 0.02) return null;
    // the tips of the normals lie on a circle; its axis is the axis of the face
    let c = null, off = 0;
    for (const n of normals) { const d = v3.len(v3.cross(v3.sub(n, a), v3.sub(b, a))); if (d > off) { off = d; c = n; } }
    const axis = off > 1e-3 ? v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))) : v3.norm(v3.cross(a, b)), lean = v3.dot(axis, a);
    if (Math.abs(lean) > 0.999 || !normals.every(n => Math.abs(v3.dot(axis, n) - lean) < 0.02)) return null;
    // both normals, drawn back by the radius, meet on the axis (seen along it)
    const flat = v => v3.sub(v, v3.scale(axis, v3.dot(v, axis))), centre = t => { const [p, q, r] = index.triangle(t); return p.map((x, i) => (x + q[i] + r[i]) / 3); };
    const p = centre(list[0]), q = centre(list[normals.indexOf(b)]), u = v3.norm(flat(a)), w = v3.norm(flat(b)), du = v3.sub(u, w), r = v3.dot(flat(v3.sub(p, q)), du) / v3.dot(du, du);
    return { o: v3.sub(p, v3.scale(u, r)), d: axis };
  });
}

/** Is an edge a line, a circle (or a piece of one) or some other curve? { kind, o, d (its direction, or the axis of the circle) } */
function shapeOf(mesh, segments) {
  return once(mesh, 'e' + segments[0] + '/' + segments.length, () => {
    const pos = mesh.edges.pos, points = segments.flatMap(i => [[pos[i * 6], pos[i * 6 + 1], pos[i * 6 + 2]], [pos[i * 6 + 3], pos[i * 6 + 4], pos[i * 6 + 5]]]);
    const a = points[0], b = points.reduce((x, p) => (v3.dist(p, a) > v3.dist(x, a) ? p : x), a), l = v3.dist(a, b), slack = l * 2e-4 + 1e-6;
    if (l < 1e-9) return { kind: 'curve' };
    const away = p => v3.len(v3.cross(v3.sub(p, a), v3.sub(b, a))) / l, c = points.reduce((x, p) => (away(p) > away(x) ? p : x), a);
    if (away(c) < slack) return { kind: 'line', o: a, d: v3.norm(v3.sub(b, a)) };
    // the circle through the three points that lie farthest apart
    const u = v3.sub(b, a), w = v3.sub(c, a), n = v3.cross(u, w), nn = v3.dot(n, n);
    const m = v3.add(a, v3.scale(v3.add(v3.scale(v3.cross(n, u), v3.dot(w, w)), v3.scale(v3.cross(w, n), v3.dot(u, u))), 1 / (2 * nn))), r = v3.dist(m, a);
    return points.every(p => Math.abs(v3.dist(p, m) - r) < slack * 5 && Math.abs(v3.dot(v3.sub(p, a), n)) / Math.sqrt(nn) < slack * 5) ? { kind: 'circle', o: m, d: v3.norm(n) } : { kind: 'curve' };
  });
}

/** The plane of a flat face for a sketch: its origin is the origin of the model put onto the plane, so that sizes count from the same place wherever the face was clicked. */
export function planeOf(point, n) {
  const f = frameFromNormal(v3.scale(n, v3.dot(point, n)), n), r = v => round(v, 1e6);
  return { o: r(f.o), x: r(f.x), y: r(f.y), n: r(f.n) };
}

/** An axis, a point or a curve in space that a feature made, as a hit; null: this feature made none. In the view they are things of the sketch layer (feature-view.js), so the hit names
    them like a sketch does, and `ref` is what a feature keeps: { kind: 'axis' | 'point' | 'curve', id }. */
export function spaceHit(id, input) {
  if (input.axes?.some(x => x.fid === id)) return { kind: 'curve', sketch: id, entity: 'axis', t: 'axis', ref: { kind: 'axis', id } };
  if (input.curves?.some(x => x.fid === id)) return { kind: 'curve', sketch: id, entity: 'curve', t: 'space', ref: { kind: 'curve', id } };
  if (input.points?.some(x => x.fid === id)) return { kind: 'point', ref: { kind: 'point', id } };
  return null;
}

/** A hit of the view (viewport.pickAll) in names, as the fields of the dialogs take it (fields.js); null: a thing no feature can use. input: the result the parts belong to. */
export function nameHit(hit, input) {
  const part = hit.partId !== undefined ? input.parts.find(p => p.id === hit.partId) : null, name = n => faceKey(input, n);
  const at = hit.local || hit.point;
  switch (hit.kind) {
    case 'face': {
      if (!part) return null;
      const n = meshIndex(part.mesh).flat(hit.faceId);
      return { kind: 'face', part: part.id, ref: { part: part.id, face: name(hit.faceId), at: round(at) }, flat: !!n, round: !n && !!axisOfRound(part.mesh, hit.faceId), frame: n ? planeOf(at, n) : null };
    }
    case 'edge':
      return part ? { kind: 'edge', part: part.id, ref: { part: part.id, faces: hit.faces.map(name).sort(), at: round(at) }, shape: shapeOf(part.mesh, Array.from(hit.segments)).kind } : null;
    case 'vertex':
      return part ? { kind: 'vertex', part: part.id, ref: { part: part.id, vertex: true, faces: hit.faces.map(name).sort(), at: round(at) } } : null;
    case 'curve': {
      const e = input.sketches.find(s => s.fid === hit.sketch)?.entities.find(x => x.id === hit.curve);
      return e ? { kind: 'curve', sketch: hit.sketch, entity: e.id, t: e.t } : spaceHit(hit.sketch, input);
    }
    case 'point': {
      if (input.points?.some(p => p.fid === hit.sketch)) return spaceHit(hit.sketch, input);
      const i = hit.ref.point.lastIndexOf('.');
      return { kind: 'point', ref: { sketch: hit.sketch, entity: hit.ref.point.slice(0, i), k: hit.ref.point.slice(i + 1) } };
    }
    case 'plane': return { kind: 'plane', ref: STANDARD_PLANES[hit.plane] ? { kind: 'std', name: hit.plane } : { kind: 'plane', id: hit.plane } };
    default: return null;
  }
}

/**
 * What was chosen before a tool says how its feature starts: { params: the sketch it works on, the kind of a plane, an axis, a point or a coil, rest: the hits its fields are still given }.
 * params: those of the new feature; input: the result it works on.
 */
export function startWith(type, params, hits, input) {
  const found = {}, sketchOf = h => { const id = h.sketch ?? h.ref?.sketch; return input.sketches.find(s => s.fid === id); };
  const n = is => hits.filter(is).length, curve = h => h.kind === 'edge' || h.kind === 'curve', round = h => h.kind === 'face' && !h.flat, flat = n(h => h.kind === 'plane' || (h.kind === 'face' && h.flat)), dots = n(h => h.kind === 'vertex' || h.kind === 'point');
  const straight = n(h => h.shape === 'line' || h.t === 'line' || h.t === 'axis'), bent = n(h => h.shape === 'circle' || h.t === 'circle' || h.t === 'arc'), axes = n(h => h.t === 'axis'), curves = n(curve), rounds = n(round);
  const kind = {
    plane: () => (dots > 1 ? 'points' : dots ? 'parallel' : (straight && flat) || axes ? 'angle' : curves ? 'normal' : rounds ? 'tangent' : flat > 1 ? 'mid' : null),
    axis: () => (dots > 1 ? 'points' : curves || rounds ? 'line' : flat > 1 ? 'planes' : dots || flat ? 'normal' : null),
    point: () => (dots > 1 ? 'between' : dots ? 'point' : (straight && flat) || axes ? 'cross' : bent || rounds ? 'centre' : curves ? 'curve' : n(h => h.kind === 'face') ? 'centre' : null),
    helix: () => (rounds ? 'face' : bent ? 'circle' : straight ? 'axis' : null),
    curve: () => (dots ? 'points' : curves && n(h => h.kind === 'face') ? 'projected' : curves ? 'path' : null),
  }[type]?.();
  if (kind) found.kind = kind;
  // two parts chosen for a cut: the first one is cut by the others
  if (type === 'boolean' && params.op !== 'union') {
    const parts = [...new Set(hits.map(h => h.part || h.ref?.part).filter(Boolean))];
    if (parts.length > 1) return { params: { targets: parts.slice(0, 1), tools: parts.slice(1) }, rest: [] };
  }
  if (type === 'split' && n(h => h.kind === 'part') && rounds) found.by = 'face';

  // the sketch: a region says it, else a curve or a point of it (an open one is the path of a sweep)
  const own = h => { const s = sketchOf(h); return !!s && (type !== 'sweep' || s.loops.length > 0); }, middle = h => type === 'revolve' && sketchOf(h)?.entities.find(e => e.id === h.entity)?.cons;
  const takes = 'sketch' in params || kind === 'projected', region = hits.find(h => h.kind === 'region'), faces = ['extrude', 'revolve', 'sweep'].includes(type) && n(h => h.kind === 'face' && h.flat);
  const by = !takes || params.sketch ? null : region || (faces ? null : hits.find(h => ['curve', 'point', 'sketch'].includes(h.kind) && own(h)));
  if (!by) return { params: found, rest: hits };
  const sketch = sketchOf(by).fid;
  // what named the sketch has done its work; the holes go to the points that were chosen, a construction line is what a revolve turns about
  return { params: { ...found, sketch }, rest: type === 'hole' || by === region ? hits : hits.filter(h => sketchOf(h)?.fid !== sketch || h.kind === 'region' || middle(h)) };
}

/** Do the parameters of a feature name this feature: as their sketch, in a list, or in a reference ({ sketch }, { kind: 'axis' | 'point' | 'curve' | 'plane', id })? */
export function namesFeature(params, id) {
  const look = v => v === id || (Array.isArray(v) ? v.some(look) : !!v && typeof v === 'object' && (v.sketch === id || v.id === id || Object.values(v).some(look)));
  return Object.entries(params || {}).some(([key, v]) => (typeof v === 'string' ? ['sketch', 'path'].includes(key) && v === id : look(v)));
}

/** Where a named reference is now, as the view marks it (view-marks.js); null: it is not there. */
export function viewRef(ref, input) {
  if (!ref || typeof ref !== 'object' || ref.origin) return null;
  if (ref.kind === 'std') return { plane: ref.name };
  if (ref.kind === 'plane') return { plane: ref.id };
  if (ref.kind === 'axis' || ref.kind === 'curve') return spaceHit(ref.id, input) ? { sketch: ref.id, curve: ref.kind } : null;
  if (ref.kind === 'point') return spaceHit(ref.id, input) ? { sketch: ref.id, point: 'point.p' } : null;
  if (ref.sketch) return ref.k ? { sketch: ref.sketch, point: `${ref.entity}.${ref.k}` } : ref.entity ? { sketch: ref.sketch, curve: ref.entity } : null;
  const part = input.parts.find(p => p.id === ref.part);
  if (!part) return null;
  if (ref.vertex) return { part: part.id, vertex: ref.at };
  const { mesh } = part, name = n => faceKey(input, n);
  if (ref.faces) {
    const e = mesh.edges, index = meshIndex(mesh).edges, chains = new Set();
    for (let i = 0; i < (e?.count || 0); i++) {
      if (chains.has(index.chain[i])) continue;
      const a = name(e.faces[i * 2]), b = name(e.faces[i * 2 + 1]);
      if ((a === ref.faces[0] && b === ref.faces[1]) || (a === ref.faces[1] && b === ref.faces[0])) chains.add(index.chain[i]);
    }
    if (!chains.size) return null;
    const far = chain => Math.min(...index.chains.get(chain).map(i => toSegment(ref.at, e.pos, i * 6)));
    const best = ref.at && chains.size > 1 ? [...chains].sort((a, b) => far(a) - far(b))[0] : [...chains][0];
    return { part: part.id, segments: index.chains.get(best) };
  }
  if (ref.face) {
    const faces = [...meshIndex(mesh).faces.keys()].filter(n => name(n) === ref.face);
    return faces.length ? { part: part.id, face: faces[0], ...(ref.at ? { near: ref.at } : {}) } : null;
  }
  return { part: part.id };
}

/** Where references are in the meshes of a result, for the handles of a dialog: each of the functions gives null when the thing is gone or has no such place. */
export function placesIn(input) {
  const meshOf = ref => input.parts.find(p => p.id === ref.part)?.mesh;
  const places = {
    /** The plane of a flat face: { o, n }. */
    frame(ref) {
      const at = viewRef(ref, input), n = at?.face !== undefined && meshIndex(meshOf(ref)).flat(at.face);
      return n ? { o: ref.at, n } : null;
    },
    plane(ref) {
      if (ref?.kind === 'std') return STANDARD_PLANES[ref.name];
      if (ref?.kind === 'plane') return input.planes.find(p => p.fid === ref.id)?.frame || null;
      const f = ref?.face && places.frame(ref);
      return f ? planeOf(ref.at, f.n) : ref?.frame || null;
    },
    /** The way out of a face, round ones too, where it was picked. */
    normal(ref) {
      const at = viewRef(ref, input), index = at?.face !== undefined && meshIndex(meshOf(ref));
      if (!index) return null;
      // how far the place is from a triangle: off its plane and past its sides
      const far = t => { const q = index.triangle(t), n = index.normal(t); return q.reduce((s, a, i) => s + Math.max(0, -v3.dot(v3.cross(n, v3.norm(v3.sub(q[(i + 1) % 3], a))), v3.sub(ref.at, a))), Math.abs(v3.dot(n, v3.sub(ref.at, q[0])))); };
      const best = (index.faces.get(at.face) || []).reduce((b, t) => { const d = far(t); return !b || d < b.d ? { t, d } : b; }, null);
      return best ? index.normal(best.t) : null;
    },
    /** An axis: { o, d }. */
    axis(ref) {
      if (typeof ref === 'string') return { o: [0, 0, 0], d: { x: [1, 0, 0], y: [0, 1, 0] }[ref] || [0, 0, 1] };
      if (ref?.kind === 'axis') { const a = input.axes?.find(x => x.fid === ref.id); return a ? { o: a.o, d: a.d } : null; }
      if (ref?.sketch) {
        const s = input.sketches.find(x => x.fid === ref.sketch), e = s?.entities.find(x => x.id === ref.entity && (x.t === 'line' || x.r)), a = e?.t === 'line' && toWorld(s.frame, ...e.a);
        if (e?.r) return { o: toWorld(s.frame, ...e.c), d: s.frame.n };
        return e ? { o: a, d: v3.norm(v3.sub(toWorld(s.frame, ...e.b), a)) } : null;
      }
      const at = ref && viewRef(ref, input);
      if (at?.segments) { const s = shapeOf(meshOf(ref), at.segments); return s.d ? { o: s.o, d: s.d } : null; }
      if (at?.face === undefined) return null;
      const flat = meshIndex(meshOf(ref)).flat(at.face);
      return flat ? { o: ref.at, d: flat } : axisOfRound(meshOf(ref), at.face);
    },
    /** A point: a corner, the middle of a round edge, a point of a sketch or of a Point feature. */
    point(ref) {
      if (ref?.origin) return [0, 0, 0];
      if (ref?.kind === 'point') return input.points?.find(x => x.fid === ref.id)?.o || null;
      if (ref?.sketch) {
        const s = input.sketches.find(x => x.fid === ref.sketch), e = s?.entities.find(x => x.id === ref.entity), q = e && (ref.k ? pointAt(e, ref.k) : e.p || e.c);
        return q ? toWorld(s.frame, ...q) : null;
      }
      return ref?.vertex && viewRef(ref, input) ? ref.at : null;
    },
    /** A circle for a coil: { o, d, x, r }: a circle or an arc of a sketch, a round edge or a round face. */
    circle(ref) {
      if (ref?.sketch) {
        const s = input.sketches.find(x => x.fid === ref.sketch), e = s?.entities.find(x => x.id === ref.entity && x.r);
        return e ? { o: toWorld(s.frame, ...e.c), d: s.frame.n, r: e.r } : null;
      }
      const at = ref && viewRef(ref, input), mesh = at && meshOf(ref);
      if (at?.segments) { const s = shapeOf(mesh, at.segments), i = at.segments[0] * 6; return s.kind === 'circle' ? { o: s.o, d: s.d, r: v3.dist(s.o, [mesh.edges.pos[i], mesh.edges.pos[i + 1], mesh.edges.pos[i + 2]]) } : null; }
      const axis = at?.face !== undefined && axisOfRound(mesh, at.face);
      return axis ? { ...axis, d: upwards(axis.d), r: v3.len(v3.cross(v3.sub(ref.at, axis.o), axis.d)) } : null;
    },
    /** A place on an edge and the direction a rounding grows to: into the material, or out of a corner that is filled. */
    edge(ref) {
      const at = viewRef(ref, input), mesh = meshOf(ref);
      if (!at?.segments || !ref.at) return null;
      const e = mesh.edges, index = meshIndex(mesh), i = at.segments.reduce((best, x) => (toSegment(ref.at, e.pos, x * 6) < toSegment(ref.at, e.pos, best * 6) ? x : best));
      const a = [e.pos[i * 6], e.pos[i * 6 + 1], e.pos[i * 6 + 2]], b = [e.pos[i * 6 + 3], e.pos[i * 6 + 4], e.pos[i * 6 + 5]], along = v3.norm(v3.sub(b, a)), mid = v3.scale(v3.add(a, b), 0.5);
      // the triangle of each of the two faces that has this piece of the edge as its side
      const sides = [e.faces[i * 2], e.faces[i * 2 + 1]].map(f => {
        const near = t => { const d = index.triangle(t).map(p => Math.min(v3.dist(p, a), v3.dist(p, b))).sort((x, y) => x - y); return d[0] + d[1]; };
        const list = index.faces.get(f) || [], t = list.reduce((best, x) => (best === null || near(x) < near(best) ? x : best), null);
        if (t === null) return null;
        const c = index.triangle(t).reduce((s, p) => v3.add(s, v3.scale(p, 1 / 3)), [0, 0, 0]), to = v3.sub(c, mid);
        return { n: index.normal(t), into: v3.norm(v3.sub(to, v3.scale(along, v3.dot(to, along)))) };
      });
      if (sides.includes(null)) return null;
      const inwards = v3.norm(v3.add(sides[0].into, sides[1].into));
      return v3.len(inwards) > 0.5 ? { o: mid, inwards } : null;
    },
  };
  return places;
}

function toSegment(p, pos, i) {
  const a = [pos[i], pos[i + 1], pos[i + 2]], u = [pos[i + 3] - a[0], pos[i + 4] - a[1], pos[i + 5] - a[2]], uu = v3.dot(u, u) || 1, s = Math.max(0, Math.min(1, v3.dot(v3.sub(p, a), u) / uu));
  return v3.dist(p, v3.add(a, v3.scale(u, s)));
}

/** The region of a sketch at a point of the world in its plane: its number in sketch.loops, or -1. */
export function regionAt(sketch, point) {
  const q = toLocal(sketch.frame, point), at = [q[0], q[1]];
  return sketch.loops.findIndex(l => pointInPolygon(at, l.points) && !(l.holes || []).some(h => pointInPolygon(at, h.points)));
}
