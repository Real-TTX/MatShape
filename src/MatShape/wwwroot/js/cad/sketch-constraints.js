/* MatShape – the constraints of a sketch from the side of the person: what a selection can be given (all of it at once: ten lines parallel to the first), and why a sketch is red in words with
   a way out. The equations are in sketcheq.js, the search for the reasons in sketchsolve.js. No DOM. */

import { CONSTRAINTS, ORIGIN, fits, pointOfRef, valuesOf } from './sketchsolve.js';
import { dist, isRound } from './sketchcurves.js';

/** The constraints in the order in which they are offered. */
export const KINDS = ['coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'tangent', 'equal', 'midpoint', 'concentric', 'symmetric', 'normal', 'fix'];

const same = (a, b) => a?.e === b?.e && (a?.k || '') === (b?.k || '') && (a?.e2 || '') === (b?.e2 || '');
/** Constraints of these kinds say the same with their things the other way round. */
const turns = (a, b) => a.every((r, i) => same(r, b[i])) || (a.length === 2 && same(a[0], b[1]) && same(a[1], b[0]));
export const says = (c, x) => c.type === x.type && c.refs?.length === x.refs.length && turns(c.refs, x.refs);

/**
 * The constraints of a kind for picked things ({ kind: 'point' | 'curve', ref, entity }) in the order they were picked, without ids; the first one is the measure for the others. null: it does not fit.
 */
export function constraintsFor(type, items, entities) {
  const points = items.filter(i => i.kind === 'point'), curves = items.filter(i => i.kind === 'curve' && i.entity), all = curves.length;
  const lines = curves.filter(c => c.entity.t === 'line'), rounds = curves.filter(c => isRound(c.entity)), ellipses = curves.filter(c => c.entity.t === 'ellipse'), straight = [...lines, ...ellipses];
  const make = (refs, more) => ({ type, refs, ...more }), toFirst = list => list.slice(1).map(x => make([list[0].ref, x.ref]));
  let out = null;
  switch (type) {
    case 'coincident':
      if (points.length && all === 1) out = points.map(p => ({ type: 'onCurve', refs: [p.ref, curves[0].ref] }));
      else if (points.length > 1 && !all) out = toFirst(points);
      else if (!points.length && all > 1 && (lines.length === all || rounds.length === all)) out = toFirst(curves);
      break;
    case 'horizontal':
    case 'vertical':
      if (points.length > 1 && !all) out = toFirst(points);
      else if (!points.length && all && straight.length === all) out = curves.map(c => make([c.ref]));
      break;
    case 'parallel':
    case 'perpendicular':
      if (!points.length && all > 1 && straight.length === all) out = toFirst(curves);
      break;
    case 'equal':
      if (!points.length && all > 1 && [lines, rounds, ellipses].some(l => l.length === all)) out = toFirst(curves);
      break;
    case 'concentric':
      if (!points.length && all > 1 && rounds.length + ellipses.length === all) out = toFirst(curves);
      else if (points.length === 1 && all === 1 && curves[0].entity.c) out = [{ type: 'coincident', refs: [points[0].ref, { ...curves[0].ref, k: 'c' }] }];
      break;
    case 'tangent': {
      const others = curves.filter(c => c.entity.t !== 'line'), pair = (a, b) => {
        const [x, y] = [a.entity, b.entity];
        return make([a.ref, b.ref], isRound(x) && isRound(y) ? { inside: dist(x.c, y.c) < Math.max(x.r, y.r) } : {});
      };
      if (points.length || !others.length) break;
      if (all === 2) out = [pair(curves[0], curves[1])]; else if (lines.length === 1) out = others.map(c => pair(lines[0], c));
      break;
    }
    case 'normal':
      if (!points.length && all === 2 && lines.length < 2) out = [make(curves.map(c => c.ref))];
      break;
    case 'midpoint':
      if (points.length === 1 && all === 1) out = [make([points[0].ref, curves[0].ref])];
      else if (points.length === 3 && !all) out = [make(points.map(p => p.ref))];
      break;
    case 'symmetric': {
      // the last line that was picked is the axis
      const axis = lines[lines.length - 1], rest = items.filter(i => i !== axis);
      if (axis && rest.length === 2 && rest[0].kind === rest[1].kind) out = [make([rest[0].ref, rest[1].ref, axis.ref])];
      break;
    }
    case 'fix':
      out = [...points.filter(p => p.ref.e !== ORIGIN).map(p => make([p.ref], { at: pointOfRef(entities, p.ref) })), ...curves.map(c => make([c.ref], { at: valuesOf(c.entity) }))];
      break;
  }
  return out?.length && out.every(c => c.refs.every((r, i) => !c.refs.slice(0, i).some(q => same(q, r))) && fits(entities, c)) ? out : null;
}

/** The kinds a selection can be given. */
export const offered = (items, entities) => (items.length ? KINDS.filter(type => constraintsFor(type, items, entities)) : []);

/** Is it about one of these entities (a set of ids)? */
export const about = (c, ids) => (c.refs || []).some(r => r && (ids.has(r.e) || ids.has(r.e2)));

/** Does it only join points or put one on a curve? Those are shown as dots, and only where one looks. */
export const isDot = c => c.type === 'coincident' || c.type === 'onCurve';

/**
 * What ends a fight between constraints: [{ do: 'value' | 'driven' | 'delete', id, now? }], the best first. x: one entry of explainConflicts, cons: the constraints.
 * A dimension can take the value the others give it or only show it; anything else, and what cannot be computed or points at nothing, can only go.
 */
export function waysOut(x, cons) {
  const byId = new Map(cons.map(c => [c.id, c])), own = byId.get(x.id), out = [];
  if (x.reason === 'gone' || x.reason === 'kind') return [{ do: 'delete', id: x.id }];
  if (x.reason === 'value') return [{ do: 'edit', id: x.id }, { do: 'delete', id: x.id }];
  // the newest one is what was just asked for: it is what most likely should give way
  if (CONSTRAINTS[own?.type]?.dimension) { out.push({ do: 'driven', id: own.id }); const now = x.dimensions.find(d => d.id === own.id)?.now; if (now > 0) out.push({ do: 'value', id: own.id, now }); }
  out.push({ do: 'delete', id: x.id });
  for (const d of x.dimensions) if (d.id !== x.id && out.length < 4) out.push({ do: 'driven', id: d.id });
  return out;
}
