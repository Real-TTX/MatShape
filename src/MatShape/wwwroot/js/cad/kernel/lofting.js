/* MatShape – lofts with a say in how they run: starting or ending upright on a profile, closed to a ring, along a centre line. The kernel's own loft (bodies.js) knows none of this, so
   the walls are made here: the outlines are matched corner by corner, every stretch between two corners becomes cubic curves with the same knots in every profile, and cubic splines
   through their poles from profile to profile give one B-spline surface per stretch. flattened() makes planes of the walls that are flat. */

import { v3 } from '../geom.js';
import { A, V, world } from './bodies.js';
import { sameFaces } from './threads.js';

const TURN = 2 * Math.PI, turnOf = a => ((a % TURN) + TURN) % TURN;

/** A part of a closed way: 0 … 1. */
const part = s => Math.max(0, s - Math.floor(s + 1e-12));

/**
 * The kernel makes B-spline surfaces of flat walls too (the sides of a pyramid), and those are no plane to sketch on, to tilt or to measure from: they become planes with straight
 * edges. The body as it was when nothing is flat, or when the new one is not the same.
 */
export function flattened(B, body) {
  const { k } = B, t = B.topo(body), size = v3.dist(...Object.values(B.box(body)).slice(0, 2)), near = 1e-7 * Math.max(1, size);
  const flat = t.faces.map(f => {
    if (k.surfaceType(f) !== 'bspline') return false;
    const b = k.uvBounds(f), at = (u, v) => A(k.pointOnSurface(f, b.uMin + (b.uMax - b.uMin) * u, b.vMin + (b.vMax - b.vMin) * v)), o = at(0.5, 0.5);
    const n = v3.cross(v3.sub(at(0, 0), at(1, 1)), v3.sub(at(0, 1), at(1, 0))), l = v3.len(n);
    return l > 1e-12 && [0, 0.25, 0.5, 0.75, 1].every(u => [0, 0.25, 0.5, 0.75, 1].every(v => Math.abs(v3.dot(v3.sub(at(u, v), o), n)) / l < near));
  });
  if (!flat.includes(true)) return body;
  // new edges, also of those that are lines: an old one remembers the surface it was on, and a face made of it would get that one again
  const straight = t.edges.map((e, i) => {
    if (!t.sides[i].some(f => flat[f])) return e;
    const { first, last } = k.curveParameters(e), at = s => A(k.curvePointAtParam(e, first + (last - first) * s)), a = at(0), d = v3.sub(at(1), a), l = v3.len(d);
    return l > near && [0.2, 0.4, 0.6, 0.8].every(s => v3.len(v3.cross(v3.sub(at(s), a), d)) / l < near) ? k.makeLineEdge(V(a), V(at(1))) : e;
  });
  const own = e => { const i = t.edges.findIndex(x => k.isSame(x, e)); return i < 0 ? e : straight[i]; };
  const faces = t.faces.map((f, i) => {
    const wires = k.getSubShapes(f, 'wire').map(w => k.getSubShapes(w, 'edge')), made = wires.map(l => l.map(own));
    if (!flat[i] && (k.surfaceType(f) !== 'plane' || wires.length > 1 || made[0].every((e, j) => e === wires[0][j]))) return f;
    if (wires.length > 1) throw new Error('hole');
    return k.makeFace(k.makeWire(made[0]));
  });
  const shape = k.sewAndSolidify(faces, 1e-5), volume = k.getVolume(body.shape);
  if (!k.isSolid(shape) || k.subShapeCount(shape, 'face') !== faces.length || !k.isValid(shape) || Math.abs(Math.abs(k.getVolume(shape)) - volume) > 1e-6 * volume) return body;
  const order = sameFaces(k, faces, k.getSubShapes(shape, 'face'));
  return order ? B.body(k.getVolume(shape) < 0 ? k.reverseShape(shape) : shape, order.map(j => [...body.names[j]])) : body;
}

// ---- outlines by the length of their way -------------------------------------------------------------------------------------------------------------------

/** A curve of an outline (curves.js) by its length: { length, spans (cubic pieces it needs), at(0 … 1) -> { p, t } } in the plane of the sketch. */
function measured(c) {
  if (c.t === 'line') {
    const d = [c.b[0] - c.a[0], c.b[1] - c.a[1]], length = Math.hypot(...d), t = d.map(x => x / length);
    return { length, spans: 1, at: s => ({ p: [c.a[0] + d[0] * s, c.a[1] + d[1] * s], t }) };
  }
  if (c.t === 'arc' || c.t === 'circle') {
    const angle = p => Math.atan2(p[1] - c.c[1], p[0] - c.c[0]);
    let from = 0, sweep = TURN;
    if (c.t === 'arc') { from = angle(c.a); sweep = turnOf(angle(c.b) - from); if (turnOf(angle(c.m) - from) > sweep) sweep -= TURN; }
    // a cubic of the right handles is a circle to a few billionths
    return { length: c.r * Math.abs(sweep), spans: Math.ceil(Math.abs(sweep) / 0.35), handle: d => 4 / 3 * Math.tan(d / c.r / 4) * c.r, at: s => { const a = from + sweep * s, w = Math.sign(sweep); return { p: [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)], t: [-Math.sin(a) * w, Math.cos(a) * w] }; } };
  }
  // ellipses and splines: a table of their length
  let point, spans;
  if (c.t === 'spline') {
    spans = c.spans.length * 6;
    point = s => { const x = Math.min(c.spans.length - 1e-12, s * c.spans.length), q = c.spans[Math.floor(x)].p, t = x - Math.floor(x), r = 1 - t; return [0, 1].map(i => r * r * r * q[0][i] + 3 * r * r * t * q[1][i] + 3 * r * t * t * q[2][i] + t * t * t * q[3][i]); };
  } else {
    const t0 = c.t === 'ellipse' ? 0 : c.t0, sweep = c.t === 'ellipse' ? TURN : c.sweep ?? c.t1 - c.t0, k = Math.cos(c.rot), n = Math.sin(c.rot);
    spans = Math.ceil(Math.abs(sweep) / 0.2);
    point = s => { const a = t0 + sweep * s, x = c.rx * Math.cos(a), y = c.ry * Math.sin(a); return [c.c[0] + x * k - y * n, c.c[1] + x * n + y * k]; };
  }
  const N = 1200, sums = [0];
  for (let i = 1, p = point(0); i <= N; i++) { const q = point(i / N); sums.push(sums[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1])); p = q; }
  const length = sums[N];
  return { length, spans, at: s => {
    const want = Math.max(0, Math.min(1, s)) * length;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sums[m] <= want) lo = m; else hi = m; }
    const u = (lo + (want - sums[lo]) / (sums[hi] - sums[lo] || 1)) / N, a = point(Math.max(0, u - 1e-5)), b = point(Math.min(1, u + 1e-5)), l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { p: point(u), t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
  } };
}

/** A closed outline in the world by the part of its way: { at(s) -> { p, t }, corners: [{ s, name (of the curve after it) }], length, centre, normal }. */
class Outline {
  constructor(curves, frame) {
    this.W = world(frame);
    this.frame = frame;
    this.list = curves.map(c => ({ ...measured(c), name: c.name, smooth: ['circle', 'ellipse'].includes(c.t) }));
    this.length = this.list.reduce((s, c) => s + c.length, 0);
    let sum = 0;
    this.list.forEach(c => { c.from = sum / this.length; sum += c.length; });
    this.start = 0; this.way = 1;
    const pts = Array.from({ length: 96 }, (_, i) => this.raw(i / 96).p);
    this.centre = v3.scale(pts.reduce(v3.add), 1 / 96);
    this.normal = v3.norm(pts.reduce((n, p, i) => v3.add(n, v3.cross(v3.sub(p, this.centre), v3.sub(pts[(i + 1) % 96], this.centre))), [0, 0, 0]));
  }
  /** The place at a part of the way; at a corner of the curve that comes after it (side -1: before it). */
  raw(s, side = 1) {
    const x = part(s + side * 1e-9), i = Math.max(0, this.list.findLastIndex(c => c.from <= x)), c = this.list[i], q = c.at(Math.max(0, Math.min(1, (x - side * 1e-9 - c.from) * this.length / c.length)));
    return { p: this.W.at(q.p), t: this.W.dir(q.t), c };
  }
  /** Where the curves of the outline meet, as parts of its way from its start; one round curve has no corner. */
  get corners() {
    if (this.list.length === 1) return [];
    return this.list.map(c => part((c.from - this.start) * this.way)).sort((a, b) => a - b);
  }
  /** A place of the outline as its own axes see it (a centre of 0, a length of 1). */
  seen(s) { const d = v3.scale(v3.sub(this.raw(s).p, this.centre), 1 / this.length); return [v3.dot(d, this.axes.t), v3.dot(d, this.axes.u), v3.dot(d, this.axes.w)]; }
  at(s, side = 1) { const q = this.raw(this.start + this.way * s, this.way * side); return { p: q.p, t: this.way > 0 ? q.t : v3.scale(q.t, -1), c: q.c }; }
}



/** The rotation that takes the direction a to b the short way. */
function turned(a, b) {
  const n = v3.cross(a, b), c = v3.dot(a, b);
  if (c < -1 + 1e-9) return null;
  return q => v3.add(v3.add(v3.scale(q, c), v3.cross(n, q)), v3.scale(n, v3.dot(n, q) / (1 + c)));
}

/** Gives every outline its axes: t the way the loft runs through it, u and w carried on from the one before without a twist. All go the same way round about t. */
function carry(outlines, closed, frames) {
  const n = outlines.length, to = (i, j) => { const d = v3.sub(outlines[j].centre, outlines[i].centre); return v3.len(d) > 1e-9 ? v3.norm(d) : null; };
  outlines.forEach((x, i) => {
    if (frames) x.axes = { t: frames[i].t, u: frames[i].u, w: frames[i].w };
    else {
      const before = i || closed ? to((i + n - 1) % n, i) : null, after = i < n - 1 || closed ? to(i, (i + 1) % n) : null, d = v3.add(before || [0, 0, 0], after || [0, 0, 0]), along = v3.dot(x.normal, d);
      // two profiles side by side in one plane: an arch, up out of the first one and down into the next
      const t = Math.abs(along) > 1e-6 ? v3.scale(x.normal, Math.sign(along)) : v3.scale(x.frame.n, i % 2 ? -1 : 1);
      if (!i) { const u = v3.norm(v3.cross(Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], t)); x.axes = { t, u, w: v3.cross(t, u) }; } else {
        const a = outlines[i - 1].axes, first = before && turned(a.t, before), then = before && turned(before, t), move = first && then ? q => then(first(q)) : turned(a.t, t) || (q => q), u = move(a.u);
        x.axes = { t, u, w: v3.cross(t, u) };
      }
    }
    x.way = v3.dot(x.normal, x.axes.t) < 0 ? -1 : 1;
  });
}

/** Starts an outline where it fits another one best; corners: it has as many as the other one and begins at one of them, too. */
function align(a, b, corners) {
  const n = 48, A = Array.from({ length: n }, (_, i) => a.seen(a.start + a.way * i / n)), off = start => A.reduce((s, p, i) => s + v3.dist(p, b.seen(start + b.way * i / n)) ** 2, 0);
  let best = b.start, least = Infinity;
  const look = (s, better = 0) => { const d = off(s); if (d < least - 1e-9 - better) { least = d; best = s; return true; } return false; };
  // corners on corners or on the middles of sides first: where that is as good as anything else the body is even
  const fixed = o => (o.list.length > 1 ? o.list.flatMap(c => [c.from, c.from + c.length / o.length / 2]) : []);
  if (corners) b.list.forEach(c => look(c.from)); else for (const x of fixed(b)) for (const y of fixed(a)) look(x - b.way * a.way * (y - a.start));
  if (!corners) {
    let found = false;
    for (let i = 0; i < 360; i++) found = look(i / 360, found || least === Infinity ? 0 : 1e-3) || found;
    if (found) for (let step = 1 / 720; step > 1e-9; step /= 2) if (!look(best + step)) look(best - step);
  }
  b.start = part(best);
}

/**
 * Starts all outlines where they fit and cuts them into stretches: for every outline the parts of its way where they begin, the last number is where the last one ends. Outlines with as
 * many corners as each other go corner to corner (a circle between them follows its neighbour), otherwise there is a line at every corner of every one of them.
 */
function stretches(outlines) {
  const count = outlines.map(o => (o.list.length > 1 ? o.list.length : 0)), most = Math.max(...count), cuts = [];
  if (most && count.every(n => !n || n === most)) {
    const cornered = outlines.filter((_, i) => count[i]);
    cornered.forEach((o, i) => { if (i) align(cornered[i - 1], o, true); });
    outlines.forEach((o, i) => { if (count[i]) cuts[i] = [...o.corners, 1]; });
    outlines.forEach((o, i) => {
      if (count[i]) return;
      const near = cornered.reduce((b, c) => (Math.abs(outlines.indexOf(c) - i) < Math.abs(outlines.indexOf(b) - i) ? c : b));
      align(near, o, false);
      cuts[i] = cuts[outlines.indexOf(near)];
    });
    return cuts;
  }
  outlines.forEach((o, i) => { if (i) align(outlines[i - 1], o, false); });
  // corners that are nearly at the same part of the way are one line
  const marks = [];
  for (const { s, i } of outlines.flatMap((o, i) => o.corners.map(s => ({ s: s > 0.99 ? s - 1 : s, i }))).sort((a, b) => a.s - b.s)) {
    const last = marks[marks.length - 1];
    if (last && s - last.s < 0.01 && !last.own.has(i)) last.own.set(i, s); else marks.push({ s, own: new Map([[i, s]]) });
  }
  if (!marks.length) marks.push({ s: 0, own: new Map() }, { s: 0.5, own: new Map() });
  return outlines.map((_, i) => { const own = marks.map(m => m.own.get(i) ?? m.s); return [...own, own[0] + 1]; });
}

/** The poles of a stretch of an outline as n cubic pieces, evenly by its length. */
function polesOf(o, from, to, n) {
  const out = [], size = (to - from) * o.length / n, { c } = o.at((from + to) / 2), d = c.handle ? c.handle(size) : size / 3;
  for (let i = 0; i <= n; i++) {
    const { p, t } = o.at(from + (to - from) * i / n, i === n ? -1 : 1);
    if (i > 0) out.push(v3.sub(p, v3.scale(t, d)));
    if (i === 0 || i === n) out.push(p);
    if (i < n) out.push(v3.add(p, v3.scale(t, d)));
  }
  return out;
}

// ---- splines from profile to profile ----------------------------------------------------------------------------------------------------------------------------

/** The slopes of cubic splines through rows of points at v (rising); start, end: slopes that are given (a list, or null: the end runs out freely); closed: the last row is the first. */
function slopes(v, rows, start, end, closed) {
  const n = closed ? rows.length - 1 : rows.length, h = i => v[i + 1] - v[i], M = Array.from({ length: n }, () => new Array(n).fill(0)), R = Array.from({ length: n }, () => []);
  const step = i => rows[i + 1].map((q, c) => v3.scale(v3.sub(q, rows[i][c]), 1 / h(i)));
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      const given = i ? end : start;
      if (given) { M[i][i] = 1; R[i] = given; } else { M[i][i] = 2; M[i][i ? i - 1 : 1] = 1; R[i] = step(i ? n - 2 : 0).map(s => v3.scale(s, 3)); }
      continue;
    }
    const before = i ? i - 1 : n - 1, h0 = h(before), h1 = h(i), a = step(before), b = step(i);
    M[i][(i + n - 1) % n] += h1; M[i][i] += 2 * (h0 + h1); M[i][(i + 1) % n] += h0;
    R[i] = a.map((s, c) => v3.add(v3.scale(s, 3 * h1), v3.scale(b[c], 3 * h0)));
  }
  // Gauss: a few dozen rows at most
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]]; [R[i], R[p]] = [R[p], R[i]];
    for (let r = 0; r < n; r++) {
      const f = r === i ? 0 : M[r][i] / M[i][i];
      if (!f) continue;
      for (let c = i; c < n; c++) M[r][c] -= f * M[i][c];
      R[r] = R[r].map((q, c) => v3.sub(q, v3.scale(R[i][c], f)));
    }
  }
  const out = R.map((r, i) => r.map(q => v3.scale(q, 1 / M[i][i])));
  return closed ? [...out, out[0]] : out;
}

/** The rows of points between rows, at other places. */
function between(v, rows, m, at) {
  return at.map(x => {
    const i = Math.max(0, Math.min(v.length - 2, v.findLastIndex(y => y <= x + 1e-12))), h = v[i + 1] - v[i], t = (x - v[i]) / h, a = (1 + 2 * t) * (1 - t) ** 2, b = t * (1 - t) ** 2 * h, c = t * t * (3 - 2 * t), d = t * t * (t - 1) * h;
    return rows[i].map((q, k) => [0, 1, 2].map(j => a * q[j] + b * m[i][k][j] + c * rows[i + 1][k][j] + d * m[i + 1][k][j]));
  });
}

// ---- the body ---------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * A solid through outlines. profiles: [{ curves (in their order), frame }]; o: { closed, start, end: how strongly it starts and ends upright on the profile (null: it runs as it likes),
 * path: a kernel/paths.js Path as the centre line or null, side(name of the curve in the first profile, number), startName, endName }.
 */
export function loftThrough(B, profiles, o) {
  const { k } = B, outlines = profiles.map(p => new Outline(p.curves, p.frame));
  const near = c => { let best = 0, d = Infinity; for (let i = 0; i <= 400; i++) { const s = o.path.length * i / 400, x = v3.dist(o.path.at(s).p, c); if (x < d) { d = x; best = s; } } return best; };
  const places = o.path && outlines.map(x => near(x.centre));
  if (places?.some((s, i) => i && s <= places[i - 1] + 1e-6)) throw { key: 'Feature.LoftPath' };
  carry(outlines, !!o.closed, places && o.path.frames(places));
  const cuts = stretches(outlines), columns = cuts[0].length - 1, spans = [];
  for (let c = 0; c < columns; c++) spans.push(Math.max(...outlines.map((x, i) => { const need = x.at((cuts[i][c] + cuts[i][c + 1]) / 2).c, part = (cuts[i][c + 1] - cuts[i][c]) * x.length / need.length; return Math.max(1, Math.ceil(need.spans * part - 1e-9)); })));
  // one row of poles per profile, all stretches one after the other
  let rows = outlines.map((x, i) => spans.flatMap((n, c) => polesOf(x, cuts[i][c], cuts[i][c + 1], n)));
  const names = Array.from({ length: columns }, (_, c) => outlines[0].at((cuts[0][c] + cuts[0][c + 1]) / 2).c.name);
  if (o.closed) rows.push(rows[0]);
  let v = [0], m;
  if (o.path) {
    // the profiles as the frames of the centre line see them; between them many rows go along it
    const at = places;
    const all = at.slice(0, -1).flatMap((s, i) => { const n = Math.max(4, Math.min(24, Math.ceil((at[i + 1] - s) / o.path.length * 24))); return Array.from({ length: n }, (_, j) => s + (at[i + 1] - s) * j / n); }).concat(at[at.length - 1]);
    const frames = o.path.frames(all), frameAt = s => frames[all.findIndex(x => Math.abs(x - s) < 1e-12)];
    const local = rows.map((r, i) => { const f = frameAt(at[i]); return r.map(q => { const d = v3.sub(q, f.p); return [v3.dot(d, f.t), v3.dot(d, f.u), v3.dot(d, f.w)]; }); });
    const flat = size => (size === null ? null : local[0].map(() => [0, 0, 0]));
    rows = between(at, local, slopes(at, local, flat(o.start), flat(o.end), false), all).map((r, i) => { const f = frames[i]; return r.map(q => v3.add(f.p, v3.add(v3.scale(f.t, q[0]), v3.add(v3.scale(f.u, q[1]), v3.scale(f.w, q[2]))))); });
    v = all.map(s => s - all[0]);
    m = slopes(v, rows, rows[0].map(() => frames[0].t), rows[0].map(() => frames[frames.length - 1].t), false);
  } else {
    for (let i = 1; i < rows.length; i++) v.push(v[i - 1] + Math.max(1e-6, rows[i].reduce((s, q, c) => s + v3.dist(q, rows[i - 1][c]), 0) / rows[i].length));
    // the further a line has to go, the longer it runs upright: the outside of an arch stays outside
    const last = outlines.length - 1, upright = (i, j, size) => rows[i].map((q, c) => v3.scale(outlines[i].axes.t, size * v3.dist(q, rows[j][c]) / Math.abs(v[i] - v[j])));
    m = slopes(v, rows, o.start === null || o.closed ? null : upright(0, 1, o.start), o.end === null || o.closed ? null : upright(last, last - 1, o.end), !!o.closed);
  }

  // the walls: a ring is made of two halves, so that no face closes on itself
  const pieces = o.closed ? [[0, Math.floor((rows.length - 1) / 2) || 1], [Math.floor((rows.length - 1) / 2) || 1, rows.length - 1]] : [[0, rows.length - 1]], faces = [], tags = [];
  for (const [r0, r1] of pieces) {
    let from = 0;
    spans.forEach((n, c) => {
      const width = 2 * n + 2, poles = Array.from({ length: width }, (_, i) => {
        const line = [];
        for (let r = r0; r <= r1; r++) {
          const q = rows[r][from + i], s = m[r][from + i];
          if (r > r0) line.push(V(v3.sub(q, v3.scale(s, (v[r] - v[r - 1]) / 3))));
          if (r === r0 || r === r1) line.push(V(q));
          if (r < r1) line.push(V(v3.add(q, v3.scale(s, (v[r + 1] - v[r]) / 3))));
        }
        return line;
      });
      const ends = (count, first) => Array.from({ length: count + 1 }, (_, i) => (i === 0 || i === count ? 4 : first));
      faces.push(k.nurbsSurface({ degreeU: 3, degreeV: 3, poles, knotsU: Array.from({ length: n + 1 }, (_, i) => i / n), knotsV: v.slice(r0, r1 + 1).map(x => x - v[r0]), multiplicitiesU: ends(n, 2), multiplicitiesV: ends(r1 - r0, 2) }));
      tags.push(o.side(names[c], c + (r0 ? columns : 0)));
      from += width;
    });
  }
  if (!o.closed) {
    // the flat ends, with exactly the edges of the walls
    for (const [row, tag] of [[rows[0], o.startName], [rows[rows.length - 1], o.endName]]) {
      let from = 0;
      const edges = spans.map(n => { const p = row.slice(from, from += 2 * n + 2); return k.makeBSplineEdge(p.flat(), new Array(p.length).fill(1), Array.from({ length: n + 1 }, (_, i) => i / n), Array.from({ length: n + 1 }, (_, i) => (i === 0 || i === n ? 4 : 2)), 3, false); });
      faces.push(k.makeFace(k.makeWire(edges)));
      tags.push([tag]);
    }
  }
  const shape = k.sewAndSolidify(faces, 1e-5);
  if (!k.isSolid(shape) || k.subShapeCount(shape, 'face') !== faces.length || !k.isValid(shape)) throw { key: 'Feature.LoftFailed' };
  const made = k.getSubShapes(shape, 'face'), at = f => { const b = k.uvBounds(f), p = k.pointOnSurface(f, (b.uMin + b.uMax) / 2, (b.vMin + b.vMax) / 2); return [p.x, p.y, p.z]; }, was = faces.map(at);
  const body = B.body(shape, made.map(f => { const p = at(f); return tags[was.reduce((b, q, i) => (v3.dist(q, p) < v3.dist(was[b], p) ? i : b), 0)]; }));
  return k.getVolume(shape) < 0 ? B.body(k.reverseShape(shape), body.names) : body;
}
