/* MatShape – the equations of the sketch: the numbers of the entities as unknowns, and what every kind of constraint demands of them. sketchsolve.js solves them.

   A constraint: { id, type, refs, value?, at?, flip?, inside?, ends?, n?, off?, driven? } (off: place of the value, driven: a dimension that only shows its value).
   A reference is a point { e: entityId, k } or a curve { e: entityId }. The points by k:
     a b      the ends of a line (corners of a rect), the first and last point of a spline      s e    the start and end of an arc
     c        the centre (circle, arc, polygon, ellipse)      p    a point      m    the middle of a line or an arc
     p1 p2 …  the points of a spline between its ends          x0 x1 y0 y1   the ends of the axes of an ellipse (its half axes are distances from c to x0 and y0)
     x        with e2: the virtual corner, where the lines e and e2 meet when they are taken on ({ e, e2, k: 'x' }; it stays when a fillet or chamfer cuts the corner off)
     { e: 'origin', k: 'p' }  the origin of the sketch

   How an equation is made: ports give the numbers it needs (a point, a direction, a radius …) from the unknowns and hand its derivatives back to them (the chain rule);
   the equation itself is a small function of these numbers. All residuals are lengths in mm (an angle counts as what it moves at the end of the line), so one tolerance fits.
   Sides are taken from the geometry as it is: a distance to a line stays on its side, a tangent stays smooth or stays a cusp – values may change a lot and nothing turns
   over. The derivatives are nowhere 0 or undefined where a sketch can be (two parallel lines made perpendicular, a point on a line that gets a distance to it). */

import { minimize, worst } from './lsq.js';
import { TAU, awayFrom, cross, curveAt, dist, dot, endOf, isRound, lengthOf, paramOf, sub, sweepOf } from './sketchcurves.js';

export const ORIGIN = 'origin';

/** The kinds of constraints and dimensions; dimension: has a value, angle: in degrees. */
export const CONSTRAINTS = {
  coincident: { glyph: '•' },        // 2 points; a point and a curve (= onCurve); 2 lines (one runs in the other), 2 circles or arcs (the same circle)
  onCurve: { glyph: '•' },           // point, curve
  horizontal: { glyph: 'H' },        // a line, an ellipse (its axis), or 2 points
  vertical: { glyph: 'V' },
  parallel: { glyph: '∥' },          // 2 lines (or ellipses: their axis)
  perpendicular: { glyph: '⊥' },
  tangent: { glyph: 'T' },           // any 2 curves, also the ends of splines
  normal: { glyph: '⟂' },            // a line across a curve at a right angle, or two curves crossing so
  equal: { glyph: '=' },             // 2 lines, 2 circles or arcs, 2 ellipses; or 4 points: the first two as far apart as the others
  concentric: { glyph: '◎' },
  midpoint: { glyph: 'M' },          // a point in the middle of a line or arc; or 3 points: the first in the middle of the others
  fix: { glyph: '⚓' },               // a point (at: [x, y]) or a whole entity (at: valuesOf; null = this number is free)
  symmetric: { glyph: '⇆' },         // 2 points or 2 curves of one kind, and the line; ends: the ends too, not only the curves
  lpattern: { glyph: '⋯' },          // copies in a row or grid: refs = the instances one after the other, each with all its entities; n: [along, across]
  cpattern: { dimension: true, angle: true },   // copies round a point: refs = [centre, the instances …]; value = the angle from one to the next
  distance: { dimension: true },     // 2 points, a point and a line, 2 lines
  hdistance: { dimension: true },
  vdistance: { dimension: true },
  length: { dimension: true },
  radius: { dimension: true },
  diameter: { dimension: true },
  angle: { dimension: true, angle: true },
  arclength: { dimension: true },
  offset: { dimension: true },       // pairs of curves: refs = [curve, its copy, curve, its copy …], all value apart
  width: { dimension: true },
  height: { dimension: true },
};

/** The points an entity offers to constraints. */
export function pointKeys(e) {
  switch (e.t) {
    case 'line': case 'rect': return ['a', 'b'];
    case 'circle': case 'polygon': return ['c'];
    case 'arc': return ['c', 's', 'e'];
    case 'point': return ['p'];
    case 'spline': return ['a', ...e.pts.slice(1, -1).map((_, i) => 'p' + (i + 1)), 'b'];
    case 'ellipse': return ['c', 'x0', 'x1', 'y0', 'y1'];
    default: return [];
  }
}

const isLine = e => e?.t === 'line';
const isWalk = e => e?.t === 'spline' || e?.t === 'ellipse';        // curves an equation follows with a parameter
const wrap = a => a - TAU * Math.round(a / TAU);

// ---- the numbers of an entity -------------------------------------------------------------------------------------------------------------

/** What the numbers of an entity are: x y places, r a length that stays positive, s e the angles of an arc, a another angle. */
const NUMBERS = { line: 'xyxy', rect: 'xyxy', circle: 'xyr', arc: 'xyrse', polygon: 'xyra', point: 'xy', ellipse: 'xyrra' };
const numbersOf = e => (e.t === 'spline' ? 'xy'.repeat(e.pts.length) : NUMBERS[e.t] || '');

/** The numbers of an entity in the order of the solver (angles in radians), as "fix" of a whole entity keeps them in at. */
export function valuesOf(e) {
  switch (e?.t) {
    case 'line': case 'rect': return [e.a[0], e.a[1], e.b[0], e.b[1]];
    case 'circle': return [e.c[0], e.c[1], e.r];
    case 'arc': return [e.c[0], e.c[1], e.r, e.a0, e.a1];
    case 'polygon': return [e.c[0], e.c[1], e.r, (e.rot || 0) * Math.PI / 180];
    case 'point': return [e.p[0], e.p[1]];
    case 'spline': return e.pts.flat();
    case 'ellipse': return [e.c[0], e.c[1], e.rx, e.ry, e.rot || 0];
    default: return [];
  }
}

/** The entity with other numbers. */
function withValues(e, v) {
  switch (e.t) {
    case 'line': case 'rect': return { ...e, a: [v[0], v[1]], b: [v[2], v[3]] };
    case 'circle': return { ...e, c: [v[0], v[1]], r: Math.abs(v[2]) };
    case 'arc': return { ...e, c: [v[0], v[1]], r: Math.abs(v[2]), a0: v[3], a1: v[4] };
    case 'polygon': return { ...e, c: [v[0], v[1]], r: Math.abs(v[2]), rot: v[3] * 180 / Math.PI };
    case 'point': return { ...e, p: [v[0], v[1]] };
    case 'spline': return { ...e, pts: e.pts.map((_, i) => [v[2 * i], v[2 * i + 1]]) };
    case 'ellipse': return { ...e, c: [v[0], v[1]], rx: Math.abs(v[2]), ry: Math.abs(v[3]), rot: v[4] };
    default: return e;
  }
}

/** A point of an entity by its key, or null. */
export function pointAt(e, k) {
  const polar = (r, a) => [e.c[0] + r * Math.cos(a), e.c[1] + r * Math.sin(a)];
  if (!e || !k) return null;
  switch (e.t) {
    case 'line': case 'rect': return k === 'a' ? e.a : k === 'b' ? e.b : k === 'm' ? [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2] : null;
    case 'circle': case 'polygon': return k === 'c' ? e.c : null;
    case 'arc': return k === 'c' ? e.c : k === 's' ? polar(e.r, e.a0) : k === 'e' ? polar(e.r, e.a1) : k === 'm' ? polar(e.r, e.a0 + sweepOf(e) / 2) : null;
    case 'point': return k === 'p' ? e.p : null;
    case 'spline': return e.pts[splineIndex(e, k)] || null;
    case 'ellipse': return k === 'c' ? e.c : k === 'x0' ? polar(e.rx, e.rot || 0) : k === 'x1' ? polar(-e.rx, e.rot || 0) : k === 'y0' ? polar(e.ry, (e.rot || 0) + Math.PI / 2) : k === 'y1' ? polar(-e.ry, (e.rot || 0) + Math.PI / 2) : null;
    default: return null;
  }
}
const splineIndex = (e, k) => (k === 'a' ? 0 : k === 'b' ? e.pts.length - 1 : /^p\d+$/.test(k || '') ? Number(k.slice(1)) : -1);

/** The point where two lines meet when they are taken on, or null (parallel). */
export function cornerOf(l, m) {
  if (!isLine(l) || !isLine(m)) return null;
  const d = sub(l.b, l.a), g = sub(m.b, m.a), den = cross(d, g);
  if (Math.abs(den) < 1e-9 * Math.hypot(...d) * Math.hypot(...g)) return null;
  const t = cross(sub(m.a, l.a), g) / den;
  return [l.a[0] + d[0] * t, l.a[1] + d[1] * t];
}

// ---- the unknowns --------------------------------------------------------------------------------------------------------------------------

/** All numbers of a sketch in one array x: the entities one after the other, then helpers that single equations need (where a curve is touched). */
export class System {
  constructor(entities) {
    this.entities = entities;
    this.byId = new Map();
    this.first = new Map();
    this.x = [];
    this.kind = [];
    this.fixed = [];             // geometry taken from the model (use: true, like "Use" of OnShape) is no unknown, so a big cut does not slow the solver down
    this.size = [];              // how far things move when the number changes by 1
    this.effort = [];            // the same for what should stay as it is: things rather move than change their radius or turn
    this.turn = [];              // for the start angle of an arc: what a1 - a0 lacks to its sweep
    this.end = [];               // for the parameter on a spline: where that ends
    for (const e of entities) {
      this.byId.set(e.id, e);
      this.first.set(e.id, this.x.length);
      const numbers = numbersOf(e), values = valuesOf(e);
      for (let i = 0; i < numbers.length; i++) {
        const angle = 'sea'.includes(numbers[i]);
        if (numbers[i] === 's') this.turn[this.x.length] = sweepOf(e) - (e.a1 - e.a0);
        this.push(values[i], numbers[i], !!e.use, angle ? Math.max(1e-6, e.r || Math.max(e.rx || 0, e.ry || 0)) : 1);
      }
    }
    this.delta = null;
    this.limit = this.limit.bind(this);
  }

  push(value, kind, fixed, size) { this.x.push(value); this.kind.push(kind); this.fixed.push(fixed); this.size.push(size); this.effort.push('xyu'.includes(kind) ? size : 3 * size); return this.x.length - 1; }

  /** The places of the numbers of an entity in x. */
  vars(id) { const e = this.byId.get(id), from = this.first.get(id); return e ? Array.from({ length: numbersOf(e).length }, (_, i) => from + i) : null; }

  /**
   * How much of a step may be taken at once: an angle turns by half a radian at most. A radius does not pass 0 and an arc does not turn inside out: there only their own
   * part of the step is cut, so that the others can go on and take over.
   */
  limit(x, vars, step) {
    const { kind, turn } = this, delta = this.delta?.length === x.length ? this.delta : (this.delta = new Float64Array(x.length));
    let k = 1;
    for (let i = 0; i < vars.length; i++) delta[vars[i]] = step[i];
    for (let i = 0; i < vars.length; i++) {
      const v = vars[i], d = step[i], what = kind[v];
      if (what === 'x' || what === 'y') continue;
      if (what === 'r') { if (x[v] > 0 && d < -0.6 * x[v]) step[i] = -0.6 * x[v]; continue; }
      if (what === 'u') { if (this.end[v]) step[i] = Math.max(-x[v], Math.min(this.end[v] - x[v], d)); continue; }
      if (what === 's' || what === 'e') {
        const s = what === 's' ? v : v - 1, sweep = x[s + 1] - x[s] + turn[s], change = delta[s + 1] - delta[s];
        const room = change < 0 ? sweep : TAU - sweep, cut = change ? (room > 1e-4 ? 0.6 * room / Math.abs(change) : 0) : 1;
        if (cut < 1) step[i] = d * cut;
      }
      if (Math.abs(step[i]) > 0.5) k = Math.min(k, 0.5 / Math.abs(step[i]));
    }
    for (let i = 0; i < vars.length; i++) delta[vars[i]] = 0;
    return k;
  }

  /** Do these entities have the numbers of x? */
  reads(entities, x) {
    return entities.length === this.entities.length && entities.every((e, i) => { const from = this.first.get(e.id); return e.id === this.entities[i].id && valuesOf(e).every((v, j) => v === x[from + j]); });
  }

  /** The entities with the numbers of x; the ones that did not change are the same objects. */
  write(x) {
    return this.entities.map(e => {
      const from = this.first.get(e.id), n = numbersOf(e).length;
      let changed = false;
      for (let i = from; i < from + n && !changed; i++) changed = x[i] !== this.x[i];
      return changed ? withValues(e, x.slice(from, from + n)) : e;
    });
  }

  // ---- ports: { n: how many numbers, vars, read(x, v, i): writes them to v from place i, pass(x, d, i, g, m): adds their derivatives d to the unknowns g at the places m } ----

  /** A point by its reference; null when it is not there. */
  point(ref) {
    if (!ref?.k) return null;
    if (ref.e === ORIGIN) return constant([0, 0]);
    const e = this.byId.get(ref.e);
    if (!e) return null;
    const at = this.first.get(e.id), n = i => at + i;
    if (ref.k === 'x') { const f = this.byId.get(ref.e2); return isLine(e) && isLine(f) && e !== f ? corner(this.vars(e.id), this.vars(f.id)) : null; }
    switch (e.t) {
      case 'line': case 'rect': return ref.k === 'a' ? direct([n(0), n(1)]) : ref.k === 'b' ? direct([n(2), n(3)]) : ref.k === 'm' ? middle([n(0), n(1), n(2), n(3)]) : null;
      case 'circle': case 'polygon': return ref.k === 'c' ? direct([n(0), n(1)]) : null;
      case 'arc':
        if (ref.k === 'c') return direct([n(0), n(1)]);
        if (ref.k === 'm') return arcMiddle([n(0), n(1), n(2), n(3), n(4)], this.turn[n(3)]);
        return ref.k === 's' ? polar(n(0), n(1), n(2), n(3)) : ref.k === 'e' ? polar(n(0), n(1), n(2), n(4)) : null;
      case 'point': return ref.k === 'p' ? direct([n(0), n(1)]) : null;
      case 'spline': { const i = splineIndex(e, ref.k); return i >= 0 && i < e.pts.length ? direct([n(2 * i), n(2 * i + 1)]) : null; }
      case 'ellipse': {
        const axis = { x0: [2, 0], x1: [2, Math.PI], y0: [3, Math.PI / 2], y1: [3, -Math.PI / 2] }[ref.k];
        return ref.k === 'c' ? direct([n(0), n(1)]) : axis ? polar(n(0), n(1), n(axis[0]), n(4), axis[1]) : null;
      }
      default: return null;
    }
  }

  line(e) { return direct(this.vars(e.id)); }
  centre(e) { const at = this.first.get(e.id); return direct([at, at + 1]); }
  number(e, i) { return direct([this.first.get(e.id) + i]); }

  /** Where a line points, or the first axis of an ellipse; null for others. */
  direction(e) {
    if (!e) return null;
    return isLine(e) ? heading(this.vars(e.id)) : e.t === 'ellipse' ? this.number(e, 4) : null;
  }
}

const constant = values => ({ n: values.length, vars: [], read(x, v, i) { for (let j = 0; j < values.length; j++) v[i + j] = values[j]; }, pass() {} });

const direct = vars => ({
  n: vars.length, vars,
  read(x, v, i) { for (let j = 0; j < vars.length; j++) v[i + j] = x[vars[j]]; },
  pass(x, d, i, g, m) { for (let j = 0; j < vars.length; j++) g[m[j]] += d[i + j]; },
});

const middle = vars => ({
  n: 2, vars,
  read(x, v, i) { v[i] = (x[vars[0]] + x[vars[2]]) / 2; v[i + 1] = (x[vars[1]] + x[vars[3]]) / 2; },
  pass(x, d, i, g, m) { g[m[0]] += d[i] / 2; g[m[2]] += d[i] / 2; g[m[1]] += d[i + 1] / 2; g[m[3]] += d[i + 1] / 2; },
});

/** The point at a radius and an angle (plus a fixed turn) from a centre. */
const polar = (cx, cy, r, a, turn = 0) => ({
  n: 2, vars: [cx, cy, r, a],
  read(x, v, i) { v[i] = x[cx] + x[r] * Math.cos(x[a] + turn); v[i + 1] = x[cy] + x[r] * Math.sin(x[a] + turn); },
  pass(x, d, i, g, m) {
    const c = Math.cos(x[a] + turn), s = Math.sin(x[a] + turn);
    g[m[0]] += d[i]; g[m[1]] += d[i + 1]; g[m[2]] += d[i] * c + d[i + 1] * s; g[m[3]] += x[r] * (d[i + 1] * c - d[i] * s);
  },
});

const arcMiddle = (vars, turn) => ({
  n: 2, vars,
  read(x, v, i) { const [cx, cy, r, s, e] = vars, a = (x[s] + x[e] + turn) / 2; v[i] = x[cx] + x[r] * Math.cos(a); v[i + 1] = x[cy] + x[r] * Math.sin(a); },
  pass(x, d, i, g, m) {
    const [, , r, s, e] = vars, a = (x[s] + x[e] + turn) / 2, c = Math.cos(a), sn = Math.sin(a), da = x[r] * (d[i + 1] * c - d[i] * sn) / 2;
    g[m[0]] += d[i]; g[m[1]] += d[i + 1]; g[m[2]] += d[i] * c + d[i + 1] * sn; g[m[3]] += da; g[m[4]] += da;
  },
});

/** The virtual corner of two lines: moving a line across itself moves the corner along the other one. */
const corner = (l, k) => ({
  n: 2, vars: [...l, ...k],
  read(x, v, i) { const c = meetOf(x, l, k); v[i] = c.p[0]; v[i + 1] = c.p[1]; },
  pass(x, d, i, g, m) {
    // n1·dX = the shift of line 1 at X, n2·dX = that of line 2: the derivatives d become multiples of n1 and n2
    const c = meetOf(x, l, k), [ux, uy] = c.u, [vx, vy] = c.v, det = ux * vy - uy * vx;
    const p = (d[i] * vx + d[i + 1] * vy) / det, q = (d[i] * ux + d[i + 1] * uy) / -det;
    g[m[0]] += p * -uy * (1 - c.t); g[m[1]] += p * ux * (1 - c.t); g[m[2]] += p * -uy * c.t; g[m[3]] += p * ux * c.t;
    g[m[4]] += q * -vy * (1 - c.s); g[m[5]] += q * vx * (1 - c.s); g[m[6]] += q * -vy * c.s; g[m[7]] += q * vx * c.s;
  },
});
function meetOf(x, l, k) {
  const ax = x[l[0]], ay = x[l[1]], cx = x[k[0]], cy = x[k[1]], L = Math.hypot(x[l[2]] - ax, x[l[3]] - ay) || 1e-12, M = Math.hypot(x[k[2]] - cx, x[k[3]] - cy) || 1e-12;
  const u = [(x[l[2]] - ax) / L, (x[l[3]] - ay) / L], v = [(x[k[2]] - cx) / M, (x[k[3]] - cy) / M];
  let den = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(den) < 1e-9) den = den < 0 ? -1e-9 : 1e-9;
  const wx = cx - ax, wy = cy - ay, t = (wx * v[1] - wy * v[0]) / den, s = (wx * u[1] - wy * u[0]) / den;
  return { p: [ax + u[0] * t, ay + u[1] * t], u, v, t: t / L, s: s / M };
}

/** The angle a line (its four numbers) points at. */
const heading = vars => ({
  n: 1, vars,
  read(x, v, i) { v[i] = Math.atan2(x[vars[3]] - x[vars[1]], x[vars[2]] - x[vars[0]]); },
  pass(x, d, i, g, m) {
    const dx = x[vars[2]] - x[vars[0]], dy = x[vars[3]] - x[vars[1]], l2 = Math.max(1e-18, dx * dx + dy * dy), k = d[i] / l2;
    g[m[0]] += k * dy; g[m[1]] -= k * dx; g[m[2]] -= k * dy; g[m[3]] += k * dx;
  },
});

/** An angle that is a number of the sketch, turned by a right angle: the direction of an arc at its end. */
const across = a => ({ n: 1, vars: [a], read(x, v, i) { v[i] = x[a] + Math.PI / 2; }, pass(x, d, i, g, m) { g[m[0]] += d[i]; } });

/** The direction of a circle at a point on it (point: a port, centre: its two numbers). */
const around = (point, centre) => ({
  n: 1, vars: [...point.vars, ...centre], w: new Float64Array(3), z: new Float64Array(3),
  read(x, v, i) { point.read(x, this.w, 0); v[i] = Math.atan2(this.w[1] - x[centre[1]], this.w[0] - x[centre[0]]) + Math.PI / 2; },
  pass(x, d, i, g, m) {
    point.read(x, this.w, 0);
    const dx = this.w[0] - x[centre[0]], dy = this.w[1] - x[centre[1]], k = d[i] / Math.max(1e-18, dx * dx + dy * dy), n = point.vars.length;
    this.z[0] = -k * dy; this.z[1] = k * dx; this.z[2] = 0;
    point.pass(x, this.z, 0, g, m);
    g[m[n]] += k * dy; g[m[n + 1]] -= k * dx;
  },
});

/** Numbers without derivatives of their own: they are measured by small differences. angles: which of them are angles. */
const measured = (n, vars, read, angles = []) => ({
  n, vars, read,
  pass(x, d, i, g, m) {
    const hi = new Float64Array(n), lo = new Float64Array(n);
    for (let j = 0; j < vars.length; j++) {
      const keep = x[vars[j]], h = 1e-6 * Math.max(1, Math.abs(keep));
      x[vars[j]] = keep + h; read(x, hi, 0);
      x[vars[j]] = keep - h; read(x, lo, 0);
      x[vars[j]] = keep;
      for (let q = 0; q < n; q++) if (d[i + q]) g[m[j]] += d[i + q] * (angles.includes(q) ? wrap(hi[q] - lo[q]) : hi[q] - lo[q]) / (2 * h);
    }
  },
});

// ---- small functions of numbers: the value, and with d the derivatives (times k) added to d ----------------------------------------------------

/** The signed distance of the point at p from the line at a (its four numbers). */
function offLine(v, d, p, a, k = 1) {
  const dx = v[a + 2] - v[a], dy = v[a + 3] - v[a + 1], l = Math.hypot(dx, dy) || 1e-12, ux = dx / l, uy = dy / l, wx = v[p] - v[a], wy = v[p + 1] - v[a + 1];
  if (d) {
    const t = (ux * wx + uy * wy) / l, nx = -uy * k, ny = ux * k;
    d[p] += nx; d[p + 1] += ny; d[a] -= nx * (1 - t); d[a + 1] -= ny * (1 - t); d[a + 2] -= nx * t; d[a + 3] -= ny * t;
  }
  return ux * wy - uy * wx;
}

/** How far the points at i and j are apart. */
function apart(v, d, i, j, k = 1) {
  const dx = v[i] - v[j], dy = v[i + 1] - v[j + 1], l = Math.hypot(dx, dy);
  if (d) { const ux = l > 1e-12 ? dx / l * k : k, uy = l > 1e-12 ? dy / l * k : 0; d[i] += ux; d[i + 1] += uy; d[j] -= ux; d[j + 1] -= uy; }
  return l;
}

/** A function without derivatives: they are measured. */
const byDifferences = (fn, n) => (v, d) => {
  const value = fn(v);
  if (d) for (let i = 0; i < n; i++) { const keep = v[i], h = 1e-6 * Math.max(1, Math.abs(keep)); v[i] = keep + h; const hi = fn(v); v[i] = keep - h; const lo = fn(v); v[i] = keep; d[i] += (hi - lo) / (2 * h); }
  return value;
};

/** An equation from ports and a function of their numbers. */
function row(sys, ports, fn) {
  const place = new Map(), vars = [];
  let total = 0;
  const from = ports.map(p => { const at = total; total += p.n; return at; });
  const maps = ports.map(p => p.vars.map(v => { if (sys.fixed[v]) return -1; if (!place.has(v)) { place.set(v, vars.length); vars.push(v); } return place.get(v); }));
  for (const m of maps) m.forEach((k, i) => { if (k < 0) m[i] = vars.length; });      // what is fixed goes to a place nobody reads
  const v = new Float64Array(total), d = new Float64Array(total);
  const read = x => { for (let i = 0; i < ports.length; i++) ports[i].read(x, v, from[i]); };
  return {
    vars, w: 1,
    f(x) { read(x); return fn(v, null); },
    grad(x, g) {
      read(x);
      d.fill(0);
      for (let i = 0; i <= vars.length; i++) g[i] = 0;
      fn(v, d);
      for (let i = 0; i < ports.length; i++) ports[i].pass(x, d, from[i], g, maps[i]);
    },
  };
}

// ---- which points are joined, which lie on which curve ------------------------------------------------------------------------------------------

/** The points that coincide and the points that lie on curves, from the constraints: a tangent at a joint is an equation of directions there (its distance is flat). */
export class Joints {
  constructor(constraints) {
    this.parent = new Map();
    this.on = new Map();
    const lies = (p, c) => { if (!this.on.has(c.e)) this.on.set(c.e, []); this.on.get(c.e).push(p); };
    for (const c of constraints || []) {
      if (c.driven || (c.type !== 'coincident' && c.type !== 'onCurve')) continue;
      const [p, q] = c.refs || [];
      if (p?.k && q?.k) this.parent.set(this.root(p), this.root(q));
      else if (p?.k && q?.e) lies(p, q);
      else if (q?.k && p?.e) lies(q, p);
    }
  }

  name(ref) { return ref.e + '.' + ref.k + (ref.e2 ? '.' + ref.e2 : ''); }
  root(ref) { let k = this.name(ref); while (this.parent.has(k) && this.parent.get(k) !== k) k = this.parent.get(k); return k; }

  /** The points known to lie on a curve: its own ends (own: true) and what was put on it. */
  of(e) {
    const own = e.t === 'line' ? ['a', 'b'] : e.t === 'arc' ? ['s', 'e'] : e.t === 'spline' ? pointKeys(e) : [];
    return [...own.map(k => ({ ref: { e: e.id, k }, own: true })), ...(this.on.get(e.id) || []).map(ref => ({ ref, own: false }))];
  }

  /** The points two curves have in common: [[point of the one, the same of the other]]. */
  shared(e, f) {
    const roots = new Map(this.of(f).map(q => [this.root(q.ref), q]));
    return this.of(e).map(p => [p, roots.get(this.root(p.ref))]).filter(p => p[1]);
  }
}

/** The direction of a curve at one of the points that lie on it. */
function directionAt(sys, e, at) {
  if (isLine(e)) return heading(sys.vars(e.id));
  const n = sys.vars(e.id);
  if (e.t === 'arc' && at.own) return across(at.ref.k === 's' ? n[3] : n[4]);
  if (isRound(e)) return around(sys.point(at.ref), [n[0], n[1]]);
  if (e.t === 'spline') {
    if (!at.own) return null;
    const i = splineIndex(e, at.ref.k), last = e.pts.length - 1;
    // the curve leaves its ends in the direction of the next point; between them it depends on the neighbours
    if (i === 0) return heading([n[0], n[1], n[2], n[3]]);
    if (i === last) return heading([n[2 * i - 2], n[2 * i - 1], n[2 * i], n[2 * i + 1]]);
    const from = Math.max(0, i - 2), to = Math.min(last, i + 2), vars = n.slice(2 * from, 2 * to + 2);
    return measured(1, vars, (x, v, j) => {
      const near = [];
      for (let q = 0; q < vars.length; q += 2) near.push([x[vars[q]], x[vars[q + 1]]]);
      const { d } = curveAt({ t: 'spline', pts: near }, i - from);
      v[j] = Math.atan2(d[1], d[0]);
    }, [0]);
  }
  if (e.t === 'ellipse') {
    const point = sys.point(at.ref), w = new Float64Array(2);
    return measured(1, [...new Set([...point.vars, ...n])], (x, v, j) => {
      point.read(x, w, 0);
      const c = Math.cos(x[n[4]]), s = Math.sin(x[n[4]]), dx = w[0] - x[n[0]], dy = w[1] - x[n[1]], p = (dx * c + dy * s) / (x[n[2]] * x[n[2]]), q = (dy * c - dx * s) / (x[n[3]] * x[n[3]]);
      v[j] = Math.atan2(p * s + q * c, p * c - q * s) + Math.PI / 2;
    }, [0]);
  }
  return null;
}

/** A spline or an ellipse followed by a parameter of its own (a new unknown): a port of three numbers, the point there and the direction; heading: the direction alone. */
function walkOn(sys, e, t) {
  const n = sys.vars(e.id), scale = Math.max(1e-6, lengthOf(e) / endOf(e)), at = sys.push(t, 'u', false, scale);
  if (e.t === 'spline') sys.end[at] = endOf(e);
  const now = x => (e.t === 'spline' ? { t: 'spline', pts: e.pts.map((_, i) => [x[n[2 * i]], x[n[2 * i + 1]]]) } : { t: 'ellipse', c: [x[n[0]], x[n[1]]], rx: x[n[2]], ry: x[n[3]], rot: x[n[4]] });
  const read = (x, v, i) => { const { p, d } = curveAt(now(x), x[at]); v[i] = p[0]; v[i + 1] = p[1]; v[i + 2] = Math.atan2(d[1], d[0]); };
  const walk = { ...measured(3, [...n, at], read, [2]), at }, w = new Float64Array(3);
  walk.heading = { ...walk, n: 1, read(x, v, i) { walk.read(x, w, 0); v[i] = w[2]; }, pass(x, d, i, g, m) { walk.pass(x, Float64Array.of(0, 0, d[i]), 0, g, m); } };
  return walk;
}

/** Puts the parameters of followed curves where the equations hold best while the geometry stays. */
function settle(sys, walks, rows) {
  const own = walks.map(w => w.at);
  minimize(rows.map(r => ({ vars: own.filter(v => r.vars.includes(v)), f: x => r.f(x) })).filter(r => r.vars.length), sys.x, { iterations: 40, limit: (x, vars, step) => { sys.limit(x, vars, step); return Math.min(1, 0.3 / Math.max(1e-9, ...step.map(Math.abs))); } });
}

// ---- the constraints ---------------------------------------------------------------------------------------------------------------------------

const CURVES_ONLY = ['parallel', 'perpendicular', 'concentric', 'equal', 'tangent', 'normal', 'length', 'radius', 'diameter', 'angle', 'arclength', 'offset', 'width', 'height'];

/**
 * The equations of a constraint: { rows, now?, turns? } or { error } ('gone': a reference is missing, 'kind': it does not fit these things).
 * dim: { v } the value of a dimension (mm or degrees), read whenever the equations are, so it can change in steps; now: what the dimension measures at present;
 * turns: lines that have to turn a good deal ({ e, rows: the same demand as an angle }): they should turn, not shrink. flip: the dimension goes to its other side.
 */
export function equations(sys, c, dim = { v: 0 }, joints = new Joints([c]), flip = false) {
  const refs = c.refs || [], [r1, r2, r3] = refs, x0 = sys.x;
  // where only a curve makes sense, a reference to one of its points means the curve
  const curve = r => (r && (!r.k || CURVES_ONLY.includes(c.type)) ? sys.byId.get(r.e) : undefined);
  const e1 = curve(r1), e2 = curve(r2);
  if (refs.some(r => r && r.e !== ORIGIN && (!sys.byId.get(r.e) || (r.e2 && !sys.byId.get(r.e2)) || (r.k && !sys.point(r))))) return { error: 'gone' };
  const P = r => sys.point(r), read = port => { const v = new Float64Array(port.n); port.read(x0, v, 0); return v; };
  const wrong = { error: 'kind' }, done = (...rows) => ({ rows });
  const eq = (ports, fn) => row(sys, ports, fn);
  const equal = (a, b, i = 0) => eq([a, b], (v, d) => { if (d) { d[i] = 1; d[a.n + i] = -1; } return v[i] - v[a.n + i]; });
  const samePoint = (a, b) => [equal(a, b, 0), equal(a, b, 1)];
  const lineLength = e => Math.max(1e-3, dist(e.a, e.b));
  const sign = value => (value < -1e-9 ? -1 : 1) * (flip ? -1 : 1);

  /** Two directions apart by one of the angles of options, by the one that is nearest now; reach: how long the arm is, to get mm. */
  const directions = (a, b, options, reach, lines = []) => {
    const now = read(a)[0] - read(b)[0];
    const target = options.reduce((best, o) => (Math.abs(wrap(now - o)) < Math.abs(wrap(now - best)) - 1e-9 ? o : best));
    const out = eq([a, b], (v, d) => { if (d) { d[0] = reach; d[1] = -reach; } return wrap(v[0] - v[1] - target) * reach; });
    return { rows: [out], turns: Math.abs(wrap(now - target)) > 0.17 ? lines.filter(isLine).map(e => ({ e })) : [] };
  };
  const ALONG = [0, Math.PI], ACROSS = [Math.PI / 2, -Math.PI / 2];

  const onLine = (p, line) => eq([p, sys.line(line)], (v, d) => offLine(v, d, 0, 2));
  const onRound = (p, e) => eq([p, sys.centre(e), sys.number(e, 2)], (v, d) => { if (d) d[4] = -1; return apart(v, d, 0, 2) - v[4]; });

  const putOn = (point, e) => {
    const p = P(point);
    if (point.e === e.id) return wrong;                       // a point of the curve itself
    if (isLine(e)) return done(onLine(p, e));
    if (isRound(e)) return done(onRound(p, e));
    if (e?.t === 'ellipse') {
      return done(eq([p, direct(sys.vars(e.id))], byDifferences(v => awayFrom({ t: 'ellipse', c: [v[2], v[3]], rx: v[4], ry: v[5], rot: v[6] })([v[0], v[1]]), 7)));
    }
    if (e?.t === 'spline') {
      const walk = walkOn(sys, e, paramOf(e, [...read(p)]));
      return done(eq([p, walk], (v, d) => { if (d) { d[0] = 1; d[2] = -1; } return v[0] - v[2]; }), eq([p, walk], (v, d) => { if (d) { d[1] = 1; d[3] = -1; } return v[1] - v[3]; }));
    }
    return wrong;
  };

  /** Two curves touch (across: cross at a right angle) at a place that is not known: one is followed until it does. */
  const contact = (e, f, across) => {
    if (!isWalk(e)) [e, f] = [f, e];
    if (!isWalk(e) || f.t === 'point' || f.t === 'rect') return wrong;
    // where that is nearly so now: near to the other curve and in the right direction. The best few places are tried
    const n = 96, end = endOf(e), away = f.t === 'spline' ? null : awayFrom(f), size = Math.max(1e-6, lengthOf(e) / 8), places = [];
    for (let i = 0; i <= n; i++) {
      const t = end * i / n, { p, d } = curveAt(e, t), s = isRound(f) ? 0 : paramOf(f, p), g = isRound(f) ? [f.c[1] - p[1], p[0] - f.c[0]] : curveAt(f, s).d;
      const gap = away ? Math.abs(away(p)) : dist(curveAt(f, s).p, p), turn = Math.abs(across ? dot(d, g) : cross(d, g)) / (Math.hypot(...d) * Math.hypot(...g) || 1);
      places.push({ t, s, score: gap / size + turn });
    }
    const starts = places.filter((p, i) => !(places[i - 1]?.score < p.score) && !(places[i + 1]?.score < p.score)).sort((a, b) => a.score - b.score).slice(0, 5);
    const walks = [walkOn(sys, e, starts[0].t)], options = across ? ACROSS : ALONG, reach = Math.max(1e-3, Math.min(size, isRound(f) ? f.r : size));
    if (isWalk(f)) walks.push(walkOn(sys, f, starts[0].s));
    const [walk, other] = walks, way = isLine(f) ? heading(sys.vars(f.id)) : isRound(f) ? around(walk, sys.vars(f.id).slice(0, 2)) : other.heading;
    const meets = isLine(f) ? [eq([walk, sys.line(f)], (v, d) => offLine(v, d, 0, 3))]
      : isRound(f) ? [eq([walk, sys.centre(f), sys.number(f, 2)], (v, d) => { if (d) d[5] = -1; return apart(v, d, 0, 3) - v[5]; })]
        : [equal(walk, other, 0), equal(walk, other, 1)];
    let best = null;
    for (const start of starts) {
      sys.x[walk.at] = start.t;
      if (other) sys.x[other.at] = start.s;
      const rows = [...meets, ...directions(walk.heading, way, options, reach).rows];
      settle(sys, walks, rows);
      const left = worst(rows, sys.x);
      if (!best || left < best.left - 1e-9) best = { rows, left, at: walks.map(w => sys.x[w.at]) };
      if (left < 1e-9) break;
    }
    walks.forEach((w, i) => { sys.x[w.at] = best.at[i]; });
    return { rows: best.rows };
  };

  /** Curves joined in a point: their directions there. The joint that fits best now, when there are two. */
  const atJoint = (e, f, options) => {
    let best = null;
    for (const [p, q] of joints.shared(e, f)) {
      const a = directionAt(sys, e, p), b = directionAt(sys, f, q);
      if (!a || !b) continue;
      const now = read(a)[0] - read(b)[0], off = Math.min(...options.map(o => Math.abs(wrap(now - o))));
      if (!best || off < best.off) best = { off, a, b };
    }
    if (!best) return null;
    const reach = Math.max(1e-3, Math.min(...[e, f].map(g => (isLine(g) ? lineLength(g) : isRound(g) ? g.r : lengthOf(g) / 4))));
    return directions(best.a, best.b, options, reach, [e, f]);
  };

  /** A point q is the mirror of p about a line: their middle on the line, their join across it. */
  const mirrored = (p, q, axis) => [
    eq([p, q, axis], (v, d) => {
      const w = [(v[0] + v[2]) / 2, (v[1] + v[3]) / 2, v[4], v[5], v[6], v[7]], g = d && [0, 0, 0, 0, 0, 0], value = offLine(w, g, 0, 2);
      if (d) { d[0] += g[0] / 2; d[1] += g[1] / 2; d[2] += g[0] / 2; d[3] += g[1] / 2; for (let i = 2; i < 6; i++) d[i + 2] += g[i]; }
      return value;
    }),
    eq([p, q, axis], (v, d) => {
      const dx = v[6] - v[4], dy = v[7] - v[5], l = Math.hypot(dx, dy) || 1e-12, ux = dx / l, uy = dy / l, wx = v[2] - v[0], wy = v[3] - v[1], along = wx * ux + wy * uy;
      if (d) { const gx = (wx - ux * along) / l, gy = (wy - uy * along) / l; d[0] -= ux; d[1] -= uy; d[2] += ux; d[3] += uy; d[4] -= gx; d[5] -= gy; d[6] += gx; d[7] += gy; }
      return along;
    })];

  /** An angle b is the mirror of a: a + b = twice the direction of the line; period: after which turn it is the same. */
  const mirroredAngle = (a, b, axis, reach, period = TAU) => eq([a, b, axis], (v, d) => { if (d) { d[0] = reach; d[1] = reach; d[2] = -2 * reach; } const w = v[0] + v[1] - 2 * v[2]; return (w - period * Math.round(w / period)) * reach; });

  switch (c.type) {
    case 'coincident':
      if (r1?.k && r2?.k) return done(...samePoint(P(r1), P(r2)));
      if (r1?.k && e2) return putOn(r1, e2);
      if (r2?.k && e1) return putOn(r2, e1);
      if (isLine(e1) && isLine(e2)) return done(onLine(P({ e: e2.id, k: 'a' }), e1), onLine(P({ e: e2.id, k: 'b' }), e1));
      if (isRound(e1) && isRound(e2)) return done(...samePoint(sys.centre(e1), sys.centre(e2)), equal(sys.number(e1, 2), sys.number(e2, 2)));
      return wrong;
    case 'onCurve':
      return r1?.k && e2 ? putOn(r1, e2) : r2?.k && e1 ? putOn(r2, e1) : wrong;
    case 'horizontal':
    case 'vertical': {
      const i = c.type === 'horizontal' ? 1 : 0;
      if (r1?.k && r2?.k) return done(equal(P(r1), P(r2), i));
      if (r2) return wrong;
      const level = constant([i ? 0 : Math.PI / 2]);
      if (e1?.t === 'ellipse') return directions(sys.direction(e1), level, ALONG, Math.max(e1.rx, e1.ry));
      if (!isLine(e1)) return wrong;
      const turned = directions(sys.direction(e1), level, ALONG, lineLength(e1), [e1]);
      return { rows: [equal(P({ e: e1.id, k: 'a' }), P({ e: e1.id, k: 'b' }), i)], turns: turned.turns.map(t => ({ ...t, rows: turned.rows })) };
    }
    case 'parallel':
    case 'perpendicular': {
      const a = sys.direction(e1), b = sys.direction(e2);
      if (!a || !b || e1 === e2) return wrong;
      const reach = Math.max(...[e1, e2].map(e => (isLine(e) ? lineLength(e) : Math.max(e.rx, e.ry))));
      return directions(a, b, c.type === 'parallel' ? ALONG : ACROSS, reach, [e1, e2]);
    }
    case 'equal':
      if (refs.length === 4 && refs.every(r => r?.k)) return done(eq(refs.map(P), (v, d) => apart(v, d, 0, 2) - apart(v, d, 4, 6, -1)));
      if (isLine(e1) && isLine(e2)) return done(eq([sys.line(e1), sys.line(e2)], (v, d) => apart(v, d, 2, 0) - apart(v, d, 6, 4, -1)));
      if (isRound(e1) && isRound(e2)) return done(equal(sys.number(e1, 2), sys.number(e2, 2)));
      if (e1?.t === 'ellipse' && e2?.t === 'ellipse') return done(equal(sys.number(e1, 2), sys.number(e2, 2)), equal(sys.number(e1, 3), sys.number(e2, 3)));
      return wrong;
    case 'concentric':
      return e1?.c && e2?.c ? done(...samePoint(sys.centre(e1), sys.centre(e2))) : wrong;
    case 'tangent': {
      if (!e1 || !e2 || e1 === e2) return wrong;
      const joint = atJoint(e1, e2, ALONG);
      if (joint) return joint;
      const line = isLine(e1) ? e1 : isLine(e2) ? e2 : null, other = line === e1 ? e2 : e1;
      if (line && isRound(other)) {
        const s = sign(awayFrom(line)(other.c));
        return done(eq([sys.centre(other), sys.line(line), sys.number(other, 2)], (v, d) => { if (d) d[6] = -1; return s * offLine(v, d, 0, 2, s) - v[6]; }));
      }
      if (line && other?.t === 'ellipse') {
        // the line touches where the ellipse reaches farthest across it
        const s = sign(awayFrom(line)(other.c));
        return done(eq([sys.line(line), direct(sys.vars(other.id))], byDifferences(v => {
          const l = Math.hypot(v[2] - v[0], v[3] - v[1]) || 1e-12, nx = -(v[3] - v[1]) / l, ny = (v[2] - v[0]) / l, k = Math.cos(v[8]), q = Math.sin(v[8]);
          return s * (nx * (v[4] - v[0]) + ny * (v[5] - v[1])) - Math.hypot(v[6] * (nx * k + ny * q), v[7] * (ny * k - nx * q));
        }, 9)));
      }
      if (isRound(e1) && isRound(e2)) {
        const s = e1.r < e2.r ? -1 : 1;
        return done(eq([sys.centre(e1), sys.centre(e2), sys.number(e1, 2), sys.number(e2, 2)], (v, d) => {
          if (d) { d[4] = c.inside ? -s : -1; d[5] = c.inside ? s : -1; }
          return apart(v, d, 0, 2) - (c.inside ? s * (v[4] - v[5]) : v[4] + v[5]);
        }));
      }
      return contact(e1, e2, false);
    }
    case 'normal': {
      if (!e1 || !e2 || e1 === e2) return wrong;
      const line = isLine(e1) ? e1 : isLine(e2) ? e2 : null, other = line === e1 ? e2 : e1;
      if (line && isRound(other)) return done(onLine(sys.centre(other), line));
      const joint = atJoint(e1, e2, ACROSS);
      if (joint) return joint;
      if (line && isLine(other)) return directions(heading(sys.vars(line.id)), heading(sys.vars(other.id)), ACROSS, Math.max(lineLength(e1), lineLength(e2)), [e1, e2]);
      if (isRound(e1) && isRound(e2)) return done(eq([sys.centre(e1), sys.centre(e2), sys.number(e1, 2), sys.number(e2, 2)], (v, d) => { const h = Math.hypot(v[4], v[5]) || 1e-12; if (d) { d[4] = -v[4] / h; d[5] = -v[5] / h; } return apart(v, d, 0, 2) - h; }));
      return contact(e1, e2, true);
    }
    case 'midpoint': {
      if (r1?.k && (isLine(e2) || e2?.t === 'arc')) return done(...samePoint(P(r1), P({ e: e2.id, k: 'm' })));
      if (refs.length === 3 && refs.every(r => r?.k)) return done(...[0, 1].map(i => eq(refs.map(P), (v, d) => { if (d) { d[i] = 1; d[2 + i] = -0.5; d[4 + i] = -0.5; } return v[i] - (v[2 + i] + v[4 + i]) / 2; })));
      return wrong;
    }
    case 'fix': {
      // a point stays where it was fixed; a whole entity keeps the numbers it had (a number that is missing: the one it has, null: free)
      if (r1?.k) { const p = P(r1), now = read(p); return done(...samePoint(p, constant([c.at?.[0] ?? now[0], c.at?.[1] ?? now[1]]))); }
      if (!e1) return wrong;
      return done(...sys.vars(e1.id).flatMap((v, i) => {
        if (c.at?.[i] === null) return [];
        const goal = c.at?.[i] ?? x0[v], angle = 'sea'.includes(sys.kind[v]), reach = sys.size[v];
        return [eq([direct([v])], (w, d) => { if (d) d[0] = reach; return (angle ? wrap(w[0] - goal) : w[0] - goal) * reach; })];
      }));
    }
    case 'symmetric': {
      const axis = curve(r3);
      if (!isLine(axis)) return wrong;
      const m = sys.line(axis);
      if (r1?.k && r2?.k) return done(...mirrored(P(r1), P(r2), m));
      if (!e1 || e1.t !== e2?.t) return wrong;
      const dir = heading(sys.vars(axis.id)), point = (e, k) => P({ e: e.id, k });
      if (isLine(e1)) {
        if (c.ends) return done(...mirrored(point(e1, 'a'), point(e2, 'a'), m), ...mirrored(point(e1, 'b'), point(e2, 'b'), m));
        // the lines themselves: the mirrored ends of the one lie on the other
        return done(...['a', 'b'].map(k => eq([sys.line(e1), point(e2, k), m], byDifferences(v => {
          const u = [v[8] - v[6], v[9] - v[7]], l2 = u[0] * u[0] + u[1] * u[1] || 1e-12, w = [v[4] - v[6], v[5] - v[7]], t = 2 * (w[0] * u[0] + w[1] * u[1]) / l2;
          return offLine([v[6] + u[0] * t - w[0], v[7] + u[1] * t - w[1], v[0], v[1], v[2], v[3]], null, 0, 2);
        }, 10))));
      }
      if (e1.t === 'point') return done(...mirrored(point(e1, 'p'), point(e2, 'p'), m));
      if (e1.t === 'spline') {
        if (e1.pts.length !== e2.pts.length) return wrong;
        return done(...e1.pts.flatMap((_, i) => mirrored(point(e1, 'p' + i), point(e2, 'p' + i), m)));
      }
      if (!e1.c) return wrong;
      const rows = [...mirrored(sys.centre(e1), sys.centre(e2), m), equal(sys.number(e1, 2), sys.number(e2, 2))];
      if (e1.t === 'ellipse') rows.push(equal(sys.number(e1, 3), sys.number(e2, 3)), mirroredAngle(sys.number(e1, 4), sys.number(e2, 4), dir, Math.max(e1.rx, e1.ry), Math.PI));
      // a mirrored arc runs the other way: its start is the mirror of the end
      if (e1.t === 'arc' && c.ends) rows.push(mirroredAngle(sys.number(e1, 3), sys.number(e2, 4), dir, e1.r), mirroredAngle(sys.number(e1, 4), sys.number(e2, 3), dir, e1.r));
      return { rows };
    }
    case 'lpattern': {
      const [nx, ny = 1] = c.n || [], m = refs.length / (nx * ny);
      if (!(nx * ny > 1) || !Number.isInteger(m) || !m) return wrong;
      const at = (i, j, s) => curve(refs[(j * nx + i) * m + s]), base = at(0, 0, 0), right = nx > 1 ? at(1, 0, 0) : null, up = ny > 1 ? at(0, 1, 0) : null;
      if (!base || (nx > 1 && !right) || (ny > 1 && !up)) return { error: 'gone' };
      const rows = [];
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (let s = 0; s < m && (i || j); s++) {
        const seed = at(0, 0, s), copy = at(i, j, s);
        if (!copy) continue;                                  // one that was deleted
        if (!seed || seed.t !== copy.t || numbersOf(seed) !== numbersOf(copy)) return wrong;
        [...numbersOf(seed)].forEach((kind, q) => {
          const a = sys.number(copy, q), b = sys.number(seed, q);
          if (kind === 'r') { rows.push(equal(a, b)); return; }
          if (kind !== 'x' && kind !== 'y') { const reach = sys.size[sys.first.get(seed.id) + q]; rows.push(eq([a, b], (v, d) => { if (d) { d[0] = reach; d[1] = -reach; } return wrap(v[0] - v[1]) * reach; })); return; }
          const k = kind === 'x' ? 0 : 1;
          if (s === 0 && q === k && (i + j === 1)) return;    // the first copy of the first entity is what says how far
          const ports = [a, b, sys.number(base, k), ...(i ? [sys.number(right, k)] : []), ...(j ? [sys.number(up, k)] : [])], steps = [i, j].filter(Boolean);
          rows.push(eq(ports, (v, d) => {
            let value = v[0] - v[1];
            if (d) { d[0] = 1; d[1] = -1; }
            steps.forEach((n, z) => { value -= n * (v[3 + z] - v[2]); if (d) { d[3 + z] -= n; d[2] += n; } });
            return value;
          }));
        });
      }
      return { rows };
    }
    case 'cpattern': {
      const n = c.n?.[0], centre = P(r1), m = (refs.length - 1) / n;
      if (!(n > 1) || !centre || !Number.isInteger(m) || !m) return wrong;
      const at = (i, s) => curve(refs[1 + i * m + s]), rows = [];
      let now = null;
      for (let i = 1; i < n; i++) for (let s = 0; s < m; s++) {
        const seed = at(0, s), copy = at(i, s);
        if (!copy) continue;
        if (!seed || seed.t !== copy.t || seed.t === 'rect' || numbersOf(seed) !== numbersOf(copy)) return wrong;
        const kinds = numbersOf(seed), from = sys.first.get(seed.id), to = sys.first.get(copy.id);
        for (let q = 0; q < kinds.length; q++) {
          if (kinds[q] === 'r') { rows.push(equal(sys.number(copy, q), sys.number(seed, q))); continue; }
          if (kinds[q] !== 'x') {
            const reach = sys.size[from + q];
            rows.push(eq([sys.number(copy, q), sys.number(seed, q)], (v, d) => { if (d) { d[0] = reach; d[1] = -reach; } return wrap(v[0] - v[1] - i * dim.v * Math.PI / 180) * reach; }));
            continue;
          }
          const a = direct([to + q, to + q + 1]), b = direct([from + q, from + q + 1]), o = read(centre);
          const turned = z => (v, d) => {
            const f = i * dim.v * Math.PI / 180, k = Math.cos(f), g = Math.sin(f), wx = v[2] - v[4], wy = v[3] - v[5];
            if (d) { d[z] = 1; d[4 + z] = -1; if (z) { d[2] = -g; d[3] = -k; d[4] += g; d[5] += k; } else { d[2] = -k; d[3] = g; d[4] += k; d[5] -= g; } }
            return z ? v[1] - v[5] - g * wx - k * wy : v[0] - v[4] - k * wx + g * wy;
          };
          rows.push(eq([a, b, centre], turned(0)), eq([a, b, centre], turned(1)));
          if (now === null) {
            const p = read(b), w = read(a), u = [p[0] - o[0], p[1] - o[1]], z = [w[0] - o[0], w[1] - o[1]];
            if (Math.hypot(...u) > 1e-6) now = (((Math.atan2(cross(u, z), dot(u, z)) * 180 / Math.PI) % 360) + 360) % 360 / i;
          }
          q++;
        }
      }
      return { rows, now: now ?? 0 };
    }

    // ---- dimensions ----
    case 'distance': {
      if (r1?.k && r2?.k) { const ports = [P(r1), P(r2)]; return { rows: [eq(ports, (v, d) => apart(v, d, 0, 2) - dim.v)], now: dist(read(ports[0]), read(ports[1])) }; }
      const line = isLine(e2) ? e2 : isLine(e1) ? e1 : null, point = line === e2 ? r1 : r2;
      if (!line || !point) return wrong;
      if (!point.k && !isLine(curve(point))) return wrong;
      // two lines: from the start of the second to the first
      const [p, l] = point.k ? [P(point), line] : [P({ e: e2.id, k: 'a' }), e1], side = awayFrom(l)([...read(p)]), s = sign(side);
      return { rows: [eq([p, sys.line(l)], (v, d) => s * offLine(v, d, 0, 2, s) - dim.v)], now: Math.abs(side) };
    }
    case 'hdistance':
    case 'vdistance': {
      if (!r1?.k || !r2?.k) return wrong;
      const i = c.type === 'hdistance' ? 0 : 1, a = P(r1), b = P(r2), now = read(b)[i] - read(a)[i], s = sign(now);
      return { rows: [eq([a, b], (v, d) => { if (d) { d[i] = -s; d[2 + i] = s; } return s * (v[2 + i] - v[i]) - dim.v; })], now: Math.abs(now) };
    }
    case 'length':
      if (!isLine(e1)) return wrong;
      return { rows: [eq([sys.line(e1)], (v, d) => apart(v, d, 2, 0) - dim.v)], now: dist(e1.a, e1.b) };
    case 'radius':
    case 'diameter': {
      if (!isRound(e1)) return wrong;
      const k = c.type === 'diameter' ? 2 : 1;
      return { rows: [eq([sys.number(e1, 2)], (v, d) => { if (d) d[0] = k; return v[0] * k - dim.v; })], now: e1.r * k };
    }
    case 'angle': {
      const a = sys.direction(e1), b = sys.direction(e2);
      if (!a || !b || e1 === e2) return wrong;
      const between = wrap(read(b)[0] - read(a)[0]), s = sign(between), reach = Math.max(...[e1, e2].map(e => (isLine(e) ? lineLength(e) : Math.max(e.rx, e.ry))));
      const goal = () => s * (c.flip ? Math.PI - dim.v * Math.PI / 180 : dim.v * Math.PI / 180), now = Math.abs(between) * 180 / Math.PI;
      return {
        rows: [eq([a, b], (v, d) => { if (d) { d[0] = -reach; d[1] = reach; } return wrap(v[1] - v[0] - goal()) * reach; })],
        now: c.flip ? 180 - now : now, turns: Math.abs(wrap(between - goal())) > 0.17 ? [e1, e2].filter(isLine).map(e => ({ e })) : [],
      };
    }
    case 'arclength': {
      if (e1?.t !== 'arc') return wrong;
      const turn = sys.turn[sys.first.get(e1.id) + 3], sweep = v => v[2] - v[1] + turn;
      return { rows: [eq([2, 3, 4].map(i => sys.number(e1, i)), (v, d) => { if (d) { d[0] = sweep(v); d[1] = -v[0]; d[2] = v[0]; } return v[0] * sweep(v) - dim.v; })], now: e1.r * sweepOf(e1) };
    }
    case 'offset': {
      const rows = [];
      let now = null;
      if (refs.length < 2 || refs.length % 2) return wrong;
      for (let i = 0; i < refs.length; i += 2) {
        const e = curve(refs[i]), f = curve(refs[i + 1]);
        if (isLine(e) && isLine(f)) {
          const away = awayFrom(e), side = away(f.a) + away(f.b), s = sign(side);
          for (const k of ['a', 'b']) rows.push(eq([P({ e: f.id, k }), sys.line(e)], (v, d) => s * offLine(v, d, 0, 2, s) - dim.v));
          now ??= Math.abs(side) / 2;
        } else if (isRound(e) && isRound(f)) {
          const s = sign(f.r - e.r);
          rows.push(...samePoint(sys.centre(e), sys.centre(f)), eq([sys.number(e, 2), sys.number(f, 2)], (v, d) => { if (d) { d[0] = -s; d[1] = s; } return s * (v[1] - v[0]) - dim.v; }));
          now ??= Math.abs(f.r - e.r);
        } else return wrong;
      }
      return { rows, now };
    }
    case 'width':
    case 'height': {
      if (e1?.t !== 'rect') return wrong;
      const i = c.type === 'width' ? 0 : 1, now = e1.b[i] - e1.a[i], s = sign(now);
      return { rows: [eq([sys.line(e1)], (v, d) => { if (d) { d[i] = -s; d[2 + i] = s; } return s * (v[2 + i] - v[i]) - dim.v; })], now: Math.abs(now) };
    }
    default: return wrong;
  }
}

/** A line keeps its length, gently (while it turns into a new direction). */
export function keepLength(sys, e) {
  const l = dist(e.a, e.b), out = row(sys, [sys.line(e)], (v, d) => apart(v, d, 2, 0) - l);
  out.w = 0.1;
  return out;
}

/** The equation "this point is there" (while dragging), or "this curve goes through that place" (ref without k: a circle or an arc changes its radius). to: a place [x, y] that may change. */
export function pull(sys, ref, to) {
  if (ref?.k) {
    const p = ref.e === ORIGIN ? null : sys.point(ref);
    return p ? [0, 1].map(i => row(sys, [p], (v, d) => { if (d) d[i] = 1; return v[i] - to[i]; })).filter(r => r.vars.length) : [];
  }
  const e = sys.byId.get(ref?.e);
  if (!isRound(e)) return [];
  const centre = [...e.c];
  // the centre stays where it is as long as the constraints let it
  return [row(sys, [sys.number(e, 2)], (v, d) => { if (d) d[0] = 1; return v[0] - dist(centre, to); }), ...[0, 1].map(i => row(sys, [sys.centre(e)], (v, d) => { if (d) d[i] = 0.3; return 0.3 * (v[i] - centre[i]); }))].filter(r => r.vars.length);
}
