/* MatShape – the editing tools of the sketch that change existing geometry (like OnShape): trim (M), extend, split, offset (O), sketch fillet and chamfer, mirror; and the
   geometry of the slot and the tangent arc. New shapes are in sketchshapes.js, moving, copying and patterns in sketchcopy.js (both are exported from here too).
   Plain functions on { entities, cons } (no DOM, tested in Node); the sketcher calls them inside one step of its history. Nothing that goes in is changed. What becomes of
   the constraints is in sketchties.js: all of them keep what still holds.
   Points: [x, y] in the plane of the sketch (mm). Angles in radians, arcs run counter-clockwise from a0 to a1. newId() gives an id. New dimensions have their value as text in
   mm; options.length(mm) -> text writes it in the unit of the document. */

import { TAU, TOUCH, add, cross, crossings, curveAt, dist, dot, endKeys, endOf, endsOf, isClosed, mul, nearestOn, norm, pieceOf, same, sub, sweepOf, unit } from './sketchcurves.js';
import { numberText, replaceCurve, stillHolds, tie, without } from './sketchties.js';
import { pointAt } from './sketcheq.js';

export { without };
export * from './sketchshapes.js';
export * from './sketchcopy.js';

const CURVES = ['line', 'arc', 'circle', 'spline', 'ellipse'];
/** Two places this near to each other are the same corner (mm). */
const NEAR = 1e-5;

/** Where two curves meet: a list of points. */
export const meet = (e, f) => crossings(e, f).map(x => x.p);

// ---- trim, extend, split ---------------------------------------------------------------------------------------------------------

/** Where other curves cross e or touch it, not at its ends: [{ t, p, by }] in their order along e; of several in one place the one that ends there. */
function cutsOf(entities, e) {
  const ends = endsOf(e) || [], cuts = [];
  for (const f of entities) {
    if (f.id === e.id || f.t === 'point' || f.t === 'text') continue;
    for (const { p, t } of crossings(e, f)) {
      if (ends.some(q => dist(q, p) < NEAR)) continue;
      const other = cuts.find(c => dist(c.p, p) < NEAR), here = { t, p, by: f, ends: !!endsOf(f)?.some(q => dist(q, p) < NEAR) };
      if (!other) cuts.push(here); else if (here.ends && !other.ends) Object.assign(other, here);
    }
  }
  return cuts.sort((a, b) => a.t - b.t);
}

/** A new end lies on the curve it was made by; when that ends there, the two ends are joined. */
function tieTo(cons, end, id, cut, newId) {
  const f = cut.by;
  if (['rect', 'polygon'].includes(f.t)) return cons;            // the whole shapes of older sketches have no sides to refer to
  const k = cut.ends ? endKeys(f)[dist(endsOf(f)[0], cut.p) < NEAR ? 0 : 1] : null;
  if (!k) { tie(cons, newId, 'onCurve', [end, { e: f.id }]); return cons; }
  // the end of the other curve was held on this one: now it is held on its end
  const out = cons.filter(c => !((c.type === 'onCurve' || c.type === 'coincident') && c.refs.some(r => r?.e === f.id && r.k === k) && c.refs.some(r => r?.e === id && !r.k)));
  tie(out, newId, 'coincident', [end, { e: f.id, k }]);
  return out;
}

const isFixed = (cons, id) => cons.some(c => c.type === 'fix' && c.refs[0]?.e === id && !c.refs[0].k);

/**
 * Trim (M, like OnShape): the piece of a curve between its nearest crossings with other curves around the clicked point goes away; a piece without crossings takes
 * the whole curve with it. A curve may be cut in two; a circle becomes an arc, a piece of an ellipse a spline. The new ends lie on the curves they were cut by.
 * Returns { entities, cons } (new lists) or null when nothing changed.
 */
export function trim(entities, cons, id, click, newId) {
  const e = entities.find(x => x.id === id);
  if (!e || !CURVES.includes(e.t)) return null;
  const cuts = cutsOf(entities, e), tc = nearestOn(e, click).t, closed = isClosed(e);
  let before = cuts.filter(c => c.t < tc).pop(), after = cuts.find(c => c.t >= tc);
  if (closed) { before ||= cuts[cuts.length - 1]; after ||= cuts[0]; }
  // without crossings the whole curve goes
  if ((!before && !after) || (closed && before === after)) return without(entities, cons, [id], newId);
  const end = endOf(e), [k0, k1] = endKeys(e);
  // a closed curve is left from the crossing behind the click round to the one before it, an open one before and behind
  const parts = closed ? [[after.t, before.t + (before.t < after.t ? TAU : 0), after, before]] : [...(before ? [[0, before.t, null, before]] : []), ...(after ? [[after.t, end, after, null]] : [])];
  const pieces = parts.map(([t0, t1], i) => ({ ...pieceOf(e, t0, t1), id: i ? newId() : id }));
  if (e.t === 'circle') pieces[0].a1 = norm(pieces[0].a1);
  let { entities: out, cons: kept } = replaceCurve(entities, cons, e, pieces, newId);
  // the halves of a line that was cut in two stay one line
  if (e.t === 'line' && pieces[1] && !isFixed(kept, id)) tie(kept, newId, 'onCurve', [{ e: pieces[1].id, k: k0 }, { e: id }]);
  pieces.forEach((piece, i) => {
    const [s, t] = e.t === 'ellipse' ? ['a', 'b'] : e.t === 'circle' ? ['s', 'e'] : [k0, k1];
    if (e.t === 'line' && isFixed(kept, piece.id)) return;       // a fixed line keeps the place of its ends
    if (parts[i][2]) kept = tieTo(kept, { e: piece.id, k: s }, piece.id, parts[i][2], newId);
    if (parts[i][3]) kept = tieTo(kept, { e: piece.id, k: t }, piece.id, parts[i][3], newId);
  });
  return { entities: out, cons: kept };
}

/**
 * Extend (X): the end of a line or an arc next to the clicked point goes on to the next curve in its way. Returns { entities, cons } or null when there is none.
 */
export function extend(entities, cons, id, click, newId) {
  const e = entities.find(x => x.id === id);
  if (!e || (e.t !== 'line' && e.t !== 'arc')) return null;
  const end = endOf(e), far = nearestOn(e, click).t > end / 2, unitLength = e.t === 'line' ? dist(e.a, e.b) : e.r;
  let best = null;
  for (const f of entities) {
    if (f.id === id || f.t === 'point' || f.t === 'text') continue;
    for (const { p, t } of crossings(e, f, { extend: true })) {
      const beyond = e.t === 'line' ? (far ? t - 1 : -t) : t > end ? (far ? t - end : TAU - t) : 0;
      if (beyond * unitLength > NEAR && (!best || beyond < best.beyond - 1e-12)) best = { beyond, t, p, by: f, ends: !!endsOf(f)?.some(q => dist(q, p) < NEAR) };
    }
  }
  if (!best) return null;
  const k = endKeys(e)[far ? 1 : 0], piece = e.t === 'line' ? { ...e, [k]: best.p } : far ? { ...e, a1: e.a0 + best.t } : { ...e, a0: e.a0 + best.t - TAU };
  const res = replaceCurve(entities, cons, e, [piece], newId);
  return { entities: res.entities, cons: e.t === 'line' && isFixed(res.cons, id) ? res.cons : tieTo(res.cons, { e: id, k }, id, best, newId) };
}

/**
 * Split: a curve becomes two that go on from each other, at the clicked point or, when there is one nearer than near (mm), at the crossing with another curve. A circle is
 * split there and opposite. Returns { entities, cons } or null (at an end).
 */
export function split(entities, cons, id, click, newId, { near = 0 } = {}) {
  const e = entities.find(x => x.id === id);
  if (!e || !CURVES.includes(e.t)) return null;
  const end = endOf(e), cut = cutsOf(entities, e).filter(c => dist(c.p, click) <= near).sort((a, b) => dist(a.p, click) - dist(b.p, click))[0], t = cut?.t ?? nearestOn(e, click).t, closed = isClosed(e);
  if (!closed && endsOf(e).some(p => dist(p, curveAt(e, t).p) < NEAR)) return null;
  const pieces = [pieceOf(e, closed ? t : 0, closed ? t + Math.PI : t), { ...pieceOf(e, closed ? t + Math.PI : t, closed ? t + TAU : end), id: newId() }];
  const res = replaceCurve(entities, cons, e, pieces, newId), [k0, k1] = endKeys(pieces[0]), [first, second] = pieces;
  let kept = res.cons;
  tie(kept, newId, 'coincident', [{ e: first.id, k: k1 }, { e: second.id, k: k0 }]);
  if (closed) tie(kept, newId, 'coincident', [{ e: second.id, k: k1 }, { e: first.id, k: k0 }]);
  if (cut && !(e.t === 'line' && isFixed(kept, id))) kept = tieTo(kept, { e: closed ? first.id : second.id, k: k0 }, closed ? first.id : second.id, cut, newId);
  return { entities: res.entities, cons: kept };
}

// ---- chains (for offset) --------------------------------------------------------------------------------------------------------

/** The curves joined end to end with one of them, in their order: [{ e, forward }], closed. */
export function chainOf(entities, id) {
  const pool = entities.filter(x => ['line', 'arc', 'spline'].includes(x.t) && !x.cons);
  const start = entities.find(x => x.id === id);
  if (!start) return null;
  if (start.t === 'circle') return { items: [{ e: start, forward: true }], closed: true };
  if (!endsOf(start)) return null;
  const used = new Set([start.id]);
  const items = [{ e: start, forward: true }];
  const step = (tail, append) => {
    for (;;) {
      const next = pool.find(x => !used.has(x.id) && endsOf(x).some(p => same(p, tail)));
      if (!next) return;
      used.add(next.id);
      const forward = append ? same(endsOf(next)[0], tail) : same(endsOf(next)[1], tail);
      if (append) items.push({ e: next, forward }); else items.unshift({ e: next, forward });
      tail = append ? endsOf(next)[forward ? 1 : 0] : endsOf(next)[forward ? 0 : 1];
    }
  };
  step(endsOf(start)[1], true);
  const first = items[0], last = items[items.length - 1];
  const head = endsOf(first.e)[first.forward ? 0 : 1], tail = endsOf(last.e)[last.forward ? 1 : 0];
  const closed = items.length > 1 && same(head, tail);
  if (!closed) step(endsOf(start)[0], false);
  return { items, closed };
}

const endKey = (e, forward, last) => endKeys(e)[forward === last ? 1 : 0];
const alongEnd = (e, forward, last) => { const { d } = curveAt(e, forward === last ? endOf(e) : 0); return unit(forward ? d : mul(d, -1)); };
function setEnd(e, k, p) {
  if (e.t === 'line') e[k] = p;
  else if (e.t === 'arc') e[k === 's' ? 'a0' : 'a1'] = Math.atan2(p[1] - e.c[1], p[0] - e.c[0]);
  else e.pts = k === 'a' ? [p, ...e.pts.slice(1)] : [...e.pts.slice(0, -1), p];
}

/** A spline at a distance to the left (off < 0: to the right): the offset of a spline is no spline of its points, so it gets as many points as it takes. null: it bends too tightly. */
function shiftedSpline(e, off) {
  const n = endOf(e), at = u => { const { p, d } = curveAt(e, u), t = unit(d); return [p[0] - t[1] * off, p[1] + t[0] * off]; };
  let steps = Math.max(4, 2 * n);
  for (; ; steps *= 2) {
    const pts = Array.from({ length: steps + 1 }, (_, i) => at(n * i / steps)), copy = { t: 'spline', pts };
    if (pts.some((p, i) => i && dot(sub(p, pts[i - 1]), sub(curveAt(e, n * i / steps).p, curveAt(e, n * (i - 1) / steps).p)) <= 0)) return null;
    if (steps >= 200 || pts.every((_, i) => !i || dist(curveAt(copy, i - 0.5).p, at(n * (i - 0.5) / steps)) < 1e-3 * Math.abs(off))) return pts;
  }
}

/**
 * Offset (O, like OnShape): copies of a chain of curves at a distance, to the side of the point; lines meet where their copies cross, arcs keep their centres. A curve there
 * is no room for (a small round corner, to the inside) is left out. Returns { entities: the new curves, cons: joints, the tangents of the originals and one dimension for all of
 * them ("offset", its value is the distance), dimension: its id } or null. Splines are copied by points; only their joints are held.
 */
export function offset(entities, id, d, side, newId, { length = numberText } = {}) {
  const chain = chainOf(entities, id);
  if (!chain || !(d > 0)) return null;
  const { items, closed } = chain, clicked = items.find(x => x.e.id === id), near = nearestOn(clicked.e, side), way = curveAt(clicked.e, near.t);
  // which side: the left of the clicked curve as it runs in the chain, or its right
  const off = d * (cross(way.d, sub(side, near.p)) >= 0 === clicked.forward ? 1 : -1);
  const copy = item => {
    const e = item.e, own = item.forward ? off : -off, mark = e.cons ? { cons: true } : {};
    if (e.t === 'line') { const u = unit(sub(e.b, e.a)), n = [-u[1] * own, u[0] * own]; return { id: newId(), t: 'line', a: add(e.a, n), b: add(e.b, n), ...mark }; }
    if (e.t === 'spline') { const pts = shiftedSpline(e, own); return pts && { id: newId(), t: 'spline', pts, ...mark }; }
    return e.r - own > 1e-9 ? { id: newId(), t: e.t, c: [...e.c], r: e.r - own, ...(e.t === 'arc' ? { a0: e.a0, a1: e.a1 } : {}), ...mark } : null;
  };
  if (items.some(x => x.e.t === 'spline' && !copy(x))) return null;
  let list = items.map(item => ({ item, e: copy(item) })).filter(x => x.e);
  if (!list.length) return null;
  const endPoint = ({ item, e }, last) => endsOf(e)[item.forward === last ? 1 : 0];
  /** The place where the copies of neighbours meet. */
  const joint = (A, B) => {
    const p = endPoint(A, true), q = endPoint(B, false), guess = mul(add(p, q), 0.5);
    if (same(p, q)) return p;
    const hits = crossings(A.e, B.e, { extendBoth: true }).map(x => x.p).sort((a, b) => dist(a, guess) - dist(b, guess));
    return hits[0] || null;
  };
  if (!isClosed(items[0].e)) {
    for (;;) {
      if (closed && list.length < 2) return null;
      const placed = list.map(x => ({ item: x.item, e: { ...x.e } })), n = placed.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const A = list[i], B = list[(i + 1) % n], p = joint(A, B);
        if (!p) return null;
        setEnd(placed[i].e, endKey(A.e, A.item.forward, true), p);
        setEnd(placed[(i + 1) % n].e, endKey(B.e, B.item.forward, false), p);
      }
      // a line that runs backwards now has no room: its neighbours meet without it
      const lost = placed.findIndex(x => (x.e.t === 'line' ? dot(sub(x.e.b, x.e.a), sub(x.item.e.b, x.item.e.a)) <= 0 : x.e.t === 'arc' && sweepOf(x.e) > sweepOf(x.item.e) + Math.PI));
      if (lost < 0) { list = placed; break; }
      if (n < 3) return null;
      list = list.filter((_, i) => i !== lost);
    }
  }
  const cons = [], n = list.length;
  for (let i = 0; i < (isClosed(list[0].e) ? 0 : closed ? n : n - 1); i++) {
    const A = list[i], B = list[(i + 1) % n];
    cons.push({ id: newId(), type: 'coincident', refs: [{ e: A.e.id, k: endKey(A.e, A.item.forward, true) }, { e: B.e.id, k: endKey(B.e, B.item.forward, false) }] });
    if (A.e.t === 'line' && B.e.t === 'line') continue;
    const [u, v] = [alongEnd(A.item.e, A.item.forward, true), alongEnd(B.item.e, B.item.forward, false)];
    if (Math.abs(cross(u, v)) < 1e-6 && dot(u, v) > 0) cons.push({ id: newId(), type: 'tangent', refs: [{ e: A.e.id }, { e: B.e.id }] });
  }
  // one dimension holds them all: the clicked curve first, it carries the label
  const held = list.filter(x => x.e.t !== 'spline').sort((a, b) => (b.item === clicked) - (a.item === clicked)), dimension = held.length ? newId() : null;
  if (dimension) cons.push({ id: dimension, type: 'offset', refs: held.flatMap(x => [{ e: x.item.e.id }, { e: x.e.id }]), value: length(d) });
  return { entities: list.map(x => x.e), cons, dimension };
}

// ---- round and cut corners ------------------------------------------------------------------------------------------------------

/** The two curves that end in a corner: { p, sides: [{ e, k (their end there), far (the key of the other end), u (the direction away from the corner) }] } or null. */
function cornerAt(entities, ref) {
  const p = pointAt(entities.find(x => x.id === ref.e), ref.k);
  if (!p) return null;
  const sides = entities.filter(x => (x.t === 'line' || x.t === 'arc') && !x.cons).flatMap(e => {
    const at = endsOf(e).findIndex(q => dist(q, p) < NEAR), keys = endKeys(e);
    return at < 0 ? [] : [{ e, k: keys[at], far: keys[1 - at], u: unit(mul(curveAt(e, at ? endOf(e) : 0).d, at ? -1 : 1)) }];
  });
  // where lines were drawn over edges of the model, the drawn ones are meant
  const own = sides.filter(s => !s.e.use), two = sides.length > 2 ? own : sides;
  return two.length === 2 ? { p, sides: two } : null;
}

/**
 * The curves of a corner are cut short and a piece between them takes its place: every constraint that held the corner holds the theoretical corner now, where the curves would
 * meet, so all dimensions keep what they said. For two lines that is a reference to both of them ({ e, e2, k: 'x' }), for others a construction point (only when it is needed).
 */
function replaceCorner(entities, cons, { p, sides }, cuts, newId) {
  const [A, B] = sides, lines = A.e.t === 'line' && B.e.t === 'line', extra = [], added = [];
  let point = null;
  const corner = () => {
    if (lines) return { e: A.e.id, e2: B.e.id, k: 'x' };
    if (!point) {
      point = { id: newId(), t: 'point', p: [...p], cons: true };
      extra.push(point);
      for (const s of sides) added.push({ id: newId(), type: 'onCurve', refs: [{ e: point.id, k: 'p' }, { e: s.e.id }] });
    }
    return { e: point.id, k: 'p' };
  };
  const short = sides.map((s, i) => (s.e.t === 'line' ? { ...s.e, [s.k]: cuts[i] } : { ...s.e, [s.k === 's' ? 'a0' : 'a1']: Math.atan2(cuts[i][1] - s.e.c[1], cuts[i][0] - s.e.c[0]) }));
  const isEnd = r => !!r && sides.some(s => r.e === s.e.id && r.k === s.k), sideOf = r => (r && !r.k ? sides.find(s => s.e.id === r.e) : null);
  const out = [];
  for (const c of cons) {
    const refs = c.refs || [], s = sideOf(refs[0]) || sideOf(refs[1]);
    if (!refs.some(r => isEnd(r) || sideOf(r))) { out.push(c); continue; }
    if (c.type === 'coincident' && refs.every(isEnd)) continue;            // the two curves are joined through the new piece
    const swap = r => (isEnd(r) ? corner() : r), whole = side => [{ e: side.e.id, k: side.far }, corner()];
    if (c.driven || !s) { out.push({ ...c, refs: refs.map(swap) }); continue; }
    if (s.e.t === 'line' && c.type === 'length') { out.push({ ...c, type: 'distance', refs: whole(s) }); continue; }
    if (s.e.t === 'line' && c.type === 'equal') {
      const both = refs.map(r => { const side = sideOf(r), f = entities.find(x => x.id === r.e); return side ? whole(side) : f?.t === 'line' ? endKeys(f).map(k => ({ e: f.id, k })) : null; });
      if (both.every(Boolean)) out.push({ ...c, refs: both.flat() });
      continue;
    }
    if (c.type === 'midpoint' && s.e.t === 'line') { out.push({ ...c, refs: [refs.map(swap).find(r => r.k), ...whole(s)] }); continue; }
    if (c.type === 'fix' && c.at?.length) {
      if (s.e.t === 'arc') { out.push({ ...c, at: c.at.map((v, i) => (i === (s.k === 's' ? 3 : 4) ? null : v)) }); continue; }
      const place = pointAt(s.e, s.far);
      out.push({ ...c, refs: [{ e: s.e.id, k: s.far }], at: [...place] }, { id: newId(), type: 'fix', refs: [corner()], at: [...p] });
      continue;
    }
    if (c.type === 'symmetric' && c.ends && !sideOf(refs[2])) {
      const f = entities.find(x => x.id === refs[refs[0].e === s.e.id ? 1 : 0].e), other = sideOf({ e: f?.id }), twin = k => (s.e.t === 'arc' ? (k === 's' ? 'e' : 's') : k), axis = refs[2], { ends: _, ...open } = c;
      out.push(open);
      const pairs = [[{ e: s.e.id, k: s.far }, { e: f.id, k: twin(s.far) }], [{ e: s.e.id, k: s.k }, { e: f.id, k: twin(s.k) }]];
      for (const pair of pairs) if (!other || f !== s.e) out.push({ id: newId(), type: 'symmetric', refs: [...pair.map(swap), axis] });
      continue;
    }
    if (c.type === 'arclength' || c.type === 'lpattern' || c.type === 'cpattern') continue;
    out.push({ ...c, refs: refs.map(swap) });
  }
  const after = [...entities.map(x => (x.id === A.e.id ? short[0] : x.id === B.e.id ? short[1] : x)), ...extra], before = [...entities, ...extra];
  const old = new Map(cons.map(c => [c.id, c]));
  return { entities: after, cons: [...out.filter(c => old.get(c.id) === c || stillHolds(before, after, c)), ...added], corner };
}

/** The arc of radius r that touches both curves of a corner near it: { c, on: [the points on the two curves] } or null (no room). */
function roundOf({ p, sides }, r) {
  const [A, B] = sides;
  /** The curve beside e at the distance r, on both sides. */
  const beside = e => (e.t === 'line' ? [r, -r].map(o => { const u = unit(sub(e.b, e.a)), n = [-u[1] * o, u[0] * o]; return { t: 'line', a: add(e.a, n), b: add(e.b, n) }; }) : [e.r + r, e.r - r].filter(q => q > 1e-9).map(q => ({ t: 'circle', c: e.c, r: q })));
  const foot = (e, c) => (e.t === 'line' ? add(e.a, mul(sub(e.b, e.a), dot(sub(c, e.a), sub(e.b, e.a)) / (dist(e.a, e.b) ** 2 || 1))) : add(e.c, mul(unit(sub(c, e.c)), e.r)));
  let best = null;
  for (const a of beside(A.e)) for (const b of beside(B.e)) for (const { p: c } of crossings(a, b, { extendBoth: true })) {
    const on = [foot(A.e, c), foot(B.e, c)];
    // on the curves, and the short arc between them leaves both towards the corner
    const fits = sides.every((s, i) => {
      const near = nearestOn(s.e, on[i]), keep = s.k === endKeys(s.e)[0] ? endOf(s.e) - near.t : near.t, back = mul(curveAt(s.e, near.t).d, s.k === endKeys(s.e)[0] ? -1 : 1);
      if (dist(near.p, on[i]) > TOUCH || keep * (s.e.t === 'line' ? dist(s.e.a, s.e.b) : s.e.r) < NEAR) return false;
      const w = sub(on[i], c), other = sub(on[1 - i], c), turn = Math.sign(cross(w, other)) || 1;
      return dot(back, [-w[1] * turn, w[0] * turn]) > 0;
    });
    const d = dist(c, p);
    if (fits && Math.abs(cross(unit(sub(on[0], c)), unit(sub(on[1], c)))) > 1e-6 && (!best || d < best.d)) best = { c, on, d };
  }
  return best;
}

/**
 * A round corner between two lines or arcs that meet in a point (like the sketch fillet of OnShape): both are shortened, an arc touches them, a radius dimension holds its size.
 * What was dimensioned to the corner stays dimensioned to the theoretical corner, so the shape keeps its sizes. ref: the corner ({ e, k } of one of them).
 * Returns { entities, cons, radiusId } or null.
 */
export function filletCorner(entities, cons, ref, r, newId, { length = numberText } = {}) {
  const corner = cornerAt(entities, ref), round = corner && r > 0 && roundOf(corner, r);
  if (!round) return null;
  const { c, on } = round, angles = on.map(q => Math.atan2(q[1] - c[1], q[0] - c[0])), forward = norm(angles[1] - angles[0]) <= Math.PI;
  const arc = { id: newId(), t: 'arc', c, r, a0: angles[forward ? 0 : 1], a1: angles[forward ? 1 : 0] };
  const res = replaceCorner(entities, cons, corner, on, newId), radiusId = newId(), keys = forward ? ['s', 'e'] : ['e', 's'];
  corner.sides.forEach((s, i) => res.cons.push({ id: newId(), type: 'coincident', refs: [{ e: s.e.id, k: s.k }, { e: arc.id, k: keys[i] }] }));
  corner.sides.forEach(s => res.cons.push({ id: newId(), type: 'tangent', refs: [{ e: s.e.id }, { e: arc.id }] }));
  res.cons.push({ id: radiusId, type: 'radius', refs: [{ e: arc.id }], value: length(r) });
  return { entities: [...res.entities, arc], cons: res.cons, radiusId };
}

/**
 * A cut corner between two lines: they are shortened by d1 and d2 (the same when it is missing) and joined by a line; the distances from the theoretical corner are dimensions.
 * Returns { entities, cons, dimensions: [their ids] } or null.
 */
export function chamferCorner(entities, cons, ref, d1, newId, { d2 = d1, length = numberText } = {}) {
  const corner = cornerAt(entities, ref);
  if (!corner || !(d1 > 0) || !(d2 > 0)) return null;
  const { p, sides } = corner, size = [d1, d2];
  if (sides.some((s, i) => s.e.t !== 'line' || dist(s.e.a, s.e.b) - size[i] < NEAR) || Math.abs(cross(sides[0].u, sides[1].u)) < 1e-6) return null;
  const on = sides.map((s, i) => add(p, mul(s.u, size[i]))), line = { id: newId(), t: 'line', a: on[0], b: on[1] }, res = replaceCorner(entities, cons, corner, on, newId), dimensions = [newId()];
  const ends = sides.map(s => ({ e: s.e.id, k: s.k }));
  ends.forEach((end, i) => res.cons.push({ id: newId(), type: 'coincident', refs: [end, { e: line.id, k: i ? 'b' : 'a' }] }));
  res.cons.push({ id: dimensions[0], type: 'distance', refs: [res.corner(), ends[0]], value: length(d1) });
  if (Math.abs(d1 - d2) < 1e-9) res.cons.push({ id: newId(), type: 'equal', refs: [res.corner(), ends[0], res.corner(), ends[1]] });
  else { dimensions.push(newId()); res.cons.push({ id: dimensions[1], type: 'distance', refs: [res.corner(), ends[1]], value: length(d2) }); }
  return { entities: [...res.entities, line], cons: res.cons, dimensions };
}

// ---- mirror ---------------------------------------------------------------------------------------------------------------------

/** Mirror copies of entities about a line, every one held symmetric to its original as a whole. Returns { entities, cons } of the copies or null. */
export function mirror(entities, ids, lineId, newId) {
  const m = entities.find(x => x.id === lineId && x.t === 'line');
  if (!m) return null;
  const u = unit(sub(m.b, m.a)), axis = Math.atan2(u[1], u[0]);
  const reflect = p => { const w = sub(p, m.a), along = mul(u, dot(w, u)); return add(m.a, sub(mul(along, 2), w)); }, angle = a => 2 * axis - a;
  const out = [], cons = [];
  for (const id of ids) {
    const e = entities.find(x => x.id === id);
    if (!e || e.id === lineId) continue;
    const copy = { ...e, id: newId() }, k = e.t === 'point' ? 'p' : null, pair = [e.id, copy.id].map(i => (k ? { e: i, k } : { e: i }));
    switch (e.t) {
      case 'line': copy.a = reflect(e.a); copy.b = reflect(e.b); break;
      case 'circle': copy.c = reflect(e.c); break;
      // a mirrored arc runs the other way: its start is the mirror of the end
      case 'arc': copy.c = reflect(e.c); copy.a0 = norm(angle(e.a1)); copy.a1 = copy.a0 + sweepOf(e); break;
      case 'ellipse': copy.c = reflect(e.c); copy.rot = angle(e.rot || 0); break;
      case 'spline': copy.pts = e.pts.map(reflect); break;
      case 'point': copy.p = reflect(e.p); break;
      default: continue;
    }
    out.push(copy);
    cons.push({ id: newId(), type: 'symmetric', refs: [...pair, { e: lineId }], ...(e.t === 'line' || e.t === 'arc' ? { ends: true } : {}) });
  }
  return out.length ? { entities: out, cons } : null;
}

// ---- slot and tangent arc -----------------------------------------------------------------------------------------------------

/** A slot (Langloch) from the centre of one end to the centre of the other and its half width: two lines, two arcs, tangent and joined, the arcs equal. */
export function slot(c1, c2, r, newId) {
  const d = unit(sub(c2, c1)), n = [-d[1], d[0]];
  if (!(r > 1e-9) || dist(c2, c1) < 1e-9) return null;
  const an = Math.atan2(n[1], n[0]);
  const L1 = { id: newId(), t: 'line', a: add(c1, mul(n, r)), b: add(c2, mul(n, r)) };
  const L2 = { id: newId(), t: 'line', a: sub(c2, mul(n, r)), b: sub(c1, mul(n, r)) };
  const A2 = { id: newId(), t: 'arc', c: [...c2], r, a0: an - Math.PI, a1: an };       // from -n round +d to +n
  const A1 = { id: newId(), t: 'arc', c: [...c1], r, a0: an, a1: an + Math.PI };       // from +n round -d to -n
  const axis = { id: newId(), t: 'line', a: [...c1], b: [...c2], cons: true };
  const k = (type, refs) => ({ id: newId(), type, refs });
  const cons = [
    k('coincident', [{ e: L1.id, k: 'b' }, { e: A2.id, k: 'e' }]), k('coincident', [{ e: A2.id, k: 's' }, { e: L2.id, k: 'a' }]),
    k('coincident', [{ e: L2.id, k: 'b' }, { e: A1.id, k: 'e' }]), k('coincident', [{ e: A1.id, k: 's' }, { e: L1.id, k: 'a' }]),
    k('tangent', [{ e: L1.id }, { e: A1.id }]), k('tangent', [{ e: L1.id }, { e: A2.id }]), k('tangent', [{ e: L2.id }, { e: A1.id }]), k('tangent', [{ e: L2.id }, { e: A2.id }]),
    k('equal', [{ e: A1.id }, { e: A2.id }]),
    k('coincident', [{ e: axis.id, k: 'a' }, { e: A1.id, k: 'c' }]), k('coincident', [{ e: axis.id, k: 'b' }, { e: A2.id, k: 'c' }]),
  ];
  return { entities: [L1, A2, L2, A1, axis], cons };
}

/** A tangent arc from the end of a curve (direction dir going on from it) to a point: { c, r, a0, a1, startIsA0 } or null. */
export function tangentArc(S, dir, E) {
  const t = unit(dir), n = [-t[1], t[0]];
  const w = sub(E, S), k = dot(w, w) / (2 * dot(w, n));
  if (!Number.isFinite(k) || Math.abs(k) < 1e-9 || Math.abs(k) > 1e6) return null;
  const c = add(S, mul(n, k)), r = Math.abs(k);
  const as = Math.atan2(S[1] - c[1], S[0] - c[0]), ae = Math.atan2(E[1] - c[1], E[0] - c[0]);
  // turning left (k > 0) the arc runs counter-clockwise from the start
  return k > 0 ? { c, r, a0: as, a1: ae, startIsA0: true } : { c, r, a0: ae, a1: as, startIsA0: false };
}
