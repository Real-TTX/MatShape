/* MatShape – the curves of a sketch as mathematics: a point and a direction at a parameter, the parameter nearest to a point, where two curves meet, pieces of a curve.
   Used by the constraint solver (sketcheq.js) and the editing tools (sketchtools.js). No DOM, no state.
   Parameters: a line 0 … 1, an arc 0 … its sweep (radians from a0, counter-clockwise), a circle and an ellipse 0 … 2π, a spline 0 … number of its points - 1 (whole
   numbers are its points). Lengths in mm, points [x, y]. */

export const TAU = Math.PI * 2;
/** Curves that come this near to each other touch (mm): the solver leaves gaps of about 1e-10, a drawing file rounds more coarsely. */
export const TOUCH = 1e-6;

export const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
export const add = (p, q) => [p[0] + q[0], p[1] + q[1]];
export const mul = (p, s) => [p[0] * s, p[1] * s];
export const dot = (p, q) => p[0] * q[0] + p[1] * q[1];
export const cross = (p, q) => p[0] * q[1] - p[1] * q[0];
export const len = p => Math.hypot(p[0], p[1]);
export const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
export const unit = p => { const l = len(p) || 1; return [p[0] / l, p[1] / l]; };
export const same = (p, q, tolerance = TOUCH) => !!p && !!q && dist(p, q) < tolerance;
export const norm = a => { const x = a % TAU; return x < 0 ? x + TAU : x; };
export const sweepOf = e => { let s = e.a1 - e.a0; while (s <= 0) s += TAU; while (s > TAU) s -= TAU; return s; };
export const isRound = e => !!e && (e.t === 'circle' || e.t === 'arc' || e.t === 'polygon');

// ---- one curve -------------------------------------------------------------------------------------------------------------------------

/** One span of the spline through points (centripetal Catmull-Rom, the same curve as splineSpans of curves.js) as the points of a cubic Bézier curve. */
export function splineSpan(pts, i) {
  const n = pts.length, p1 = pts[i], p2 = pts[i + 1];
  if (n === 2) return [p1, [p1[0] + (p2[0] - p1[0]) / 3, p1[1] + (p2[1] - p1[1]) / 3], [p2[0] - (p2[0] - p1[0]) / 3, p2[1] - (p2[1] - p1[1]) / 3], p2];
  const p0 = i ? pts[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]], p3 = i + 2 < n ? pts[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
  const step = (a, b) => Math.max(1e-9, Math.sqrt(dist(a, b))), d1 = step(p0, p1), d2 = step(p1, p2), d3 = step(p2, p3);
  const m1 = k => d2 * ((p1[k] - p0[k]) / d1 - (p2[k] - p0[k]) / (d1 + d2) + (p2[k] - p1[k]) / d2) / 3;
  const m2 = k => d2 * ((p2[k] - p1[k]) / d2 - (p3[k] - p1[k]) / (d2 + d3) + (p3[k] - p2[k]) / d3) / 3;
  return [p1, [p1[0] + m1(0), p1[1] + m1(1)], [p2[0] - m2(0), p2[1] - m2(1)], p2];
}

/** The point of a spline at u and its derivative; before its start and behind its end it goes on straight. */
export function splineAt(pts, u) {
  const n = pts.length - 1, i = Math.max(0, Math.min(n - 1, Math.floor(u))), t = Math.max(0, Math.min(1, u - i)), s = 1 - t, [a, b, c, d] = splineSpan(pts, i);
  const v = [0, 1].map(k => 3 * (s * s * (b[k] - a[k]) + 2 * s * t * (c[k] - b[k]) + t * t * (d[k] - c[k])));
  const p = [0, 1].map(k => s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k]);
  const beyond = u < 0 ? u : u > n ? u - n : 0;
  return { p: beyond ? [p[0] + v[0] * beyond, p[1] + v[1] * beyond] : p, d: v };
}

export function ellipseAt(e, t) {
  const c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0), x = e.rx * Math.cos(t), y = e.ry * Math.sin(t), dx = -e.rx * Math.sin(t), dy = e.ry * Math.cos(t);
  return { p: [e.c[0] + x * c - y * s, e.c[1] + x * s + y * c], d: [dx * c - dy * s, dx * s + dy * c] };
}

/** The point of a curve at a parameter and the derivative there: { p, d }. */
export function curveAt(e, t) {
  switch (e.t) {
    case 'line': { const d = sub(e.b, e.a); return { p: add(e.a, mul(d, t)), d }; }
    case 'arc': case 'circle': { const a = (e.t === 'arc' ? e.a0 : 0) + t, c = Math.cos(a), s = Math.sin(a); return { p: [e.c[0] + e.r * c, e.c[1] + e.r * s], d: [-e.r * s, e.r * c] }; }
    case 'ellipse': return ellipseAt(e, t);
    case 'spline': return splineAt(e.pts, t);
    default: return null;
  }
}

/** Where the parameters of a curve end. */
export const endOf = e => (e.t === 'line' ? 1 : e.t === 'arc' ? sweepOf(e) : e.t === 'spline' ? e.pts.length - 1 : TAU);
export const isClosed = e => e.t === 'circle' || e.t === 'ellipse';
/** The two ends of a curve, or null (a circle, an ellipse). */
export const endsOf = e => (e.t === 'line' ? [e.a, e.b] : e.t === 'arc' ? [curveAt(e, 0).p, curveAt(e, sweepOf(e)).p] : e.t === 'spline' ? [e.pts[0], e.pts[e.pts.length - 1]] : null);
/** The names of the two ends in the references of constraints. */
export const endKeys = e => (e.t === 'arc' ? ['s', 'e'] : ['a', 'b']);

/** The length of a curve between two parameters (by samples, for splines and ellipses). */
export function lengthOf(e, t0 = 0, t1 = endOf(e)) {
  if (e.t === 'line') return dist(e.a, e.b) * (t1 - t0);
  if (isRound(e)) return e.r * (t1 - t0);
  let l = 0, p = curveAt(e, t0).p;
  for (let i = 1; i <= 64; i++) { const q = curveAt(e, t0 + (t1 - t0) * i / 64).p; l += dist(p, q); p = q; }
  return l;
}

/** The parameter of the point of a curve nearest to p. Lines and arcs are taken on past their ends (an arc gives 0 … 2π, more than its sweep: outside of it). */
export function paramOf(e, p) {
  if (e.t === 'line') { const d = sub(e.b, e.a); return dot(sub(p, e.a), d) / (dot(d, d) || 1); }
  if (e.t === 'arc' || e.t === 'circle') { const a = Math.atan2(p[1] - e.c[1], p[0] - e.c[0]); return norm(e.t === 'arc' ? a - e.a0 : a); }
  // the best of samples, then Newton on the derivative of the distance
  const end = endOf(e), n = e.t === 'spline' ? end * 12 : 48;
  let t = 0, best = Infinity;
  for (let i = 0; i <= n; i++) { const u = end * i / n, d = dist(curveAt(e, u).p, p); if (d < best) { best = d; t = u; } }
  for (let i = 0; i < 40; i++) {
    const { p: q, d } = curveAt(e, t), step = dot(sub(q, p), d) / (dot(d, d) || 1);
    const next = e.t === 'spline' ? Math.max(0, Math.min(end, t - step)) : t - step;
    if (Math.abs(next - t) < 1e-15 * (1 + Math.abs(t))) break;
    t = next;
  }
  return e.t === 'ellipse' ? norm(t) : t;
}

/** The point of a curve nearest to p, within its ends. */
export function nearestOn(e, p) {
  let t = paramOf(e, p);
  if (e.t === 'line') t = Math.max(0, Math.min(1, t));
  if (e.t === 'arc' && t > sweepOf(e)) { const [a, b] = endsOf(e); t = dist(a, p) < dist(b, p) ? 0 : sweepOf(e); }
  return { t, p: curveAt(e, t).p };
}

/** The sides of a rectangle or polygon of older sketches as lines; every other entity is itself. */
function sidesOf(e) {
  if (e.t === 'rect') { const [x0, y0] = e.a, [x1, y1] = e.b; return loop([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], e.id); }
  if (e.t === 'polygon') { const n = Math.max(3, Math.round(e.n || 6)), r = (e.rot || 0) * Math.PI / 180; return loop(Array.from({ length: n }, (_, i) => [e.c[0] + e.r * Math.cos(r + TAU * i / n), e.c[1] + e.r * Math.sin(r + TAU * i / n)]), e.id); }
  return e.t === 'point' || e.t === 'text' ? [] : [e];
}
const loop = (pts, id) => pts.map((p, i) => ({ id, t: 'line', a: p, b: pts[(i + 1) % pts.length] }));

// ---- where curves meet -----------------------------------------------------------------------------------------------------------------

/**
 * Where two curves meet: [{ p, t, s }] (t on e, s on f), also where they only touch (within TOUCH). extend: e is taken on past its ends (a line without end, an arc as its
 * whole circle), extendBoth: f too; t and s then may lie outside of the curves.
 */
export function crossings(e, f, { extend = false, extendBoth = false } = {}) {
  if (['rect', 'polygon'].includes(e.t) || ['rect', 'polygon'].includes(f.t)) return sidesOf(e).flatMap(a => sidesOf(f).flatMap(b => crossings(a, b, { extend, extendBoth })));
  if (!curveAt(e, 0) || !curveAt(f, 0)) return [];
  const out = [];
  for (const q of points(e, f)) {
    const t = inside(e, q, extend || extendBoth), s = inside(f, q, extendBoth);
    if (t !== null && s !== null && !out.some(o => dist(o.p, q) < TOUCH / 10)) out.push({ p: q, t, s });
  }
  return out;
}

/** The parameter of a point that lies on a curve, null when it is outside of its ends. */
function inside(e, p, endless) {
  let t = paramOf(e, p);
  if (endless || isClosed(e)) return t;
  const end = endOf(e);
  if (e.t === 'arc' && (TAU - t) * e.r <= TOUCH) t = 0;
  if (t >= 0 && t <= end) return e.t === 'spline' && dist(curveAt(e, t).p, p) > 2 * TOUCH ? null : t;
  const [a, b] = endsOf(e);
  return dist(a, p) <= TOUCH ? 0 : dist(b, p) <= TOUCH ? end : null;
}

/** The meeting points of the whole curves (lines and arcs without ends). */
function points(e, f) {
  if (e.t === 'line' && f.t === 'line') {
    const d = sub(e.b, e.a), g = sub(f.b, f.a), den = cross(d, g);
    // nearly parallel lines do not cross; two that touch at their ends do
    if (Math.abs(den) < 1e-9 * len(d) * len(g)) return [e.a, e.b].filter(p => same(p, f.a) || same(p, f.b));
    return [add(e.a, mul(d, cross(sub(f.a, e.a), g) / den))];
  }
  if (e.t === 'line' && isRound(f)) return lineRound(e, f);
  if (f.t === 'line' && isRound(e)) return lineRound(f, e);
  if (isRound(e) && isRound(f)) {
    const w = sub(f.c, e.c), d = len(w);
    if (d < 1e-9) return [];
    const u = mul(w, 1 / d);
    // they touch: the one point between them (outside or inside)
    if (Math.abs(d - e.r - f.r) < TOUCH) return [add(e.c, mul(u, (e.r + d - f.r) / 2))];
    if (Math.abs(d - Math.abs(e.r - f.r)) < TOUCH) return [add(e.c, mul(u, e.r > f.r ? e.r : -e.r))];
    if (d > e.r + f.r || d < Math.abs(e.r - f.r)) return [];
    const a = (e.r * e.r - f.r * f.r + d * d) / (2 * d), h = Math.sqrt(Math.max(0, e.r * e.r - a * a)), m = add(e.c, mul(u, a)), n = [-u[1] * h, u[0] * h];
    return [add(m, n), sub(m, n)];
  }
  // one is a spline or an ellipse: along it the distance to the other one; where that has a zero (or touches it) they meet
  if (e.t === 'spline' && f.t === 'spline') return splines(e, f);
  const [walk, still] = e.t === 'spline' || (e.t === 'ellipse' && f.t !== 'spline') ? [e, f] : [f, e];
  return zeros(walk, awayFrom(still)).map(t => curveAt(walk, t).p);
}

function lineRound(l, c) {
  const d = sub(l.b, l.a), L = len(d);
  if (L < 1e-12) return [];
  const u = mul(d, 1 / L), w = sub(c.c, l.a), foot = add(l.a, mul(u, dot(w, u))), h = Math.abs(cross(u, w));
  if (Math.abs(h - c.r) < TOUCH) return [foot];
  if (h > c.r) return [];
  const s = Math.sqrt(c.r * c.r - h * h);
  return [add(foot, mul(u, -s)), add(foot, mul(u, s))];
}

/** How far a point is from a line, a circle or an ellipse (signed: which side; from an ellipse along the ray to its centre). */
export function awayFrom(e) {
  if (e.t === 'line') { const u = unit(sub(e.b, e.a)); return p => cross(u, sub(p, e.a)); }
  if (isRound(e)) return p => dist(p, e.c) - e.r;
  const c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0);
  return p => { const w = sub(p, e.c), k = Math.hypot((w[0] * c + w[1] * s) / e.rx, (w[1] * c - w[0] * s) / e.ry); return k > 1e-9 ? len(w) * (1 - 1 / k) : -Math.min(e.rx, e.ry); };
}

/** The parameters of a curve where a function of its points is 0, crossing it or only touching it. */
function zeros(e, away) {
  const end = endOf(e), n = e.t === 'spline' ? end * 24 : 96, g = t => away(curveAt(e, t).p), out = [];
  const T = Array.from({ length: n + 1 }, (_, i) => end * i / n), G = T.map(g);
  const keep = t => { if (!out.some(o => Math.abs(o - t) < 1e-9 * (1 + end))) out.push(t); };
  for (let i = 0; i < n; i++) {
    if (G[i] === 0) keep(T[i]);
    if (G[i] * G[i + 1] < 0) {
      let a = T[i], b = T[i + 1], ga = G[i];
      for (let k = 0; k < 80 && b - a > 1e-15 * (1 + end); k++) { const m = (a + b) / 2, gm = g(m); if (ga * gm <= 0) b = m; else { a = m; ga = gm; } }
      keep((a + b) / 2);
    }
    // a hump that comes near to 0 between the samples without crossing: its top
    const h = Math.abs(G[i]), before = i ? Math.abs(G[i - 1]) : isClosed(e) ? Math.abs(G[n - 1]) : Infinity, after = Math.abs(G[i + 1]);
    if (h <= before && h <= after && G[i] * G[i + 1] > 0 && (i === 0 || G[i] * G[i - 1] > 0)) {
      let a = i ? T[i - 1] : isClosed(e) ? T[0] - end / n : T[0], b = T[i + 1];
      for (let k = 0; k < 60; k++) { const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618; if (Math.abs(g(m1)) < Math.abs(g(m2))) b = m2; else a = m1; }
      const t = (a + b) / 2;
      if (g(t) * G[i] <= 0) {   // it does cross, twice, within one step of the samples
        for (const [from, to] of [[i ? T[i - 1] : a, t], [t, T[i + 1]]]) { let p = from, q = to; for (let k = 0; k < 80; k++) { const m = (p + q) / 2; if (g(p) * g(m) <= 0) q = m; else p = m; } keep((p + q) / 2); }
      } else if (Math.abs(g(t)) < TOUCH) keep(t);
    }
  }
  if (!isClosed(e) && Math.abs(G[n]) < TOUCH) keep(end);
  if (!isClosed(e) && Math.abs(G[0]) < TOUCH) keep(0);
  return out;
}

/** Where two splines meet: the crossings of their polylines, made exact by Newton. */
function splines(e, f) {
  const sample = c => { const end = endOf(c), n = end * 16; return Array.from({ length: n + 1 }, (_, i) => ({ t: end * i / n, p: curveAt(c, end * i / n).p })); };
  const A = sample(e), B = sample(f), out = [];
  for (let i = 0; i + 1 < A.length; i++) {
    const a0 = A[i].p, a1 = A[i + 1].p, x0 = Math.min(a0[0], a1[0]) - TOUCH, x1 = Math.max(a0[0], a1[0]) + TOUCH, y0 = Math.min(a0[1], a1[1]) - TOUCH, y1 = Math.max(a0[1], a1[1]) + TOUCH;
    for (let j = 0; j + 1 < B.length; j++) {
      const b0 = B[j].p, b1 = B[j + 1].p;
      if (Math.max(b0[0], b1[0]) < x0 || Math.min(b0[0], b1[0]) > x1 || Math.max(b0[1], b1[1]) < y0 || Math.min(b0[1], b1[1]) > y1) continue;
      let t = (A[i].t + A[i + 1].t) / 2, s = (B[j].t + B[j + 1].t) / 2;
      for (let k = 0; k < 30; k++) {
        const p = curveAt(e, t), q = curveAt(f, s), w = sub(q.p, p.p), den = cross(p.d, q.d);
        if (Math.abs(den) < 1e-14) break;
        const dt = cross(w, q.d) / den, ds = cross(w, p.d) / den;
        t += Math.max(-0.5, Math.min(0.5, dt)); s += Math.max(-0.5, Math.min(0.5, ds));
        if (Math.abs(dt) + Math.abs(ds) < 1e-14) break;
      }
      const h = 1 / 16;
      if (t < A[i].t - h || t > A[i + 1].t + h || s < B[j].t - h || s > B[j + 1].t + h) continue;
      const p = curveAt(e, t).p;
      if (dist(p, curveAt(f, s).p) < TOUCH && !out.some(o => dist(o, p) < TOUCH)) out.push(p);
    }
  }
  return out;
}

// ---- pieces ----------------------------------------------------------------------------------------------------------------------------

/**
 * The piece of a curve between two parameters as an entity of its own (with the id and marks of the curve). A piece of a circle is an arc. A spline is only known by its
 * points, so its piece gets more of them near the cut until it follows the old curve; a piece of an ellipse becomes such a spline too.
 */
export function pieceOf(e, t0, t1) {
  switch (e.t) {
    case 'line': return { ...e, a: t0 <= 0 ? e.a : curveAt(e, t0).p, b: t1 >= 1 ? e.b : curveAt(e, t1).p };
    case 'arc': return { ...e, a0: e.a0 + t0, a1: e.a0 + t1 };
    case 'circle': { const { r, c, ...rest } = e; return { ...rest, t: 'arc', c, r, a0: t0, a1: t1 }; }
    case 'spline': { const { pts, ...rest } = e; return { ...rest, pts: follow(e, t0, t1) }; }
    case 'ellipse': { const { c, rx, ry, rot, ...rest } = e; return { ...rest, t: 'spline', pts: follow(e, t0, t1) }; }
    default: return null;
  }
}

/** Points for a spline that follows a curve between two parameters: the points of a spline stay, others come in between until nothing is farther away than tolerance. */
export function follow(e, t0, t1, tolerance = Math.max(1e-4, lengthOf(e, t0, t1) * 2e-5)) {
  let T = [t0];
  if (e.t === 'spline') { for (let i = Math.ceil(t0 + 1e-6); i <= t1 - 1e-6; i++) if (i > t0 + 0.02 && i < t1 - 0.02) T.push(i); }
  else for (let i = 1, n = Math.max(4, Math.ceil(Math.abs(t1 - t0) / (Math.PI / 6))); i < n; i++) T.push(t0 + (t1 - t0) * i / n);
  T.push(t1);
  for (let round = 0; round < 6; round++) {
    const pts = T.map(t => curveAt(e, t).p), next = [T[0]];
    let missed = false;
    for (let i = 0; i + 1 < T.length; i++) {
      const off = [0.25, 0.5, 0.75].some(k => { const q = splineAt(pts, i + k).p, on = nearIn(e, q, T[i], T[i + 1]); return dist(q, on) > tolerance; });
      if (off) { next.push((T[i] + T[i + 1]) / 2); missed = true; }
      next.push(T[i + 1]);
    }
    T = next;
    if (!missed || T.length > 200) break;
  }
  return T.map(t => curveAt(e, t).p);
}

/** The point of a curve nearest to p between two parameters. */
function nearIn(e, p, t0, t1) {
  let t = t0, best = Infinity;
  for (let i = 0; i <= 8; i++) { const u = t0 + (t1 - t0) * i / 8, d = dist(curveAt(e, u).p, p); if (d < best) { best = d; t = u; } }
  for (let i = 0; i < 12; i++) { const { p: q, d } = curveAt(e, t); t = Math.max(t0, Math.min(t1, t - dot(sub(q, p), d) / (dot(d, d) || 1))); }
  return curveAt(e, t).p;
}
