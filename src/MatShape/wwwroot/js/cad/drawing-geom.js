/* MatShape – the curves of a drawing: lines, arcs, ellipses and Bézier spans in a plane, exact as long as they can be (a hole seen along its axis is a circle in every file, not
   72 short lines). No DOM, no kernel (tested in Node).
     { t: 'line', a, b }                          { t: 'arc', c, r, a0, a1 }             radians, a1 > a0, all around: a1 = a0 + 2π
     { t: 'ell', c, rx, ry, rot, a0, a1 }         c + rot(rx cos a, ry sin a), rx >= ry
     { t: 'bez', p: [p0, c, c, p1, c, c, p2 …] }  cubic spans that follow each other
   Every curve runs from s = 0 to s = 1. */

export const TAU = Math.PI * 2;
const lerp = (a, b, s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
export const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unit2 = v => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const wrap = a => ((a % TAU) + TAU) % TAU;
/** All around? */
export const isFull = c => (c.t === 'arc' || c.t === 'ell') && c.a1 - c.a0 > TAU - 1e-7;
const spansOf = c => (c.p.length - 1) / 3;
const onEllipse = (c, a) => { const x = c.rx * Math.cos(a), y = c.ry * Math.sin(a), k = Math.cos(c.rot), s = Math.sin(c.rot); return [c.c[0] + x * k - y * s, c.c[1] + x * s + y * k]; };
const cubic = (p, i, u) => { const v = 1 - u, w = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u]; return [0, 1].map(k => w[0] * p[i][k] + w[1] * p[i + 1][k] + w[2] * p[i + 2][k] + w[3] * p[i + 3][k]); };

/** The point at s (0 … 1). */
export function pointAt(c, s) {
  if (c.t === 'line') return lerp(c.a, c.b, s);
  if (c.t === 'arc') { const a = c.a0 + (c.a1 - c.a0) * s; return [c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a)]; }
  if (c.t === 'ell') return onEllipse(c, c.a0 + (c.a1 - c.a0) * s);
  const n = spansOf(c), i = Math.min(n - 1, Math.max(0, Math.floor(s * n)));
  return cubic(c.p, i * 3, s * n - i);
}

/** The piece from s0 to s1. */
export function pieceOf(c, s0, s1) {
  if (s0 <= 0 && s1 >= 1) return c;
  if (c.t === 'line') return { ...c, a: lerp(c.a, c.b, s0), b: lerp(c.a, c.b, s1) };
  if (c.t === 'arc' || c.t === 'ell') { const w = c.a1 - c.a0; return { ...c, a0: c.a0 + w * s0, a1: c.a0 + w * s1 }; }
  const n = spansOf(c), out = [];
  for (let i = Math.floor(s0 * n + 1e-12); i < n && i < s1 * n - 1e-12; i++) {
    const u0 = Math.max(0, s0 * n - i), u1 = Math.min(1, s1 * n - i);
    const cut = cutSpan(c.p.slice(i * 3, i * 3 + 4), u0, u1);
    out.push(...(out.length ? cut.slice(1) : cut));
  }
  return out.length ? { ...c, p: out } : { ...c, p: [pointAt(c, s0), pointAt(c, s0), pointAt(c, s1), pointAt(c, s1)] };
}

function cutSpan(p, u0, u1) {
  const split = (q, u) => { const a = lerp(q[0], q[1], u), b = lerp(q[1], q[2], u), c = lerp(q[2], q[3], u), d = lerp(a, b, u), e = lerp(b, c, u), f = lerp(d, e, u); return [[q[0], a, d, f], [f, e, c, q[3]]]; };
  const right = u0 > 0 ? split(p, u0)[1] : p;
  return u1 < 1 ? split(right, (u1 - u0) / (1 - u0))[0] : right;
}

/** Points along a curve, close enough that chords leave it by less than tol. */
export function polyline(c, tol = 0.01) {
  if (c.t === 'line') return [c.a, c.b];
  let n;
  if (c.t === 'bez') n = spansOf(c) * Math.max(2, Math.min(16, Math.ceil(Math.sqrt(reach(c) / Math.max(tol, 1e-9)) / 2)));
  else { const r = c.t === 'arc' ? c.r : c.rx; n = Math.max(2, Math.ceil((c.a1 - c.a0) / Math.max(0.05, Math.min(0.5, Math.sqrt(8 * tol / Math.max(r, 1e-9)))))); }
  return Array.from({ length: n + 1 }, (_, i) => pointAt(c, i / n));
}
/** How far the control points of the widest span lie from its chord. */
function reach(c) {
  let m = 0;
  for (let i = 0; i + 3 < c.p.length; i += 3) for (const q of [c.p[i + 1], c.p[i + 2]]) m = Math.max(m, distToLine(q, c.p[i], c.p[i + 3]));
  return m;
}
const distToLine = (p, a, b) => { const l = dist2(a, b); return l < 1e-12 ? dist2(p, a) : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l; };

export function lengthOf(c) {
  if (c.t === 'line') return dist2(c.a, c.b);
  if (c.t === 'arc') return c.r * (c.a1 - c.a0);
  const p = polyline(c, 0.05);
  let l = 0;
  for (let i = 1; i < p.length; i++) l += dist2(p[i - 1], p[i]);
  return l;
}

/** The box around curves: { minX, maxX, minY, maxY }, null for none. */
export function boxOf(curves) {
  const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const put = p => { if (p[0] < b.minX) b.minX = p[0]; if (p[0] > b.maxX) b.maxX = p[0]; if (p[1] < b.minY) b.minY = p[1]; if (p[1] > b.maxY) b.maxY = p[1]; };
  for (const c of curves) {
    put(pointAt(c, 0)); put(pointAt(c, 1));
    if (c.t === 'bez') { for (const p of polyline(c, 1e-3)) put(p); continue; }
    if (c.t === 'line') continue;
    // where the tangent is upright or level
    const [ax, ay] = c.t === 'arc' ? [0, Math.PI / 2] : [Math.atan2(-c.ry * Math.sin(c.rot), c.rx * Math.cos(c.rot)), Math.atan2(c.ry * Math.cos(c.rot), c.rx * Math.sin(c.rot))];
    for (const a of [ax, ax + Math.PI, ay, ay + Math.PI]) if (wrap(a - c.a0) < c.a1 - c.a0) put(pointAt(c, wrap(a - c.a0) / (c.a1 - c.a0)));
  }
  return b.minX <= b.maxX ? b : null;
}

/** The nearest point of a curve: { d, s }. */
export function nearestOn(c, p) {
  if (c.t === 'line') {
    const d = [c.b[0] - c.a[0], c.b[1] - c.a[1]], l = d[0] * d[0] + d[1] * d[1], s = l ? Math.min(1, Math.max(0, ((p[0] - c.a[0]) * d[0] + (p[1] - c.a[1]) * d[1]) / l)) : 0;
    return { d: dist2(p, lerp(c.a, c.b, s)), s };
  }
  if (c.t === 'arc') {
    const w = c.a1 - c.a0, a = wrap(Math.atan2(p[1] - c.c[1], p[0] - c.c[0]) - c.a0);
    if (a <= w) return { d: Math.abs(dist2(p, c.c) - c.r), s: a / w };
    const e = [dist2(p, pointAt(c, 0)), dist2(p, pointAt(c, 1))];
    return e[0] < e[1] ? { d: e[0], s: 0 } : { d: e[1], s: 1 };
  }
  const n = c.t === 'bez' ? spansOf(c) * 8 : 48;
  let best = 0, d = Infinity;
  for (let i = 0; i <= n; i++) { const q = dist2(p, pointAt(c, i / n)); if (q < d) { d = q; best = i / n; } }
  for (let h = 1 / n; h > 1e-9; h /= 2) for (const s of [best - h, best + h]) if (s >= 0 && s <= 1) { const q = dist2(p, pointAt(c, s)); if (q < d) { d = q; best = s; } }
  return { d, s: best };
}

/** The pieces of a curve where inside(point) is negative (a signed distance: a circle, a half plane). hints: more places (s) to look at, for a line that only just enters. */
export function clipCurve(c, inside, hints = []) {
  const n = c.t === 'line' ? 4 : c.t === 'bez' ? spansOf(c) * 6 : 72, at = s => inside(pointAt(c, s));
  const stops = [...Array.from({ length: n + 1 }, (_, i) => i / n), ...hints].sort((a, b) => a - b), cuts = [0];
  let v = at(stops[0]);
  for (let i = 1; i < stops.length; i++) {
    const w = at(stops[i]);
    if ((v < 0) !== (w < 0)) {
      let lo = stops[i - 1], hi = stops[i];
      for (let k = 0; k < 44; k++) { const m = (lo + hi) / 2; if ((at(m) < 0) === (v < 0)) lo = m; else hi = m; }
      cuts.push((lo + hi) / 2);
    }
    v = w;
  }
  cuts.push(1);
  const out = [];
  for (let i = 1; i < cuts.length; i++) if (cuts[i] - cuts[i - 1] > 1e-9 && at((cuts[i] + cuts[i - 1]) / 2) < 0) out.push(pieceOf(c, cuts[i - 1], cuts[i]));
  return out;
}
export const clipToCircle = (c, m, r) => clipCurve(c, p => dist2(p, m) - r, [nearestOn(c, m).s]);

/** A curve moved, scaled and turned upside down: the view (y up) on the sheet (y down). m: { k, x, y } – sheet = x + k·px, y − k·py. */
export function toSheet(c, m) {
  const P = p => [m.x + m.k * p[0], m.y - m.k * p[1]];
  if (c.t === 'line') return { ...c, a: P(c.a), b: P(c.b) };
  if (c.t === 'arc') return { ...c, c: P(c.c), r: c.r * m.k, a0: -c.a1, a1: -c.a0 };
  if (c.t === 'ell') return { ...c, c: P(c.c), rx: c.rx * m.k, ry: c.ry * m.k, rot: -c.rot, a0: -c.a1, a1: -c.a0 };
  return { ...c, p: c.p.map(P) };
}

/** The curve c + cos(a)·x + sin(a)·y for a from a0 to a1 (a circle of the space seen from anywhere): an arc, a piece of an ellipse or, seen from the edge, a line. null: a point. */
export function conic(c, x, y, a0, a1) {
  const turn = 0.5 * Math.atan2(2 * (x[0] * y[0] + x[1] * y[1]), x[0] * x[0] + x[1] * x[1] - y[0] * y[0] - y[1] * y[1]), k = Math.cos(turn), s = Math.sin(turn);
  const p = [k * x[0] + s * y[0], k * x[1] + s * y[1]], q = [k * y[0] - s * x[0], k * y[1] - s * x[1]], rx = Math.hypot(...p), ry = Math.hypot(...q);
  if (rx < 1e-12) return null;
  let from = a0 - turn, to = a1 - turn;
  if (ry < rx * 1e-6) {
    // from the edge: there and back on one line
    let lo = Math.min(Math.cos(from), Math.cos(to)), hi = Math.max(Math.cos(from), Math.cos(to));
    if (Math.floor(to / TAU) > Math.floor(from / TAU) || Math.abs(Math.cos(from) - 1) < 1e-15) hi = 1;
    if (Math.floor((to - Math.PI) / TAU) > Math.floor((from - Math.PI) / TAU)) lo = -1;
    return hi - lo < 1e-12 ? null : { t: 'line', a: [c[0] + p[0] * lo, c[1] + p[1] * lo], b: [c[0] + p[0] * hi, c[1] + p[1] * hi] };
  }
  if (p[0] * q[1] - p[1] * q[0] < 0) [from, to] = [-to, -from];
  const rot = Math.atan2(p[1], p[0]);
  return Math.abs(rx - ry) < 1e-7 * rx ? { t: 'arc', c, r: (rx + ry) / 2, a0: from + rot, a1: to + rot } : { t: 'ell', c, rx, ry, rot, a0: from, a1: to };
}

/** Smooth spans through points: every inner tangent is the one of the circle through its neighbours. Works for points of the plane and of the space; returns [p0, c, c, p1, …]. */
export function throughPoints(pts, closed = false) {
  const n = pts.length, D = pts[0].length, sub = (a, b) => a.map((v, i) => v - b[i]), len = v => Math.hypot(...v), norm = v => { const l = len(v) || 1; return v.map(x => x / l); };
  if (n === 2) return [pts[0], mix(pts[0], pts[1], 1 / 3), mix(pts[0], pts[1], 2 / 3), pts[1]];
  const at = i => pts[closed ? (i + n - 1) % (n - 1) : i];
  const tangent = i => {
    const [a, b, c] = closed ? [at(i - 1), pts[i], at(i + 1)] : i === 0 ? [pts[0], pts[1], pts[2]] : i === n - 1 ? [pts[n - 3], pts[n - 2], pts[n - 1]] : [at(i - 1), pts[i], at(i + 1)];
    const u = sub(b, a), v = sub(c, b), lu = len(u) || 1e-12, lv = len(v) || 1e-12;
    // the derivative of the parabola through the three points, at the first, the middle or the last of them
    const du = u.map(x => x / lu), dv = v.map(x => x / lv), w = Array.from({ length: D }, (_, k) => (du[k] * lv + dv[k] * lu) / (lu + lv));
    if (!closed && i === 0) return norm(du.map((x, k) => 2 * x - w[k]));
    if (!closed && i === n - 1) return norm(dv.map((x, k) => 2 * x - w[k]));
    return norm(w);
  };
  return withTangents(pts, pts.map((_, i) => tangent(i)));
}

/** Smooth spans through points with known tangents (unit vectors), in the plane or in the space. */
export function withTangents(pts, T) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const chord = Math.hypot(...pts[i].map((v, k) => v - pts[i - 1][k])), cos = Math.max(-1, Math.min(1, T[i - 1].reduce((s, v, k) => s + v * T[i][k], 0)));
    // the handles of an arc with this chord and this turn
    const h = chord / (3 * Math.cos(Math.min(Math.acos(cos), Math.PI * 0.9) / 4) ** 2);
    out.push(pts[i - 1].map((v, k) => v + T[i - 1][k] * h), pts[i].map((v, k) => v - T[i][k] * h), pts[i]);
  }
  return out;
}
const mix = (a, b, s) => a.map((v, i) => v + (b[i] - v) * s);

/** A curve as cubic spans [p0, c, c, p1] (PDF knows nothing else; a quarter of a circle is off by less than 0.03 %). */
export function toBeziers(c) {
  if (c.t === 'line') return [[c.a, lerp(c.a, c.b, 1 / 3), lerp(c.a, c.b, 2 / 3), c.b]];
  if (c.t === 'bez') return Array.from({ length: spansOf(c) }, (_, i) => c.p.slice(i * 3, i * 3 + 4));
  const n = Math.max(1, Math.ceil((c.a1 - c.a0) / (Math.PI / 4) - 1e-9)), w = (c.a1 - c.a0) / n, h = 4 / 3 * Math.tan(w / 4), e = c.t === 'arc' ? { c: c.c, rx: c.r, ry: c.r, rot: 0 } : c;
  const k = Math.cos(e.rot), s = Math.sin(e.rot), P = (x, y) => [e.c[0] + e.rx * x * k - e.ry * y * s, e.c[1] + e.rx * x * s + e.ry * y * k];
  return Array.from({ length: n }, (_, i) => {
    const a = c.a0 + w * i, b = a + w;
    return [P(Math.cos(a), Math.sin(a)), P(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), P(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), P(Math.cos(b), Math.sin(b))];
  });
}

// ---- every contour once ------------------------------------------------------------------------------------------------------------------------------------

const PRIORITY = { v: 0, t: 1, h: 2 };
const TAGS = ['e', 'f', 'g'];
const sameTags = (a, b) => a.s === b.s && TAGS.every(k => a[k] === b[k]);

/**
 * Curves that lie on each other are drawn once: what is visible wins over tangent edges and those over hidden ones, the nearer one (z) over the one behind. The pieces that are
 * left keep their tags (s: 'v' visible, 't' tangent, 'h' hidden; e, f, g: what they belong to). tol: closer than this is the same place.
 */
export function uniqueCurves(curves, tol) {
  const list = curves.map((c, i) => ({ c, i })).sort((a, b) => PRIORITY[a.c.s] - PRIORITY[b.c.s] || (a.c.z ?? 0) - (b.c.z ?? 0) || a.i - b.i).map(x => x.c), out = [];
  const groups = { line: [], arc: [], ell: [], bez: [] };
  // a carrier (the whole line, circle or ellipse) with the stretches of it that are taken
  const carrier = (kind, same, make) => { let g = groups[kind].find(same); if (!g) { g = { ...make(), taken: [], pieces: [] }; groups[kind].push(g); } return g; };
  const lay = (g, lo, hi, c, eps) => {
    let free = [[lo, hi]];
    for (const [a, b] of g.taken) free = free.flatMap(([x, y]) => (b <= x + eps || a >= y - eps ? [[x, y]] : [[x, a], [b, y]].filter(([p, q]) => q - p > eps)));
    for (const f of free) g.pieces.push({ from: f[0], to: f[1], c });
    g.taken.push([lo, hi]);
    g.taken.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const t of g.taken) { const last = merged[merged.length - 1]; if (last && t[0] <= last[1] + eps) last[1] = Math.max(last[1], t[1]); else merged.push([...t]); }
    g.taken = merged;
  };
  for (const c of list) {
    if (c.t === 'line') {
      const l = dist2(c.a, c.b);
      if (l < tol) continue;
      const u = [(c.b[0] - c.a[0]) / l, (c.b[1] - c.a[1]) / l];
      const off = (g, p) => Math.abs((p[0] - g.o[0]) * g.u[1] - (p[1] - g.o[1]) * g.u[0]);
      const g = carrier('line', x => Math.abs(x.u[0] * u[1] - x.u[1] * u[0]) < 0.02 && off(x, c.a) < tol && off(x, c.b) < tol, () => ({ o: c.a, u }));
      const at = p => (p[0] - g.o[0]) * g.u[0] + (p[1] - g.o[1]) * g.u[1], x = at(c.a), y = at(c.b);
      lay(g, Math.min(x, y), Math.max(x, y), c, tol);
    } else if (c.t === 'arc' || c.t === 'ell') {
      const near = (a, b) => dist2(a, b) < tol, r = c.t === 'arc' ? c.r : c.rx;
      const g = c.t === 'arc' ? carrier('arc', x => near(x.k.c, c.c) && Math.abs(x.k.r - c.r) < tol, () => ({ k: c }))
        : carrier('ell', x => near(x.k.c, c.c) && Math.abs(x.k.rx - c.rx) < tol && Math.abs(x.k.ry - c.ry) < tol && Math.abs(Math.sin(x.k.rot - c.rot)) * c.rx < tol, () => ({ k: c }));
      const eps = tol / Math.max(r, tol), turn = c.t === 'ell' && Math.cos(g.k.rot - c.rot) < 0 ? Math.PI : 0, from = wrap(c.a0 + turn), to = from + (c.a1 - c.a0);
      if (to - from > TAU - eps) lay(g, 0, TAU, c, eps);
      else if (to > TAU + eps) { lay(g, from, TAU, c, eps); lay(g, 0, to - TAU, c, eps); } else if (to - from > eps) lay(g, from, to, c, eps);
    } else {
      // free curves come from points: the same one of two faces is the same within a little more
      const loose = tol * 6, box = boxOf([c]), over = groups.bez.filter(x => x.box.minX <= box.maxX + loose && x.box.maxX >= box.minX - loose && x.box.minY <= box.maxY + loose && x.box.maxY >= box.minY - loose);
      let left = [c];
      if (over.length) {
        const n = Math.max(8, spansOf(c) * 3), taken = Array.from({ length: n }, (_, i) => { const p = pointAt(c, (i + 0.5) / n); return over.some(x => runsBy(x, p, loose)); });
        left = [];
        for (let i = 0; i < n; i++) if (!taken[i]) { const from = i; while (i < n && !taken[i]) i++; if (from === 0 && i === n) left.push(c); else if (i - from > 1) left.push(pieceOf(c, from / n, i / n)); }
      }
      if (left.length) groups.bez.push({ c, box, spans: Array.from({ length: spansOf(c) }, (_, i) => c.p.slice(i * 3, i * 3 + 4)) });
      out.push(...left);
    }
  }
  const join = (pieces, eps) => {
    const res = [];
    for (const p of pieces.sort((a, b) => a.from - b.from)) { const last = res[res.length - 1]; if (last && p.from <= last.to + eps && sameTags(last.c, p.c)) last.to = Math.max(last.to, p.to); else res.push({ ...p }); }
    return res;
  };
  for (const g of groups.line) for (const p of join(g.pieces, tol)) out.push({ ...p.c, a: [g.o[0] + g.u[0] * p.from, g.o[1] + g.u[1] * p.from], b: [g.o[0] + g.u[0] * p.to, g.o[1] + g.u[1] * p.to] });
  for (const g of [...groups.arc, ...groups.ell]) {
    const eps = tol / Math.max(g.k.r || g.k.rx, tol), list2 = join(g.pieces, eps), first = list2[0], last = list2[list2.length - 1];
    // the piece that runs through the start of the circle is one again
    if (list2.length > 1 && first.from < eps && last.to > TAU - eps && sameTags(first.c, last.c)) { list2.shift(); last.to += first.to; }
    for (const p of list2) {
      const { t, c, r, rx, ry, rot } = g.k, shape = t === 'arc' ? { t, c, r } : { t, c, rx, ry, rot }, whole = p.to - p.from > TAU - eps;
      out.push({ ...tagsOf(p.c), ...shape, a0: whole ? 0 : p.from, a1: whole ? TAU : p.to });
    }
  }
  return out;
}
/** Does a free curve pass a point within tol? Only the spans whose control points lie around it are looked at. */
function runsBy({ spans }, [x, y], tol) {
  for (const s of spans) {
    if (Math.min(s[0][0], s[1][0], s[2][0], s[3][0]) > x + tol || Math.max(s[0][0], s[1][0], s[2][0], s[3][0]) < x - tol || Math.min(s[0][1], s[1][1], s[2][1], s[3][1]) > y + tol || Math.max(s[0][1], s[1][1], s[2][1], s[3][1]) < y - tol) continue;
    if (nearestOn({ t: 'bez', p: s }, [x, y]).d < tol) return true;
  }
  return false;
}
const tagsOf = c => { const o = { s: c.s }; for (const k of [...TAGS, 'z']) if (c[k] !== undefined) o[k] = c[k]; return o; };

// ---- hatching --------------------------------------------------------------------------------------------------------------------------------------------------

/** Hatching of an area bounded by segments [a, b] (even-odd, in any order): parallel lines at an angle (degrees), spacing apart; returns segments [a, b]. */
export function hatch(segments, spacing, angle = 45) {
  const t = angle * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  // turned so that the hatching runs along x
  const rot = p => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c], back = p => [p[0] * c - p[1] * s, p[0] * s + p[1] * c], rows = new Map();
  for (const [a, b] of segments) {
    const p = rot(a), q = rot(b), lo = Math.min(p[1], q[1]), hi = Math.max(p[1], q[1]);
    for (let k = Math.ceil(lo / spacing - 1e-12); k * spacing < hi; k++) {
      const y = k * spacing;
      if ((p[1] <= y) === (q[1] <= y)) continue;
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push(p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
    }
  }
  const out = [];
  for (const [k, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > spacing * 1e-3) out.push([back([xs[i], k * spacing]), back([xs[i + 1], k * spacing])]);
  }
  return out;
}

/** Curves put in order: closed contours and open chains, every piece turned so that it starts where the one before it ended ({ curves, closed }). */
export function chainCurves(curves, tol = 1e-4) {
  const left = new Set(curves), out = [], ends = c => [pointAt(c, 0), pointAt(c, 1)];
  const reversed = c => (c.t === 'line' ? { ...c, a: c.b, b: c.a } : c.t === 'bez' ? { ...c, p: [...c.p].reverse() } : { ...c, back: !c.back });
  for (const c of curves) {
    if (!left.has(c)) continue;
    left.delete(c);
    if (isFull(c)) { out.push({ curves: [c], closed: true }); continue; }
    const chain = [c];
    let [start, end] = ends(c);
    for (let grown = true; grown && dist2(start, end) > tol;) {
      grown = false;
      for (const o of left) {
        const [a, b] = ends(o);
        if (isFull(o)) continue;
        if (dist2(a, end) < tol) { chain.push(o); end = b; } else if (dist2(b, end) < tol) { chain.push(reversed(o)); end = a; }
        else if (dist2(b, start) < tol) { chain.unshift(o); start = a; } else if (dist2(a, start) < tol) { chain.unshift(reversed(o)); start = b; } else continue;
        left.delete(o);
        grown = true;
        break;
      }
    }
    out.push({ curves: chain, closed: dist2(start, end) <= tol });
  }
  return out;
}
