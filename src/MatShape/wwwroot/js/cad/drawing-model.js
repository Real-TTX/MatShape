/* MatShape – what the notes of a drawing hold on to. A dimension does not store a place but what is there: a corner by the names of the faces that meet in it, an edge by its two faces,
   the outline or the axis of a round face, the middle of a circle – with the place where it was, for when several have the same names. So a dimension is measured again whenever the part
   changes, and when what it belongs to is gone, it knows. No DOM.
     { on: 'corner', part, faces: [name …], at }          { on: 'edge', part, faces: [a, b], at, w?: 'c' centre | 'm' middle | 'e' the end next to at | 'q' + dir: a point of a circle }
     { on: 'outline', part, face, side: ±1, at }           { on: 'axis', part, face, at }
   part: the id of the part; inst: the instance in an assembly; at: millimetres in the coordinates of the part. */

import { cross, dot, norm, sub } from './topo.js';
import { dist2, isFull, nearestOn, pointAt } from './drawing-geom.js';

const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s);
const far = (a, b) => Math.hypot(...sub(a, b));
const short = v => (Array.isArray(v) ? v.map(short) : Math.round(v * 1e5) / 1e5 + 0);
const apply = (m, p) => (m ? [0, 1, 2].map(i => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]) : p);
/** Back through a matrix that only turns and moves. */
const undo = (m, p) => { if (!m) return p; const q = sub(p, [m[12], m[13], m[14]]); return [0, 1, 2].map(i => m[i * 4] * q[0] + m[i * 4 + 1] * q[1] + m[i * 4 + 2] * q[2]); };

/** The faces, edges and corners of what is drawn (Scene.geometry), findable by names. owners: per part in the drawing { part, inst?, matrix?, name(number) -> name of a face of a mesh }. */
export class Geometry {
  constructor(data, owners) {
    this.owners = owners;
    this.faces = data.faces;
    this.edges = data.edges;
    this.corners = data.corners;
    for (const f of this.faces) f.names ||= [owners[f.n]?.name(f.num) ?? `?${f.num}`];
  }

  owns(ref, n) { const o = this.owners[n]; return !!o && o.part === ref.part && (ref.inst === undefined || o.inst === ref.inst); }
  id(n) { const { part, inst } = this.owners[n]; return inst === undefined ? { part } : { part, inst }; }

  /** The corner, edge or face a reference means: { kind, i, …the thing } or null when it is gone. */
  find(ref) {
    const has = (i, name) => this.faces[i].names.includes(name), place = n => apply(this.owners[n].matrix, ref.at);
    const best = (list, distance) => { let hit = null, d = Infinity; for (const x of list) { const q = distance(x); if (q < d) { d = q; hit = x; } } return hit && { ...hit, d }; };
    const mine = list => list.map((x, i) => ({ ...x, i })).filter(x => this.owns(ref, x.n));
    if (ref.on === 'corner') {
      const all = mine(this.corners), named = all.filter(c => ref.faces.every(name => c.f.some(i => has(i, name)))), from = c => far(c.p, place(c.n));
      const hit = best(named, from) || best(all.filter(c => from(c) < 1e-3), from);
      return hit && { kind: 'corner', ...hit };
    }
    if (ref.on === 'edge') {
      const [a, b] = ref.faces, all = mine(this.edges), named = all.filter(e => (has(e.s[0], a) && has(e.s[1], b)) || (has(e.s[0], b) && has(e.s[1], a)));
      const from = e => { const p = place(e.n); return ref.w === 'e' ? Math.min(far(e.p, p), far(e.q, p)) : far(e.m, p); };
      const hit = best(named.some(e => e.k === ref.k) ? named.filter(e => e.k === ref.k) : named.filter(e => !ref.k || !ROUND[e.k] === !ROUND[ref.k]), from) || best(all.filter(e => e.k === ref.k && from(e) < 1e-3), from);
      return hit && { kind: 'edge', ...hit };
    }
    const hit = best(mine(this.faces).filter(f => f.names.includes(ref.face) && f.a), f => { const p = sub(place(f.n), f.o); return Math.hypot(...sub(p, f.a.map(x => x * dot(p, f.a)))); });
    return hit && { kind: 'face', ...hit };
  }

  /** The same reference with the place where its thing is now: among several with the same names it stays the same one. */
  renew(ref) {
    const x = this.find(ref);
    if (!x) return ref;
    const m = this.owners[x.n].matrix, was = apply(m, ref.at), P = x.kind === 'corner' ? x.p : x.kind === 'face' ? x.o : ref.w === 'e' ? (far(x.p, was) <= far(x.q, was) ? x.p : x.q) : x.m;
    return { ...ref, at: short(undo(m, P)) };
  }

  corner(i) { const c = this.corners[i]; return { on: 'corner', ...this.id(c.n), faces: [...new Set(c.f.map(f => this.faces[f].names[0]))], at: short(undo(this.owners[c.n].matrix, c.p)) }; }
  edge(i, more = {}, at = null) { const e = this.edges[i]; return { on: 'edge', ...this.id(e.n), faces: e.s.map(f => this.faces[f].names[0]), k: e.k, at: short(undo(this.owners[e.n].matrix, at || e.m)), ...more }; }
  face(i, on, more = {}) { const f = this.faces[i]; return { on, ...this.id(f.n), face: f.names[0], at: short(undo(this.owners[f.n].matrix, f.o)), ...more }; }
}
const ROUND = { circle: true, ellipse: true };

/** A view with what can be picked in it. */
export class ViewModel {
  /** v: { key, curves, box, areas }, view: { d, r, u }, geometry: a Geometry */
  constructor(v, view, geometry) {
    Object.assign(this, v, { view, geometry });
    this.flat = !v.iso;
    this.size = v.box ? Math.max(v.box.maxX - v.box.minX, v.box.maxY - v.box.minY, 1e-6) : 1;
    this.to = p => [dot(p, view.r), dot(p, view.u)];
  }

  /** Is a circle seen along its axis here? */
  round(e) { return e.k === 'circle' && Math.abs(dot(e.a, this.view.d)) > 0.99999; }

  /** Points to snap to: { p, ref, type: corner | end | centre | middle | rim, z }. */
  get points() {
    if (this.found) return this.found;
    const out = [], g = this.geometry, drawn = new Set(this.curves.filter(c => c.e !== undefined).map(c => c.e)), ends = new Set(), key = p => p.map(v => Math.round(v * 1e4)).join(), d = this.view.d;
    const put = (P, type, ref) => out.push({ p: this.to(P), type, ref, z: dot(P, d) });
    // the rim of a hole can lie on another line of the view: it is there as long as the wall of the hole is
    const walls = new Set(this.curves.filter(c => c.f !== undefined).map(c => c.f));
    if (walls.size) g.edges.forEach((e, i) => { if (e.s.some(k => walls.has(k))) drawn.add(i); });
    for (const i of drawn) { const e = g.edges[i]; if (!e.closed) { ends.add(key(e.p)); ends.add(key(e.q)); } }
    const corners = new Set();
    g.corners.forEach((c, i) => { if (ends.has(key(c.p))) { corners.add(key(c.p)); put(c.p, 'corner', () => g.corner(i)); } });
    for (const i of drawn) {
      const e = g.edges[i];
      if (!e.closed) for (const P of [e.p, e.q]) if (!corners.has(key(P))) put(P, 'end', () => g.edge(i, { w: 'e' }, P));
      if (e.k === 'line' && far(e.p, e.q) > 1e-6 && dist2(this.to(e.p), this.to(e.q)) > 1e-6) put(e.m, 'middle', () => g.edge(i, { w: 'm' }));
      if (e.k !== 'circle') continue;
      put(e.c, 'centre', () => g.edge(i, { w: 'c' }));
      if (!e.closed) continue;
      // the four outermost points of a circle seen from the front, the two of one seen from its edge
      const side = Math.abs(dot(e.a, d)) < 1e-5 ? this.to(norm(cross(e.a, d))) : null;
      for (const dir of this.round(e) ? [[1, 0], [0, 1], [-1, 0], [0, -1]] : side ? [side, side.map(x => -x)] : []) put(this.rim(e, dir), 'rim', () => g.edge(i, { w: 'q', dir: short(dir) }));
    }
    // of several behind each other the nearest one
    const places = new Map(), rank = { corner: 0, centre: 1, end: 2, middle: 3, rim: 4 };
    for (const x of out) { const k = key(x.p), o = places.get(k); if (!o || rank[x.type] < rank[o.type] || (rank[x.type] === rank[o.type] && x.z < o.z - 1e-6)) places.set(k, x); }
    return this.found = [...places.values()];
  }

  rim(e, dir) { return add(add(e.c, this.view.r, dir[0] * e.r), this.view.u, dir[1] * e.r); }

  /** The nearest point to snap to within tol, corners before the others. */
  snap(p, tol) {
    let best = null, bd = tol;
    for (const x of this.points) { const d = dist2(x.p, p) + (x.type === 'corner' || x.type === 'centre' ? 0 : tol * 0.25); if (d < bd) { bd = d; best = x; } }
    return best;
  }

  /** The nearest curve within tol, what is visible first: { c (the curve), d, ref (edge or outline) }. */
  curve(p, tol, want = () => true) {
    let best = null, bd = tol;
    for (const c of this.curves) {
      if ((c.e === undefined && c.f === undefined) || !want(c)) continue;
      const d = nearestOn(c, p).d + (c.s === 'h' ? tol * 0.3 : 0);
      if (d < bd) { bd = d; best = c; }
    }
    if (!best) return null;
    const g = this.geometry;
    if (best.e !== undefined) return { c: best, d: bd, edge: g.edges[best.e], ref: () => g.edge(best.e) };
    const f = g.faces[best.f];
    return { c: best, d: bd, face: f, ref: () => (f.a && best.t === 'line' ? g.face(best.f, 'outline', { side: this.sideOf(f, best) }) : null) };
  }

  sideOf(f, c) { const o = this.to(f.o), m = this.to(norm(cross(f.a, this.view.d))), p = pointAt(c, 0.5); return (p[0] - o[0]) * m[0] + (p[1] - o[1]) * m[1] < 0 ? -1 : 1; }

  /** Where a reference to a point is: { p, P } or null. */
  point(ref) {
    if (!ref) return null;
    const x = this.geometry.find(ref);
    if (!x) return null;
    let P = null;
    if (x.kind === 'corner') P = x.p;
    else if (x.kind === 'edge') {
      if (ref.w === 'c') P = x.c || null;
      else if (ref.w === 'q') { P = x.c && x.k === 'circle' ? this.rim(x, ref.dir) : null; if (P && Math.abs(dot(sub(P, x.c), x.a)) > 1e-3 * x.r) P = null; }
      else if (ref.w === 'e') { const at = apply(this.geometry.owners[x.n].matrix, ref.at); P = far(x.p, at) <= far(x.q, at) ? x.p : x.q; } else P = x.m;
    } else P = x.o;
    return P && { p: this.to(P), P, x };
  }

  /** Where a reference to a straight line is: { a, b, A, B } or null. */
  line(ref) {
    const x = ref && this.geometry.find(ref);
    if (!x) return null;
    if (x.kind === 'edge') return x.k === 'line' ? { a: this.to(x.p), b: this.to(x.q), A: x.p, B: x.q, x } : null;
    if (x.kind !== 'face' || !x.a || (ref.on === 'outline' && x.k !== 'cylinder')) return null;
    const lo = x.lo ?? 0, hi = x.hi ?? 1, m = norm(cross(x.a, this.view.d)), off = ref.on === 'outline' ? m.map(v => v * ref.side * x.r) : [0, 0, 0];
    if (Math.abs(dot(x.a, this.view.d)) > 0.9999) return null;
    const A = add(add(x.o, x.a, lo), off), B = add(add(x.o, x.a, hi), off);
    return { a: this.to(A), b: this.to(B), A, B, x };
  }

  /** Where a reference to a circle is: { c, r, C, x } or null. */
  circle(ref) {
    const x = ref && this.geometry.find(ref);
    return x?.kind === 'edge' && x.k === 'circle' ? { c: this.to(x.c), r: x.r, C: x.c, x, whole: this.round(x) } : null;
  }

  /** The two ends of a straight edge as references that survive when something is cut out between them: its corners where it has some. */
  endsOf(i) {
    const g = this.geometry, e = g.edges[i], at = P => { const c = g.corners.findIndex(x => x.n === e.n && far(x.p, P) < 1e-4); return c < 0 ? g.edge(i, { w: 'e' }, P) : g.corner(c); };
    return [at(e.p), at(e.q)];
  }

  // ---- drawings of before: notes with nothing but places ------------------------------------------------------------------------------------------------------

  /** What lies where an old note has its point. The places of then were off by up to three steps of a grid of 1400 over the view. */
  pointNear(p) { return this.snap(p, Math.max(2e-3, this.size * 0.0025))?.ref() || null; }
  circleNear(c, r) {
    let best = null, bd = Math.max(2e-3, this.size * 0.0025);
    this.curves.forEach(k => { const e = k.e === undefined ? null : this.geometry.edges[k.e]; if (!e || !this.round(e)) return; const d = dist2(this.to(e.c), c) + Math.abs(e.r - r); if (d < bd) { bd = d; best = k.e; } });
    return best === null ? null : this.geometry.edge(best);
  }

  // ---- what a drawing shows by itself ---------------------------------------------------------------------------------------------------------------------------

  /** The circles seen from the front with the arcs of slot ends: [{ c, r, i }], each place once with its largest circle. */
  get circles() {
    const out = [];
    this.curves.forEach(k => {
      if (k.t !== 'arc' || k.e === undefined || k.s === 't') return;
      const e = this.geometry.edges[k.e];
      if (!this.round(e) || !(isFull(k) || e.closed || this.turnOf(e) > 0.45)) return;
      const c = this.to(e.c), o = out.find(x => dist2(x.c, c) < 1e-4 * this.size);
      if (!o) out.push({ c, r: e.r, i: k.e }); else if (e.r > o.r) Object.assign(o, { r: e.r, i: k.e });
    });
    return out;
  }
  /** How much of the whole turn an arc of a circle is. */
  turnOf(e) { return Math.max(...e.s.map(i => { const f = this.geometry.faces[i]; return f.turn && f.a ? bits(f.turn) / 24 : 0; })); }

  /** The axes of round faces seen from the side, from their start to their end: [{ a, b, i }]; faces on one axis share it. */
  get axes() {
    const out = [], shown = new Set(), whole = this.cut ? 10 : 21;       // half of a hole is left in a section
    for (const c of this.curves) { if (c.f !== undefined) shown.add(c.f); if (c.e !== undefined) for (const f of this.geometry.edges[c.e].s) shown.add(f); }
    this.geometry.faces.forEach((f, i) => {
      if (!shown.has(i) || !f.a || f.lo === undefined || !(bits(f.turn || 0) > whole) || Math.abs(dot(f.a, this.view.d)) > 0.01) return;
      const a = this.to(add(f.o, f.a, f.lo)), b = this.to(add(f.o, f.a, f.hi)), l = dist2(a, b);
      if (l < 1e-6) return;
      const u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], o = out.find(x => Math.abs(x.u[0] * u[1] - x.u[1] * u[0]) < 1e-4 && Math.abs((a[0] - x.a[0]) * x.u[1] - (a[1] - x.a[1]) * x.u[0]) < 1e-4 * this.size && x.near(a, b));
      if (!o) { const x = { a, b, u, i }; x.near = (p, q) => { const s = t => (t[0] - x.a[0]) * x.u[0] + (t[1] - x.a[1]) * x.u[1], w = dist2(x.a, x.b), lo = Math.min(s(p), s(q)), hi = Math.max(s(p), s(q)), gap = this.size * 1e-3; return lo < w + gap && hi > -gap; }; out.push(x); return; }
      const s = t => (t[0] - o.a[0]) * o.u[0] + (t[1] - o.a[1]) * o.u[1], w = dist2(o.a, o.b), lo = Math.min(0, s(a), s(b)), hi = Math.max(w, s(a), s(b)), from = o.a;
      o.a = [from[0] + o.u[0] * lo, from[1] + o.u[1] * lo];
      o.b = [from[0] + o.u[0] * hi, from[1] + o.u[1] * hi];
    });
    return out;
  }
}
const bits = v => { let n = 0; for (let x = v >>> 0; x; x &= x - 1) n++; return n; };

// ---- holes -------------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * The hole a round edge belongs to, read from its faces: { r, depth (null: through), tip (angle), bore: { r, depth }, sink: { r, angle }, c (its place), a (into the material), wall (the face), like }
 * or null (a shaft). like: the same for holes of the same shape and direction.
 */
export function holeAt(geometry, i) {
  const e = geometry.edges[i], { faces, edges } = geometry;
  if (e?.k !== 'circle') return null;
  const same = (f, o, a) => f.a && f.out === false && Math.abs(dot(f.a, a)) > 0.99999 && Math.hypot(...cross(sub(f.o, o), a)) < 1e-4 + 1e-5 * f.r;
  const start = e.s.find(k => same(faces[k], e.c, e.a));
  if (start === undefined) return null;
  // the round faces that hang together on this axis, with the flat rings between them
  const mine = new Set([start]), at = new Map();
  edges.forEach((x, k) => { if (x.n === e.n && x.k === 'circle' && Math.hypot(...cross(sub(x.c, e.c), e.a)) < 1e-4) for (const f of x.s) { if (!at.has(f)) at.set(f, []); at.get(f).push(k); } });
  for (const f of mine) for (const k of at.get(f) || []) for (const g of edges[k].s) {
    const x = faces[g];
    if (same(x, e.c, e.a) || (x.k === 'plane' && x.n === e.n && (at.get(g) || []).length > 1 && Math.abs(dot(x.normal, e.a)) > 0.99999 && f !== g && faces[f].k !== 'plane')) mine.add(g);
  }
  const z = p => dot(sub(p, e.c), e.a), walls = [...mine].filter(k => faces[k].k === 'cylinder').map(k => { const f = faces[k], s = [z(add(f.o, f.a, f.lo)), z(add(f.o, f.a, f.hi))]; return { k, r: f.r, lo: Math.min(...s), hi: Math.max(...s) }; });
  const cones = [...mine].filter(k => faces[k].k === 'cone').map(k => { const f = faces[k], s = [z(add(f.o, f.a, f.lo)), z(add(f.o, f.a, f.hi))], rims = (at.get(k) || []).map(j => ({ r: edges[j].r, z: z(edges[j].c) })); return { k, half: f.half, lo: Math.min(...s), hi: Math.max(...s), rims }; });
  if (!walls.length) return null;
  const core = walls.reduce((a, b) => (b.r < a.r - 1e-6 ? b : a)), ends = (at.get(core.k) || []).map(k => ({ z: z(edges[k].c), other: edges[k].s.find(f => f !== core.k) }));
  // open where the wall ends in a face that looks away from it (or in a countersink); closed at a drill tip or a flat bottom
  const kindOf = end => { const f = faces[end.other], out = end.z > (core.lo + core.hi) / 2 ? 1 : -1; if (!f) return 'open'; if (f.k === 'plane') return dot(f.normal, e.a) * out > 0 ? 'open' : (at.get(end.other) || []).length > 1 ? 'step' : 'closed'; if (f.k === 'cone' && f.out === false) { const c = cones.find(x => x.k === end.other); return c?.rims.length > 1 ? 'sink' : 'closed'; } return 'open'; };
  const top = ends.find(x => Math.abs(x.z - core.hi) < 1e-4), low = ends.find(x => Math.abs(x.z - core.lo) < 1e-4), hi = top ? kindOf(top) : 'open', lo = low ? kindOf(low) : 'open';
  const closed = hi === 'closed' ? 1 : lo === 'closed' ? -1 : 0, steps = [...walls.filter(w => w !== core && w.r > core.r + 1e-6)], entry = closed ? -closed : steps.length ? Math.sign((steps[0].lo + steps[0].hi) - (core.lo + core.hi)) || 1 : lo === 'sink' ? -1 : 1;
  const mouth = Math.max(...[...walls, ...cones.filter(c => c.rims.length > 1)].flatMap(w => [w.lo * entry, w.hi * entry])), bottom = Math.min(core.lo * entry, core.hi * entry);
  const out = { r: core.r, depth: closed ? mouth - bottom : null, wall: core.k, a: e.a.map(v => -v * entry), c: e.c, n: e.n };
  const tip = closed && faces[ends.find(x => Math.abs(x.z - (closed > 0 ? core.hi : core.lo)) < 1e-4)?.other];
  if (tip?.k === 'cone') out.tip = 2 * tip.half;
  const bore = steps.sort((a, b) => b.r - a.r)[0];
  if (bore) out.bore = { r: bore.r, depth: mouth - Math.min(bore.lo * entry, bore.hi * entry) };
  const sink = cones.find(c => c.rims.length > 1);
  if (sink) out.sink = { r: Math.max(...sink.rims.map(x => x.r)), angle: 2 * sink.half };
  const q = v => Math.round(v * 1e3);
  out.like = [e.n, q(out.r), out.depth === null ? 'x' : q(out.depth), out.bore ? `${q(out.bore.r)}/${q(out.bore.depth)}` : '', out.sink ? `${q(out.sink.r)}/${q(out.sink.angle)}` : '', out.a.map(v => Math.round(v * 1e3) + 0).join()].join('|');
  return out;
}

/** All holes of the parts, each once. */
export function holesOf(geometry) {
  const out = [], walls = new Set();
  geometry.edges.forEach((e, i) => { if (e.k !== 'circle' || !e.closed) return; const h = holeAt(geometry, i); if (h && !walls.has(h.wall)) { walls.add(h.wall); out.push(h); } });
  return out;
}
