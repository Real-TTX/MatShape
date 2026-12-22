/* MatShape – the shapes that are drawn in a sketch, as a table: how many clicks they take, which sizes can be typed after each of them, where the pointer then really is, and the curves,
   constraints and dimensions they become. The same function makes the preview and the finished shape. No DOM.

   A shape: {
     clicks     how many (Infinity: until Esc or a double click)
     steps      { number of points so far: { from (the point of which level, upright and square are meant), fields: [sizes that can be typed], aim(ps, c, v, o) (the place meant by the
                pointer c and the typed sizes v), read(ps, c, o) (the sizes as they are now), guide(ps, c) (what is shown before there is a shape) } }
     make(ps, id, o)   { entities, cons, clicks: [the reference that lies on every clicked point, or null], axis? (the references level and upright are said of), sizes? { field: dimension } } or null
     chain      the next one goes on from the end of this one
   } */

import { arcThrough } from './geom.js';
import { TAU, add, cross, dist, dot, mul, norm, sub, sweepOf, unit } from './sketchcurves.js';
import { arcSlot, circle3, midLine, polygon, rect3, slot, tangentArc } from './sketchtools.js';

/** The sizes that can be typed: how the text is read. */
export const SIZES = { length: 'length', angle: 'angle', width: 'length', height: 'length', diameter: 'length', radius: 'length', half: 'length', half2: 'length', distance: 'length', distance2: 'length', turn: 'turn', factor: 'factor', count: 'count', count2: 'count' };

const C = e => ({ e: e.id }), P = (e, k) => ({ e: e.id, k }), RAD = Math.PI / 180;
const line = (id, a, b, extra) => ({ id: id(), t: 'line', a: [...a], b: [...b], ...extra });
const at = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
const angle = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
const turned = a => a - TAU * Math.round(a / TAU);
const guideLine = (a, b) => [{ id: 'g', t: 'line', a, b, cons: true }];
const signed = (v, to) => (to < 0 ? -v : v);

/** Length and angle from a point: the angle is the one to the line before (between the two lines, as it is dimensioned), else the one to the horizontal; the side comes from the pointer. */
export const polar = (key = 'length', full = 1) => ({
  from: 0, fields: [key, 'angle'],
  aim(ps, c, v, o) {
    const a = ps[0], back = o.prev ? angle([0, 0], mul(o.prev, -1)) : 0, now = angle(a, c);
    let way = now;
    if (v.angle !== undefined) way = [back + v.angle * RAD, back - v.angle * RAD].sort((x, y) => Math.abs(turned(x - now)) - Math.abs(turned(y - now)))[0];
    const l = v[key] !== undefined ? v[key] * full : v.angle !== undefined ? Math.max(0, dot(sub(c, a), at([0, 0], 1, way))) : dist(a, c);
    return at(a, l, way);
  },
  read(ps, c, o) {
    const a = ps[0], back = o.prev ? angle([0, 0], mul(o.prev, -1)) : 0;
    return { [key]: dist(a, c) / full, angle: Math.abs(turned(angle(a, c) - back)) / RAD };
  },
  guide: (ps, c) => guideLine(ps[0], c),
});

/** How far the pointer is from the line through the first two points (twice that with whole). */
const across = (key, whole) => ({
  fields: [key],
  aim(ps, c, v) {
    if (v[key] === undefined) return c;
    const u = unit(sub(ps[1], ps[0])), n = [-u[1], u[0]], off = dot(sub(c, ps[0]), n), foot = sub(c, mul(n, off));
    return add(foot, mul(n, signed(v[key] / (whole ? 2 : 1), off)));
  },
  read: (ps, c) => { const u = unit(sub(ps[1], ps[0])); return { [key]: Math.abs(cross(u, sub(c, ps[0]))) * (whole ? 2 : 1) }; },
});

/** The distance from the first point. */
const round = (key, k = 1, more = []) => ({
  fields: [key, ...more],
  aim: (ps, c, v) => (v[key] === undefined ? c : at(ps[0], v[key] * k, angle(ps[0], c))),
  read: (ps, c, o) => ({ [key]: dist(ps[0], c) / k, ...(more.includes('count') ? { count: o.sides } : {}) }),
  guide: (ps, c) => guideLine(ps[0], c),
});

const box = k => ({
  fields: ['width', 'height'],
  aim: (ps, c, v) => ['width', 'height'].map((key, i) => (v[key] === undefined ? c[i] : ps[0][i] + signed(v[key] / k, c[i] - ps[0][i]))),
  read: (ps, c) => ({ width: Math.abs(c[0] - ps[0][0]) * k, height: Math.abs(c[1] - ps[0][1]) * k }),
});

/** Four joined lines, two of them level and two upright; from the first corner to the opposite one. */
function boxLines(id, [x0, y0], [x1, y1]) {
  if (Math.abs(x1 - x0) < 1e-9 || Math.abs(y1 - y0) < 1e-9) return null;
  const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], L = c.map((p, i) => line(id, p, c[(i + 1) % 4]));
  return {
    L, cons: [...L.map((l, i) => ({ type: 'coincident', refs: [P(l, 'b'), P(L[(i + 1) % 4], 'a')] })), ...L.map((l, i) => ({ type: i % 2 ? 'vertical' : 'horizontal', refs: [C(l)] }))],
    sizes: { width: { type: 'length', refs: [C(L[0])] }, height: { type: 'length', refs: [C(L[1])] } },
  };
}

/** The arc through two ends whose middle is on the side of the pointer, with a radius that is typed. */
const throughArc = {
  fields: ['radius'],
  aim(ps, c, v) {
    if (v.radius === undefined) return c;
    const [a, b] = ps, m = mul(add(a, b), 0.5), u = unit(sub(b, a)), half = dist(a, b) / 2, r = Math.max(v.radius, half), side = cross(u, sub(c, a)) < 0 ? -1 : 1, n = [-u[1] * side, u[0] * side], h = Math.sqrt(r * r - half * half);
    // a pointer farther out than the half circle means the longer of the two arcs
    return add(m, mul(n, dot(sub(c, m), n) > half ? r + h : r - h));
  },
  read(ps, c) { const arc = arcThrough(ps[0], c, ps[1]); return arc ? { radius: arc.r } : {}; },
  guide: ps => guideLine(ps[0], ps[1]),
};

/** The typed angle of a line as a dimension: to the line before; without one to a level construction line below or above it, which also shows what is meant. */
function angleOfLine(l, value, o, id) {
  if (o.before) return { cons: [{ type: 'angle', refs: [{ e: o.before }, C(l)], value, ...(o.joint === 'b' ? { flip: true } : {}) }] };
  const [a, b] = [l.a, l.b];
  if (Math.abs(b[1] - a[1]) < 1e-7) return { cons: [{ type: 'horizontal', refs: [C(l)] }] };
  if (Math.abs(b[0] - a[0]) < 1e-7) return { cons: [{ type: 'vertical', refs: [C(l)] }] };
  // it always points to the right, so the dimension is the angle as it was typed, also above 90°
  const right = b[0] > a[0], foot = [b[0], a[1]], base = right ? line(id, a, foot, { cons: true }) : line(id, foot, a, { cons: true });
  return {
    entities: [base],
    cons: [{ type: 'horizontal', refs: [C(base)] }, { type: 'coincident', refs: [P(base, right ? 'a' : 'b'), P(l, 'a')] }, { type: 'vertical', refs: [P(base, right ? 'b' : 'a'), P(l, 'b')] }, { type: 'angle', refs: [C(base), C(l)], value }],
  };
}

const ngon = around => ({
  clicks: 2,
  steps: { 1: round('diameter', 0.5, ['count']) },
  make(ps, id, o) {
    const m = polygon(ps[0], ps[1], o.sides, id, { around });
    return m && { ...m, sizes: { diameter: { type: 'diameter', refs: [C(m.entities[0])] } } };
  },
});

export const SHAPES = {
  point: { clicks: 1, steps: {}, make: (ps, id) => { const p = { id: id(), t: 'point', p: [...ps[0]] }; return { entities: [p], cons: [], clicks: [P(p, 'p')] }; } },
  line: {
    clicks: 2, chain: true, touches: true, steps: { 1: polar() },
    make(ps, id) {
      if (dist(ps[0], ps[1]) < 1e-9) return null;
      const l = line(id, ps[0], ps[1]);
      return { entities: [l], cons: [], clicks: [P(l, 'a'), P(l, 'b')], axis: [C(l)], end: { ref: P(l, 'b'), line: l.id }, sizes: { length: { type: 'length', refs: [C(l)] }, angle: (value, o) => angleOfLine(l, value, o, id) } };
    },
  },
  midline: {
    clicks: 2, steps: { 1: polar('length', 0.5) },
    make(ps, id) {
      const m = midLine(ps[0], ps[1], id), l = m?.entities[0];
      return m && { ...m, axis: [C(l)], sizes: { length: { type: 'length', refs: [C(l)] }, angle: (value, o) => angleOfLine(l, value, o, id) } };
    },
  },
  rect: {
    clicks: 2, steps: { 1: box(1) },
    make(ps, id) { const b = boxLines(id, ps[0], ps[1]); return b && { entities: b.L, cons: b.cons, clicks: [P(b.L[0], 'a'), P(b.L[1], 'b')], sizes: b.sizes }; },
  },
  crect: {
    clicks: 2, steps: { 1: box(2) },
    make(ps, id) {
      const [m, p] = ps, d = [Math.abs(p[0] - m[0]), Math.abs(p[1] - m[1])], b = boxLines(id, sub(m, d), add(m, d));
      if (!b) return null;
      // the centre: a construction diagonal with a point in its middle
      const diagonal = line(id, sub(m, d), add(m, d), { cons: true }), centre = { id: id(), t: 'point', p: [...m], cons: true };
      const cons = [{ type: 'coincident', refs: [P(diagonal, 'a'), P(b.L[0], 'a')] }, { type: 'coincident', refs: [P(diagonal, 'b'), P(b.L[2], 'a')] }, { type: 'midpoint', refs: [P(centre, 'p'), C(diagonal)] }];
      const corner = p[0] >= m[0] ? (p[1] >= m[1] ? P(b.L[2], 'a') : P(b.L[1], 'a')) : p[1] >= m[1] ? P(b.L[3], 'a') : P(b.L[0], 'a');
      return { entities: [...b.L, diagonal, centre], cons: [...b.cons, ...cons], clicks: [P(centre, 'p'), corner], sizes: b.sizes };
    },
  },
  rect3: {
    clicks: 3, steps: { 1: polar(), 2: across('width') },
    make(ps, id) {
      const m = rect3(ps[0], ps[1], ps[2], id);
      return m && { ...m, axis: [C(m.entities[0])], sizes: { length: { type: 'length', refs: [C(m.entities[0])] }, angle: (value, o) => angleOfLine(m.entities[0], value, o, id), width: { type: 'length', refs: [C(m.entities[1])] } } };
    },
  },
  circle: {
    clicks: 2, steps: { 1: round('diameter', 0.5) },
    make(ps, id) {
      const r = dist(ps[0], ps[1]), c = { id: id(), t: 'circle', c: [...ps[0]], r };
      return r > 1e-9 ? { entities: [c], cons: [], clicks: [P(c, 'c'), C(c)], sizes: { diameter: { type: 'diameter', refs: [C(c)] } } } : null;
    },
  },
  circle3: { clicks: 3, steps: { 1: { fields: [], guide: (ps, c) => guideLine(ps[0], c) }, 2: { fields: [], guide: (ps, c) => [...guideLine(ps[0], ps[1]), ...guideLine(ps[1], c)] } }, make: (ps, id) => circle3(ps[0], ps[1], ps[2], id) },
  ellipse: {
    // the centre, the end of the long axis, then a point for the short one
    clicks: 3, steps: { 1: polar('half'), 2: across('half2') },
    make(ps, id) {
      const [m, a, b] = ps, rx = dist(m, a), ry = rx > 1e-9 ? Math.abs(cross(unit(sub(a, m)), sub(b, m))) : 0, e = { id: id(), t: 'ellipse', c: [...m], rx, ry, rot: angle(m, a) };
      const axis = l => ({ type: 'distance', refs: [P(e, 'c'), P(e, l)] });
      return ry > 1e-9 ? { entities: [e], cons: [], clicks: [P(e, 'c'), P(e, 'x0'), null], axis: [C(e)], sizes: { half: axis('x0'), half2: axis('y0') } } : null;
    },
  },
  arc: {
    // start, end, then a point the arc passes through
    clicks: 3, steps: { 1: { ...polar('distance'), fields: ['distance'] }, 2: throughArc },
    make(ps, id) {
      const g = arcThrough(ps[0], ps[2], ps[1]);
      if (!g) return null;
      // arcThrough may have swapped the ends: every click is tied to the end it became
      const a = { id: id(), t: 'arc', ...g }, first = dist(at(a.c, a.r, a.a0), ps[0]) < 1e-6 * (1 + a.r) ? 's' : 'e', ends = [P(a, first), P(a, first === 's' ? 'e' : 's')];
      return { entities: [a], cons: [], clicks: [...ends, C(a)], axis: ends, sizes: { distance: { type: 'distance', refs: ends }, radius: { type: 'radius', refs: [C(a)] } } };
    },
  },
  carc: {
    // the centre, the start, then how far round: the way the pointer went
    clicks: 3, steps: { 1: round('radius'), 2: { fields: [], guide: ps => guideLine(ps[0], ps[1]) } }, winds: true,
    make(ps, id, o) {
      const r = dist(ps[0], ps[1]), from = angle(ps[0], ps[1]), to = angle(ps[0], ps[2]), back = o.turn < 0;
      if (r < 1e-9 || dist(ps[0], ps[2]) < 1e-9 || Math.abs(turned(to - from)) < 1e-6) return null;
      const a0 = back ? to : from, a = { id: id(), t: 'arc', c: [...ps[0]], r, a0, a1: a0 + norm(back ? from - to : to - from) };
      return { entities: [a], cons: [], clicks: [P(a, 'c'), P(a, back ? 'e' : 's'), dist(ps[0], ps[2]) - r < 1e-6 && dist(ps[0], ps[2]) - r > -1e-6 ? P(a, back ? 's' : 'e') : null], sizes: { radius: { type: 'radius', refs: [C(a)] } } };
    },
  },
  tarc: {
    // from the end of a line or arc, on in its direction, to the next point; the next one goes on from there
    clicks: 2, chain: true, needsEnd: true,
    steps: {
      1: {
        fields: ['radius'],
        aim(ps, c, v, o) {
          const g = v.radius !== undefined && o.dir && tangentArc(ps[0], o.dir, c);
          if (!g) return c;
          const m = add(ps[0], mul(sub(g.c, ps[0]), v.radius / g.r));
          return at(m, v.radius, angle(m, c));
        },
        read(ps, c, o) { const g = o.dir && tangentArc(ps[0], o.dir, c); return g ? { radius: g.r } : {}; },
        guide: (ps, c) => guideLine(ps[0], c),
      },
    },
    make(ps, id, o) {
      const g = o.dir && dist(ps[0], ps[1]) > 1e-9 && tangentArc(ps[0], o.dir, ps[1]);
      if (!g) return null;
      const a = { id: id(), t: 'arc', c: g.c, r: g.r, a0: g.a0, a1: g.a1 }, ends = g.startIsA0 ? ['s', 'e'] : ['e', 's'];
      return { entities: [a], cons: [{ type: 'tangent', refs: [{ e: o.before }, C(a)] }], clicks: ends.map(k => P(a, k)), end: { ref: P(a, ends[1]) }, sizes: { radius: { type: 'radius', refs: [C(a)] } } };
    },
  },
  polygon: ngon(false),
  polygon2: ngon(true),
  slot: {
    // the centre of one end, the centre of the other, then how wide
    clicks: 3, steps: { 1: polar(), 2: across('width', true) },
    make(ps, id) {
      const m = slot(ps[0], ps[1], Math.abs(cross(unit(sub(ps[1], ps[0])), sub(ps[2], ps[0]))), id), axis = m?.entities[4];
      return m && { ...m, clicks: [P(axis, 'a'), P(axis, 'b'), null], axis: [C(axis)], sizes: { length: { type: 'length', refs: [C(axis)] }, angle: (value, o) => angleOfLine(axis, value, o, id), width: { type: 'distance', refs: [C(m.entities[0]), C(m.entities[2])] } } };
    },
  },
  arcslot: {
    // the centre of the arc, the middle of one end, how far round, then how wide
    clicks: 4, winds: true,
    steps: {
      1: round('radius'),
      2: { fields: [], guide(ps, c, o) { const a = SHAPES.carc.make([ps[0], ps[1], c], () => 'g', o)?.entities[0]; return a ? [{ ...a, cons: true }] : guideLine(ps[0], ps[1]); } },
      3: {
        fields: ['width'],
        aim: (ps, c, v) => { const R = dist(ps[0], ps[1]); return v.width === undefined ? c : at(ps[0], R + signed(v.width / 2, dist(ps[0], c) - R), angle(ps[0], c)); },
        read: (ps, c) => ({ width: 2 * Math.abs(dist(ps[0], c) - dist(ps[0], ps[1])) }),
        guide: (ps, c, o) => SHAPES.arcslot.steps[2].guide(ps, ps[2], o),
      },
    },
    make(ps, id, o) {
      const m = arcSlot(ps[0], ps[1], ps[2], Math.abs(dist(ps[0], ps[3]) - dist(ps[0], ps[1])), id, { cw: o.turn < 0 });
      return m && { ...m, clicks: [...m.clicks.slice(0, 2), null, null], sizes: { radius: { type: 'radius', refs: [C(m.entities[4])] }, width: { type: 'diameter', refs: [C(m.entities[1])] } } };
    },
  },
  spline: {
    clicks: Infinity, steps: { 1: { fields: [], guide: (ps, c) => [{ id: 'g', t: 'spline', pts: [...ps, c] }] } },
    make(ps, id) {
      if (ps.length < 2) return null;
      const s = { id: id(), t: 'spline', pts: ps.map(p => [...p]) };
      return { entities: [s], cons: [], clicks: ps.map((_, i) => P(s, !i ? 'a' : i === ps.length - 1 ? 'b' : 'p' + i)) };
    },
  },
};

/** What is known at a stage of a shape: a stage without an entry of its own is like the last one that has one (the points of a spline). */
export const stepOf = (shape, n) => shape.steps[n] || (shape.clicks === Infinity && n > 0 ? shape.steps[1] : null);

/** The way round a centre the pointer went so far (more than a turn starts again): the sign says to which side. */
export function wind(turn, centre, start, before, now) {
  const step = turned(angle(centre, now) - angle(centre, before)), next = turn + step, off = turned(angle(centre, now) - angle(centre, start));
  return Math.abs(next) >= TAU || Math.abs(off) < 0.05 ? off : next;
}

/** Where a tangent arc can start: the end of a line or an arc { ref: { e, k } }, and the direction in which the curve goes on there; null: nowhere. */
export function goingOn(entities, ref) {
  const e = ref && entities.find(x => x.id === ref.e);
  if (e?.t === 'line' && (ref.k === 'a' || ref.k === 'b')) return ref.k === 'b' ? sub(e.b, e.a) : sub(e.a, e.b);
  if (e?.t === 'arc' && (ref.k === 's' || ref.k === 'e')) { const a = ref.k === 'e' ? e.a0 + sweepOf(e) : e.a0, s = ref.k === 'e' ? 1 : -1; return [-Math.sin(a) * s, Math.cos(a) * s]; }
  return null;
}
