/* MatShape – where the copies of a pattern stand: in one or two directions, around an axis, along a curve; evenly over a length or each at a distance; some of them left out. Plain
   geometry, no kernel, no DOM (tested in Node): the patterns of parts (model.js) and of features (kernel/features.js) ask here.

   A place: { key, m }: m its matrix (column-major, from where the original stands), key its name in `skip` ("3" in the first direction, "3,1" in the second row, counted from the original "0").
   The original is always there. */

import { v3 } from './geom.js';

const shift = d => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];
const MOST = 1000;

/** How many, at least the original and one copy (least), and how far from one to the next; a total is shared out. */
function row(p, h, count, distance, spacing, { least, most }) {
  const n = Math.round(h.num(p[count]));
  if (!(n >= least && n <= most)) throw h.fail('Feature.CountRange', least, most);
  const d = h.len(p[distance]);
  return { n, step: p[spacing] === 'total' ? d / Math.max(1, n - 1) : d };
}

/**
 * The places of a pattern but the original itself, also those that are left out: { key, m, skipped }.
 * p: { dir, flip, distance, count, spacing: 'each' (or none) | 'total'; second, dir2, flip2, distance2, count2, spacing2 }        kind 'linear'
 *    { axis, count, angle, flip, spacing: 'equal' (or none: over the angle) | 'each' (angle from one to the next) }                   kind 'circular'
 *    { count, distance, spacing: 'equal' (or none: over the whole curve) | 'each'; keep: they do not turn with the curve }            kind 'curve'
 *    skip: the keys that are left out
 * h: { axis(ref), len, ang, num, rotation(d, degrees, o), fail(key, …args), path() -> kernel/paths.js Path }
 */
export function placesOf(p, kind, h, limits = { least: 1, most: 500 }) {
  const out = kind === 'circular' ? around(p, h, limits) : kind === 'curve' ? along(p, h, limits) : straight(p, h, limits), skip = new Set(p.skip || []);
  if (out.length > MOST) throw h.fail('Feature.CountRange', 1, MOST);
  return out.filter(x => x.key !== '0').map(x => ({ ...x, skipped: skip.has(x.key) }));
}

function straight(p, h, limits) {
  const a = row(p, h, 'count', 'distance', 'spacing', limits), d1 = v3.scale(h.axis(p.dir || 'x').d, p.flip ? -a.step : a.step);
  const b = p.second ? row(p, h, 'count2', 'distance2', 'spacing2', { least: 1, most: limits.most }) : { n: 1, step: 0 }, d2 = p.second ? v3.scale(h.axis(p.dir2 || 'y').d, p.flip2 ? -b.step : b.step) : [0, 0, 0];
  const out = [];
  for (let j = 0; j < b.n; j++) for (let i = 0; i < a.n; i++) out.push({ key: j ? `${i},${j}` : String(i), m: shift(v3.add(v3.scale(d1, i), v3.scale(d2, j))) });
  return out;
}

function around(p, h, { least, most }) {
  const n = Math.round(h.num(p.count));
  if (!(n >= least && n <= most)) throw h.fail('Feature.CountRange', least, most);
  const total = h.ang(p.angle || '360'), full = Math.abs(Math.abs(total) - 360) < 1e-9, step = p.spacing === 'each' ? total : full ? total / n : total / Math.max(1, n - 1), { o, d } = h.axis(p.axis || 'z');
  return Array.from({ length: n }, (_, i) => ({ key: String(i), m: h.rotation(d, step * i * (p.flip ? -1 : 1), o) }));
}

function along(p, h, { least, most }) {
  const path = h.path(), n = Math.round(h.num(p.count));
  if (!(n >= least && n <= most)) throw h.fail('Feature.CountRange', least, most);
  const step = p.spacing === 'each' ? h.len(p.distance) : path.length / Math.max(1, path.closed ? n : n - 1);
  if (!(step > 0)) throw h.fail('Feature.DistancePositive');
  if (step * (n - 1) > path.length * (1 + 1e-9) + 1e-6) throw h.fail('Feature.CurveTooShort');
  const frames = path.frames(Array.from({ length: n }, (_, i) => Math.min(path.length, step * i))), a = frames[0];
  return frames.map((f, i) => ({ key: String(i), m: p.keep ? shift(v3.sub(f.p, a.p)) : between(a, f) }));
}

/** The movement that takes one frame { p, t, u, w } to another. */
function between(a, b) {
  const m = new Array(16).fill(0);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] = b.t[r] * a.t[c] + b.u[r] * a.u[c] + b.w[r] * a.w[c];
  for (let r = 0; r < 3; r++) m[12 + r] = b.p[r] - (m[r] * a.p[0] + m[4 + r] * a.p[1] + m[8 + r] * a.p[2]);
  m[15] = 1;
  return m;
}
