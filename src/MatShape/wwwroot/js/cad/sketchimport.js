/* MatShape – drawings as sketch geometry: DXF (lines, polylines with bulges, arcs, circles, ellipses, splines, blocks) and SVG (shapes and paths with curves and transforms).
   importDxf(text) and importSvg(text) -> { entities, skipped: { what: how many }, problem: null | 'binary' | 'empty' }, sizes in mm, y up. No DOM: SVG is read by a small XML reader,
   so it works in a worker and in Node too. What comes out are only curves; adoptSketch(entities, [], { infer: true, near: 0.01 }) joins their ends.
   A curve the sketch does not have (a Bézier curve, a piece of an ellipse) becomes a line or an arc where it is one, else a spline through as many points as it takes. */

import { TAU, add, cross, dist, dot, len, mul, norm, splineAt, sub, unit } from './sketchcurves.js';

// ---- affine maps: [a, b, c, d, e, f], x' = a x + c y + e, y' = b x + d y + f -------------------------------------------------------------

const ONE = [1, 0, 0, 1, 0, 0];
const times = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const at = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const turned = (m, v) => [m[0] * v[0] + m[2] * v[1], m[1] * v[0] + m[3] * v[1]];
const shiftBy = (x, y) => [1, 0, 0, 1, x, y];
const rotation = a => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];

// ---- pieces of an outline ------------------------------------------------------------------------------------------------------------------

/* A piece is { line: [a, b] } | { arc: { c, u, v, t0, t1 } }: c + u cos t + v sin t, which stays that under every map | { cubic: [a, b, c, d] } | { curve: t -> point, 0 … 1 }. */

const mapped = (piece, m) => {
  if (piece.line) return { line: piece.line.map(p => at(m, p)) };
  if (piece.cubic) return { cubic: piece.cubic.map(p => at(m, p)) };
  if (piece.curve) return { curve: t => at(m, piece.curve(t)) };
  const { c, u, v, t0, t1 } = piece.arc;
  return { arc: { c: at(m, c), u: turned(m, u), v: turned(m, v), t0, t1 } };
};
const roundArc = (c, r, a0, a1) => ({ arc: { c, u: [r, 0], v: [0, r], t0: a0, t1: a1 } });
/** The function of a piece, 0 … 1. */
function pointOn(piece) {
  if (piece.curve) return piece.curve;
  if (piece.line) return t => add(piece.line[0], mul(sub(piece.line[1], piece.line[0]), t));
  if (piece.cubic) return t => { const s = 1 - t, [a, b, c, d] = piece.cubic; return [0, 1].map(k => s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k]); };
  const { c, u, v, t0, t1 } = piece.arc;
  return t => { const w = t0 + (t1 - t0) * t; return [c[0] + u[0] * Math.cos(w) + v[0] * Math.sin(w), c[1] + u[1] * Math.cos(w) + v[1] * Math.sin(w)]; };
}

/** The circle through three points, or null when they are in line. */
function circleOf(a, b, c) {
  const u = sub(b, a), v = sub(c, a), d = 2 * cross(u, v);
  if (Math.abs(d) < 1e-9 * len(u) * len(v)) return null;
  const o = [(dot(u, u) * v[1] - dot(v, v) * u[1]) / d, (dot(v, v) * u[0] - dot(u, u) * v[0]) / d];
  return { c: add(a, o), r: len(o), ccw: d > 0 };
}
const arcThrough = (a, b, c) => {
  const o = circleOf(a, b, c);
  if (!o) return null;
  const angle = p => Math.atan2(p[1] - o.c[1], p[0] - o.c[0]), [from, to] = o.ccw ? [a, c] : [c, a], a0 = angle(from);
  return { t: 'arc', c: o.c, r: o.r, a0, a1: a0 + norm(angle(to) - a0), ends: [a, c] };
};

/** One piece as an entity, when it is a line, an arc, a circle or an ellipse. */
function simple(piece) {
  if (piece.line) return dist(...piece.line) > 1e-7 ? { t: 'line', a: piece.line[0], b: piece.line[1] } : { nothing: true };
  if (piece.arc) {
    const { c, u, v, t0, t1 } = piece.arc, whole = Math.abs(t1 - t0) > TAU - 1e-6, ru = len(u), rv = len(v), size = Math.max(ru, rv);
    if (size < 1e-7) return { nothing: true };
    if (Math.abs(ru - rv) < 1e-6 * size && Math.abs(dot(u, v)) < 1e-6 * size * size) {
      if (whole) return { t: 'circle', c, r: ru };
      const from = Math.atan2(u[1], u[0]), [a0, a1] = cross(u, v) > 0 === t1 > t0 ? (t1 > t0 ? [from + t0, from + t1] : [from - t0, from - t1]) : t1 > t0 ? [from - t1, from - t0] : [from + t1, from + t0];
      return { t: 'arc', c, r: ru, a0: norm(a0), a1: norm(a0) + Math.abs(t1 - t0), ends: [0, 1].map(pointOn(piece)) };
    }
    if (whole && Math.min(ru, rv) > 1e-7) {
      // the main axes of the ellipse from two others
      const t = Math.atan2(2 * dot(u, v), ru * ru - rv * rv) / 2, x = add(mul(u, Math.cos(t)), mul(v, Math.sin(t))), y = add(mul(u, -Math.sin(t)), mul(v, Math.cos(t)));
      return len(y) > 1e-7 ? { t: 'ellipse', c, rx: len(x), ry: len(y), rot: Math.atan2(x[1], x[0]) } : null;
    }
    return null;
  }
  const p = pointOn(piece), pts = Array.from({ length: 9 }, (_, i) => p(i / 8)), [a, b] = [pts[0], pts[8]], chord = dist(a, b), u = unit(sub(b, a));
  if (pts.every(q => dist(q, a) < 1e-7)) return { nothing: true };
  const off = pts.map(q => cross(u, sub(q, a)));
  if (chord > 1e-7 && off.every(d => Math.abs(d) < 1e-6 * chord + 1e-7) && pts.every((q, i) => !i || dot(sub(q, pts[i - 1]), u) >= -1e-9)) return { t: 'line', a, b };
  // drawing programs write arcs as Bézier curves: they miss the circle by less than a thousandth of their height
  const arc = arcThrough(a, pts[4], b), high = Math.max(...off.map(Math.abs));
  return arc && chord > 1e-7 && pts.every(q => Math.abs(dist(q, arc.c) - arc.r) < 1.2e-3 * high) ? arc : null;
}

/** A spline of the sketch through points of smooth pieces: more of them where it does not follow (to a hundredth of a millimetre in a drawing of 100 mm). */
function splineThrough(pieces) {
  const curves = pieces.map(pointOn), size = curves.reduce((s, p) => { let l = 0; for (let i = 0; i < 8; i++) l += dist(p(i / 8), p((i + 1) / 8)); return s + l; }, 0), tolerance = Math.max(5e-3, size * 1e-4);
  const p = t => { const i = Math.min(curves.length - 1, Math.floor(t)); return curves[i](t - i); };
  let T = Array.from({ length: 2 * curves.length + 1 }, (_, i) => i / 2);
  for (let round = 0; round < 7 && T.length < 250; round++) {
    const pts = T.map(p), next = [T[0]];
    for (let i = 0; i + 1 < T.length; i++) {
      const way = Array.from({ length: 17 }, (_, k) => p(T[i] + (T[i + 1] - T[i]) * k / 16));
      const off = [0.25, 0.5, 0.75].some(k => { const q = splineAt(pts, i + k).p; return !way.some((a, j) => j && fromSegment(q, way[j - 1], a) < tolerance); });
      if (off) next.push((T[i] + T[i + 1]) / 2);
      next.push(T[i + 1]);
    }
    if (next.length === T.length) break;
    T = next;
  }
  return { t: 'spline', pts: T.map(p) };
}
const fromSegment = (p, a, b) => { const d = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1))); return dist(p, add(a, mul(d, t))); };

/** The entities of an outline (pieces that go on from each other): smooth curves become one spline, arcs of one circle one arc. */
function outline(pieces) {
  const out = [];
  let run = [];
  const heading = (piece, end) => { const p = pointOn(piece); return end ? unit(sub(p(1), p(0.999))) : unit(sub(p(0.001), p(0))); };
  const flush = () => { if (run.length) out.push(splineThrough(run)); run = []; };
  for (const piece of pieces) {
    const e = simple(piece);
    if (e?.nothing) continue;
    if (!e) {
      if (run.length && dot(heading(run[run.length - 1], true), heading(piece, false)) < 0.9999) flush();
      run.push(piece);
      continue;
    }
    flush();
    const last = out[out.length - 1];
    if (e.t === 'arc' && last?.t === 'arc' && dist(e.c, last.c) < 1e-4 * e.r && Math.abs(e.r - last.r) < 1e-4 * e.r && dist(e.ends[0], last.ends[1]) < 1e-6) {
      const sweep = last.a1 - last.a0 + e.a1 - e.a0;
      if (sweep > TAU - 1e-3) { out[out.length - 1] = { t: 'circle', c: last.c, r: last.r }; continue; }
      const one = arcThrough(last.ends[0], last.ends[1], e.ends[1]);
      if (one) { out[out.length - 1] = one; continue; }
    }
    out.push(e);
  }
  flush();
  return out.map(({ ends: _, ...e }) => e);
}

/** The result: ids, no curve twice (drawings often have lines on top of each other). */
function result(list, skipped, newId) {
  const seen = new Set(), n = v => Math.round(v * 1e5) + 0, entities = [];
  for (const e of list) {
    const pts = e.t === 'line' ? [e.a, e.b] : e.pts, numbers = pts ? pts.flat().map(n) : [...(e.p || e.c), e.r || 0, e.rx || 0, e.ry || 0, e.a0 ?? 0, e.a1 ?? 0].map(n), other = pts ? [...pts].reverse().flat().map(n) : numbers;
    if (numbers.some(v => !Number.isFinite(v)) || seen.has(e.t + numbers) || seen.has(e.t + other)) continue;
    seen.add(e.t + numbers);
    entities.push({ id: newId(), ...e });
  }
  return { entities, skipped, problem: entities.length ? null : 'empty' };
}
const counter = () => { let n = 0; return () => 'i' + ++n; };

// ---- DXF -----------------------------------------------------------------------------------------------------------------------------------

/** Millimetres per unit of a drawing ($INSUNITS). */
const DXF_UNITS = { 1: 25.4, 2: 304.8, 3: 1609344, 4: 1, 5: 10, 6: 1000, 7: 1e6, 8: 2.54e-5, 9: 0.0254, 10: 914.4, 11: 1e-7, 12: 1e-6, 13: 1e-3, 14: 100, 15: 1e4, 16: 1e5, 21: 304800 / 999.998 };

/**
 * A DXF drawing (text, any version). options: unit = mm per unit of the drawing (missing: what the file says, else mm), newId() for the ids.
 */
export function importDxf(text, { unit: scale, newId = counter() } = {}) {
  if (/^AutoCAD Binary DXF/.test(text)) return { entities: [], skipped: {}, problem: 'binary' };
  const lines = String(text).split(/\r\n|\r|\n/), records = [], header = {}, skipped = {};
  // the file is pairs of lines: a code and its value; code 0 begins a new record
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]), value = lines[i + 1].trim();
    if (!Number.isFinite(code)) { i--; continue; }
    if (code === 0) records.push({ type: value, codes: [] }); else records[records.length - 1]?.codes.push([code, value]);
  }
  const get = (r, code, otherwise) => { const hit = r.codes.find(c => c[0] === code); return hit ? (typeof otherwise === 'string' ? hit[1] : Number(hit[1])) : otherwise; };
  const all = (r, code) => r.codes.filter(c => c[0] === code).map(c => Number(c[1]));
  const blocks = new Map(), drawing = [];
  let section = '', block = null;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.type === 'SECTION') {
      section = get(r, 2, '');
      if (section === 'HEADER') r.codes.forEach(([code, value], j) => { if (code === 9 && r.codes[j + 1]) header[value] = Number(r.codes[j + 1][1]); });
    } else if (r.type === 'ENDSEC') section = '';
    else if (section === 'BLOCKS' && r.type === 'BLOCK') { block = { base: [get(r, 10, 0), get(r, 20, 0)], list: [] }; blocks.set(get(r, 2, ''), block); }
    else if (section === 'BLOCKS' && r.type === 'ENDBLK') block = null;
    else if (section === 'ENTITIES' || (section === 'BLOCKS' && block)) {
      const to = section === 'BLOCKS' ? block.list : drawing;
      if (r.type === 'VERTEX' && to.length) (to[to.length - 1].vertices ||= []).push(r); else if (r.type !== 'SEQEND') to.push(r);
    }
  }

  const out = [];
  const draw = (r, m, depth) => {
    // construction points of dimensions and what lies on the sheet of paper are no geometry; a direction of -z means it is seen from behind
    if (get(r, 67, 0) === 1 || get(r, 8, '').toUpperCase() === 'DEFPOINTS') return;
    const from = get(r, 230, 1) < 0 ? times(m, [-1, 0, 0, 1, 0, 0]) : m, p = (n = 0) => [get(r, 10 + n, 0), get(r, 20 + n, 0)], put = (pieces, map = from) => out.push(...outline(pieces.map(x => mapped(x, map))));
    switch (r.type) {
      case 'LINE': put([{ line: [p(), p(1)] }], m); break;
      case 'POINT': out.push({ t: 'point', p: at(m, p()) }); break;
      case 'CIRCLE': put([roundArc(p(), get(r, 40, 0), 0, TAU)]); break;
      case 'ARC': { const a0 = get(r, 50, 0) * Math.PI / 180, a1 = get(r, 51, 0) * Math.PI / 180; put([roundArc(p(), get(r, 40, 0), a0, a0 + (norm(a1 - a0) || TAU))]); break; }
      case 'ELLIPSE': {
        const u = p(1), k = get(r, 40, 1) * (get(r, 230, 1) < 0 ? -1 : 1), t0 = get(r, 41, 0), t1 = get(r, 42, TAU);
        put(cutArc({ c: p(), u, v: [-u[1] * k, u[0] * k], t0, t1: t0 + (norm(t1 - t0 - 1e-9) + 1e-9) }), m);
        break;
      }
      case 'LWPOLYLINE': {
        const v = [];
        for (const [code, value] of r.codes) { if (code === 10) v.push({ p: [Number(value), 0], bulge: 0 }); else if (code === 20 && v.length) v[v.length - 1].p[1] = Number(value); else if (code === 42 && v.length) v[v.length - 1].bulge = Number(value); }
        put(polyline(v, get(r, 70, 0) & 1));
        break;
      }
      case 'POLYLINE': {
        const flags = get(r, 70, 0);
        if (flags & (16 | 64)) { skipped[r.type] = (skipped[r.type] || 0) + 1; break; }
        // vertices with flag 16 are only the frame a curve was fitted to
        put(polyline((r.vertices || []).filter(x => !(get(x, 70, 0) & 16)).map(x => ({ p: [get(x, 10, 0), get(x, 20, 0)], bulge: get(x, 42, 0) })), flags & 1), flags & 8 ? m : from);
        break;
      }
      case 'SPLINE': {
        const xs = all(r, 10), ys = all(r, 20), fx = all(r, 11), fy = all(r, 21);
        if (xs.length > 1) for (const smooth of nurbs(get(r, 71, 3), all(r, 40), xs.map((x, i) => [x, ys[i]]), all(r, 41))) put(smooth, m);
        else if (fx.length > 1) out.push({ t: 'spline', pts: fx.map((x, i) => at(m, [x, fy[i]])) });
        break;
      }
      case 'INSERT': {
        const b = blocks.get(get(r, 2, ''));
        if (!b || depth > 8) break;
        const turn = rotation(get(r, 50, 0) * Math.PI / 180), size = [get(r, 41, 1), 0, 0, get(r, 42, 1), 0, 0], nx = Math.max(1, get(r, 70, 1)), ny = Math.max(1, get(r, 71, 1));
        for (let j = 0; j < Math.min(ny, 1000); j++) for (let i = 0; i < Math.min(nx, 1000); i++) {
          const place = [shiftBy(...p()), turn, shiftBy(i * get(r, 44, 0), j * get(r, 45, 0)), size, shiftBy(-b.base[0], -b.base[1])].reduce(times, from);
          for (const x of b.list) draw(x, place, depth + 1);
        }
        break;
      }
      default: skipped[r.type] = (skipped[r.type] || 0) + 1;
    }
  };
  const k = scale || DXF_UNITS[header.$INSUNITS] || (header.$INSUNITS === 0 && header.$MEASUREMENT === 0 ? 25.4 : 1);
  for (const r of drawing) draw(r, [k, 0, 0, k, 0, 0], 0);
  return result(out, skipped, newId);
}

/** The pieces of a polyline; a bulge is the tangent of a quarter of the angle an arc turns by (positive: counter-clockwise). */
function polyline(v, closed) {
  const out = [];
  for (let i = 0; i + (closed ? 0 : 1) < v.length; i++) {
    const a = v[i].p, b = v[(i + 1) % v.length].p, k = v[i].bulge, d = sub(b, a);
    if (dist(a, b) < 1e-12) continue;
    if (Math.abs(k) < 1e-9) { out.push({ line: [a, b] }); continue; }
    const f = (1 - k * k) / (4 * k), c = [a[0] + d[0] / 2 - d[1] * f, a[1] + d[1] / 2 + d[0] * f], r = dist(a, c), a0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
    out.push(roundArc(c, r, a0, a0 + 4 * Math.atan(k)));
  }
  return out;
}

/** A piece of an ellipse in parts of at most a quarter turn, so that a spline can follow. A whole one stays whole, a round one too. */
function cutArc(arc) {
  const { u, v, t0, t1 } = arc, turn = t1 - t0, n = Math.abs(turn) > TAU - 1e-6 || simple({ arc }) ? 1 : Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9);
  return Array.from({ length: n }, (_, i) => ({ arc: { c: arc.c, u, v, t0: t0 + turn * i / n, t1: t0 + turn * (i + 1) / n } }));
}

/** A (rational) B-spline as smooth curves: one list of pieces for every part between its corners. */
function nurbs(degree, knots, points, weights) {
  const n = points.length, rational = weights.length === n;
  if (knots.length !== n + degree + 1) { const inner = n - degree; knots = [...Array(degree).fill(0), ...Array.from({ length: inner + 1 }, (_, i) => i / inner), ...Array(degree).fill(1)]; }
  const value = (u, span) => {
    const d = Array.from({ length: degree + 1 }, (_, j) => { const q = span - degree + j, w = rational ? weights[q] : 1; return [points[q][0] * w, points[q][1] * w, w]; });
    for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
      const lo = knots[span - degree + j], a = (u - lo) / ((knots[j + 1 + span - r] - lo) || 1);
      d[j] = d[j].map((v, k) => (1 - a) * d[j - 1][k] + a * v);
    }
    return [d[degree][0] / d[degree][2], d[degree][1] / d[degree][2]];
  };
  const parts = [];
  let part = [], repeats = 1;
  for (let i = degree; i < n; i++) {
    if (knots[i + 1] - knots[i] < 1e-12) { repeats++; continue; }
    // a knot that comes as often as the degree is a corner
    if (part.length && (repeats >= degree || degree === 1)) { parts.push(part); part = []; }
    repeats = 1;
    const from = knots[i], to = knots[i + 1], span = i;
    part.push(degree === 1 ? { line: [value(from, span), value(to, span)] } : { curve: t => value(from + (to - from) * t, span) });
  }
  if (part.length) parts.push(part);
  return parts;
}

// ---- SVG -----------------------------------------------------------------------------------------------------------------------------------

/** Millimetres per unit of a length in SVG; without one it is a pixel of CSS. */
const SVG_UNITS = { '': 25.4 / 96, px: 25.4 / 96, mm: 1, cm: 10, q: 0.25, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6 };
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const numbers = s => (String(s || '').match(NUMBER) || []).map(Number);
const lengthOf = s => { const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z]*)\s*$/i.exec(s || ''); return m && SVG_UNITS[m[2].toLowerCase()] !== undefined ? Number(m[1]) * SVG_UNITS[m[2].toLowerCase()] : null; };

/** The elements of an XML text as a tree of { name, attrs, children } (names without their prefix; texts, comments and declarations are left out). */
export function readXml(text) {
  const root = { name: '', attrs: {}, children: [] }, open = [root];
  const plain = s => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)))) : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()]));
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\]\s*)?>|<(\/?)([^\s/>]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gi;
  for (const [, close, name, rest, alone] of text.matchAll(tag)) {
    if (!name) continue;
    const local = name.split(':').pop();
    if (close) { const i = open.map(e => e.name).lastIndexOf(local); if (i > 0) open.length = i; continue; }
    const attrs = {};
    for (const [, key, a, b] of rest.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[key.split(':').pop()] = plain(a ?? b);
    const e = { name: local, attrs, children: [] };
    open[open.length - 1].children.push(e);
    if (!alone) open.push(e);
  }
  return root;
}

/**
 * An SVG drawing (text). The size comes from width / height with viewBox; without them a unit is a pixel (1/96 inch). options: unit = mm per unit of the drawing instead, newId() for the ids.
 */
export function importSvg(text, { unit: scale, newId = counter() } = {}) {
  const tree = readXml(String(text)), find = (e, name) => { for (const c of e.children) { const hit = c.name === name ? c : find(c, name); if (hit) return hit; } return null; }, svg = find(tree, 'svg'), out = [], skipped = {}, byId = new Map();
  if (!svg) return { entities: [], skipped, problem: 'empty' };
  (function index(e) { if (e.attrs.id) byId.set(e.attrs.id, e); e.children.forEach(index); })(svg);

  const box = numbers(svg.attrs.viewBox), [vx, vy, vw, vh] = box.length === 4 && box[2] > 0 && box[3] > 0 ? box : [0, 0, 0, 0], w = lengthOf(svg.attrs.width), h = lengthOf(svg.attrs.height);
  const k = scale || (vw && (w || h) ? Math.min(w ? w / vw : Infinity, h ? h / vh : Infinity) : SVG_UNITS.px);
  // y goes down there and up here: the lower left corner of the sheet is the origin
  const top = vh ? vy + vh : h ? h / SVG_UNITS.px : 0, base = [k, 0, 0, -k, -vx * k, top * k];
  const put = (pieces, m) => out.push(...outline(pieces.map(x => mapped(x, m))));

  const draw = (e, m, depth) => {
    const a = e.attrs, style = Object.fromEntries((a.style || '').split(';').map(s => s.split(':').map(x => x.trim()))), n = key => parseFloat(a[key]) || 0;
    if (depth > 60 || (style.display || a.display) === 'none' || ['hidden', 'collapse'].includes(style.visibility || a.visibility)) return;
    m = times(m, transformOf(a.transform || style.transform));
    switch (e.name) {
      case 'svg': case 'g': case 'a': case 'switch': for (const c of e.children) draw(c, e.name === 'svg' && e !== svg ? times(m, shiftBy(n('x'), n('y'))) : m, depth + 1); break;
      case 'use': {
        const to = byId.get((a.href || '').replace(/^#/, '')), place = times(m, shiftBy(n('x'), n('y')));
        if (to?.name === 'symbol') to.children.forEach(c => draw(c, times(place, transformOf(to.attrs.transform)), depth + 10)); else if (to) draw(to, place, depth + 10);
        break;
      }
      case 'line': put([{ line: [[n('x1'), n('y1')], [n('x2'), n('y2')]] }], m); break;
      case 'polyline': case 'polygon': {
        const v = numbers(a.points), pts = [];
        for (let i = 0; i + 1 < v.length; i += 2) pts.push({ p: [v[i], v[i + 1]], bulge: 0 });
        put(polyline(pts, e.name === 'polygon'), m);
        break;
      }
      case 'circle': if (n('r') > 0) put([roundArc([n('cx'), n('cy')], n('r'), 0, TAU)], m); break;
      case 'ellipse': if (n('rx') > 0 && n('ry') > 0) put([{ arc: { c: [n('cx'), n('cy')], u: [n('rx'), 0], v: [0, n('ry')], t0: 0, t1: TAU } }], m); break;
      case 'rect': {
        const x = n('x'), y = n('y'), W = n('width'), H = n('height'), rx = Math.min(W / 2, a.rx !== undefined ? n('rx') : n('ry')), ry = Math.min(H / 2, a.ry !== undefined ? n('ry') : n('rx'));
        if (!(W > 0) || !(H > 0)) break;
        put(rx > 0 && ry > 0 ? pathPieces(`M${x + rx} ${y}H${x + W - rx}A${rx} ${ry} 0 0 1 ${x + W} ${y + ry}V${y + H - ry}A${rx} ${ry} 0 0 1 ${x + W - rx} ${y + H}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + H - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}`)[0]
          : polyline([[x, y], [x + W, y], [x + W, y + H], [x, y + H]].map(p => ({ p, bulge: 0 })), true), m);
        break;
      }
      case 'path': for (const pieces of pathPieces(a.d || '')) put(pieces, m); break;
      case 'text': case 'image': case 'foreignObject': skipped[e.name] = (skipped[e.name] || 0) + 1; break;
      default: break;      // definitions, styles, titles: not drawn themselves
    }
  };
  draw(svg, base, 0);
  return result(out, skipped, newId);
}

/** The map of a transform attribute. */
function transformOf(text) {
  let m = ONE;
  for (const [, name, args] of String(text || '').matchAll(/([a-z]+)\s*\(([^)]*)\)/gi)) {
    const v = numbers(args), a = (v[0] || 0) * Math.PI / 180;
    const next = { matrix: () => (v.length === 6 ? v : ONE), translate: () => shiftBy(v[0] || 0, v[1] || 0), scale: () => [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0], skewx: () => [1, 0, Math.tan(a), 1, 0, 0], skewy: () => [1, Math.tan(a), 0, 1, 0, 0],
      rotate: () => times(times(shiftBy(v[1] || 0, v[2] || 0), rotation(a)), shiftBy(-(v[1] || 0), -(v[2] || 0))) }[name.toLowerCase()]?.();
    if (next) m = times(m, next);
  }
  return m;
}

/** The outlines of the d of a path: one list of pieces for every one that begins with M. */
function pathPieces(d) {
  const out = [];
  let i = 0, p = [0, 0], start = [0, 0], handle = null, kind = '', pieces = [];
  const number = re => { while (i < d.length && /[\s,]/.test(d[i])) i++; re.lastIndex = i; const m = re.exec(d); if (!m || m.index !== i) return null; i = re.lastIndex; return Number(m[0]); };
  const real = () => number(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi), flag = () => number(/[01]/g);
  const point = relative => { const x = real(), y = real(); return x === null || y === null ? null : relative ? [p[0] + x, p[1] + y] : [x, y]; };
  const go = piece => { pieces.push(piece); };
  const flush = () => { if (pieces.length) out.push(pieces); pieces = []; };
  for (;;) {
    while (i < d.length && /[\s,]/.test(d[i])) i++;
    if (i >= d.length) break;
    if (/[a-z]/i.test(d[i])) kind = d[i++]; else if (!kind || /z/i.test(kind)) break;      // numbers without a command repeat the last one
    const rel = kind === kind.toLowerCase(), was = handle;
    handle = null;
    let q = null;
    switch (kind.toUpperCase()) {
      case 'M': q = point(rel); if (!q) return finish(); flush(); p = start = q; kind = rel ? 'l' : 'L'; continue;
      case 'Z': if (dist(p, start) > 1e-9) go({ line: [p, start] }); p = start; flush(); continue;
      case 'L': q = point(rel); if (!q) return finish(); go({ line: [p, q] }); break;
      case 'H': { const x = real(); if (x === null) return finish(); q = [rel ? p[0] + x : x, p[1]]; go({ line: [p, q] }); break; }
      case 'V': { const y = real(); if (y === null) return finish(); q = [p[0], rel ? p[1] + y : y]; go({ line: [p, q] }); break; }
      case 'C': case 'S': {
        const a = kind.toUpperCase() === 'C' ? point(rel) : was?.cubic ? sub(mul(p, 2), was.cubic) : p, b = point(rel);
        q = point(rel);
        if (!a || !b || !q) return finish();
        go({ cubic: [p, a, b, q] });
        handle = { cubic: b };
        break;
      }
      case 'Q': case 'T': {
        const a = kind.toUpperCase() === 'Q' ? point(rel) : was?.square ? sub(mul(p, 2), was.square) : p;
        q = point(rel);
        if (!a || !q) return finish();
        go({ cubic: [p, add(p, mul(sub(a, p), 2 / 3)), add(q, mul(sub(a, q), 2 / 3)), q] });
        handle = { square: a };
        break;
      }
      case 'A': {
        const rx = real(), ry = real(), turn = real(), large = flag(), sweep = flag();
        q = point(rel);
        if (rx === null || ry === null || turn === null || large === null || sweep === null || !q) return finish();
        pieces.push(...ellipticArc(p, q, Math.abs(rx), Math.abs(ry), turn * Math.PI / 180, large, sweep));
        break;
      }
      default: return finish();
    }
    p = q;
  }
  return finish();
  function finish() { flush(); return out; }
}

/** An arc of a path from its two ends (the way the SVG standard turns it into a centre and angles). */
function ellipticArc(p, q, rx, ry, turn, large, sweep) {
  if (dist(p, q) < 1e-12) return [];
  if (!rx || !ry) return [{ line: [p, q] }];
  const c = Math.cos(turn), s = Math.sin(turn), h = mul(sub(p, q), 0.5), x = c * h[0] + s * h[1], y = -s * h[0] + c * h[1], grow = Math.sqrt(Math.max(1, (x / rx) ** 2 + (y / ry) ** 2));
  rx *= grow; ry *= grow;
  const f = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x) / (rx * rx * y * y + ry * ry * x * x))) * (large === sweep ? -1 : 1), cx = f * rx * y / ry, cy = -f * ry * x / rx;
  const t0 = Math.atan2((y - cy) / ry, (x - cx) / rx), t1 = Math.atan2((-y - cy) / ry, (-x - cx) / rx), way = norm(t1 - t0), centre = [c * cx - s * cy + (p[0] + q[0]) / 2, s * cx + c * cy + (p[1] + q[1]) / 2];
  return cutArc({ c: centre, u: [rx * c, rx * s], v: [-ry * s, ry * c], t0, t1: t0 + (sweep ? way : way - TAU) });
}
