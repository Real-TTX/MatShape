/* MatShape – moving, turning, scaling and copying what is selected in a sketch, and its patterns. The constraints inside a selection go with it (level lines that are turned stay
   square to each other, dimensions are scaled with the shape); a pattern is held by one constraint for all copies. Plain functions, no DOM; see sketchtools.js. */

import { CONSTRAINTS, ORIGIN, measure, pointKeys } from './sketchsolve.js';
import { pointAt } from './sketcheq.js';
import { add, dist, mul, norm, sub, unit } from './sketchcurves.js';
import { isPlain, numberText, stillHolds, tie } from './sketchties.js';
import { curvesFromPoints } from './geom.js';

// ---- moving --------------------------------------------------------------------------------------------------------------------------

/** An entity turned (radians) and scaled about a point and then moved. */
export function moved(e, { move = [0, 0], turn = 0, scale = 1, about = [0, 0] }) {
  const c = Math.cos(turn) * scale, s = Math.sin(turn) * scale, p = q => { const w = sub(q, about); return [about[0] + w[0] * c - w[1] * s + move[0], about[1] + w[0] * s + w[1] * c + move[1]]; };
  const out = { ...e };
  for (const k of ['a', 'b', 'c', 'p']) if (Array.isArray(e[k])) out[k] = p(e[k]);
  if (e.pts) out.pts = e.pts.map(p);
  for (const k of ['r', 'rx', 'ry']) if (e[k]) out[k] = e[k] * scale;
  if (e.t === 'arc') { out.a0 = norm(e.a0 + turn); out.a1 = out.a0 + (e.a1 - e.a0); }
  if (e.t === 'ellipse') out.rot = (e.rot || 0) + turn;
  if (e.t === 'polygon') out.rot = (e.rot || 0) + turn * 180 / Math.PI;
  return out;
}

/**
 * The curves along a run of points (the outline of a letter, a cut of the model). curvesFromPoints gives numbers of four digits, so an arc and its neighbour can miss each other by more than the
 * ends of an outline may be apart, and its region would be gone; made a thousand times as large and then small again, they meet.
 */
export function curvesAlong(points, closed) {
  const own = points.filter((p, i) => dist(p, points[i ? i - 1 : points.length - 1]) > 1e-7 || (!i && !closed));
  return curvesFromPoints(own.map(p => mul(p, 1000)), closed).map(c => moved(c, { scale: 0.001 }));
}

/** A curve that is no longer the one of the model; text: the outlines of a text stay with it. */
export function own(e, text = false) {
  if (!e.use && !e.from && !e.cut && !e.of && !e.text) return e;
  if (text && (e.of || e.text)) return e;
  const { use, from, cut, of, text: words, ...rest } = e;
  return rest;
}

/** The text of a dimension times a factor. */
const times = (text, k) => (isPlain(text) ? String(Math.round(Number(String(text).replace(',', '.')) * k * 1e6) / 1e6) : `(${text}) * ${Math.round(k * 1e9) / 1e9}`);

/**
 * Moves, turns and / or scales entities ({ move: [dx, dy], turn: radians, scale, about: [x, y] }), or with copy: makes copies of them there. Constraints inside the selection go
 * along; the ones that tie it to the rest stay where they still hold – a dimension with a plain number that says where the selection is gets its new value
 * (options.length(mm) -> text), everything else that would pull it back is let go. Returns { entities, cons, ids: what was moved or made, dropped: [ids of constraints] } or null.
 */
export function transform(entities, cons, ids, how, newId, { copy = false, length = numberText } = {}) {
  const chosen = entities.filter(e => ids.includes(e.id)), { turn = 0, scale = 1 } = how, quarter = Math.round(turn / (Math.PI / 2)), square = Math.abs(turn - quarter * Math.PI / 2) < 1e-9;
  // a rectangle of an older sketch has no angle (its sides are lines as soon as it is edited)
  if (!chosen.length || !(scale > 0) || (!square && chosen.some(e => e.t === 'rect'))) return null;
  const names = new Map(chosen.map(e => [e.id, copy ? newId() : e.id])), shapes = new Map(chosen.map(e => [e.id, { ...moved(e, how), id: names.get(e.id) }]));
  const after = copy ? [...entities, ...shapes.values()] : entities.map(e => shapes.get(e.id) || e), rename = r => (r && { ...r, e: names.get(r.e) ?? r.e, ...(r.e2 ? { e2: names.get(r.e2) ?? r.e2 } : {}) });
  const inside = r => !r || (names.has(r.e) && (!r.e2 || names.has(r.e2))), out = [], dropped = [], levels = [];

  /** A constraint inside the selection as it is after the move. */
  const along = c => {
    const n = { ...c, id: copy ? newId() : c.id, refs: c.refs.map(rename) }, across = square && quarter % 2;
    if (c.type === 'fix' && c.at?.length) {
      const e = entities.find(x => x.id === c.refs[0].e), probe = c.refs[0].k ? moved({ t: 'point', p: c.at }, how).p : null;
      if (probe) return [{ ...n, at: probe }];
      const s = shapes.get(e.id);
      return [{ ...n, at: s.t === 'line' ? [...s.a, ...s.b] : s.t === 'arc' ? [...s.c, s.r, s.a0, s.a1] : s.t === 'circle' ? [...s.c, s.r] : s.t === 'point' ? [...s.p] : s.t === 'spline' ? s.pts.flat() : [...s.c, s.rx, s.ry, s.rot] }];
    }
    const kind = CONSTRAINTS[c.type];
    if (kind?.dimension && !kind.angle && scale !== 1) n.value = times(c.value, scale);
    if (['horizontal', 'vertical'].includes(c.type)) {
      if (square) return [across ? { ...n, type: c.type === 'horizontal' ? 'vertical' : 'horizontal' } : n];
      if (c.refs.length === 1 && !c.driven) levels.push({ type: c.type, ref: n.refs[0] });
      return [];
    }
    if (['hdistance', 'vdistance'].includes(c.type)) {
      if (square) return [across ? { ...n, type: c.type === 'hdistance' ? 'vdistance' : 'hdistance' } : n];
      // two points level with each other: how far they are apart is the same at any angle
      const [p, q] = c.refs.map(r => pointAt(entities.find(x => x.id === r.e), r.k)), i = c.type === 'hdistance' ? 1 : 0;
      return p && q && Math.abs(p[i] - q[i]) < 1e-6 ? [{ ...n, type: 'distance' }] : [];
    }
    return [n];
  };

  for (const c of cons) {
    const refs = c.refs || [], touches = refs.some(r => r && (names.has(r.e) || names.has(r.e2)));
    if (!touches) { out.push(c); continue; }
    if (refs.every(inside)) {
      if (copy) out.push(c);
      const kept = along(c);
      out.push(...kept);
      if (!kept.length && !copy) dropped.push(c.id);
      continue;
    }
    if (copy) { out.push(c); continue; }
    if (stillHolds(entities, after, c)) { out.push(c); continue; }
    const now = CONSTRAINTS[c.type]?.dimension && isPlain(c.value) ? measure(after, c) : null;
    if (now > 1e-6) out.push({ ...c, value: CONSTRAINTS[c.type].angle ? numberText(now) : length(now) }); else dropped.push(c.id);
  }
  // lines that were level or upright are turned: to each other they stay as they were
  for (const l of levels.slice(1)) tie(out, newId, l.type === levels[0].type ? 'parallel' : 'perpendicular', [levels[0].ref, l.ref]);
  return { entities: after, cons: out, ids: [...names.values()], dropped };
}

// ---- patterns --------------------------------------------------------------------------------------------------------------------------

/** The point of an entity its place is measured from. */
const anchor = e => ({ e: e.id, k: pointKeys(e)[0] });

/**
 * A linear pattern in one or two directions: directions = [{ count (with the original), step: [dx, dy], value? (the distance as text) }]. One constraint keeps all copies like the original and
 * equally spaced; the direction and the distance of the first copy are constraints and a dimension like any other. Returns { entities, cons, pattern: its id, dimensions: [ids] } or null.
 */
export function linearPattern(entities, cons, ids, directions, newId, { length = numberText } = {}) {
  const chosen = entities.filter(e => ids.includes(e.id) && pointKeys(e).length), [u, v = { count: 1, step: [0, 0] }] = directions, nx = Math.round(u?.count), ny = Math.round(v.count);
  if (!chosen.length || !(nx >= 1) || !(ny >= 1) || nx * ny < 2 || [[nx, u], [ny, v]].some(([n, d]) => n > 1 && dist(d.step, [0, 0]) < 1e-9)) return null;
  const out = [], refs = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (const e of chosen) {
    const copy = i || j ? { ...moved(e, { move: add(mul(u.step, i), mul(v.step, j)) }), id: newId() } : e;
    if (copy !== e) out.push(copy);
    refs.push({ e: copy.id });
  }
  const pattern = { id: newId(), type: 'lpattern', refs, n: [nx, ny] }, made = [pattern], dimensions = [], base = anchor(chosen[0]);
  for (const [n, d, at] of [[nx, u, chosen.length], [ny, v, nx * chosen.length]]) {
    if (n < 2) continue;
    const to = { ...base, e: refs[at].e }, [dx, dy] = unit(d.step), dim = (type, value) => { const id = newId(); made.push({ id, type, refs: [base, to], value }); dimensions.push(id); };
    if (Math.abs(dy) < 1e-9 || Math.abs(dx) < 1e-9) {
      made.push({ id: newId(), type: Math.abs(dy) < 1e-9 ? 'horizontal' : 'vertical', refs: [base, to] });
      dim('distance', d.value ?? length(dist(d.step, [0, 0])));
    } else { dim('hdistance', length(Math.abs(d.step[0]))); dim('vdistance', length(Math.abs(d.step[1]))); }
  }
  return { entities: [...entities, ...out], cons: [...cons, ...made], pattern: pattern.id, dimensions };
}

/**
 * A circular pattern round a centre: a reference to a point ({ e, k }, the origin too) or a place, where a construction point is made. count with the original; angle: the angle between two
 * copies in degrees (missing: all round), value: the same as text. Returns { entities, cons, pattern: the id of the constraint, whose value is that angle } or null.
 */
export function circularPattern(entities, cons, ids, centre, { count, angle = 360 / count, value = count > 1 && Math.abs(angle - 360 / count) < 1e-9 ? `360/${Math.round(count)}` : numberText(angle) }, newId) {
  const chosen = entities.filter(e => ids.includes(e.id) && pointKeys(e).length && e.t !== 'rect'), n = Math.round(count), out = [];
  let ref = Array.isArray(centre) ? null : centre;
  const at = ref ? (ref.e === ORIGIN ? [0, 0] : pointAt(entities.find(e => e.id === ref.e), ref.k)) : centre;
  if (!chosen.length || !(n > 1) || !at || !angle || !Number.isFinite(angle)) return null;
  if (!ref) { const p = { id: newId(), t: 'point', p: [...at], cons: true }; out.push(p); ref = { e: p.id, k: 'p' }; }
  const refs = [ref];
  for (let i = 0; i < n; i++) for (const e of chosen) {
    const copy = i ? { ...moved(e, { turn: i * angle * Math.PI / 180, about: at }), id: newId() } : e;
    if (i) out.push(copy);
    refs.push({ e: copy.id });
  }
  const pattern = { id: newId(), type: 'cpattern', refs, n: [n], value };
  return { entities: [...entities, ...out], cons: [...cons, pattern], pattern: pattern.id };
}

/**
 * Another number of copies for a pattern: n = [nx, ny] or [n]. Copies that go away take their constraints with them (delete them with without()), new ones are made where they belong.
 * Copies deleted one by one stay deleted. Returns { entities, cons, gone: [ids of entities no longer needed] } or null. A full circle keeps the text of its angle: value replaces it.
 */
export function repattern(entities, cons, id, n, newId, { value } = {}) {
  const c = cons.find(x => x.id === id), linear = c?.type === 'lpattern';
  if (!linear && c?.type !== 'cpattern') return null;
  const head = linear ? [] : c.refs.slice(0, 1), [ox, oy = 1] = c.n, [nx, ny = 1] = n.map(Math.round), list = c.refs.slice(head.length), m = list.length / (ox * oy), byId = new Map(entities.map(e => [e.id, e]));
  if (!(nx * ny >= 2) || !(nx >= 1) || !(ny >= 1)) return null;
  const old = (i, j) => (i < ox && j < oy ? list.slice((j * ox + i) * m, (j * ox + i) * m + m) : null), seeds = old(0, 0).map(r => byId.get(r.e)), base = pointAt(seeds[0], anchor(seeds[0]).k);
  const step = (i, j) => { const r = old(i, j)?.[0], e = r && byId.get(r.e); return e ? sub(pointAt(e, anchor(e).k), base) : null; };
  // a direction there was no copy in before has no distance yet: that needs a pattern of its own
  const right = nx > 1 ? step(1, 0) : [0, 0], up = ny > 1 ? step(0, 1) : [0, 0];
  let centre = null, angle = 0;
  if (linear) { if (!right || !up) return null; }
  else {
    centre = head[0].e === ORIGIN ? [0, 0] : pointAt(byId.get(head[0].e), head[0].k);
    angle = (value === undefined ? measure(entities, c) : 360 / nx) * Math.PI / 180;
    if (!centre || !angle) return null;
  }
  const made = [], refs = [...head], used = new Set();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const there = old(i, j);
    if (there) { there.forEach(r => r && used.add(r.e)); refs.push(...there); continue; }
    for (const e of seeds) { const copy = { ...moved(own(e), linear ? { move: add(mul(right, i), mul(up, j)) } : { turn: i * angle, about: centre }), id: newId() }; made.push(copy); refs.push({ e: copy.id }); }
  }
  const changed = { ...c, refs, n: linear ? [nx, ny] : [nx], ...(value === undefined ? {} : { value }) };
  return { entities: [...entities, ...made], cons: cons.map(x => (x === c ? changed : x)), gone: list.filter(r => r && !used.has(r.e)).map(r => r.e) };
}
