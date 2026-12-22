/* MatShape – what becomes of the constraints when a tool changes the geometry of a sketch: a curve is cut, lengthened, replaced by pieces or deleted. The tools
   (sketchtools.js, sketchcopy.js) say what the curve has become; here every constraint and dimension that still holds is carried over to it, in another form where
   that is needed (the length of a line that was cut in two is the distance between its outer ends now), and the rest is let go. Plain functions on
   { entities, cons }, no DOM. */

import { CONSTRAINTS, fits, isMet, measure, pointKeys, valuesOf } from './sketchsolve.js';
import { pointAt } from './sketcheq.js';
import { dist, endKeys, isRound, nearestOn } from './sketchcurves.js';

/** A length as the text of a dimension. */
export const numberText = mm => String(Math.round(mm * 1e4) / 1e4);
/** Is the text of a dimension only a number (and no expression or variable)? */
export const isPlain = text => /^\s*[-+]?(\d+([.,]\d*)?|[.,]\d+)\s*$/.test(String(text ?? ''));
const mentions = (c, id) => (c.refs || []).some(r => r && (r.e === id || r.e2 === id));
const sameRef = (a, b) => a?.e === b?.e && (a?.k || '') === (b?.k || '') && (a?.e2 || '') === (b?.e2 || '');
/** Adds a constraint unless the list has it already. */
export function tie(cons, newId, type, refs, extra) {
  if (cons.some(c => c.type === type && c.refs?.length === refs.length && (refs.every((r, i) => sameRef(r, c.refs[i])) || (refs.length === 2 && sameRef(refs[0], c.refs[1]) && sameRef(refs[1], c.refs[0]))))) return null;
  const c = { id: newId(), type, refs, ...extra };
  cons.push(c);
  return c;
}

/** Does a constraint (was: as it stood before) hold in the changed geometry as it held in the old one? A dimension: does it measure the same? */
export function stillHolds(before, after, c, was = c) {
  if (!fits(after, c)) return false;
  if (c.driven) return true;
  if (CONSTRAINTS[c.type].dimension) { const v = measure(before, was), w = measure(after, c); return v !== null && w !== null && Math.abs(v - w) <= 1e-6 * (1 + Math.abs(v)); }
  return isMet(after, c) || (fits(before, was) && !isMet(before, was));
}

// ---- deleting --------------------------------------------------------------------------------------------------------------------------

/** The entities without some of them (ids), and the constraints without what referred to them: patterns and offsets go on with the rest, points that were joined through a deleted one stay joined. */
export function without(entities, cons, ids, newId) {
  const gone = new Set(ids), away = r => !!r && (gone.has(r.e) || gone.has(r.e2));
  const kept = relink(cons, away, newId).flatMap(c => {
    if (!(c.refs || []).some(away)) return [c];
    const rest = c.type === 'lpattern' || c.type === 'cpattern' ? leavePattern(c, away) : c.type === 'offset' ? leaveOffset(c, away) : null;
    return rest ? [rest] : [];
  });
  return { entities: entities.filter(e => !gone.has(e.id)), cons: kept };
}

/** A pattern without the references that are away: null when nothing is left of it. */
function leavePattern(c, away) {
  const linear = c.type === 'lpattern', head = linear ? [] : c.refs.slice(0, 1), [nx, ny = 1] = c.n, count = nx * ny, list = c.refs.slice(head.length), m = list.length / count;
  if (head.some(r => !r || away(r))) return null;
  // the columns: one entity of the pattern with its copies
  let columns = Array.from({ length: m }, (_, s) => Array.from({ length: count }, (_, i) => list[i * m + s])).map(col => col.map(r => (r && away(r) ? null : r)));
  columns = columns.filter(col => col[0] && col.some((r, i) => i && r));
  if (linear) {
    // the first copies of the first entity say how far it is: another entity takes over when they are gone
    const tells = columns.findIndex(col => (nx < 2 || col[1]) && (ny < 2 || col[nx]));
    if (tells < 0) return null;
    columns.unshift(...columns.splice(tells, 1));
  }
  if (!columns.length) return null;
  return { ...c, refs: [...head, ...Array.from({ length: count }, (_, i) => columns.map(col => col[i])).flat()] };
}

function leaveOffset(c, away) {
  const refs = [];
  for (let i = 0; i < c.refs.length; i += 2) if (!away(c.refs[i]) && !away(c.refs[i + 1])) refs.push(c.refs[i], c.refs[i + 1]);
  return refs.length ? { ...c, refs } : null;
}

/** Points that go away and were joined to others: those stay joined to each other, and what was measured, turned or mirrored from the lost point goes on from the one that lay there too. */
function relink(cons, away, newId) {
  const partners = new Map(), key = r => r.e + '.' + r.k;
  for (const c of cons) {
    if (c.driven || (c.type !== 'coincident' && c.type !== 'onCurve') || c.refs?.length !== 2) continue;
    const [p, q] = c.refs, lost = p?.k && away(p) ? p : q?.k && away(q) ? q : null, other = lost === p ? q : p;
    if (!lost || away(other)) continue;
    if (!partners.has(key(lost))) partners.set(key(lost), []);
    partners.get(key(lost)).push(other);
  }
  const heir = r => (r?.k && r.k !== 'x' && away(r) && partners.get(key(r))?.find(q => q.k)) || r;
  const out = cons.map(c => {
    if (c.type === 'coincident' || c.type === 'onCurve' || !c.refs?.some(r => heir(r) !== r)) return c;
    const refs = c.refs.map(heir);
    return refs.some((r, i) => r?.k && refs.findIndex(q => sameRef(q, r)) !== i) ? c : { ...c, refs };
  });
  for (const list of partners.values()) {
    const first = list.find(r => r.k);
    if (first) for (const r of list) if (r !== first) tie(out, newId, r.k ? 'coincident' : 'onCurve', [first, r]);
  }
  return out;
}

// ---- a curve that became something else --------------------------------------------------------------------------------------------------

/**
 * The entity e has become pieces (one or two entities; the first keeps its id, the first holds its start and the last one its end, as far as they are still there). Returns
 * the new { entities, cons }: every constraint is moved to the piece it belongs to, and is dropped when it does not hold any more.
 */
export function replaceCurve(entities, cons, e, pieces, newId) {
  const after = entities.flatMap(x => (x.id === e.id ? pieces : [x])), first = pieces[0], last = pieces[pieces.length - 1], whole = pieces.length === 1 ? null : last;
  const moved = new Map();
  /** Where a point of the old curve is now: found by its place. */
  const place = k => {
    if (!moved.has(k)) {
      const p = pointAt(e, k);
      let hit = null;
      for (const piece of pieces) for (const key of k === 'm' ? ['m'] : pointKeys(piece)) if (!hit && p && (key === 'c') === (k === 'c') && dist(pointAt(piece, key), p) < 1e-9) hit = { e: piece.id, k: key };
      moved.set(k, hit);
    }
    return moved.get(k);
  };
  const [k0, k1] = endKeys(e), start = place(k0), end = place(k1), lost = r => !!r && r.e === e.id && !!r.k && r.k !== 'x' && !place(r.k);
  const ends = f => endKeys(f).map(k => ({ e: f.id, k }));
  const byId = new Map(entities.map(x => [x.id, x]));

  /** A reference to the curve itself: the piece it means. */
  const pieceFor = (c, other) => {
    if (!whole) return first.id;
    const f = byId.get(other?.e), p = other?.k ? pointAt(f, other.k) : null;
    if (p) return dist(nearestOn(whole, p).p, p) < dist(nearestOn(first, p).p, p) - 1e-9 ? whole.id : first.id;
    // two curves that touch where one ends: the piece that has this end
    if ((c.type === 'tangent' || c.type === 'normal') && f && end && !['rect', 'polygon', 'point'].includes(f.t) && dist(nearestOn(f, pointAt(e, k1)).p, pointAt(e, k1)) < 1e-5) return whole.id;
    return first.id;
  };
  const carry = c => {
    const at = c.refs.findIndex(r => r && r.e === e.id && !r.k), other = c.refs.find(r => r && r.e !== e.id), partner = byId.get(other?.e);
    const map = r => (!r || r.e !== e.id || r.k === 'x' ? r : r.k ? place(r.k) : { ...r, e: pieceFor(c, c.refs.find(q => q !== r)) });
    const refs = () => { const list = c.refs.map(map); return list.every((r, i) => r || !c.refs[i]) ? [{ ...c, refs: list }] : []; };
    if (at < 0 || c.driven) return refs();
    switch (c.type) {
      case 'length': return start && end ? [{ ...c, type: 'distance', refs: [start, end] }] : [];
      case 'midpoint': { const p = map(c.refs.find(r => r?.k)); return e.t === 'line' && start && end && p ? [{ ...c, refs: [p, start, end] }] : []; }
      case 'equal': return e.t !== 'line' ? refs() : start && end && partner ? [{ ...c, refs: [start, end, ...ends(partner)] }] : [];
      case 'fix': {
        if (c.at?.length !== valuesOf(e).length) return [];
        if (e.t === 'circle' && first.t === 'arc') return [{ ...c, at: [...c.at, null, null] }];
        if (e.t === 'arc') return pieces.map((p, i) => ({ ...c, id: i ? newId() : c.id, refs: [{ e: p.id }], at: [...c.at.slice(0, 3), i || !start ? null : c.at[3], i === pieces.length - 1 && end ? c.at[4] : null] }));
        return pieces.map((p, i) => ({ ...c, id: i ? newId() : c.id, refs: [{ e: p.id }], at: valuesOf(p) }));
      }
      case 'symmetric': {
        if (at === 2) return refs();
        const axis = c.refs[2], pair = (p, q) => (at ? [q, p, axis] : [p, q, axis]);
        if (e.t !== first.t) return isRound(first) && partner?.c ? [{ ...c, refs: pair({ e: first.id, k: 'c' }, { e: partner.id, k: 'c' }) }, { id: newId(), type: 'equal', refs: [{ e: first.id }, { e: partner.id }] }] : [];
        if (!c.ends) return refs();
        // the ends that are still there keep their mirror (an arc runs the other way there), the curve as such does too
        const { ends: _, ...open } = c, twins = e.t === 'arc' ? ends(partner).reverse() : ends(partner);
        return [open, ...[start, end].map((p, i) => p && { id: newId(), type: 'symmetric', refs: pair(p, twins[i]) }).filter(Boolean)];
      }
      case 'lpattern': case 'cpattern': { const rest = leavePattern(c, r => r.e === e.id); return rest ? [rest] : []; }
      default: return refs();
    }
  };

  const out = [];
  for (const c of relink(cons, lost, newId)) {
    if (!mentions(c, e.id)) { out.push(c); continue; }
    for (const n of carry(c)) if (stillHolds(entities, after, n, n.type === c.type && n.refs.length === c.refs.length ? c : n) || (n.type !== c.type && fits(after, n))) out.push(n);
  }
  // two pieces of one curve stay in line with each other
  if (whole && !out.some(c => c.type === 'fix' && c.refs[0].e === whole.id && !c.refs[0].k)) {
    if (e.t === 'line') {
      const level = cons.filter(c => (c.type === 'horizontal' || c.type === 'vertical') && !c.driven && c.refs.length === 1 && c.refs[0].e === e.id);
      if (level.length) tie(out, newId, level[0].type, [{ e: whole.id }]); else tie(out, newId, 'parallel', [{ e: first.id }, { e: whole.id }]);
    }
    if (e.t === 'arc' || e.t === 'circle') tie(out, newId, 'concentric', [{ e: first.id }, { e: whole.id }]);
  }
  return { entities: after, cons: out };
}
