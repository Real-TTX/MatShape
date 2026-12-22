/* MatShape – the closed regions of a sketch, found like OnShape does: every curve that is not construction geometry is cut where it meets another one, loose ends are left out, and
   every smallest enclosed area is a region – a line across a rectangle makes two, a line ending at a corner does not spoil it, crossing lines enclose what they enclose. The
   crossings are those of the real curves (curves.js), not of the polylines that stand for them. No kernel, no DOM (tested in Node). */

import { arcPoints, area2, entityPolyline, pointInPolygon } from './geom.js';
import { bezier, curvesOf, dist, ellipseAt, endsOf, nearest, wrap } from './curves.js';

const TAU = Math.PI * 2, STEP = 5 * Math.PI / 180;
/** Points closer than this (mm) are one point. */
const SAME = 1e-4;

/**
 * [{ key, sig, ids, points, sides, holes, inner }]: points counter-clockwise; sides[i] = the ids of the entities the step from point i to the next lies on; holes = the outlines of
 * what lies loose inside, clockwise: [{ points, sides }]; inner: it lies loose in another region, as the hole of a plate does (left out while no regions are chosen).
 * key: the sorted ids of the border (#2, #3 … from left to right where several regions have the same); sig: the same ids with the side of each curve the region is on
 * ("a<+b>"), which stays the same when curves are moved past each other. findRegions() finds a choice again by either.
 */
export function sketchLoops(entities) {
  const curves = [];
  for (const e of entities || []) {
    if (e.cons || e.t === 'point' || (e.t === 'circle' && !(e.r > 0))) continue;
    const all = curvesOf(e);
    for (const c of all) {
      if (c.t === 'line' && dist(c.a, c.b) < 1e-9) continue;
      if (c.t === 'spline' && !c.spans.length) continue;
      const ends = endsOf(c), closed = !ends.length || (c.t === 'spline' && dist(...ends) < SAME) || (c.t === 'arc' && c.sweep >= TAU - 1e-9);
      curves.push({ c, id: e.id, whole: all.length === 1 ? e : null, ends: closed ? [] : ends, closed, box: boxOf(c), cuts: [] });
    }
  }
  if (!curves.length) return [];
  cut(curves);

  // the graph: the ends of the curves first, so that they win over crossings close to them
  const points = new Points();
  for (const x of curves) x.ends.forEach(p => points.at(p));
  const edges = new Map(), out = [];
  for (const x of curves) for (const p of piecesOf(x, points)) {
    // two curves may lie on each other: one edge with the ids of both
    const m = p.pts[Math.floor(p.pts.length / 2)], mid = p.pts.length > 2 ? m : [(p.pts[0][0] + p.pts[1][0]) / 2, (p.pts[0][1] + p.pts[1][1]) / 2];
    const slot = p.u < p.v ? `${p.u}:${p.v}` : `${p.v}:${p.u}`, twin = (edges.get(slot) || []).find(o => dist(o.mid, mid) < 1e-3 || nearLine(mid, o.pts) < 1e-3);
    if (twin) { if (!twin.ids.includes(x.id)) twin.ids.push(x.id); continue; }
    const e = { u: p.u, v: p.v, pts: p.pts, ids: [x.id], mid, id: x.id };
    if (!edges.has(slot)) edges.set(slot, []);
    edges.get(slot).push(e);
    (out[e.u] ||= []).push(e); (out[e.v] ||= []).push(e);
  }

  // loose ends do not enclose anything: trim them until every point has two or more edges
  const degree = out.map(l => (l ? l.length : 0)), gone = new Set(), queue = degree.map((d, i) => (d === 1 ? i : -1)).filter(i => i >= 0);
  while (queue.length) {
    const v = queue.pop();
    for (const e of out[v]) {
      if (gone.has(e)) continue;
      gone.add(e);
      const w = e.u === v ? e.v : e.u;
      degree[v]--;
      if (--degree[w] === 1) queue.push(w);
    }
  }

  // half-edges around every point, sorted by the direction they leave in; a region is walked keeping it on the left: at each point the next one clockwise from the way back
  const around = out.map(() => []), all = [...edges.values()].flat().filter(e => !gone.has(e));
  for (const e of all) {
    const a = { e, from: e.u, to: e.v, on: true }, b = { e, from: e.v, to: e.u, on: false };
    a.twin = b; b.twin = a;
    around[e.u].push(a); around[e.v].push(b);
  }
  around.forEach(list => {
    if (!list?.length) return;
    // curves that touch leave in the same direction: look a little way along them, the same way for all
    const reach = Math.min(...list.map(h => lengthOf(h.e.pts))) * 0.2;
    for (const h of list) { const p = h.e.pts, o = h.on ? p[0] : p[p.length - 1], q = along(h.on ? p : [...p].reverse(), reach); h.angle = Math.atan2(q[1] - o[1], q[0] - o[0]); }
    list.sort((x, y) => x.angle - y.angle);
  });
  const seen = new Set(), regions = [], outlines = [], group = groupsOf(all, out.length);
  for (const list of around) for (const start of list || []) {
    if (seen.has(start)) continue;
    const walk = [];
    for (let h = start; !seen.has(h);) {
      seen.add(h);
      walk.push(h);
      const at = around[h.to], back = at.indexOf(h.twin);
      h = at[(back - 1 + at.length) % at.length];
    }
    const points = [], sides = [];
    for (const h of walk) { const p = h.on ? h.e.pts : [...h.e.pts].reverse(); for (let i = 0; i < p.length - 1; i++) { points.push(p[i]); sides.push(h.e.ids); } }
    const a = area2(points);
    if (Math.abs(a) <= 1e-9 || points.length < 2) continue;
    if (a < 0) { outlines.push({ points, sides, group: group(walk[0].from), area: -a }); continue; }     // the outside of a group of regions runs clockwise
    regions.push({ points, sides, walk, group: group(walk[0].from), area: a, ids: [...new Set(walk.flatMap(h => h.e.ids))] });
  }

  // a group that lies loose in a region of another one is a hole of it (of the smallest region around)
  const bySize = [...regions].sort((x, y) => x.area - y.area), inside = new Map();
  for (const r of regions) r.holes = [];
  for (const o of outlines) {
    const p = o.points[0], owner = bySize.find(r => r.group !== o.group && r.area > o.area * (1 - 1e-6) && inBox(p, r) && (pointInPolygon(p, r.points) || nearLine(p, [...r.points, r.points[0]]) < SAME) && pointInPolygon(middleOf(o), r.points));
    if (owner) { owner.holes.push({ points: o.points, sides: o.sides }); inside.set(o.group, owner); }
  }
  const depth = g => { const r = inside.get(g); return r ? depth(r.group) + 1 : 0; };

  // keys
  const nth = (name, by) => {
    const same = new Map();
    for (const r of regions) { if (!same.has(r[name])) same.set(r[name], []); same.get(r[name]).push(r); }
    for (const list of same.values()) if (list.length > 1) list.sort((x, y) => by(x) - by(y)).forEach((r, i) => { if (i) r[name] += '#' + (i + 1); });
  };
  const cx = r => r.points.reduce((s, p) => s + p[0], 0) / r.points.length;
  for (const r of regions) {
    r.key = [...r.ids].sort().join('+');
    // the side of a curve: on the left of it (">") or on the right ("<"), or on both ("|")
    const side = new Map();
    for (const h of r.walk) { const s = h.on ? '>' : '<'; side.set(h.e.id, side.has(h.e.id) && side.get(h.e.id) !== s ? '|' : s); }
    r.sig = [...side].map(([id, s]) => id + s).sort().join('+');
  }
  nth('key', cx);
  nth('sig', cx);
  return regions.map(r => ({ key: r.key, sig: r.sig, ids: r.ids, points: r.points, sides: r.sides, holes: r.holes, inner: depth(r.group) % 2 === 1 }));
}

/**
 * The regions of a choice: [string | { key, at }] with keys of sketchLoops() (sig, or key of older models); at: a point that was inside the region when it was chosen – when the
 * border has changed (a line was drawn across it), the region there now. Returns { loops, missing } (missing: how many are gone).
 */
export function findRegions(loops, chosen) {
  const found = new Set();
  let missing = 0;
  for (const c of chosen) {
    const name = typeof c === 'string' ? c : c?.key, at = typeof c === 'object' ? c?.at : null;
    const hit = loops.find(l => l.sig === name) || (/[<>|]/.test(name) ? null : loops.find(l => l.key === name)) || (at && loops.filter(l => pointInPolygon(at, l.points) && !l.holes.some(h => pointInPolygon(at, h.points)))[0]);
    if (hit) found.add(hit); else missing++;
  }
  return { loops: loops.filter(l => found.has(l)), missing };
}

/** A point well inside a region (to find it again, to put a label there). */
export function insideOf(loop) {
  const rings = [loop.points, ...(loop.holes || []).map(h => h.points)], ys = loop.points.map(p => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  let best = null, width = -1;
  for (const f of [0.5, 0.31, 0.69, 0.17, 0.83, 0.05, 0.95]) {
    const y = lo + (hi - lo) * f, xs = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y)) xs.push((r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]);
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > width) { width = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
    if (width > 0 && f === 0.5 && width > (hi - lo) * 0.25) break;
  }
  return best;
}

// ---- cutting the curves -------------------------------------------------------------------------------------------------------------------------------------

/** Finds where the curves meet; each gets the points on it in cuts. */
function cut(curves) {
  const order = [...curves].sort((a, b) => a.box[0] - b.box[0]);
  for (let i = 0; i < order.length; i++) {
    const A = order[i];
    for (let j = i + 1; j < order.length && order[j].box[0] <= A.box[2] + SAME; j++) {
      const B = order[j];
      if (B.box[1] > A.box[3] + SAME || B.box[3] < A.box[1] - SAME) continue;
      // an end that lies on the other curve
      for (const p of A.ends) if (!B.ends.some(q => dist(p, q) < SAME) && on(B.c, p)) B.cuts.push(p);
      for (const p of B.ends) if (!A.ends.some(q => dist(p, q) < SAME) && on(A.c, p)) A.cuts.push(p);
      // crossings; where two curves only touch, both run on: they enclose nothing together
      for (const p of crossings(A.c, B.c)) {
        const end = [...A.ends, ...B.ends].find(q => dist(p, q) < SAME);
        if (end) { if (!A.ends.includes(end) && !A.ends.some(q => dist(q, end) < SAME)) A.cuts.push(end); if (!B.ends.includes(end) && !B.ends.some(q => dist(q, end) < SAME)) B.cuts.push(end); continue; }
        A.cuts.push(p); B.cuts.push(p);
      }
    }
  }
}

/** Does a point lie on a curve (between its ends)? */
function on(c, p) {
  const n = nearest(c, p);
  if (dist(n.q, p) >= SAME) return false;
  if (c.t === 'line') { const l = dist(c.a, c.b); return n.u * l > -SAME && (n.u - 1) * l < SAME; }
  if (c.t === 'arc') return within(c, n.u);
  return true;
}
const within = (c, a) => { const d = wrap(a - c.a0), tol = SAME / c.r; return d <= c.sweep + tol || d >= TAU - tol; };

/** The points where two curves cross (not where they only touch). */
function crossings(A, B) {
  const round = c => c.t === 'circle' || c.t === 'arc';
  let list;
  if (A.t === 'line' && B.t === 'line') {
    const r = [A.b[0] - A.a[0], A.b[1] - A.a[1]], s = [B.b[0] - B.a[0], B.b[1] - B.a[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9 * Math.hypot(...r) * Math.hypot(...s)) return [];
    const t = ((B.a[0] - A.a[0]) * s[1] - (B.a[1] - A.a[1]) * s[0]) / den;
    list = [[A.a[0] + r[0] * t, A.a[1] + r[1] * t]];
  } else if (A.t === 'line' && round(B)) list = lineCircle(A, B);
  else if (B.t === 'line' && round(A)) list = lineCircle(B, A);
  else if (round(A) && round(B)) {
    const d = dist(A.c, B.c);
    if (d < 1e-9 || d > A.r + B.r - 1e-6 || d < Math.abs(A.r - B.r) + 1e-6) return [];
    const x = (d * d + A.r * A.r - B.r * B.r) / (2 * d), h = Math.sqrt(Math.max(0, A.r * A.r - x * x)), u = [(B.c[0] - A.c[0]) / d, (B.c[1] - A.c[1]) / d];
    list = [1, -1].map(k => [A.c[0] + u[0] * x - u[1] * h * k, A.c[1] + u[1] * x + u[0] * h * k]);
  } else return freeCrossings(A, B);
  return list.filter(p => on(A, p) && on(B, p));
}

function lineCircle(l, c) {
  const d = [l.b[0] - l.a[0], l.b[1] - l.a[1]], len = Math.hypot(...d), u = [d[0] / len, d[1] / len], w = [c.c[0] - l.a[0], c.c[1] - l.a[1]];
  const s = w[0] * u[0] + w[1] * u[1], h = Math.abs(w[0] * u[1] - w[1] * u[0]);
  if (h > c.r - 1e-6) return [];
  const k = Math.sqrt(c.r * c.r - h * h);
  return [s - k, s + k].map(t => [l.a[0] + u[0] * t, l.a[1] + u[1] * t]);
}

/** Ellipses and splines: the crossings of fine polylines, brought onto both curves. */
function freeCrossings(A, B) {
  const a = samples(A), b = samples(B), out = [];
  const boxes = pts => pts.slice(1).map((q, i) => [Math.min(pts[i][0], q[0]), Math.min(pts[i][1], q[1]), Math.max(pts[i][0], q[0]), Math.max(pts[i][1], q[1])]);
  const ba = boxes(a), bb = boxes(b);
  ba.forEach((x, i) => bb.forEach((y, j) => {
    // a little wider than the pieces, the curves bulge over them
    const slack = 0.05 * (x[2] - x[0] + x[3] - x[1] + y[2] - y[0] + y[3] - y[1]);
    if (x[0] > y[2] + slack || y[0] > x[2] + slack || x[1] > y[3] + slack || y[1] > x[3] + slack) return;
    let p = [(Math.max(x[0], y[0]) + Math.min(x[2], y[2])) / 2, (Math.max(x[1], y[1]) + Math.min(x[3], y[3])) / 2], sine = 0;
    for (let it = 0; it < 30; it++) {
      const m = nearest(A, p), n = nearest(B, p), na = [-m.tan[1], m.tan[0]], nb = [-n.tan[1], n.tan[0]];
      const da = (m.q[0] - p[0]) * na[0] + (m.q[1] - p[1]) * na[1], db = (n.q[0] - p[0]) * nb[0] + (n.q[1] - p[1]) * nb[1];
      sine = na[0] * nb[1] - na[1] * nb[0];
      if (Math.abs(sine) < 1e-7) return;
      const step = [(da * nb[1] - db * na[1]) / sine, (na[0] * db - nb[0] * da) / sine];
      p = [p[0] + step[0], p[1] + step[1]];
      if (Math.hypot(...step) < 1e-12) break;
    }
    if (Math.abs(sine) < 1e-4 || dist(nearest(A, p).q, p) > 1e-6 || dist(nearest(B, p).q, p) > 1e-6 || !on(A, p) || !on(B, p)) return;
    if (!out.some(q => dist(p, q) < SAME)) out.push(p);
  }));
  return out;
}

const samples = c => {
  if (c.t === 'line') return [c.a, c.b];
  if (c.t === 'spline') return c.spans.flatMap((s, i) => Array.from({ length: i ? 16 : 17 }, (_, k) => bezier(s.p, (k + (i ? 1 : 0)) / 16)));
  const at = c.t === 'ellipse' ? t => ellipseAt(c, t) : t => [c.c[0] + c.r * Math.cos(t), c.c[1] + c.r * Math.sin(t)], from = c.t === 'arc' ? c.a0 : 0, sweep = c.t === 'arc' ? c.sweep : TAU, n = Math.max(2, Math.ceil(sweep / STEP));
  return Array.from({ length: n + 1 }, (_, i) => at(from + sweep * i / n));
};

const boxOf = c => {
  const pts = samples(c), slack = c.t === 'line' ? 0 : 0.01 * (c.r || Math.max(c.rx || 0, c.ry || 0) || dist(pts[0], pts[pts.length >> 1]));
  return [Math.min(...pts.map(p => p[0])) - slack, Math.min(...pts.map(p => p[1])) - slack, Math.max(...pts.map(p => p[0])) + slack, Math.max(...pts.map(p => p[1])) + slack];
};

/** The pieces of a curve between its cuts as polylines whose ends are the points of the graph: [{ u, v, pts }]. */
function piecesOf(x, points) {
  const { c } = x, out = [];
  const put = (u, v, pts) => {
    pts[0] = points.list[u]; pts[pts.length - 1] = points.list[v];
    if (u !== v || lengthOf(pts) > SAME * 4) out.push({ u, v, pts });
  };
  if (c.t === 'line') {
    const stops = [{ u: 0, i: points.at(c.a) }, ...x.cuts.map(p => ({ u: nearest(c, p).u, i: points.at(p) })), { u: 1, i: points.at(c.b) }].sort((p, q) => p.u - q.u);
    for (let i = 1; i < stops.length; i++) if (stops[i].i !== stops[i - 1].i) put(stops[i - 1].i, stops[i].i, [null, null]);
    return out;
  }
  const total = c.t === 'spline' ? c.spans.length : c.t === 'arc' ? c.sweep : TAU, base = c.t === 'arc' ? c.a0 : 0;
  const at = c.t === 'spline' ? u => { const k = Math.min(total - 1, Math.max(0, Math.floor(u))); return bezier(c.spans[k].p, u - k); } : c.t === 'ellipse' ? u => ellipseAt(c, u) : u => [c.c[0] + c.r * Math.cos(base + u), c.c[1] + c.r * Math.sin(base + u)];
  const param = p => { const { u } = nearest(c, p); return c.t === 'spline' ? u : c.t === 'arc' ? (d => (d > total + 1e-3 ? 0 : d))(wrap(u - base)) : wrap(u); };
  const points2 = (a, b) => {
    // the same points as without a cut where they lie in between
    const step = c.t === 'spline' ? 1 / 16 : total / Math.max(2, Math.ceil(total / STEP - 1e-9)), pts = [null];
    for (let k = Math.floor(a / step) + 1; k * step < b - step * 1e-3; k++) if (k * step > a + step * 1e-3) pts.push(at(c.t === 'spline' ? (k * step) % (total + (b > total ? 0 : 1e-12)) : k * step));
    if (pts.length < 2) pts.push(at(c.t === 'spline' ? ((a + b) / 2) % (total + (b > total ? 0 : 1e-12)) : (a + b) / 2));
    pts.push(null);
    return pts;
  };
  const cuts = x.cuts.map(p => ({ u: param(p), i: points.at(p) }));
  if (x.closed) {
    if (!cuts.length) { const first = x.whole ? entityPolyline(x.whole) : samples(c), i = points.at(first[0]); put(i, i, first.slice()); return out; }
    const stops = cuts.sort((p, q) => p.u - q.u).filter((s, i, l) => !i || s.i !== l[i - 1].i);
    if (stops.length > 1 && stops[0].i === stops[stops.length - 1].i) stops.pop();
    stops.forEach((s, k) => { const n = stops[(k + 1) % stops.length], b = k + 1 < stops.length ? n.u : n.u + total; put(s.i, n.i, points2(s.u, b)); });
    return out;
  }
  const stops = [{ u: 0, i: points.at(x.ends[0]) }, ...cuts, { u: total, i: points.at(x.ends[1]) }].sort((p, q) => p.u - q.u);
  if (stops.length === 2 && x.whole) { put(stops[0].i, stops[1].i, c.t === 'arc' ? arcPoints(c.c[0], c.c[1], c.r, c.a0, c.a0 + c.sweep) : entityPolyline(x.whole).slice()); return out; }
  for (let i = 1; i < stops.length; i++) if (stops[i].i !== stops[i - 1].i) put(stops[i - 1].i, stops[i].i, points2(stops[i - 1].u, stops[i].u));
  return out;
}

// ---- helpers ---------------------------------------------------------------------------------------------------------------------------------------------

/** The points of the graph: one closer than SAME to an earlier one is that one (whatever cell of the grid it falls into). */
class Points {
  constructor() { this.list = []; this.cells = new Map(); }
  at(p) {
    const x = Math.floor(p[0] / SAME), y = Math.floor(p[1] / SAME);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of this.cells.get(`${x + i},${y + j}`) || []) if (dist(this.list[k], p) < SAME) return k;
    const cell = `${x},${y}`;
    if (!this.cells.has(cell)) this.cells.set(cell, []);
    this.cells.get(cell).push(this.list.length);
    return this.list.push(p) - 1;
  }
}

const lengthOf = pts => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };
const along = (pts, reach) => {
  for (let i = 1, left = reach; i < pts.length; i++) { const l = dist(pts[i - 1], pts[i]); if (left <= l || i === pts.length - 1) { const f = l ? Math.min(1, left / l) : 0; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]; } left -= l; }
  return pts[pts.length - 1];
};
const nearLine = (p, pts) => { let best = Infinity; for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], d = [b[0] - a[0], b[1] - a[1]], l = d[0] * d[0] + d[1] * d[1], t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l)) : 0; best = Math.min(best, Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1])); } return best; };
const inBox = (p, r) => { r.box ||= [Math.min(...r.points.map(q => q[0])), Math.min(...r.points.map(q => q[1])), Math.max(...r.points.map(q => q[0])), Math.max(...r.points.map(q => q[1]))]; return p[0] >= r.box[0] - SAME && p[0] <= r.box[2] + SAME && p[1] >= r.box[1] - SAME && p[1] <= r.box[3] + SAME; };
/** A point just inside an outline that runs clockwise. */
const middleOf = o => { const [a, b] = o.points, l = dist(a, b) || 1, off = Math.min(1e-4, l * 1e-2); return [(a[0] + b[0]) / 2 + (b[1] - a[1]) / l * off, (a[1] + b[1]) / 2 - (b[0] - a[0]) / l * off]; };

/** Which edges hang together: a function from a point to the number of its group. */
function groupsOf(edges, count) {
  const parent = Array.from({ length: count }, (_, i) => i), root = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (const e of edges) parent[root(e.u)] = root(e.v);
  return root;
}
