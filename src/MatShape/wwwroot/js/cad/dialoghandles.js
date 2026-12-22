/* MatShape – the handles of a feature dialog in the 3D view: the depth of an extrusion, the angle of a revolve, the size of a rounding … are pulled there instead of typed. Each kind of
   feature says where its handles stand; dragging writes into the same field a person types into. An expression with a variable is left alone: it has no handle. */

import { evalAngle, evalLength } from './expr.js';
import { findRegions, insideOf } from './regions.js';
import { rotationMatrix, toWorld, v3 } from './geom.js';

const colours = { add: 'add', remove: 'remove', intersect: 'remove' };

/** The number of a field, or null when it is an expression a handle must not overwrite. */
function numberOf(ctx, key, kind) {
  const text = String(ctx.feature.params[key] ?? '').trim();
  if (!text || text.includes('#')) return null;
  try { return kind === 'angle' ? evalAngle(text, {}, ctx.unit, ctx.format) : evalLength(text, {}, ctx.unit, ctx.format); } catch { return null; }
}

const tidy = v => String(Math.round(v * 1e4) / 1e4);

/** The middle of the largest chosen region (or of a picked face) and its plane. */
function placeOf(ctx, frameOf, p = ctx.feature.params) {
  const sketch = ctx.input.sketches.find(s => s.fid === p.sketch);
  if (sketch && p.thin) { const e = sketch.entities.find(x => x.t !== 'point' && !x.cons), q = e?.a || e?.pts?.[0] || e?.c; return q ? { o: toWorld(sketch.frame, ...q), frame: sketch.frame } : null; }
  if (sketch) {
    const loops = p.profiles ? findRegions(sketch.loops, p.profiles).loops : sketch.loops.filter(l => !l.inner);
    const size = l => { const xs = l.points.map(q => q[0]), ys = l.points.map(q => q[1]); return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); };
    const big = [...loops].sort((a, b) => size(b) - size(a))[0];
    if (big) return { o: toWorld(sketch.frame, ...insideOf(big)), frame: sketch.frame };
  }
  const face = p.faces?.[0], frame = face && frameOf(face);
  return frame ? { o: face.at, frame } : null;
}

/** Per kind of feature a list of handles: { id, spec (handles.js), read() -> the spec values of now }. normal(ref) -> the direction out of a picked flat face. */
const HANDLES = {
  extrude(ctx, at) {
    const p = ctx.feature.params, place = placeOf(ctx, at.frame), out = [], unit = ctx.unit;
    if (!place) return out;
    const sign = p.flip && p.end !== 'symmetric' ? -1 : 1, n = place.frame.n, start = p.offset ? (numberOf(ctx, 'offset') || 0) * (p.offsetFlip ? -1 : 1) * sign : 0, o = v3.add(place.o, v3.scale(n, start));
    const pull = (id, key, dir, turn) => {
      const depth = numberOf(ctx, key);
      if (depth === null) return;
      const symmetric = key === 'depth' && p.end === 'symmetric';
      out.push({ id, spec: { kind: 'distance', at: o, axis: n, factor: symmetric ? 0.5 : 1, value: depth * dir, unit, color: colours[p.op] || 'new', label: v => `${tidy(Math.abs(v) / unit)} ${ctx.units}` },
        // pulled through the sketch it goes the other way
        write(v) { if (Math.abs(v) < 1e-6) return; if (turn && !symmetric && v < 0 !== !!p.flip) ctx.values.flip?.set(v < 0); ctx.values[key].set(tidy(Math.abs(v) / unit)); } });
    };
    if (['blind', 'symmetric', undefined].includes(p.end)) pull('depth', 'depth', sign, !p.second);
    if (p.second && (p.end2 || 'blind') === 'blind') pull('depth2', 'depth2', -sign, false);
    return out;
  },

  revolve(ctx, at) {
    const p = ctx.feature.params, place = placeOf(ctx, at.frame), angle = numberOf(ctx, 'angle', 'angle');
    if (!place || angle === null || angle >= 360) return [];
    const sketch = ctx.input.sketches.find(s => s.fid === p.sketch), f = place.frame, line = typeof p.axis === 'string' && sketch?.entities.find(e => e.id === p.axis && e.t === 'line');
    const axis = line ? { o: toWorld(f, ...line.a), d: v3.norm(v3.sub(toWorld(f, ...line.b), toWorld(f, ...line.a))) } : p.axis === 'x' ? { o: f.o, d: f.x } : p.axis === 'y' ? { o: f.o, d: f.y } : at.axis(p.axis);
    if (!axis) return [];
    const foot = v3.add(axis.o, v3.scale(axis.d, v3.dot(v3.sub(place.o, axis.o), axis.d))), x = v3.sub(place.o, foot);
    if (v3.len(x) < 1e-6) return [];
    const sign = p.flip && !p.symmetric && !p.second ? -1 : 1, out = [];
    const turn = (id, key, value, dir) => out.push({ id, spec: { kind: 'angle', at: foot, axis: axis.d, x: v3.norm(x), radius: v3.len(x), value: (p.symmetric ? value / 2 : value) * dir, color: colours[p.op] || 'new', label: () => `${tidy(numberOf(ctx, key, 'angle') ?? value)}°` },
      write(v) { const a = Math.min(360, Math.abs(v) * (p.symmetric ? 2 : 1)); if (a < 1e-6) return; if (!p.symmetric && !p.second && v < 0 !== !!p.flip) ctx.values.flip?.set(v < 0); ctx.values[key].set(tidy(a)); } });
    turn('angle', 'angle', angle, sign);
    const other = p.second ? numberOf(ctx, 'angle2', 'angle') : null;
    if (other !== null) turn('angle2', 'angle2', other, -1);
    return out;
  },

  plane(ctx, at) {
    const p = ctx.feature.params, offset = numberOf(ctx, 'offset');
    if (p.kind === 'angle') {
      const base = at.plane(p.base), axis = at.axis(p.axis), x = base && axis && v3.cross(axis.d, base.n);
      return x && v3.len(x) > 1e-6 ? turnedBy(ctx, 'angle', axis, v3.add(axis.o, v3.scale(v3.norm(x), sizeOf(ctx) / 4))) : [];
    }
    const base = (p.kind || 'offset') === 'offset' && offset !== null && at.plane(p.base);
    return base ? [pulled(ctx, 'offset', base.o, base.n, offset, 'new')] : [];
  },

  moveface(ctx, at) {
    const p = ctx.feature.params, ref = p.faces?.[0], frame = ref && at.frame(ref), d = numberOf(ctx, 'distance');
    return frame && d !== null ? [pulled(ctx, 'distance', ref.at, frame.n, d, 'new')] : [];
  },

  fillet: (ctx, at) => rounded(ctx, at, 'radius'),
  chamfer: (ctx, at) => rounded(ctx, at, 'distance'),

  lpattern: (ctx, at) => rows(ctx, at, partOf(ctx)),
  cpattern: (ctx, at) => ring(ctx, at, partOf(ctx)),
  fpattern(ctx, at) {
    const p = ctx.feature.params, first = ctx.before.find(f => f.id === p.features[0]), o = first && (placeOf(ctx, at.frame, { ...first.params, thin: false, faces: null })?.o || (ctx.input.parts[0] && middle(ctx.input.parts[0])));
    return p.kind === 'curve' ? [] : p.kind === 'circular' ? ring(ctx, at, o) : rows(ctx, at, o);
  },

  helix(ctx, at) {
    const p = ctx.feature.params, circle = p.kind === 'axis' ? null : at.circle(p.kind === 'circle' ? p.circle : p.face), axis = p.kind === 'axis' ? at.axis(p.axis) : circle;
    if (!axis) return [];
    const d = v3.scale(axis.d, p.flip ? -1 : 1), whole = p.kind === 'face' && p.full !== false, key = !whole && p.by !== 'pitchturns' ? 'height' : p.by === 'heightturns' ? null : 'pitch', out = [];
    const length = (id, dir) => { const value = id && numberOf(ctx, id); if (value !== null && ctx.values[id]) out.push(sized(ctx, id, axis.o, dir, value)); };
    if (key) length(key, d);
    if (p.kind === 'axis') { const n = Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]; length('radius', v3.norm(v3.sub(n, v3.scale(d, v3.dot(n, d))))); }
    return out;
  },

  thicken(ctx, at) {
    const p = ctx.feature.params, ref = p.faces?.[0], n = ref && at.normal(ref), t = numberOf(ctx, 'thickness'), t2 = numberOf(ctx, 'thickness2'), out = [];
    if (n && t !== null) out.push(pulled(ctx, 'thickness', ref.at, n, t, colours[p.op] || 'new'));
    if (n && t2) out.push(sized(ctx, 'thickness2', ref.at, v3.scale(n, p.flip ? 1 : -1), t2));
    return out;
  },

  replaceface(ctx, at) {
    const p = ctx.feature.params, ref = p.faces?.[0], from = ref && at.frame(ref), target = from && p.target && at.plane(p.target), d = numberOf(ctx, 'offset'), across = target ? v3.dot(from.n, target.n) : 0;
    if (Math.abs(across) < 1e-6 || d === null) return [];
    // where the face will end, above the place it was picked at
    return [pulled(ctx, 'offset', v3.add(ref.at, v3.scale(from.n, v3.dot(v3.sub(target.o, ref.at), target.n) / across)), v3.scale(target.n, Math.sign(across)), d, 'new')];
  },

  hole(ctx) {
    const p = ctx.feature.params, sketch = ctx.input.sketches.find(s => s.fid === p.sketch), e = sketch?.entities.find(x => x.t === 'point' || x.t === 'circle'), d = numberOf(ctx, 'depth');
    return e && p.end === 'blind' && d !== null ? [sized(ctx, 'depth', toWorld(sketch.frame, ...(e.p || e.c)), v3.scale(sketch.frame.n, p.flip ? 1 : -1), d)] : [];
  },

  draft(ctx, at) {
    const p = ctx.feature.params, ref = p.faces?.[0], n = ref && at.normal(ref), neutral = at.plane(p.neutral);
    if (!n || !neutral) return [];
    // the face leans back, away from the plane where it stays as it is
    const pull = v3.scale(neutral.n, p.flip ? -1 : 1), up = v3.sub(pull, v3.scale(n, v3.dot(pull, n)));
    return v3.len(up) < 1e-6 ? [] : turnedBy(ctx, 'angle', { o: ref.at, d: v3.cross(n, v3.norm(up)) }, v3.add(ref.at, v3.scale(v3.norm(up), sizeOf(ctx) / 4)), false);
  },

  point: (ctx, at) => ((ctx.feature.params.kind || 'point') === 'point' ? moves(ctx, at.point(ctx.feature.params.point)) : []),
  derived: ctx => (ctx.feature.params.source ? moves(ctx, [0, 0, 0]) : []),
  transform(ctx, at) {
    const o = partOf(ctx), axis = at.axis(ctx.feature.params.axis), angle = numberOf(ctx, 'angle', 'angle');
    if (!o || !axis || angle === null) return [];
    const m = rotationMatrix(axis.d, angle, axis.o);
    return moves(ctx, [0, 1, 2].map(i => m[i] * o[0] + m[4 + i] * o[1] + m[8 + i] * o[2] + m[12 + i]));
  },
};

const middle = part => part.box.min.map((v, i) => (v + part.box.max[i]) / 2);
const partOf = ctx => { const part = ctx.input.parts.find(x => ctx.feature.params.parts.includes(x.id)); return part && middle(part); };
/** How large the model is, for handles that have no size of their own. */
const sizeOf = ctx => Math.max(...ctx.input.parts.map(p => v3.dist(p.box.min, p.box.max)), 0) || 100;

/** Rows of a pattern: how far, in one direction or in two. */
function rows(ctx, at, o) {
  const p = ctx.feature.params;
  return [['distance', p.dir, 'flip'], ...(p.second ? [['distance2', p.dir2, 'flip2']] : [])].flatMap(([key, dir, flip]) => { const d = numberOf(ctx, key), axis = at.axis(dir); return o && axis && d !== null ? [pulled(ctx, key, o, axis.d, d, 'new', flip)] : []; });
}

/** A ring of copies: the angle to the next one or of all of them. */
function ring(ctx, at, o) { const axis = at.axis(ctx.feature.params.axis); return o && axis && ctx.feature.params.spacing !== 'equal' ? turnedBy(ctx, 'angle', axis, o) : []; }

/** An arc for an angle with a switch for its direction (turns: there is one), from a place next to the axis. */
function turnedBy(ctx, key, axis, from, turns = true) {
  const p = ctx.feature.params, value = numberOf(ctx, key, 'angle'), foot = v3.add(axis.o, v3.scale(axis.d, v3.dot(v3.sub(from, axis.o), axis.d))), x = v3.sub(from, foot);
  if (value === null || Math.abs(value) >= 360 || v3.len(x) < 1e-6 || !ctx.values[key]) return [];
  const sign = turns && p.flip ? -1 : 1;
  return [{ id: key, spec: { kind: 'angle', at: foot, axis: axis.d, x: v3.norm(x), radius: v3.len(x), value: value * sign, color: 'new', label: v => `${tidy(v * sign)}°` },
    write(v) { if (Math.abs(v) > 1e-6 && Math.abs(v) < 360) ctx.values[key].set(tidy(v * sign)); } }];
}

/** A size that is never below 0, along a direction. */
function sized(ctx, key, at, axis, value) {
  const unit = ctx.unit;
  return { id: key, spec: { kind: 'distance', at, axis, value, min: 0, unit, color: 'new', label: v => `${tidy(v / unit)} ${ctx.units}` }, write(v) { if (v > 1e-6) ctx.values[key].set(tidy(v / unit)); } };
}

/** Arrows for the move in x, y and z of something that stands at o without it. */
function moves(ctx, o) {
  const keys = ['dx', 'dy', 'dz'], now = keys.map(k => numberOf(ctx, k)), unit = ctx.unit;
  if (!o || now.includes(null) || !ctx.values.dx) return [];
  return [{ id: 'move', spec: { kind: 'triad', turn: false, unit, frame: { o, x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...now, 1], label: v => v.move.map(m => tidy(m / unit)).join(' / ') + ' ' + ctx.units },
    write({ matrix }) { keys.forEach((k, i) => { const v = matrix[12 + i]; if (Math.abs(v - now[i]) > 1e-9) ctx.values[k].set(tidy(v / unit)); }); } }];
}

/** An arrow for a distance with a switch for its direction. */
function pulled(ctx, key, at, axis, value, color, flip = 'flip') {
  const p = ctx.feature.params, unit = ctx.unit;
  return { id: key, spec: { kind: 'distance', at, axis, value: p[flip] ? -value : value, unit, color, label: v => `${tidy(v / unit)} ${ctx.units}` }, write(v) { if (v < 0 !== !!p[flip] && Math.abs(v) > 1e-9) ctx.values[flip]?.set(v < 0); ctx.values[key].set(tidy(Math.abs(v) / unit)); } };
}

/** The size of a rounding or a bevel: an arrow at the first edge, into the material. */
function rounded(ctx, at, key) {
  const ref = ctx.feature.params.edges?.find(r => r.faces), value = numberOf(ctx, key), side = ref && at.edge(ref), unit = ctx.unit;
  return side && value !== null ? [{ id: key, spec: { kind: 'radius', at: side.o, axis: side.inwards, value, unit, color: 'new', label: v => `${tidy(v / unit)} ${ctx.units}` }, write(v) { if (v > 1e-6) ctx.values[key].set(tidy(v / unit)); } }] : [];
}

export class DialogHandles {
  /** at: { frame(ref), plane(ref), axis(ref), edge(ref) } give places of references in the model before the feature, or null; live(): shows the model at once (a typed value waits a moment). */
  constructor(viewport, ctx, at, live = null) {
    Object.assign(this, { viewport, ctx, at, live });
    this.shown = new Map();
  }

  /** After every change of the parameters: the handles are put where they belong now. */
  update() {
    const list = HANDLES[this.ctx.feature.type]?.(this.ctx, this.at) || [], now = new Set(list.map(h => h.id));
    for (const [id, h] of this.shown) if (!now.has(id)) { h.handle.remove(); this.shown.delete(id); }
    for (const h of list) {
      const was = this.shown.get(h.id);
      if (was) { was.write = h.write; was.handle.set(h.spec); continue; }
      const entry = { write: h.write };
      entry.handle = this.viewport.handles.add({ ...h.spec, changed: v => { entry.write(v); this.live?.(); } });
      this.shown.set(h.id, entry);
    }
  }

  close() { for (const { handle } of this.shown.values()) handle.remove(); this.shown.clear(); }
}
