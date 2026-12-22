/* MatShape – the constraint solver of a sketch (like the sketcher of OnShape).
   The unknowns are the numbers of the entities (the ends of lines, centres, radii, the angles of arcs). Every constraint and every dimension is one or more equations
   (sketcheq.js: the kinds, the references, the equations; lsq.js: the numbers). The solver moves the geometry as little as possible until every equation holds. What has
   nothing to do with each other is solved on its own, and what holds already is not touched. Lines, arcs and tangents keep the side and the way round they have.

   The analysis tells from the rank of the equations what is still free (blue), what is fully defined (black) and what is wrong (red):
     conflict    the constraint contradicts others or cannot be met. It is shown but NOT applied: the geometry keeps to the others instead of tearing apart in a compromise.
                 Of the ones that fight each other the size that was changed just now is left out, else the newest (the last in the list); explainConflicts names the whole set.
     redundant   it holds, but only says what others say already. That is fine (state ok); a new dimension like that is better shown as a driven one.

   While dragging, SketchDrag keeps the equations between the moves; solveSketch with drag does one such move. */

import { follow, gradient, groups, minimize, spaceOf, Structure, worst } from './lsq.js';
import { CONSTRAINTS, Joints, ORIGIN, System, cornerOf, equations, keepLength, pointAt, pointKeys, pull, valuesOf } from './sketcheq.js';
import { TAU, dist, dot, isRound, sub, sweepOf } from './sketchcurves.js';

export { CONSTRAINTS, ORIGIN, pointKeys, valuesOf } from './sketcheq.js';

const STILL = 1e-9;        // an equation this near to 0 (mm) holds: nothing has to move
const MET = 1e-6;          // farther away than this after solving: it does not hold

// ---- the problem -----------------------------------------------------------------------------------------------------------------------------

/** The constraints of a sketch as equations: { sys, parts: [{ c, rows, vars, dim, goal, now, turns }], errors }. */
function problemOf(entities, constraints, evaluate, { flip = [], before = null } = {}) {
  const then = before ? thenOf(entities, before) : entities, sys = new System(then), moves = movesOf(sys, then, entities), joints = new Joints(constraints), parts = [], errors = [];
  for (const c of constraints || []) {
    if (c.driven) continue;                    // it shows what the geometry measures and holds nothing
    const kind = CONSTRAINTS[c.type];
    let value = 0;
    if (kind?.dimension) {
      try { value = evaluate(c); } catch (error) { errors.push({ id: c.id, reason: 'value', error }); continue; }
      const fits = c.type === 'cpattern' ? Number.isFinite(value) && value !== 0 : kind.angle ? value >= 0 && value <= 180 : value > 0 && value < Infinity;
      if (!fits) { errors.push({ id: c.id, reason: 'value' }); continue; }
    }
    const dim = { v: value }, e = equations(sys, c, dim, joints, flip.includes(c.id));
    if (e.error) { errors.push({ id: c.id, reason: e.error }); continue; }
    parts.push({ c, rows: e.rows, vars: [...new Set(e.rows.flatMap(r => r.vars))], dim, goal: value, now: (flip.includes(c.id) ? -1 : 1) * (e.now ?? value), turns: e.turns || [] });
  }
  return { sys, parts, moves, errors };
}

/**
 * The curves of the model as they were when the sketch was solved last (before), where they have moved since. The equations are made with them, so that a hole inside of an edge stays inside when
 * the edge has gone past it.
 */
function thenOf(entities, before) {
  const was = new Map(before.map(e => [e.id, e]));
  return entities.map(e => {
    const old = e.use && was.get(e.id);
    if (!old || old === e || old.t !== e.t || valuesOf(old).length !== valuesOf(e).length) return e;
    // an edge that runs the other way round now
    return e.t === 'line' && dot(sub(e.b, e.a), sub(old.b, old.a)) < 0 && dist(e.a, old.b) + dist(e.b, old.a) < dist(e.a, old.a) + dist(e.b, old.b) ? { ...old, a: old.b, b: old.a } : old;
  });
}

/** The numbers of those curves: [{ e: the curve, v: the place in x, from, to }]. */
function movesOf(sys, then, entities) {
  return entities.flatMap((e, i) => {
    if (then[i] === e) return [];
    const from = valuesOf(then[i]), to = valuesOf(e), at = sys.vars(e.id);
    // the angles of an arc go the short way, and its sweep is counted as before
    if (e.t === 'arc') { to[3] = from[3] + turned(to[3] - from[3]); to[4] = to[3] + sweepOf(e) - sys.turn[at[3]]; }
    if (e.t === 'ellipse') to[4] = from[4] + turned(to[4] - from[4]);
    return at.map((v, k) => ({ e: e.id, v, from: from[k], to: to[k] }));
  });
}
const turned = a => a - TAU * Math.round(a / TAU);

const rowsOf = parts => parts.flatMap(p => p.rows);
const varsOf = parts => [...new Set(parts.flatMap(p => p.vars))];
const isSized = p => CONSTRAINTS[p.c.type].dimension && Math.abs(p.now - p.goal) > MET;   // a dimension that has to change
const holds = (part, x) => worst(part.rows, x) <= MET;

/**
 * Solves one group of constraints that hang together; x is changed in place. Returns the parts that cannot hold with the others (they are left out).
 */
function solveGroup(sys, parts, moves, x, iterations) {
  if (worst(rowsOf(parts), x) <= STILL) return [];
  const vars = varsOf(parts), start = vars.map(v => x[v]), turned = turns(sys, vars, x, { arcs: parts.some(isSized) || moves.length > 0 });
  const back = () => vars.forEach((v, i) => { x[v] = start[i]; });
  if (meet(sys, parts, moves, rowsOf(parts), x, iterations)) return [];
  back();

  // Something does not hold. Which equations only repeat others, so that they are true by themselves or contradict them? That is asked a little beside this place (on the
  // constraints that hold now), because here the geometry may stand in a special way: two lines in a row, a point in the middle by chance.
  const out = [], early = [], fine = parts.filter(p => holds(p, x)), held = new Set(fine);
  nudge(sys, vars, x);
  minimize(rowsOf(fine), x, { iterations: 20, limit: sys.limit, size: sys.effort });
  const beside = vars.map(v => x[v]);
  let left = parts;
  /** What went before the one to blame did can hold after all. */
  const again = () => {
    for (const p of early.slice(0, -1)) {
      const now = vars.map(v => x[v]), more = parts.filter(q => q === p || left.includes(q));
      if (holds(p, x) || meet(sys, more, moves, rowsOf(more), x, iterations)) { left = more; out.splice(out.indexOf(p), 1); } else vars.forEach((v, i) => { x[v] = now[i]; });
    }
    return out;
  };
  for (;;) {
    vars.forEach((v, i) => { x[v] = beside[i]; });
    const rows = rowsOf(left), { dependent } = spaceOf(rows, x, x.length, sys.size), independent = rows.filter((_, i) => !dependent[i]);
    back();
    // (all of them together: that was tried)
    let ok = worst(independent, x) <= STILL || (!(left === parts && independent.length === rows.length) && meet(sys, left, moves, independent, x, iterations));
    if (!ok) { back(); shift(sys, vars, independent, x); ok = attempt(sys, left, independent, x, iterations) && !turned(x); }
    if (!ok) { vars.forEach((v, i) => { x[v] = beside[i]; }); minimize(independent, x, { iterations, limit: sys.limit, size: sys.effort }); ok = worst(independent, x) <= MET && !turned(x); }
    if (!ok) { back(); attempt(sys, left, independent, x, iterations); }
    const wrong = left.filter(p => !holds(p, x));
    if (ok && !wrong.length) return again();
    // the equations that can be met are met: what does not hold now contradicts them. Else the newest of those that did not hold before goes – a size there is no room for is
    // left out, not the corners of the outline – or the newest of those that pull against each other
    const gone = ok ? wrong : [left.findLast(p => !held.has(p)) || wrong[wrong.length - 1] || left[left.length - 1]];
    out.push(...gone);
    if (!ok) early.push(...gone);
    left = left.filter(p => !gone.includes(p));
    if (ok && !gone.some(p => p.rows.some(r => independent.includes(r)))) return again();
    if (!left.length) { back(); return out; }
  }
}

/** From here to where the rows hold: other sizes and curves of the model that moved go there in steps, so that nothing turns over on the way; what is new (a constraint) is met at once. */
function meet(sys, parts, moves, rows, x, iterations) {
  const vars = varsOf(parts), start = vars.map(v => x[v]), turned = turns(sys, vars, x, { arcs: parts.some(isSized) || moves.length > 0 });
  const back = () => vars.forEach((v, i) => { x[v] = start[i]; });
  if (inSteps(sys, parts, moves, rows, x, iterations)) return true;
  back();
  // the line next to it was used up although others could have given way: once more with lines that want to keep their length
  if (inSteps(sys, parts, moves, rows, x, iterations, stiff(sys, parts))) return true;
  back();
  return attempt(sys, parts, rows, x, iterations) && !turned(x);
}

/**
 * Did an arc jump to the other way round since now (arcs), or a line or a radius vanish? Where there is no room for a new size an outline can still close by arcs that run the long way (270°
 * instead of 90°); a line without a length is level, upright and tangent to everything: that is no answer. least: how short a line may become (its place in x -> mm).
 */
function turns(sys, vars, x, { arcs: watch = true, least = null } = {}) {
  const has = new Set(vars), arcs = watch ? [...has].filter(v => sys.kind[v] === 's') : [], round = [...has].filter(v => sys.kind[v] === 'r'), wide = round.map(v => x[v]), open = arcs.map(v => x[v + 1] - x[v]), size = (y, n) => Math.hypot(y[n + 2] - y[n], y[n + 3] - y[n + 1]);
  const lines = sys.entities.filter(e => e.t === 'line' && !e.use).map(e => sys.first.get(e.id)).filter(n => has.has(n) || has.has(n + 1)), long = lines.map(n => size(x, n));
  return y => arcs.some((v, i) => Math.abs(y[v + 1] - y[v] - open[i]) > 0.75 * Math.PI) || round.some((v, i) => y[v] < Math.min(1e-3, 1e-3 * wide[i])) || lines.some((n, i) => size(y, n) < (least?.get(n) ?? Math.min(1e-3, 1e-3 * long[i])));
}

/** The lines the constraints are about (those of the model not) want to keep their length, a short one more than a long one: it is the first that would be used up. */
function stiff(sys, parts) {
  const lines = [...new Set(parts.flatMap(p => (p.c.refs || []).flatMap(r => (r ? [r.e, r.e2] : []))))].map(i => sys.byId.get(i)).filter(e => e?.t === 'line' && !e.use), length = e => dist(e.a, e.b) || 1, shortest = Math.min(...lines.map(length));
  return lines.map(e => ({ ...keepLength(sys, e), w: 0.1 * shortest / length(e) }));
}

/** One way to meet the rows from here; lines that have to turn far turn first (with their length), then everything settles exactly. */
function attempt(sys, parts, rows, x, iterations) {
  const turning = new Set(parts.flatMap(p => p.turns.map(t => t.e)));
  if (turning.size) {
    const swap = new Map(parts.filter(p => p.turns[0]?.rows).map(p => [p.rows[0], p.turns[0].rows[0]]));
    minimize([...rows.map(r => swap.get(r) || r), ...[...turning].map(e => keepLength(sys, e)).filter(r => r.vars.length)], x, { iterations: 40, limit: sys.limit, size: sys.effort });
  }
  minimize(rows, x, { iterations, limit: sys.limit, size: sys.effort });
  return worst(rows, x) <= MET;
}

/** Everything moves together, as it is, to where the equations hold best: a shape that is tied to a far place should go there, not stretch. */
function shift(sys, vars, rows, x) {
  for (let n = 0; n < 4; n++) {
    let xx = 1e-9, xy = 0, yy = 1e-9, gx = 0, gy = 0;
    for (const r of rows) {
      const g = gradient(r, x), f = r.f(x);
      let dx = 0, dy = 0;
      r.vars.forEach((v, i) => { if (sys.kind[v] === 'x') dx += g[i]; else if (sys.kind[v] === 'y') dy += g[i]; });
      xx += dx * dx; xy += dx * dy; yy += dy * dy; gx += dx * f; gy += dy * f;
    }
    const det = xx * yy - xy * xy, mx = (xy * gy - yy * gx) / det, my = (xy * gx - xx * gy) / det;
    for (const v of vars) x[v] += sys.kind[v] === 'x' ? mx : sys.kind[v] === 'y' ? my : 0;
  }
}

/**
 * The dimensions go from what they measure now to their values, and the curves of the model from where they were, in steps: a big change keeps the shape on its way. Every step starts where
 * the last one was heading, is made smaller when it does not work and larger when it does. soft: equations that are met as well as it goes. false: it did not get there, or nothing changed.
 */
function inSteps(sys, parts, moves, rows, x, iterations, soft = []) {
  const dims = parts.filter(isSized), used = new Set(parts.flatMap(p => (p.c.refs || []).flatMap(r => (r ? [r.e, r.e2] : [])))), way = moves.filter(m => used.has(m.e));
  if (!dims.length && !way.length) return false;
  const reach = s => { dims.forEach(p => { p.dim.v = p.now + (p.goal - p.now) * s; }); way.forEach(m => { x[m.v] = s < 1 ? m.from + (m.to - m.from) * s : m.to; }); };
  const structure = new Structure(rows, sys.effort), { vars } = structure, all = [...rows, ...soft], wide = soft.length ? new Structure(all, sys.effort) : null;
  let before = structure.read(x), from = 0, s = 0, step = 1 / 16;
  for (let n = 0; n < 60 && s < 1; n++) {
    const next = Math.min(1, s + step), ahead = s > from ? (next - s) / (s - from) : 0, old = structure.read(x), turned = turns(sys, vars, x);
    reach(next);
    const on = old.map((v, i) => (v - before[i]) * ahead), k = sys.limit(x, vars, on);
    structure.move(x, on, k);
    if (wide) minimize(all, x, { iterations: 12, limit: sys.limit, structure: wide });
    minimize(rows, x, { iterations: 12, limit: sys.limit, structure });
    if (worst(rows, x) <= MET && !turned(x)) { before = old; from = s; s = next; step *= 2; } else { structure.write(x, old); step /= 4; if (step < 1 / 500) break; }
  }
  const turned = turns(sys, vars, x);
  reach(1);
  if (s < 1 && wide) return false;
  minimize(rows, x, { iterations, limit: sys.limit, structure });
  return worst(rows, x) <= MET && !turned(x);
}

/** Moves the numbers a little, always the same way: about 2 % of the size of what they belong to. */
function nudge(sys, vars, x) {
  const places = vars.filter(v => 'xy'.includes(sys.kind[v])).map(v => x[v]), size = Math.max(1e-3, Math.min(1e5, Math.max(...places) - Math.min(...places) || 1));
  vars.forEach((v, i) => {
    const h = Math.sin((i + 1) * 12.9898) * 43758.5453, r = (h - Math.floor(h)) * 2 - 1;
    x[v] += 'xy'.includes(sys.kind[v]) ? r * 0.02 * size : sys.kind[v] === 'r' ? r * 0.05 * x[v] : r * 0.05;
  });
}

/**
 * Solves a sketch. evaluate(constraint) -> the value of a dimension (mm or degrees; may throw).
 * options: drag: [{ ref, to }] pulls points towards places (one move; a ref without k: the circle or arc goes through the place); analyse: false = without the states;
 * flip: ids of dimensions whose second thing should go to the other side of the first; iterations: how long to try (below 0: only look, nothing moves).
 * Returns { entities, analysis } (entities that did not move are the same objects) – analysis: { dof, entity: Map(id -> 'defined'|'free'|'conflict'), point: Map('id.k' -> state),
 * constraint: Map(id -> 'ok'|'driven'|'conflict'|'error'), errors: [{ id, reason: 'value'|'gone'|'kind' }], conflicts: [ids, errors too], redundant: [ids] }.
 */
export function solveSketch(entities, constraints, evaluate, options = {}) {
  if (options.drag?.length) {
    const refs = options.drag.map(d => d.ref), last = dragged.get(entities), drag = last?.goesOn(entities, constraints, evaluate, refs) ? last : new SketchDrag(entities, constraints, evaluate, refs), moved = drag.to(options.drag.map(d => d.to));
    dragged.set(moved, drag);
    return options.analyse === false ? { entities: moved } : { entities: moved, analysis: solveSketch(moved, constraints, evaluate, { iterations: -1 }).analysis };
  }
  const { sys, parts, moves, errors } = problemOf(entities, constraints, evaluate, options), x = Float64Array.from(sys.x), iterations = options.iterations || 80, wrong = new Set();
  for (const m of moves) x[m.v] = m.to;
  if (iterations < 0) parts.filter(p => !holds(p, x)).forEach(p => wrong.add(p));
  else for (const g of groups(parts, x.length)) solveGroup(sys, g.rows, moves, x, iterations).forEach(p => wrong.add(p));
  const result = { entities: sys.write(x).map((e, i) => (e.use ? entities[i] : e)) };
  if (options.analyse !== false) result.analysis = analyse(sys, x, parts, wrong, errors, constraints || []);
  return result;
}

/** The entities a drag returned -> that drag: the next move of the same one goes on with its equations. */
const dragged = new WeakMap();
const sameRefs = (a, b) => a.length === b.length && a.every((r, i) => r.e === b[i].e && r.k === b[i].k && r.e2 === b[i].e2);

/** What every constraint wants now: the value of a dimension, or whether it holds at all. */
const wantedBy = (constraints, evaluate) => (constraints || []).map(c => { try { return c.driven ? 'driven' : CONSTRAINTS[c.type]?.dimension ? evaluate(c) : c.type; } catch { return 'error'; } });

/**
 * Dragging points of a sketch: the equations are made once, every move goes on from the last one. Only what hangs on the dragged points takes part, the rest stays as it is.
 *   const drag = new SketchDrag(entities, cons, evaluate, refs); entities = drag.to([[x, y], …]);
 * (one place per ref; refs as in solveSketch, dragRefs gives the ones for a curve that was grasped). A constraint that does not hold at the start is a conflict and takes no part.
 */
export class SketchDrag {
  constructor(entities, constraints, evaluate, refs) {
    const { sys, parts } = problemOf(entities, constraints, evaluate);
    Object.assign(this, { sys, constraints, refs, wanted: wantedBy(constraints, evaluate) });
    this.x = Float64Array.from(sys.x);
    this.places = refs.map(() => [0, 0]);
    const pulls = refs.flatMap((ref, i) => pull(sys, ref, this.places[i])), held = parts.filter(p => holds(p, this.x));
    // points that are joined to each other are pulled to the same place: that is no reason to look at the others
    this.groups = groups([...held, ...pulls], this.x.length).map(g => ({ rows: rowsOf(g.rows.filter(r => r.rows)), pulls: g.rows.filter(r => !r.rows) })).filter(g => g.pulls.length);
    for (const g of this.groups) g.structure = new Structure([...g.rows, ...g.pulls], sys.effort);
    this.vars = [...new Set(this.groups.flatMap(g => [...g.structure.vars]))];
    this.points = refs.map(r => (r.k && r.e !== ORIGIN ? sys.point(r) : null));
    // between round corners a little of a side is left: from nothing it would not know its direction any more
    this.least = new Map(held.filter(p => p.c.type === 'tangent').flatMap(p => p.c.refs.map(r => sys.byId.get(r.e))).filter(e => e?.t === 'line').map(e => [sys.first.get(e.id), Math.min(Math.max(0.01, 0.01 * dist(e.a, e.b)), 0.5 * dist(e.a, e.b))]));
  }

  /** Is this the same drag, with nothing changed since the last move? */
  goesOn(entities, constraints, evaluate, refs) {
    if (constraints !== this.constraints || !sameRefs(refs, this.refs) || !this.sys.reads(entities, this.x)) return false;
    const wanted = wantedBy(constraints, evaluate);
    return wanted.length === this.wanted.length && wanted.every((v, i) => v === this.wanted[i]);
  }

  /** Pulls the points to these places as far as the constraints let them; returns the entities. */
  to(places) {
    const { sys, x } = this, before = x.slice();
    // where an arc would jump to the other way round (a side is used up) it goes only half the way, then on as far as that is no longer so: at the end of its room it stops
    for (let n = 0, half = false; n < 3; n++) {
      const old = x.slice(), turned = turns(sys, this.vars, x, { least: this.least });
      places.forEach((p, i) => { const at = [...p]; if (half) this.points[i]?.read(x, at, 0); for (const k of [0, 1]) this.places[i][k] = (at[k] + p[k]) / 2; });
      for (const g of this.groups) {
        follow(g.rows, g.pulls, x, { limit: sys.limit, structure: g.structure });
        if (worst(g.rows, x) > STILL) minimize(g.rows, x, { iterations: 30, limit: sys.limit, structure: g.own ||= new Structure(g.rows, sys.effort) });
        if (worst(g.rows, x) > MET) x.set(old);
      }
      const stop = turned(x);
      if (stop) x.set(old);
      if (stop === half) break;
      half = stop;
    }
    // what is defined does not tremble
    if (x.every((v, i) => Math.abs(v - before[i]) < 1e-8)) x.set(before);
    return sys.write(x);
  }
}

/** What is pulled when a curve is grasped: a line, a spline as a whole, a circle and an arc change their radius; a point of the sketch is pulled itself. */
export function dragRefs(e) {
  if (isRound(e)) return [{ e: e.id }];
  if (e.t === 'ellipse') return [{ e: e.id, k: 'c' }];
  return pointKeys(e).map(k => ({ e: e.id, k }));
}

// ---- the analysis ------------------------------------------------------------------------------------------------------------------------------

/** The state of the sketch: a number is defined when the (applied) equations determine it. The origin and geometry from the model are fixed; nothing else is. */
function analyse(sys, x, parts, wrong, errors, constraints) {
  const n = x.length, active = parts.filter(p => !wrong.has(p)), { space, dependent } = spaceOf(rowsOf(active), x, n, sys.size);
  const broken = new Set([...errors.map(e => e.id), ...[...wrong].map(p => p.c.id)]), conflicts = constraints.filter(c => broken.has(c.id)).map(c => c.id);
  const redundant = [];
  let at = 0;
  for (const p of active) { if (p.rows.length && p.rows.every((_, i) => dependent[at + i])) redundant.push(p.c.id); at += p.rows.length; }

  const defined = v => sys.fixed[v] || space.fixes(v);
  const inConflict = new Set(constraints.filter(c => broken.has(c.id)).flatMap(c => (c.refs || []).filter(Boolean).flatMap(r => [r.e, r.e2])));
  const entity = new Map(), point = new Map(), constraint = new Map();
  for (const e of sys.entities) {
    const bad = inConflict.has(e.id), all = !bad && sys.vars(e.id).every(defined);
    entity.set(e.id, bad ? 'conflict' : all ? 'defined' : 'free');
    for (const k of pointKeys(e)) point.set(e.id + '.' + k, bad ? 'conflict' : all || pointDefined(sys, space, defined, sys.point({ e: e.id, k }), x) ? 'defined' : 'free');
  }
  const failed = new Set(errors.map(e => e.id));
  for (const c of constraints) constraint.set(c.id, c.driven ? 'driven' : failed.has(c.id) ? 'error' : broken.has(c.id) ? 'conflict' : 'ok');
  return { dof: n - sys.fixed.filter(Boolean).length - space.rank, entity, point, constraint, errors, conflicts, redundant };
}

/** Is a point determined? The end of an arc can be, though the arc itself is still free. */
function pointDefined(sys, space, defined, port, x) {
  if (port.vars.every(defined)) return true;
  if (port.vars.length < 3) return false;
  return [[1, 0], [0, 1]].every(d => {
    const g = new Float64Array(port.vars.length + 1);
    port.pass(x, d, 0, g, port.vars.map((v, i) => (sys.fixed[v] ? port.vars.length : i)));
    return space.contains(port.vars, g.subarray(0, port.vars.length));
  });
}

/**
 * Why a sketch is red: for every constraint in conflict the smallest set of constraints that fight each other (without any one of them the others hold), so the panel
 * can show them together and offer a way out. Returns [{ id, reason: 'conflict'|'value'|'gone'|'kind', set: [ids, the conflict itself first, then from new to old], dimensions:
 * [{ id, now }] (the dimensions of the set and what they measure now: this value, or "driven", ends the fight) }]. analysis: the one of solveSketch for these entities.
 */
export function explainConflicts(entities, constraints, evaluate, analysis = solveSketch(entities, constraints, evaluate).analysis) {
  const { sys, parts, errors } = problemOf(entities, constraints, evaluate), byId = new Map(parts.map(p => [p.c.id, p])), start = Float64Array.from(sys.x);
  const good = parts.filter(p => analysis.constraint.get(p.c.id) === 'ok');
  const measured = p => ({ id: p.c.id, now: measure(entities, p.c) });
  let work = 0;
  /** Can all of the list hold together? There is an end to the looking: a set that is too large is better than a page that does not answer. */
  const agree = list => work > 4000 || [false, true].some(nudged => {
    work += list.length;
    const x = start.slice();
    if (nudged) nudge(sys, varsOf(list), x);
    return meet(sys, list, [], rowsOf(list), x, 60);
  });
  const out = errors.map(e => ({ id: e.id, reason: e.reason, set: [e.id], dimensions: [] }));
  for (const id of analysis.conflicts) {
    const own = byId.get(id);
    if (!own) continue;
    // what is against it is mostly near it: the neighbours of the neighbours … until there is a contradiction. Of those goes what is not needed for it, many at once at first
    const set = [own], seen = new Set(own.vars);
    for (let more = good, wait = 0; more.length && work <= 4000;) {
      const next = more.filter(p => p.vars.some(v => seen.has(v)));
      if (!next.length) break;
      set.push(...next);
      next.forEach(p => p.vars.forEach(v => seen.add(v)));
      more = more.filter(p => !next.includes(p));
      if (++wait % 2 === 0 && !agree(set)) break;
    }
    for (let n = set.length >> 1; n; n >>= 1) for (let i = set.length; i > 1; i -= n) { const from = Math.max(1, i - n), some = set.splice(from, i - from); if (agree(set)) set.splice(from, 0, ...some); }
    const others = parts.filter(p => p !== own && set.includes(p)).reverse();
    out.push({ id, reason: 'conflict', set: [id, ...others.map(p => p.c.id)], dimensions: [own, ...others].filter(p => CONSTRAINTS[p.c.type].dimension).map(measured) });
  }
  return out;
}

// ---- measuring ----------------------------------------------------------------------------------------------------------------------------------

/** The places of the entities by id, kept with the list (the editor asks for hundreds of points per frame). A list that changed is noticed: the entity at the place is checked. */
const indexes = new WeakMap();
function entityOf(entities, id) {
  let index = indexes.get(entities);
  const at = index?.get(id);
  if (at !== undefined && entities[at]?.id === id) return entities[at];
  if (index && at === undefined && index.size === entities.length) return undefined;
  indexes.set(entities, index = new Map(entities.map((e, i) => [e.id, i])));
  return entities[index.get(id)];
}

const involved = (entities, refs) => [...new Set((refs || []).filter(Boolean).flatMap(r => [r.e, r.e2]))].map(id => entityOf(entities, id)).filter(Boolean);

/** The current value of a dimension in the geometry (mm or degrees), or null. */
export function measure(entities, c) {
  const e = equations(new System(involved(entities, c.refs)), c);
  return e.error || !e.rows.length ? null : e.now ?? null;
}

/** Can the solver hold this constraint (do its references exist and fit its kind)? */
export const fits = (entities, c) => !equations(new System(involved(entities, c.refs)), c).error;

/** Does the geometry fulfil this constraint as it stands? value: of a dimension (mm or degrees). For the tools that move things: what no longer holds is let go. */
export function isMet(entities, c, value = 0, tolerance = 1e-5) {
  const sys = new System(involved(entities, c.refs)), e = equations(sys, c, { v: value });
  return !e.error && worst(e.rows, sys.x) <= tolerance;
}

/** A point of the sketch by its reference (for labels and glyphs). */
export function pointOfRef(entities, ref) {
  if (ref?.e === ORIGIN) return [0, 0];
  const e = ref && entityOf(entities, ref.e);
  return e ? (ref.k === 'x' ? cornerOf(e, entityOf(entities, ref.e2)) : pointAt(e, ref.k)) : null;
}

// ---- older sketches and the ones of the AI ---------------------------------------------------------------------------------------------------------

/** The constraints of the sketch format before constraints existed ("dims" of length, diameter ... and "distance" with p1 / p2) as constraints. */
function migrateDims(dims) {
  return (dims || []).map(d => {
    if (d.kind === 'distance') return { id: d.id, type: 'distance', refs: [ref(d.p1), ref(d.p2)], value: d.value };
    return { id: d.id, type: d.kind, refs: [{ e: d.ref }], value: d.value };
  });

  function ref(p) { return { e: p?.id, k: p?.at === 'a' || p?.at === 'b' ? p.at : p?.at === 'c' ? 'c' : 'p' }; }
}

/** The constraints of a sketch: the new list, or the old dims turned into constraints. */
export function constraintsOf(params) {
  return params?.cons || migrateDims(params?.dims);
}

/**
 * Makes a sketch from before the constraints (or from the AI) editable like one drawn here, the way OnShape builds these shapes:
 * - a rectangle becomes four lines, joined, two horizontal and two vertical (its width / height dimensions become lengths of its sides);
 * - a polygon becomes its sides on a construction circle (joined, corners on the circle, all sides equal; its radius dimension goes to the circle);
 * - with infer: ends that lie on each other (not farther than near: a drawing from another program has gaps by rounding, 0.01 suits it) become coincident, also with the
 *   origin; exactly level / upright lines horizontal / vertical.
 * Returns { entities, cons, replaced: { oldId: [newIds] } } – replaced is needed to rename the chosen profiles of features.
 */
export function adoptSketch(entities, constraints, { infer = false, near = 1e-5, id = n => n } = {}) {
  const out = [];
  // a kind nobody knows (the AI makes one up now and then) holds nothing, and a sketch with it could not be opened
  const cons = (constraints || []).filter(c => CONSTRAINTS[c.type]).map(c => ({ ...c, refs: (c.refs || []).map(r => ({ ...r })) }));
  const added = [];
  const replaced = {};
  const add = (type, refs, extra) => added.push({ id: id('k'), type, refs, ...extra });
  const redirect = (oldId, map) => cons.forEach(c => c.refs.forEach((r, i) => { if (r?.e === oldId) c.refs[i] = map(r, c); }));

  for (const e of entities || []) {
    if (e.t === 'rect') {
      const [x0, y0] = e.a, [x1, y1] = e.b;
      const P = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      const L = P.map((p, i) => ({ id: `${e.id}_${i + 1}`, t: 'line', a: p, b: P[(i + 1) % 4], ...(e.cons ? { cons: true } : {}) }));
      out.push(...L);
      for (let i = 0; i < 4; i++) add('coincident', [{ e: L[i].id, k: 'b' }, { e: L[(i + 1) % 4].id, k: 'a' }]);
      add('horizontal', [{ e: L[0].id }]); add('horizontal', [{ e: L[2].id }]); add('vertical', [{ e: L[1].id }]); add('vertical', [{ e: L[3].id }]);
      redirect(e.id, (r, c) => (r.k === 'a' ? { e: L[0].id, k: 'a' } : r.k === 'b' ? { e: L[2].id, k: 'a' } : c.type === 'height' ? { e: L[1].id } : { e: L[0].id }));
      cons.forEach(c => { if (c.type === 'width' || c.type === 'height') c.type = 'length'; });
      replaced[e.id] = L.map(l => l.id);
      continue;
    }
    if (e.t === 'polygon') {
      const n = Math.max(3, Math.round(e.n || 6)), rot = (e.rot || 0) * Math.PI / 180;
      const V = Array.from({ length: n }, (_, i) => [e.c[0] + e.r * Math.cos(rot + 2 * Math.PI * i / n), e.c[1] + e.r * Math.sin(rot + 2 * Math.PI * i / n)]);
      const circle = { id: `${e.id}_c`, t: 'circle', c: [...e.c], r: e.r, cons: true };
      const L = V.map((p, i) => ({ id: `${e.id}_${i + 1}`, t: 'line', a: p, b: V[(i + 1) % n], ...(e.cons ? { cons: true } : {}) }));
      out.push(circle, ...L);
      for (let i = 0; i < n; i++) {
        add('coincident', [{ e: L[i].id, k: 'b' }, { e: L[(i + 1) % n].id, k: 'a' }]);
        add('onCurve', [{ e: L[i].id, k: 'a' }, { e: circle.id }]);
        if (i) add('equal', [{ e: L[0].id }, { e: L[i].id }]);
      }
      redirect(e.id, r => (r.k ? { e: circle.id, k: 'c' } : { e: circle.id }));
      replaced[e.id] = L.map(l => l.id);
      continue;
    }
    out.push(e);
  }

  const all = [...cons, ...added];
  if (infer) {
    // ends on each other: coincident (unless a chain of coincidents joins them already)
    const parent = new Map();
    const find = k => { while (parent.has(k) && parent.get(k) !== k) k = parent.get(k); return k; };
    const union = (a, b) => parent.set(find(a), find(b));
    for (const c of all) if (c.type === 'coincident' && c.refs[0]?.k && c.refs[1]?.k) union(c.refs[0].e + '.' + c.refs[0].k, c.refs[1].e + '.' + c.refs[1].k);
    const cells = new Map(), spots = [];
    const place = (ref, p, closed) => {
      const cx = Math.floor(p[0] / near), cy = Math.floor(p[1] / near);
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const spot of cells.get((cx + i) + ':' + (cy + j)) || []) if (Math.hypot(spot.p[0] - p[0], spot.p[1] - p[1]) <= near && (closed || !spot.refs.some(r => r.e === ref.e))) { spot.refs.push(ref); return; }
      const spot = { p, refs: [ref] }, key = cx + ':' + cy;
      if (cells.has(key)) cells.get(key).push(spot); else cells.set(key, [spot]);
      spots.push(spot);
    };
    place({ e: ORIGIN, k: 'p' }, [0, 0]);
    for (const e of out) {
      if (e.t === 'line') { place({ e: e.id, k: 'a' }, e.a); place({ e: e.id, k: 'b' }, e.b); }
      else if (e.t === 'arc') { place({ e: e.id, k: 's' }, [e.c[0] + e.r * Math.cos(e.a0), e.c[1] + e.r * Math.sin(e.a0)]); place({ e: e.id, k: 'e' }, [e.c[0] + e.r * Math.cos(e.a1), e.c[1] + e.r * Math.sin(e.a1)]); place({ e: e.id, k: 'c' }, e.c); }
      else if (e.t === 'circle') place({ e: e.id, k: 'c' }, e.c);
      else if (e.t === 'point') place({ e: e.id, k: 'p' }, e.p);
      else if (e.t === 'spline' && e.pts.length > 1) { place({ e: e.id, k: 'a' }, e.pts[0]); place({ e: e.id, k: 'b' }, e.pts[e.pts.length - 1], true); }
    }
    for (const { refs } of spots) {
      for (let i = 1; i < refs.length; i++) {
        const a = refs[0].e + '.' + refs[0].k, b = refs[i].e + '.' + refs[i].k;
        if (find(a) === find(b)) continue;
        add('coincident', [refs[0], refs[i]]);
        union(a, b);
      }
    }
    // exactly level or upright lines
    const hv = new Set(all.filter(c => (c.type === 'horizontal' || c.type === 'vertical') && c.refs.length === 1).map(c => c.refs[0].e));
    for (const e of out) {
      if (e.t !== 'line' || hv.has(e.id)) continue;
      const dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], l = Math.hypot(dx, dy);
      if (l < 1e-9) continue;
      if (Math.abs(dy) < 1e-7 * l) add('horizontal', [{ e: e.id }]);
      else if (Math.abs(dx) < 1e-7 * l) add('vertical', [{ e: e.id }]);
    }
  }
  return { entities: out, cons: [...cons, ...added], replaced };
}
