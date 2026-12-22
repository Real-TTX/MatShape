/* MatShape – the exact curves of a sketch: what an entity is made of, the nearest point of a curve, where two curves meet, a piece of a curve. No kernel, no DOM
   (tested in Node); regions.js finds the closed regions with it, kernel/profiles.js makes the faces of the exact kernel.

   A curve: { t: 'line', a, b } | { t: 'arc', c, r, a, m, b } | { t: 'circle', c, r } | { t: 'earc', c, rx, ry, rot, t0, t1, a, b } | { t: 'ellipse', c, rx, ry, rot }
   | { t: 'spline', spans: [{ p: [4 points], w }], a, b }, each with name (the entity, "<id>.<k>" for a side of a rectangle or polygon) and mid (a point on it). */

import { polygonPoints, rectPoints } from './geom.js';

const TAU = Math.PI * 2;
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const wrap = a => ((a % TAU) + TAU) % TAU;

// ---- the curves of the entities --------------------------------------------------------------------------------------------------------------------------

/** The curves an entity is made of, whole: one, or the sides of a rectangle or polygon. */
export function curvesOf(e) {
  const named = (c, name = e.id) => ({ ...c, name });
  switch (e.t) {
    case 'line': return [named({ t: 'line', a: e.a, b: e.b })];
    case 'circle': return [named({ t: 'circle', c: e.c, r: e.r })];
    case 'arc': {
      let sweep = wrap(e.a1 - e.a0);
      if (sweep < 1e-12) sweep = TAU;
      return [named({ t: 'arc', c: e.c, r: e.r, a0: e.a0, sweep })];
    }
    case 'ellipse': return [named({ t: 'ellipse', c: e.c, rx: e.rx, ry: e.ry, rot: e.rot || 0 })];
    case 'spline': return [named({ t: 'spline', spans: splineSpans(e.pts) })];
    case 'rect': case 'polygon': {
      const pts = e.t === 'rect' ? rectPoints(e) : polygonPoints(e);
      return pts.map((p, k) => named({ t: 'line', a: p, b: pts[(k + 1) % pts.length] }, `${e.id}.${k}`));
    }
    default: return [];
  }
}

/** The centripetal Catmull-Rom curve through points (the one the sketch draws, geom.js splinePoints) as cubic Bézier spans: { p: [p0, c1, c2, p3], w: the length of its parameter }. */
export function splineSpans(pts) {
  if (!pts || pts.length < 2) return [];
  if (pts.length === 2) { const [a, b] = pts; return [{ p: [a, mix(a, b, 1 / 3), mix(a, b, 2 / 3), b], w: 1 }]; }
  const n = pts.length;
  const P = [[2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]], ...pts, [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]]];
  const step = (a, b) => Math.max(1e-9, Math.sqrt(dist(a, b)));
  const spans = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    const d1 = step(p0, p1), d2 = step(p1, p2), d3 = step(p2, p3);
    // the tangents of the curve at p1 and p2 over the parameter of this span (Barry and Goldman)
    const m1 = [0, 1].map(k => d2 * ((p1[k] - p0[k]) / d1 - (p2[k] - p0[k]) / (d1 + d2) + (p2[k] - p1[k]) / d2));
    const m2 = [0, 1].map(k => d2 * ((p2[k] - p1[k]) / d2 - (p3[k] - p1[k]) / (d2 + d3) + (p3[k] - p2[k]) / d3));
    spans.push({ p: [p1, [p1[0] + m1[0] / 3, p1[1] + m1[1] / 3], [p2[0] - m2[0] / 3, p2[1] - m2[1] / 3], p2], w: d2 });
  }
  return spans;
}

export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const bezier = (p, t) => { const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t; return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]]; };
const bezierD = (p, t) => { const s = 1 - t; return [0, 1].map(k => 3 * (s * s * (p[1][k] - p[0][k]) + 2 * s * t * (p[2][k] - p[1][k]) + t * t * (p[3][k] - p[2][k]))); };
/** The part of a Bézier span between two parameters. */
function cutSpan(span, t0, t1) {
  let p = span.p;
  if (t1 < 1) { const a = mix(p[0], p[1], t1), b = mix(p[1], p[2], t1), c = mix(p[2], p[3], t1), d = mix(a, b, t1), e = mix(b, c, t1); p = [p[0], a, d, mix(d, e, t1)]; }
  if (t0 > 0) { const t = t1 > 0 ? t0 / t1 : 0, a = mix(p[0], p[1], t), b = mix(p[1], p[2], t), c = mix(p[2], p[3], t), d = mix(a, b, t), e = mix(b, c, t); p = [mix(d, e, t), e, c, p[3]]; }
  return { p, w: span.w * (t1 - t0) };
}

export const ellipseAt = (c, t) => { const x = c.rx * Math.cos(t), y = c.ry * Math.sin(t), k = Math.cos(c.rot), s = Math.sin(c.rot); return [c.c[0] + x * k - y * s, c.c[1] + x * s + y * k]; };
const ellipseD = (c, t) => { const x = -c.rx * Math.sin(t), y = c.ry * Math.cos(t), k = Math.cos(c.rot), s = Math.sin(c.rot); return [x * k - y * s, x * s + y * k]; };

/** The point of a curve (lines and arcs run on past their ends) nearest to a point: { q, tan (unit), u (its parameter) }. */
export function nearest(c, p) {
  if (c.t === 'line') {
    const d = [c.b[0] - c.a[0], c.b[1] - c.a[1]], l2 = d[0] * d[0] + d[1] * d[1] || 1, u = ((p[0] - c.a[0]) * d[0] + (p[1] - c.a[1]) * d[1]) / l2, l = Math.sqrt(l2);
    return { q: [c.a[0] + d[0] * u, c.a[1] + d[1] * u], tan: [d[0] / l, d[1] / l], u };
  }
  if (c.t === 'circle' || c.t === 'arc') {
    const a = Math.atan2(p[1] - c.c[1], p[0] - c.c[0]);
    return { q: [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)], tan: [-Math.sin(a), Math.cos(a)], u: a };
  }
  if (c.t === 'ellipse') {
    const k = Math.cos(c.rot), s = Math.sin(c.rot), dx = p[0] - c.c[0], dy = p[1] - c.c[1];
    let t = Math.atan2((-dx * s + dy * k) / c.ry, (dx * k + dy * s) / c.rx);
    for (let i = 0; i < 30; i++) {
      const q = ellipseAt(c, t), d = ellipseD(c, t), f = (q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1], step = f / (d[0] * d[0] + d[1] * d[1] || 1);
      t -= step;
      if (Math.abs(step) < 1e-14) break;
    }
    const d = ellipseD(c, t), l = Math.hypot(...d) || 1;
    return { q: ellipseAt(c, t), tan: [d[0] / l, d[1] / l], u: t };
  }
  // a spline: the best of samples, then Newton within its span
  let best = Infinity, u = 0;
  c.spans.forEach((s, i) => { for (let j = 0; j <= 16; j++) { const q = bezier(s.p, j / 16), d = dist(p, q); if (d < best) { best = d; u = i + j / 16; } } });
  for (let i = 0; i < 40; i++) {
    const n = Math.min(c.spans.length - 1, Math.max(0, Math.floor(u))), t = u - n, s = c.spans[n], q = bezier(s.p, t), d = bezierD(s.p, t);
    const step = ((q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1);
    const next = Math.max(0, Math.min(c.spans.length, u - step));
    if (Math.abs(next - u) < 1e-13) { u = next; break; }
    u = next;
  }
  const n = Math.min(c.spans.length - 1, Math.floor(u)), d = bezierD(c.spans[n].p, u - n), l = Math.hypot(...d) || 1;
  return { q: bezier(c.spans[n].p, u - n), tan: [d[0] / l, d[1] / l], u };
}

export const endsOf = c => {
  if (c.t === 'line') return [c.a, c.b];
  if (c.t === 'arc') return [c.a0, c.a0 + c.sweep].map(a => [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)]);
  if (c.t === 'spline') return [c.spans[0].p[0], c.spans[c.spans.length - 1].p[3]];
  return [];
};

/** The exact point where two curves meet, near a point found on their polylines. */
export function meet(A, B, near) {
  const reach = Math.max(1e-3, 0.01 * sizeOf(A), 0.01 * sizeOf(B));
  // both end there: the corner of the sketch
  const ea = endsOf(A).find(p => dist(p, near) < 2e-4), eb = endsOf(B).find(p => dist(p, near) < 2e-4);
  if (ea && eb) return [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2];
  let p = near;
  for (let i = 0; i < 40; i++) {
    const a = nearest(A, p), b = nearest(B, p);
    const na = [-a.tan[1], a.tan[0]], nb = [-b.tan[1], b.tan[0]];
    const da = (a.q[0] - p[0]) * na[0] + (a.q[1] - p[1]) * na[1], db = (b.q[0] - p[0]) * nb[0] + (b.q[1] - p[1]) * nb[1];
    const det = na[0] * nb[1] - na[1] * nb[0];
    let step;
    if (Math.abs(det) < 1e-7) step = [(na[0] * da + nb[0] * db) / 2, (na[1] * da + nb[1] * db) / 2];   // they touch: half way between them
    else step = [(da * nb[1] - db * na[1]) / det, (na[0] * db - nb[0] * da) / det];
    p = [p[0] + step[0], p[1] + step[1]];
    if (Math.hypot(...step) < 1e-13) break;
  }
  if (!(dist(p, near) < reach)) p = nearest(A, near).q;
  // an end that lies there is the point itself (a line that ends on a circle)
  const end = ea || eb;
  return end && dist(end, p) < 1e-6 ? end : p;
}
const sizeOf = c => (c.t === 'line' ? dist(c.a, c.b) : c.t === 'circle' || c.t === 'arc' ? c.r : c.t === 'ellipse' ? Math.max(c.rx, c.ry) : c.spans.reduce((s, x) => s + dist(x.p[0], x.p[3]), 0));

/** The piece of a curve from a to b; ccw: which way round (circles, ellipses); via: a point on the way (splines that are closed). */
export function piece(c, a, b, forward) {
  const name = c.name;
  if (c.t === 'line') return { t: 'line', a, b, name, mid: mix(a, b, 0.5) };
  if (c.t === 'circle' || c.t === 'arc') {
    const a0 = Math.atan2(a[1] - c.c[1], a[0] - c.c[0]), a1 = Math.atan2(b[1] - c.c[1], b[0] - c.c[0]);
    let sweep = forward ? wrap(a1 - a0) : -wrap(a0 - a1);
    if (Math.abs(sweep) < 1e-12) sweep = forward ? TAU : -TAU;
    const am = a0 + sweep / 2, m = [c.c[0] + c.r * Math.cos(am), c.c[1] + c.r * Math.sin(am)];
    return { t: 'arc', c: c.c, r: c.r, a, m, b, sweep, name, mid: m };
  }
  if (c.t === 'ellipse') {
    const t0 = nearest(c, a).u, t1 = nearest(c, b).u;
    let sweep = forward ? wrap(t1 - t0) : -wrap(t0 - t1);
    if (Math.abs(sweep) < 1e-12) sweep = forward ? TAU : -TAU;
    return { t: 'earc', c: c.c, rx: c.rx, ry: c.ry, rot: c.rot, t0, sweep, a, b, name, mid: ellipseAt(c, t0 + sweep / 2) };
  }
  const total = c.spans.length, closed = dist(...endsOf(c)) < 1e-6;
  let u0 = nearest(c, a).u, u1 = nearest(c, b).u;
  if (closed && forward && u1 <= u0 + 1e-9) u1 += total;
  if (closed && !forward && u0 <= u1 + 1e-9) u0 += total;
  const [lo, hi] = u0 < u1 ? [u0, u1] : [u1, u0];
  let spans = [];
  for (let i = Math.floor(lo); i < hi - 1e-9; i++) {
    const s = c.spans[((i % total) + total) % total], t0 = Math.max(0, lo - i), t1 = Math.min(1, hi - i);
    if (t1 - t0 > 1e-9) spans.push(cutSpan(s, t0, t1));
  }
  if (u0 > u1) spans = spans.reverse().map(s => ({ p: [s.p[3], s.p[2], s.p[1], s.p[0]], w: s.w }));
  if (!spans.length) return { t: 'line', a, b, name, mid: mix(a, b, 0.5) };
  spans[0] = { ...spans[0], p: [a, ...spans[0].p.slice(1)] };
  const last = spans.length - 1;
  spans[last] = { ...spans[last], p: [...spans[last].p.slice(0, 3), b] };
  return { t: 'spline', spans, a, b, name, mid: bezier(spans[Math.floor(spans.length / 2)].p, spans.length % 2 ? 0.5 : 0) };
}

// ---- chains and paths --------------------------------------------------------------------------------------------------------------------------------------

/** The curves of a sketch joined end to end (the path of a sweep, a line of a rib): [{ curves, closed }], every chain in its order. Circles and ellipses are chains of their own. */
export function chainsOf(entities) {
  const chains = [], open = [];
  for (const e of entities) {
    if (e.cons || e.t === 'point') continue;
    if (e.t === 'rect' || e.t === 'polygon') { chains.push({ curves: curvesOf(e).map(c => ({ ...c, mid: mix(c.a, c.b, 0.5) })), closed: true }); continue; }
    const [c] = curvesOf(e);
    if (c.t === 'circle' || c.t === 'ellipse') { chains.push({ curves: [{ ...c, mid: c.t === 'circle' ? [c.c[0] - c.r, c.c[1]] : ellipseAt(c, Math.PI) }], closed: true }); continue; }
    if (c.t === 'line' && dist(c.a, c.b) < 1e-9) continue;
    if (c.t === 'spline' && !c.spans.length) continue;
    open.push({ c, ends: endsOf(c) });
  }
  const same = (a, b) => dist(a, b) < 1e-5;
  const degree = p => open.filter(x => x.ends.some(q => same(p, q))).length;
  const left = new Set(open);
  while (left.size) {
    // from a free end when there is one
    let start = null;
    for (const x of left) { const k = x.ends.findIndex(p => degree(p) !== 2); if (k >= 0) { start = { x, k }; break; } }
    start ||= { x: left.values().next().value, k: 0 };
    const curves = [];
    let x = start.x, k = start.k;
    const origin = x.ends[k];
    let from = origin;
    for (;;) {
      left.delete(x);
      const to = x.ends[1 - k];
      curves.push(piece(x.c, from, to, k === 0));
      from = to;
      if (degree(to) !== 2) break;
      const next = [...left].find(y => y.ends.some(p => same(p, to)));
      if (!next) break;
      k = same(next.ends[0], to) ? 0 : 1;
      x = next;
    }
    const closed = curves.length > 1 ? same(from, origin) : curves[0].t === 'spline' && same(from, origin);
    chains.push({ curves, closed });
  }
  return chains;
}

/** A piece of a curve the other way round. */
export function reversed(c) {
  switch (c.t) {
    case 'line': return { ...c, a: c.b, b: c.a };
    case 'arc': return { ...c, a: c.b, b: c.a, sweep: -c.sweep };
    case 'earc': return { ...c, a: c.b, b: c.a, t0: c.t0 + c.sweep, sweep: -c.sweep };
    case 'spline': return { ...c, a: c.b, b: c.a, spans: [...c.spans].reverse().map(s => ({ p: [...s.p].reverse(), w: s.w })) };
    default: return c;
  }
}

/** A piece of a curve as points, both ends included (step: the angle between two of them, radians). */
export function pointsOf(c, step = 5 * Math.PI / 180) {
  if (c.t === 'line') return [c.a, c.b];
  if (c.t === 'spline') return [c.spans[0].p[0], ...c.spans.flatMap(s => Array.from({ length: 16 }, (_, k) => bezier(s.p, (k + 1) / 16)))];
  const from = c.t === 'arc' ? Math.atan2(c.a[1] - c.c[1], c.a[0] - c.c[0]) : c.t === 'earc' ? c.t0 : 0, sweep = c.sweep ?? TAU, n = Math.max(2, Math.ceil(Math.abs(sweep) / step));
  const at = c.t === 'arc' || c.t === 'circle' ? a => [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)] : a => ellipseAt(c, a);
  return Array.from({ length: n + 1 }, (_, i) => (i === 0 && c.a) || (i === n && c.b) || at(from + sweep * i / n));
}

/**
 * The path of a sweep: the chain of a sketch that comes closest to a point (the middle of the profile), turned so that it starts there, however it was drawn; a closed one
 * starts at the point next to it. Returns { curves, closed, rest: how many chains were left out } or null.
 */
export function pathFrom(entities, near) {
  const chains = chainsOf(entities);
  if (!chains.length) return null;
  const closest = chain => chain.curves.map((c, i) => {
    const q = nearest(c.t === 'earc' ? { ...c, t: 'ellipse' } : c, near).q, points = pointsOf(c), on = points.some((p, k) => k && toSegment(q, points[k - 1], p) < 1e-2 * (1 + dist(points[k - 1], p)));
    const best = on ? q : dist(near, points[0]) < dist(near, points[points.length - 1]) ? points[0] : points[points.length - 1];
    return { i, q: best, d: dist(near, best) };
  }).reduce((a, b) => (b.d < a.d - 1e-9 ? b : a));
  const { chain, hit } = chains.map(x => ({ chain: x, hit: closest(x) })).reduce((a, b) => (b.hit.d < a.hit.d - 1e-9 ? b : a));
  let { curves } = chain;
  if (!chain.closed) {
    const first = curves[0].a, last = curves[curves.length - 1].b;
    if (dist(near, last) < dist(near, first) - 1e-9) curves = [...curves].reverse().map(reversed);
  } else if (!['circle', 'ellipse'].includes(curves[0].t)) {
    const c = curves[hit.i], rest = [...curves.slice(hit.i + 1), ...curves.slice(0, hit.i)];
    if (dist(hit.q, c.a) < 1e-4) curves = [c, ...rest];
    else if (dist(hit.q, c.b) < 1e-4) curves = [...rest, c];
    else { const [x, y] = splitAt(c, hit.q); curves = [y, ...rest, x]; }
  }
  return { curves, closed: chain.closed, rest: chains.length - 1 };
}

const toSegment = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
/** A piece of a curve cut in two at a point on it. */
function splitAt(c, q) {
  if (c.t === 'line') return [{ ...c, b: q, mid: mix(c.a, q, 0.5) }, { ...c, a: q, mid: mix(q, c.b, 0.5) }];
  if (c.t === 'arc') return [piece(c, c.a, q, c.sweep > 0), piece(c, q, c.b, c.sweep > 0)];
  if (c.t === 'earc') return [piece({ ...c, t: 'ellipse' }, c.a, q, c.sweep > 0), piece({ ...c, t: 'ellipse' }, q, c.b, c.sweep > 0)];
  return [piece(c, c.a, q, true), piece(c, q, c.b, true)];
}

/** The point of a whole curve at a part of its way (0 … 1) and its direction there. */
export function curveAt(c, s) {
  if (c.t === 'line') return { p: mix(c.a, c.b, s), t: unit([c.b[0] - c.a[0], c.b[1] - c.a[1]]) };
  if (c.t === 'spline') {
    const n = c.spans.length, k = Math.min(n - 1, Math.floor(s * n)), u = s * n - k;
    return { p: bezier(c.spans[k].p, u), t: unit(bezierD(c.spans[k].p, u)) };
  }
  if (c.t === 'ellipse') return { p: ellipseAt(c, s * TAU), t: unit(ellipseD(c, s * TAU)) };
  const a = (c.a0 || 0) + (c.sweep ?? TAU) * s;
  return { p: [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)], t: [-Math.sin(a), Math.cos(a)] };
}
const unit = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l]; };

// ---- offsets ---------------------------------------------------------------------------------------------------------------------------------------------

/** Twice the area closed curves go round, counter-clockwise positive. */
const turnOf = list => list.flatMap(c => pointsOf(c)).reduce((s, p, i, all) => { const q = all[(i + 1) % all.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);

/** A curve of a chain moved to its left by d (negative: to the right); ellipses and splines through offset points. null: a round one is too small for it. */
function shifted(c, d) {
  if (c.t === 'line') { const t = unit([c.b[0] - c.a[0], c.b[1] - c.a[1]]), n = [-t[1] * d, t[0] * d], a = [c.a[0] + n[0], c.a[1] + n[1]], b = [c.b[0] + n[0], c.b[1] + n[1]]; return { ...c, a, b, mid: mix(a, b, 0.5) }; }
  if (c.t === 'arc' || c.t === 'circle') {
    const r = c.r - d * (c.t === 'circle' || c.sweep > 0 ? 1 : -1);
    if (!(r > 1e-6)) return null;
    const on = p => [c.c[0] + (p[0] - c.c[0]) * r / c.r, c.c[1] + (p[1] - c.c[1]) * r / c.r];
    return c.t === 'circle' ? { ...c, r, mid: on(c.mid) } : { ...c, r, a: on(c.a), m: on(c.m), b: on(c.b), mid: on(c.mid) };
  }
  const pts = pointsOf(c, 3 * Math.PI / 180), closed = c.t === 'ellipse' || dist(pts[0], pts[pts.length - 1]) < 1e-9, n = pts.length;
  const moved = pts.map((p, i) => {
    const before = i ? pts[i - 1] : closed ? pts[n - 2] : null, after = i < n - 1 ? pts[i + 1] : closed ? pts[1] : null;
    // the tangent of the circle through three points, at the ends the one of the first or last three
    const [x, y, z] = before && after ? [before, p, after] : before ? [pts[n - 3], pts[n - 2], p] : [p, pts[1], pts[2]], t = tangentAt(x, y, z, p);
    return [p[0] - t[1] * d, p[1] + t[0] * d];
  });
  for (let i = 1; i < n; i++) if ((moved[i][0] - moved[i - 1][0]) * (pts[i][0] - pts[i - 1][0]) + (moved[i][1] - moved[i - 1][1]) * (pts[i][1] - pts[i - 1][1]) <= 0) return null;
  const spans = splineSpans(moved);
  return { t: 'spline', spans, a: moved[0], b: moved[n - 1], name: c.name, mid: spans[Math.floor(spans.length / 2)].p[0] };
}
/** The direction at p, one of three points of a smooth curve in their order. */
function tangentAt(x, y, z, p) {
  const u = [y[0] - x[0], y[1] - x[1]], v = [z[0] - y[0], z[1] - y[1]], a = Math.hypot(...u), b = Math.hypot(...v);
  // the derivative of the parabola through them over the way along them
  const [f, g] = p === y ? [b, a] : p === x ? [2 * a + b, -a] : [-b, 2 * b + a];
  return unit([u[0] / a * f + v[0] / b * g, u[1] / a * f + v[1] / b * g]);
}

/** A chain (chainsOf) moved to its left by d: its curves meet again where they cross, a corner they do not reach is closed by a line. null: it does not fit. */
function offsetChain(chain, d) {
  if (!d) return chain.curves;
  const moved = chain.curves.map(c => shifted(c, d));
  if (moved.some(c => !c)) return null;
  const n = moved.length;
  if (n === 1 && chain.closed) return moved;
  const joints = moved.map((c, i) => {
    const next = i + 1 < n ? moved[i + 1] : chain.closed ? moved[0] : null;
    if (!next) return null;
    if (dist(c.b, next.a) < 1e-6) return { at: next.a };
    const whole = x => (x.t === 'arc' ? { ...x, t: 'circle' } : x);
    if (c.t === 'line' && next.t === 'line') {
      const r = [c.b[0] - c.a[0], c.b[1] - c.a[1]], s = [next.b[0] - next.a[0], next.b[1] - next.a[1]], den = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(den) < 1e-6 * Math.hypot(...r) * Math.hypot(...s)) return { gap: true };
      const t = ((next.a[0] - c.a[0]) * s[1] - (next.a[1] - c.a[1]) * s[0]) / den;
      return { at: [c.a[0] + r[0] * t, c.a[1] + r[1] * t] };
    }
    const near = mix(c.b, next.a, 0.5), p = meet(whole(c), whole(next), near), off = x => dist(nearest(whole(x), p).q, p);
    return off(c) < 1e-6 && off(next) < 1e-6 && dist(p, near) < 6 * Math.abs(d) ? { at: p } : { gap: true };
  });
  const out = [];
  moved.forEach((c, i) => {
    const before = joints[(i - 1 + n) % n], after = joints[i], a = before?.at || c.a, b = after?.at || c.b;
    if (c.t === 'line') {
      // a line that turned round is swallowed by its neighbours: the wall is thicker than there is room for
      if ((b[0] - a[0]) * (c.b[0] - c.a[0]) + (b[1] - a[1]) * (c.b[1] - c.a[1]) <= 0) { out.push(null); return; }
      out.push({ ...c, a, b, mid: mix(a, b, 0.5) });
    } else out.push(a === c.a && b === c.b ? c : { ...piece(c, a, b, c.t !== 'arc' || c.sweep > 0), name: c.name });
    if (after?.gap) out.push({ t: 'line', a: b, b: moved[(i + 1) % n].a, name: c.name, mid: mix(b, moved[(i + 1) % n].a, 0.5) });
  });
  return out.includes(null) ? null : out;
}

/**
 * A wall along a chain as a region { outer, holes }: how thick it is on the left and on the right of the way, for a closed chain outside and inside. The curves of the second side
 * are called "<entity>.r", the ends "cap0" and "cap1". null: it does not fit.
 */
export function wallOf(chain, left, right) {
  if (chain.closed && turnOf(chain.curves) > 0) chain = { ...chain, curves: [...chain.curves].reverse().map(reversed) };
  if (chain.closed && ['circle', 'ellipse'].includes(chain.curves[0].t)) [left, right] = [-left, -right];
  const l = offsetChain(chain, left), r = offsetChain(chain, -right)?.map(c => ({ ...c, name: `${c.name}.r` }));
  if (!l || !r) return null;
  if (chain.closed) {
    const size = list => Math.abs(turnOf(list));
    return size(l) > size(r) ? { outer: l, holes: [r] } : { outer: r, holes: [l] };
  }
  const cap = (a, b, name) => ({ t: 'line', a, b, name, mid: mix(a, b, 0.5) }), back = [...r].reverse().map(reversed);
  return { outer: [...l, cap(l[l.length - 1].b, back[0].a, 'cap1'), ...back, cap(back[back.length - 1].b, l[0].a, 'cap0')], holes: [] };
}
