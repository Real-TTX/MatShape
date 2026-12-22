/* MatShape – the notes of a drawing: dimensions (across, upright, along, between a line and a point, chains, from one base, ordinates), diameters, radii, angles, hole callouts, centre marks
   and lines, surface finish, geometric tolerances, datum letters, leaders, texts and balloons. Each is measured where it stands (drawing-model.js) and drawn as lines and lettering of
   the sheet; a note whose place is gone is drawn in the colour of a broken one with "?" instead of a number. No DOM.
     common: { id, kind, view (a view or a detail), … , pre, suf, tol: { k: sym | dev | lim | fit | basic | ref, up, lo, fit, unit (up and lo were typed in; none: the one of the sheet) }, places }
     lengths on the paper (off, to, t …) in millimetres
     h | v | a      { a, b (last place in the view), ra, rb (references), off, t }                      d      { la (line), rb (point) | lb (line), end, off, t }
     chain | base | ord  { dir: h | v, refs, pts, off }        dia | rad  { ref, c, r, angle, out }       angle { la, lb, at: [dx, dy] from the corner }
     hole { ref, c, to }        leader { text } | finish { rough, way } | gtol { sign, zone, unit, dia, mod, datums } | datum { letter } | balloon   with { ref | c, s, to }
     text { at (paper), text, size, bold }
     mark { ref, c }    axis { ref } | { la, lb }    detail { c, ref?, r, factor, at (paper), letter }  */

import { dist2, isFull, nearestOn, pointAt, unit2 } from './drawing-geom.js';
import { cross, dot, norm, sub } from './topo.js';
import { holeAt, holesOf } from './drawing-model.js';
import { textBox, widthOf, wrapped, write } from './drawing-text.js';

const SIZE = 3.5, ARROW = 2.8, HALF = 0.9;
/** The kinds that show a measured value. */
export const VALUED = new Set(['h', 'v', 'a', 'd', 'dia', 'rad', 'angle', 'chain', 'base', 'ord', 'hole']);

/** The pen of a note: everything it puts on the sheet carries its id. */
export function pen(prims, id = null, colour = null) {
  const put = p => { if (id) p.id = id; if (colour) p.col = colour; prims.push(p); };
  const line = (a, b, style = 'thin') => put({ k: 'curve', c: { t: 'line', a, b }, style });
  return {
    put, line,
    curve: (c, style = 'thin') => put({ k: 'curve', c, style }),
    tri: pts => put({ k: 'tri', pts }),
    text: (p, s, size = SIZE, o = {}) => write(put, p, s, size, o),
    arrow(tip, dir) { const n = [-dir[1], dir[0]]; put({ k: 'tri', pts: [tip, [tip[0] + dir[0] * ARROW + n[0] * HALF, tip[1] + dir[1] * ARROW + n[1] * HALF], [tip[0] + dir[0] * ARROW - n[0] * HALF, tip[1] + dir[1] * ARROW - n[1] * HALF]] }); },
  };
}

// ---- values with their tolerances ----------------------------------------------------------------------------------------------------------------------------------

const signed = (num, v, p) => (v === 0 ? '0' : (v > 0 ? '+' : '–') + num.raw(Math.abs(v), p));
/** The tolerance of a note in the unit of the sheet (that of an angle is in degrees everywhere). */
export const toleranceOf = (n, num) => (n.tol?.unit && n.kind !== 'angle' ? { ...n.tol, up: num.typed(n.tol.up, n.tol.unit), lo: num.typed(n.tol.lo, n.tol.unit), unit: num.unit } : n.tol);
/** Places of a tolerance: as many as it was typed with. */
const placesOf = v => Math.min(6, (String(v).split('.')[1] || '').length);

/** What stands at a dimension: { main, up, lo, box }. value in millimetres (or degrees); n: the note; sign: Ø, R … */
export function label(n, value, num, sign = '', angle = false) {
  const p = Number.isInteger(n.places) ? n.places : undefined, show = v => (angle ? num.angle(v, p) : num.length(v, p)), tol = toleranceOf(n, num), unit = angle ? 1 : num.toMm(1);
  const wrap = s => `${n.pre || ''}${sign}${s}${n.suf || ''}`, dev = v => signed(num, v, Math.max(placesOf(tol.up ?? 0), placesOf(tol.lo ?? 0)));
  if (value === null) return { main: wrap('?') };
  if (!tol?.k) return { main: wrap(show(value)) };
  if (tol.k === 'sym') return { main: wrap(`${show(value)} ±${num.raw(Math.abs(tol.up || 0), 6)}`) };
  if (tol.k === 'dev') return { main: wrap(show(value)), up: dev(tol.up || 0), lo: dev(tol.lo || 0) };
  if (tol.k === 'lim') { const q = Math.max(p ?? num.places, placesOf(tol.up ?? 0), placesOf(tol.lo ?? 0)), one = d => (angle ? num.angle(value + d, q) : num.length(value + d * unit, q)); return { main: '', up: wrap(one(tol.up || 0)), lo: wrap(one(tol.lo || 0)) }; }
  if (tol.k === 'fit') return { main: wrap(`${show(value)} ${tol.fit || ''}`.trimEnd()) };
  if (tol.k === 'basic') return { main: wrap(show(value)), box: true };
  if (tol.k === 'ref') return { main: `(${wrap(show(value))})` };
  return { main: wrap(show(value)) };
}
const small = SIZE * 0.7;
export const labelWidth = l => widthOf(l.main, SIZE) + (l.up !== undefined ? (l.main ? 0.8 : 0) + Math.max(widthOf(l.up, small), widthOf(l.lo, small)) : 0);

/** Writes a label with its middle at p (base line of the main text), turned by rot. */
function putLabel(g, p, l, rot = 0) {
  const w = labelWidth(l), a = rot * Math.PI / 180, u = [Math.cos(a), -Math.sin(a)], v = [-Math.sin(a), -Math.cos(a)], at = (x, y) => [p[0] + u[0] * x + v[0] * y, p[1] + u[1] * x + v[1] * y];
  if (l.up === undefined) g.text(p, l.main, SIZE, { anchor: 'middle', rot });
  else {
    const m = widthOf(l.main, SIZE), x = -w / 2 + m + (l.main ? 0.8 : 0);
    if (l.main) g.text(at(-w / 2, 0), l.main, SIZE, { rot });
    g.text(at(x, 2), l.up, small, { rot });
    g.text(at(x, -0.7), l.lo, small, { rot });
  }
  if (l.box) { const c = [at(-w / 2 - 1, -0.9), at(w / 2 + 1, -0.9), at(w / 2 + 1, 3.4), at(-w / 2 - 1, 3.4)]; c.forEach((q, i) => g.line(q, c[(i + 1) % 4])); }
}

// ---- linear ------------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * A dimension line between two points of the paper along u, off millimetres beside their middle, with extension lines, arrows and the label; t: the label moved along the line.
 * Small ones get their arrows from outside and the label beside them.
 */
export function linear(g, A, B, u, off, l, { t = 0, first = true } = {}) {
  const n = [-u[1], u[0]], mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], level = mid[0] * n[0] + mid[1] * n[1] + off;
  const onLine = X => { const s = level - (X[0] * n[0] + X[1] * n[1]); return [X[0] + n[0] * s, X[1] + n[1] * s]; }, A2 = onLine(A), B2 = onLine(B);
  for (const [X, X2, on] of [[A, A2, first], [B, B2, true]]) {
    const d = [X2[0] - X[0], X2[1] - X[1]], s = Math.hypot(...d);
    if (on && s > 1.5) { const w = [d[0] / s, d[1] / s]; g.line([X[0] + w[0] * 1.5, X[1] + w[1] * 1.5], [X2[0] + w[0] * 2, X2[1] + w[1] * 2]); }
  }
  const length = dist2(A2, B2), along = length > 1e-9 ? unit2([B2[0] - A2[0], B2[1] - A2[1]]) : u, width = labelWidth(l), tight = length < 2 * ARROW + 2, M = [(A2[0] + B2[0]) / 2, (A2[1] + B2[1]) / 2];
  // the label above the line, readable from below or from the right
  let rot = Math.atan2(-along[1], along[0]) * 180 / Math.PI;
  if (rot > 90.01) rot -= 180; if (rot < -89.99) rot += 180;
  if (Math.abs(rot) < 0.01) rot = 0;
  const up = [-Math.sin(rot * Math.PI / 180), -Math.cos(rot * Math.PI / 180)], reading = [Math.cos(rot * Math.PI / 180), -Math.sin(rot * Math.PI / 180)], way = along[0] * reading[0] + along[1] * reading[1] > 0 ? 1 : -1;
  const shift = t || (width + 1.5 > length ? length / 2 + (tight ? ARROW + 2 : 1.5) + width / 2 : 0), edge = Math.abs(shift) + width / 2;
  const lo = shift < 0 && edge > length / 2 ? edge : length / 2 + (tight ? ARROW + 2 : 0), hi = shift > 0 && edge > length / 2 ? edge : length / 2 + (tight ? ARROW + 2 : 0);
  g.line([M[0] - reading[0] * lo, M[1] - reading[1] * lo], [M[0] + reading[0] * hi, M[1] + reading[1] * hi]);
  const s = tight ? -1 : 1;
  g.arrow(A2, [along[0] * s, along[1] * s]);
  g.arrow(B2, [-along[0] * s, -along[1] * s]);
  putLabel(g, [M[0] + reading[0] * shift + up[0] * 1.2, M[1] + reading[1] * shift + up[1] * 1.2], l, rot);
  return { mid: M, reading, way };
}

/** Where a line meets the foot of a point of the space: the foot. */
const footOn = (P, A, B) => { const d = sub(B, A), s = dot(sub(P, A), d) / (dot(d, d) || 1); return A.map((v, i) => v + d[i] * s); };

/** The end of a line to the right (or, upright, the upper one) for 1, the other for -1; as a point of the space. */
function endOf(l, end) { const x = l.b[0] - l.a[0], y = l.b[1] - l.a[1], ahead = Math.abs(x) > 1e-6 ? x > 0 : y > 0; return ahead === end > 0 ? l.B : l.A; }

/**
 * What a linear note is about: { p, q (its two points in the view), value, sign }, or null when one is gone. The value is what the view shows: two edges at different depths are as far
 * apart as they are drawn. Only at a slant (isometric) the true distance means something.
 */
export function measure(n, v) {
  const value = (P, Q) => (v.iso ? Math.hypot(...sub(P, Q)) : dist2(v.to(P), v.to(Q)));
  if (n.kind === 'd') {
    const a = v.line(n.la), b = a && (n.lb ? v.line(n.lb) : v.point(n.rb));
    if (!b) return null;
    // between two lines at the end the dimension stands at (end: ±1, to the right or upwards), else in the middle
    const P = n.lb ? (n.end ? endOf(b, n.end) : b.A.map((x, i) => (x + b.B[i]) / 2)) : b.P, sign = n.lb && n.la.on === 'outline' && n.lb.on === 'outline' && a.x.i === b.x.i ? 'Ø' : '';
    if (v.iso) {
      if (n.lb && Math.hypot(...cross(norm(sub(a.B, a.A)), norm(sub(b.B, b.A)))) > 1e-4) return null;
      const Q = footOn(P, a.A, a.B);
      return { p: v.to(Q), q: v.to(P), value: value(P, Q), sign };
    }
    const u = unit2([a.b[0] - a.a[0], a.b[1] - a.a[1]]), q = v.to(P), s = (q[0] - a.a[0]) * u[0] + (q[1] - a.a[1]) * u[1], p = [a.a[0] + u[0] * s, a.a[1] + u[1] * s];
    if (n.lb) { const w = unit2([b.b[0] - b.a[0], b.b[1] - b.a[1]]); if (Math.abs(u[0] * w[1] - u[1] * w[0]) > 1e-4) return null; }
    return { p, q, value: dist2(p, q), sign };
  }
  const a = v.point(n.ra), b = v.point(n.rb);
  if (!a || !b) return null;
  const k = n.kind === 'h' ? 0 : 1;
  return { p: a.p, q: b.p, value: n.kind === 'a' || v.iso ? value(a.P, b.P) : Math.abs(b.p[k] - a.p[k]), sign: '' };
}

/** The angle between two lines seen in a view: { V (the corner in the view), a, b (directions), value (degrees between them) } or null. */
export function angleOf(n, v) {
  const a = v.line(n.la), b = v.line(n.lb);
  if (!a || !b) return null;
  const u = unit2([a.b[0] - a.a[0], a.b[1] - a.a[1]]), w = unit2([b.b[0] - b.a[0], b.b[1] - b.a[1]]), det = u[0] * w[1] - u[1] * w[0];
  if (Math.abs(det) < 1e-5) return null;
  const s = ((b.a[0] - a.a[0]) * w[1] - (b.a[1] - a.a[1]) * w[0]) / det, U = norm(sub(a.B, a.A)), W = norm(sub(b.B, b.A));
  return { V: [a.a[0] + u[0] * s, a.a[1] + u[1] * s], u, w, cos: v.iso ? dot(U, W) : u[0] * w[0] + u[1] * w[1], a, b };
}

// ---- one note ----------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * Draws a note. ctx: { prims, num (numbers of drawing-text.js), view(key) -> { v: ViewModel, p: placed } or null, scale: [a, b], threads, items: Map(owner -> number of the parts list),
 * colour (of a broken note) }. Returns 'ok', 'broken' (its place is gone) or 'off' (its view is not on the sheet).
 */
export function drawNote(n, ctx) {
  const { num } = ctx;
  if (n.kind === 'text') { const g = pen(ctx.prims, n.id), size = n.size || SIZE; wrapped(n.text, size, n.width || 400).forEach((s, i) => g.text([n.at[0], n.at[1] + i * size * 1.45], s, size, { bold: !!n.bold })); return 'ok'; }
  const at = ctx.view(n.view);
  if (!at) return 'off';
  const { v, p } = at, P = p.P, state = x => (x ? 'ok' : 'broken'), g = x => pen(ctx.prims, n.id, x ? null : ctx.colour);

  if ('hva'.includes(n.kind) || n.kind === 'd') {
    const m = measure(n, v), h = g(m), l = label(n, m ? m.value : null, num, m?.sign || ''), A = P(m ? m.p : n.a), B = P(m ? m.q : n.b);
    const along = () => { const d = [B[0] - A[0], B[1] - A[1]]; return Math.hypot(...d) > 1e-9 ? unit2(d) : [1, 0]; }, u = v.iso || n.kind === 'a' || n.kind === 'd' ? along() : n.kind === 'h' ? [1, 0] : [0, 1];
    linear(h, A, B, u, n.off ?? 10, l, { t: n.t || 0 });
    return state(m);
  }
  if (n.kind === 'dia' || n.kind === 'rad') {
    const c = v.circle(n.ref), h = g(c), C = P(c ? c.c : n.c), R = (c ? c.r : n.r) * p.k, a = n.angle ?? -Math.PI / 4, u = [Math.cos(a), Math.sin(a)], beyond = n.out ?? 8;
    const E = [C[0] + u[0] * R, C[1] + u[1] * R], out = [C[0] + u[0] * (R + beyond), C[1] + u[1] * (R + beyond)], right = u[0] >= 0, sign = n.kind === 'dia' ? 'Ø' : 'R', l = label(n, c ? (n.kind === 'dia' ? 2 : 1) * c.r : null, num, sign), w = labelWidth(l);
    if (n.kind === 'rad') { h.line(beyond >= 0 ? (R > 40 ? [E[0] - u[0] * 40, E[1] - u[1] * 40] : C) : out, beyond >= 0 ? out : E); h.arrow(E, [-u[0], -u[1]]); }
    else if (R < ARROW + 0.6) { h.line([C[0] + u[0] * R, C[1] + u[1] * R], out); h.arrow(E, u); }
    else { const F = [C[0] - u[0] * R, C[1] - u[1] * R]; h.line(F, out); h.arrow(E, [-u[0], -u[1]]); h.arrow(F, u); }
    h.line(out, [out[0] + (right ? 1 : -1) * (w + 2), out[1]]);
    putLabel(h, [out[0] + (right ? 1 : -1) * (w / 2 + 1), out[1] - 1], l);
    return state(c);
  }
  if (n.kind === 'angle') {
    const m = angleOf(n, v), h = g(m);
    if (!m) { const c = P(n.c || [0, 0]); h.line(c, [c[0] + n.at[0], c[1] + n.at[1]]); putLabel(h, [c[0] + n.at[0], c[1] + n.at[1] - 1], label(n, null, num, '', true)); return 'broken'; }
    const V = P(m.V), r = Math.max(4, Math.hypot(...n.at)), dirs = [m.u, m.w].map(q => [q[0], -q[1]]), x = unit2(n.at), det = dirs[0][0] * dirs[1][1] - dirs[0][1] * dirs[1][0];
    // the sector the note stands in: both lines turned so that it lies between them
    const s0 = (x[0] * dirs[1][1] - x[1] * dirs[1][0]) / det < 0 ? -1 : 1, s1 = (dirs[0][0] * x[1] - dirs[0][1] * x[0]) / det < 0 ? -1 : 1, U = dirs[0].map(q => q * s0), W = dirs[1].map(q => q * s1);
    const value = Math.acos(Math.max(-1, Math.min(1, m.cos * s0 * s1))) * 180 / Math.PI, l = label(n, value, num, '', true);
    let a0 = Math.atan2(U[1], U[0]), a1 = Math.atan2(W[1], W[0]);
    if (Math.sin(a1 - a0) < 0) [a0, a1] = [a1, a0];
    while (a1 < a0) a1 += Math.PI * 2;
    for (const [q, e] of [[U, m.a], [W, m.b]]) {
      // extension lines where the edge does not reach the arc
      const reach = [e.a, e.b].map(z => P(z)).map(z => (z[0] - V[0]) * q[0] + (z[1] - V[1]) * q[1]), hi = Math.max(...reach), lo = Math.min(...reach);
      if (hi < r - 0.5) h.line([V[0] + q[0] * (Math.max(hi, 0) + (hi > 0 ? 1.5 : 0)), V[1] + q[1] * (Math.max(hi, 0) + (hi > 0 ? 1.5 : 0))], [V[0] + q[0] * (r + 2), V[1] + q[1] * (r + 2)]);
      else if (lo > r + 0.5) h.line([V[0] + q[0] * (lo - 1.5), V[1] + q[1] * (lo - 1.5)], [V[0] + q[0] * (r - 2), V[1] + q[1] * (r - 2)]);
    }
    const tight = r * (a1 - a0) < 2 * ARROW + 2, more = tight ? (ARROW + 2) / r : 0, on = a => [V[0] + r * Math.cos(a), V[1] + r * Math.sin(a)], s = tight ? -1 : 1, half = ARROW / r / 2;
    h.curve({ t: 'arc', c: V, r, a0: a0 - more, a1: a1 + more });
    h.arrow(on(a0), [-Math.sin(a0 + half * s) * s, Math.cos(a0 + half * s) * s]);
    h.arrow(on(a1), [Math.sin(a1 - half * s) * s, -Math.cos(a1 - half * s) * s]);
    const mid = (a0 + a1) / 2, T = [V[0] + (r + 1.5) * Math.cos(mid), V[1] + (r + 1.5) * Math.sin(mid)], wide = labelWidth(l) / 2;
    putLabel(h, [T[0] + Math.cos(mid) * wide, T[1] + (Math.sin(mid) + 1) * SIZE * 0.36], l);
    return 'ok';
  }
  if (n.kind === 'chain' || n.kind === 'base' || n.kind === 'ord') {
    const found = n.refs.map(r => v.point(r)), h = g(found.every(Boolean)), i = n.dir === 'v' ? 1 : 0, u = i ? [0, 1] : [1, 0], list = found.map((f, k) => ({ p: f ? f.p : n.pts[k], ok: !!f }));
    const base = list[0], rows = n.kind === 'chain' ? [...list].sort((a, b) => a.p[i] - b.p[i]) : [base, ...list.slice(1).sort((a, b) => Math.abs(a.p[i] - base.p[i]) - Math.abs(b.p[i] - base.p[i]))], first = P(base.p), nrm = [-u[1], u[0]];
    const level = first[0] * nrm[0] + first[1] * nrm[1] + (n.off ?? 12), sgn = (n.off ?? 12) < 0 ? -1 : 1, value = (a, b) => (a.ok && b.ok ? Math.abs(b.p[i] - a.p[i]) : null);
    if (n.kind === 'ord') {
      for (const r of rows) {
        const X = P(r.p), s = level - (X[0] * nrm[0] + X[1] * nrm[1]), E = [X[0] + nrm[0] * s, X[1] + nrm[1] * s], w = Math.sign(s) || 1;
        if (Math.abs(s) > 1.5) h.line([X[0] + nrm[0] * w * 1.5, X[1] + nrm[1] * w * 1.5], E);
        const l = label(n, r === base ? 0 : value(base, r), num), wide = labelWidth(l) / 2 + 1;
        putLabel(h, i ? [E[0] + nrm[0] * w * wide, E[1] + 1.25] : [E[0] + 1.25, E[1] + w * wide], l, i ? 0 : 90);
      }
      return state(found.every(Boolean));
    }
    for (let k = 1; k < rows.length; k++) {
      const a = n.kind === 'chain' ? rows[k - 1] : base, b = rows[k], A = P(a.p), B = P(b.p), mid = (A[0] + B[0]) / 2 * nrm[0] + (A[1] + B[1]) / 2 * nrm[1];
      linear(h, A, B, u, level + (n.kind === 'base' ? sgn * 8 * (k - 1) : 0) - mid, label(n, value(a, b), num), { first: k === 1 || n.kind === 'base' });
    }
    return state(found.every(Boolean));
  }
  if (n.kind === 'mark') { const c = v.circle(n.ref); centreMark(g(c), P(c ? c.c : n.c), (c ? c.r : n.r || 1) * p.k); return state(c); }
  if (n.kind === 'axis') { const m = middleLine(n, v), h = g(m), [a, b] = (m || [n.a, n.b]).map(P); centreLine(h, a, b); return state(m); }
  if (n.kind === 'detail') return 'ok';       // laid out with the views (drawing-compose.js)

  // everything with a leader
  const T = target(n, v), h = g(T), end = tip(n, T, v, p), E = [end[0] + n.to[0], end[1] + n.to[1]], right = n.to[0] >= 0, s = right ? 1 : -1;
  const lead = (stop, dot3 = false) => {
    const d = unit2([stop[0] - end[0], stop[1] - end[1]]);
    if (dist2(end, stop) < 0.5) return;
    h.line(end, stop);
    if (dot3) h.curve({ t: 'arc', c: end, r: 0.6, a0: 0, a1: Math.PI * 2 }, 'visible'); else h.arrow(end, d);
  };
  const block = (lines, size = SIZE) => {
    const w = Math.max(...lines.map(x => widthOf(x, size)), 4), y = E[1] - 1 - (lines.length - 1) * size * 1.4;
    lead(E);
    h.line(E, [E[0] + s * (w + 2), E[1]]);
    lines.forEach((x, i) => h.text([E[0] + (right ? 1 : -(w + 1)), y + i * size * 1.4], x, size));
  };
  if (n.kind === 'hole') { block(T ? holeText(n, v, num, ctx.threads) : ['?']); return state(T); }
  if (n.kind === 'leader') { block(wrapped(n.text, SIZE, 120)); return state(T); }
  if (n.kind === 'finish') { lead(E); finish(h, E, n); return state(T); }
  if (n.kind === 'gtol') { lead(E); frame(h, E, n, right, num); return state(T); }
  if (n.kind === 'datum') {
    const d = dist2(end, E) > 0.5 ? unit2(n.to) : [0, -1], q = [-d[1], d[0]], back = [end[0] + d[0] * 2.6, end[1] + d[1] * 2.6];
    h.tri([end, [back[0] + q[0] * 1.5, back[1] + q[1] * 1.5], [back[0] - q[0] * 1.5, back[1] - q[1] * 1.5]]);
    const c = [E[0] + d[0] * 3.5, E[1] + d[1] * 3.5], r = 3.5;
    h.line(back, [c[0] - d[0] * r * Math.min(1 / Math.max(Math.abs(d[0]), 1e-6), 1 / Math.max(Math.abs(d[1]), 1e-6)), c[1] - d[1] * r * Math.min(1 / Math.max(Math.abs(d[0]), 1e-6), 1 / Math.max(Math.abs(d[1]), 1e-6))]);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], i, a) => { const [x2, y2] = a[(i + 1) % 4]; h.line([c[0] + x * r, c[1] + y * r], [c[0] + x2 * r, c[1] + y2 * r]); });
    h.text([c[0], c[1] + 1.4], n.letter || 'A', 4, { anchor: 'middle' });
    return state(T);
  }
  if (n.kind === 'balloon') {
    const r = 4.5, d = unit2(n.to), c = [E[0] + d[0] * r, E[1] + d[1] * r], owner = T?.owner, item = owner === undefined ? null : ctx.items?.get(owner);
    lead(E, !!T?.inside);
    h.curve({ t: 'arc', c, r, a0: 0, a1: Math.PI * 2 }, 'thin');
    h.text([c[0], c[1] + 1.4], item ? String(item) : '?', 4, { anchor: 'middle' });
    return state(T && item);
  }
  return 'off';
}

// ---- pieces ------------------------------------------------------------------------------------------------------------------------------------------------------

/** The cross of a centre: dash-dot lines a little over the circle. */
export function centreMark(g, C, R) { const r = R + 2; g.line([C[0] - r, C[1]], [C[0] + r, C[1]], 'center'); g.line([C[0], C[1] - r], [C[0], C[1] + r], 'center'); }
export function centreLine(g, a, b) { const l = dist2(a, b) || 1, u = [(b[0] - a[0]) / l * 2.5, (b[1] - a[1]) / l * 2.5]; g.line([a[0] - u[0], a[1] - u[1]], [b[0] + u[0], b[1] + u[1]], 'center'); }

/** The centre line of a note: the axis of a round face, or the middle between two lines or points. */
function middleLine(n, v) {
  if (n.ref) { const l = v.line(n.ref); return l && [l.a, l.b]; }
  const a = v.line(n.la), b = v.line(n.lb);
  if (!a || !b) return null;
  const turned = (a.b[0] - a.a[0]) * (b.b[0] - b.a[0]) + (a.b[1] - a.a[1]) * (b.b[1] - b.a[1]) < 0, half = (x, y) => [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2];
  return turned ? [half(a.a, b.b), half(a.b, b.a)] : [half(a.a, b.a), half(a.b, b.b)];
}

/** What a leader points at: { p (the place in the view), circle?, curve?, owner, inside } or null when it is gone. A leader that was put on nothing (no ref) stays where it is. */
function target(n, v) {
  if (!n.ref) return { p: n.c, inside: true };
  const x = v.geometry.find(n.ref);
  if (!x) return null;
  const c = v.circle(n.ref), owner = x.n;
  if (c?.whole && !n.ref.w) return { p: c.c, circle: c, x, owner };
  if (n.ref.w || x.kind === 'corner') { const q = v.point(n.ref); return q && { p: q.p, x, owner }; }
  // on an edge: at its share of the way, on what is seen of it
  if (x.kind === 'edge') { const i = x.i, list = v.curves.filter(k => k.e === i), s = n.s ?? 0.5; if (list.length) { const k = list.reduce((a, b) => (spanOf(b) > spanOf(a) ? b : a)); return { p: pointAt(k, s), x, owner }; } return { p: v.to(x.m), x, owner }; }
  const l = v.line(n.ref);
  return l ? { p: [l.a[0] + (l.b[0] - l.a[0]) * (n.s ?? 0.5), l.a[1] + (l.b[1] - l.a[1]) * (n.s ?? 0.5)], x, owner } : null;
}
const spanOf = c => dist2(pointAt(c, 0), pointAt(c, 1)) + (isFull(c) ? 1e9 : 0);

/** The end of a leader on the paper: on the rim of a circle, on the side the leader comes from. */
function tip(n, T, v, p) {
  if (!T) return p.P(n.c || [0, 0]);
  const C = p.P(T.p);
  if (!T.circle) return C;
  const u = unit2([n.to[0], n.to[1]]), r = T.circle.r * p.k;
  return [C[0] + u[0] * r, C[1] + u[1] * r];
}

/** The lines of a hole callout: 4× Ø6.6 ↧12, ⌴ Ø11 ↧6.4, ⌵ Ø12 × 90°, M6 … */
function holeText(n, v, num, threads = []) {
  const x = v.geometry.find(n.ref), h = x && holeAt(v.geometry, x.i), L = (r, q) => num.length(r, q);
  if (!x) return ['?'];
  const p = Number.isInteger(n.places) ? n.places : undefined;
  if (!h) return [`${n.pre || ''}Ø${L(2 * x.r, p)}${n.suf || ''}`];
  const same = holesOf(v.geometry).filter(o => o.like === h.like), names = new Set(v.geometry.faces[h.wall].names), t = threads.find(o => o.n === h.n && names.has(o.face)), count = n.count === false ? 1 : same.length;
  const deep = h.depth === null ? '' : ` ↧${L(h.depth, p)}`, tol = toleranceOf(n, num), fit = tol?.k === 'fit' ? ` ${tol.fit}` : tol?.k === 'sym' ? ` ±${num.raw(tol.up || 0, 6)}` : '';
  const lines = [`${n.pre || ''}${count > 1 ? `${count}× ` : ''}${t ? t.name : `Ø${L(2 * h.r, p)}`}${fit}${t ? (t.depth ? ` ↧${L(t.depth, p)}` : '') : deep}${n.suf || ''}`];
  if (t) lines.push(`Ø${L(2 * h.r, p)}${deep}`);
  if (h.bore) lines.push(`⌴ Ø${L(2 * h.bore.r, p)} ↧${L(h.bore.depth, p)}`);
  if (h.sink) lines.push(`⌵ Ø${L(2 * h.sink.r, p)} × ${num.angle(h.sink.angle, 1)}`);
  return lines;
}

/** The sign of a surface finish (ISO 21920): any way, material taken off ("cut"), material left ("keep"); the value stands under its bar. */
function finish(g, at, n) {
  const low = 5, high = 10.5, k = Math.tan(Math.PI / 6), X = (x, y) => [at[0] + x, at[1] - y], top = X(high * k, high), w = widthOf(n.rough || '', SIZE) + 2;
  g.line(at, X(-low * k, low));
  g.line(at, top);
  if (n.way === 'cut') g.line(X(-low * k, low), X(low * k, low));
  if (n.way === 'keep') g.curve({ t: 'arc', c: X(0, low * 2 / 3), r: low / 3, a0: 0, a1: Math.PI * 2 });
  if (n.rough) { g.line(top, [top[0] + w, top[1]]); g.text([top[0] + 1, top[1] + SIZE], n.rough, SIZE); }
}

export const TOLERANCES = { straightness: '⏤', flatness: '⏥', circularity: '○', cylindricity: '⌭', line: '⌒', surface: '⌓', parallelism: '⫽', perpendicularity: '⟂', angularity: '∠', position: '⌖', concentricity: '◎', symmetry: '⌯', runout: '↗', totalrunout: '⌰' };

/** The frame of a geometric tolerance (ISO 1101): sign, zone, datums. */
function frame(g, at, n, right, num) {
  const H = 7, cells = [TOLERANCES[n.sign] || TOLERANCES.position, `${n.dia ? 'Ø' : ''}${num.raw(num.typed(Number(n.zone) || 0, n.unit), 6)}${n.mod ? { M: 'Ⓜ', L: 'Ⓛ', P: 'Ⓟ' }[n.mod] || '' : ''}`, ...(n.datums || []).filter(Boolean)], widths = cells.map(c => Math.max(H, widthOf(c, SIZE) + 3)), W = widths.reduce((a, b) => a + b, 0);
  let x = right ? at[0] : at[0] - W;
  const y0 = at[1] - H / 2, y1 = at[1] + H / 2;
  g.line([x, y0], [x + W, y0]); g.line([x, y1], [x + W, y1]); g.line([x, y0], [x, y1]);
  cells.forEach((c, i) => { g.text([x + widths[i] / 2, at[1] + 1.25], c, SIZE, { anchor: 'middle' }); x += widths[i]; g.line([x, y0], [x, y1]); });
}

// ---- keeping up with the model ----------------------------------------------------------------------------------------------------------------------------------

/** What a leader can hold on to at a point of a view: { ref, c, s (its share of an edge) }; pick: from ViewModel.curve or .snap, null: nothing. */
export function gripOf(v, pick, q) {
  if (!pick) return { ref: null, c: q };
  const ref = pick.ref();
  if (!ref) return { ref: null, c: q };
  if (pick.p) return { ref, c: pick.p };
  if (v.circle(ref)?.whole) return { ref, c: v.to(pick.edge.c) };
  if (pick.edge) { const k = v.curves.filter(x => x.e === pick.c.e).reduce((a, b) => (spanOf(b) > spanOf(a) ? b : a)); return { ref, c: q, s: Math.round(nearestOn(k, q).s * 1e4) / 1e4 }; }
  const l = v.line(ref), w = [l.b[0] - l.a[0], l.b[1] - l.a[1]];
  return { ref, c: q, s: Math.round(((q[0] - l.a[0]) * w[0] + (q[1] - l.a[1]) * w[1]) / (w[0] ** 2 + w[1] ** 2 || 1) * 1e4) / 1e4 };
}

const REFS = ['ra', 'rb', 'la', 'lb', 'ref'];

/**
 * A note with everything as it is now: its references with the present places, and the places it is drawn at when it is broken one day. A note of a drawing of before gets its references here,
 * when there is something at its places. Notes that are broken stay as they are.
 */
export function renewed(n, v) {
  const out = { ...n };
  if ('hva'.includes(n.kind) && !n.ra && !n.rb) { const ra = v.pointNear(n.a), rb = v.pointNear(n.b); if (!ra || !rb) return n; Object.assign(out, { ra, rb }); }
  if (n.kind === 'dia' && !n.ref) { out.ref = v.circleNear(n.c, n.r); if (!out.ref) return n; }
  if (n.kind === 'detail' && !n.ref) { const near = v.snap(n.c, n.r); if (near) Object.assign(out, { ref: near.ref(), by: [n.c[0] - near.p[0], n.c[1] - near.p[1]] }); }
  if (REFS.some(k => out[k] && !v.geometry.find(out[k])) || out.refs?.some(r => !v.geometry.find(r))) return n;
  for (const k of REFS) if (out[k]) out[k] = v.geometry.renew(out[k]);
  if (out.refs) { out.refs = out.refs.map(r => v.geometry.renew(r)); const found = out.refs.map(r => v.point(r)); if (found.every(Boolean)) out.pts = found.map(f => f.p); }
  if ('hvad'.includes(n.kind)) { const m = measure(out, v); if (m) Object.assign(out, { a: m.p, b: m.q }); }
  else if (n.kind === 'dia' || n.kind === 'rad' || n.kind === 'mark') { const c = v.circle(out.ref); if (c) Object.assign(out, { c: c.c, r: c.r }); }
  else if (n.kind === 'angle') { const m = angleOf(out, v); if (m) out.c = m.V; }
  else if (n.kind === 'axis') { const m = middleLine(out, v); if (m) [out.a, out.b] = m; }
  else if (n.kind === 'detail' && out.ref) { const p = v.point(out.ref); if (p) out.c = [p.p[0] + (out.by?.[0] || 0), p.p[1] + (out.by?.[1] || 0)]; }
  else if (out.ref) { const T = target(out, v); if (T) out.c = T.p; }
  return out;
}

// ---- finding a note under the pointer ------------------------------------------------------------------------------------------------------------------------------

/** The id of the note nearest to a point of the paper within tol, or null. */
export function noteAt(prims, q, tol) {
  let best = null, bd = tol;
  for (const p of prims) {
    if (!p.id) continue;
    let d = Infinity;
    if (p.k === 'curve') d = nearestOn(p.c, q).d;
    else if (p.k === 'tri') d = Math.min(...p.pts.map(x => dist2(x, q)));
    else { const b = textBox(p), dx = q[0] - b.c[0], dy = q[1] - b.c[1], x = dx * Math.cos(b.rot) - dy * Math.sin(b.rot), y = dx * Math.sin(b.rot) + dy * Math.cos(b.rot); d = Math.hypot(Math.max(0, Math.abs(x) - b.w), Math.max(0, Math.abs(y) - b.h)); }
    if (d < bd) { bd = d; best = p.id; }
  }
  return best;
}
