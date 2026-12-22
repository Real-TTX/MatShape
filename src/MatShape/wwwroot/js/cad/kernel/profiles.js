/* MatShape – the exact outlines of the profiles of a sketch. regions.js finds the regions; here every run of steps on one entity becomes the piece of the real curve again (a line,
   an arc, a piece of an ellipse or a spline), its ends are the exact crossings with its neighbours, regions that lie side by side are joined. Nothing here knows the kernel or
   the DOM (tested in Node). The curves: see curves.js. */

import { bezier, curvesOf, dist, ellipseAt, endsOf, meet, mix, nearest, piece, wrap } from '../curves.js';

const keyOf = p => `${p[0]},${p[1]}`;

// ---- the contours ----------------------------------------------------------------------------------------------------------------------------------------

const area2 = pts => { let s = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; }); return s / 2; };
const inside = (p, pts) => {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

/** The border of the union of regions that lie side by side: steps two of them share (in opposite directions) are dropped, the rest is walked again. holes: with the holes of the
    regions (what lies loose in them is not part of them, but may be chosen itself), else their outer borders alone. */
function joinRegions(loops, holes) {
  const half = new Map(), at = new Map();
  for (const l of holes ? loops.flatMap(x => [x, ...x.holes.map(o => ({ ...o, ids: x.ids }))]) : loops) {
    l.points.forEach((p, i) => {
      const q = l.points[(i + 1) % l.points.length], a = keyOf(p), b = keyOf(q);
      if (a === b) return;
      at.set(a, p); at.set(b, q);
      if (half.has(`${b}>${a}`)) half.delete(`${b}>${a}`);
      else half.set(`${a}>${b}`, { a, b, ids: l.sides?.[i] || l.ids });
    });
  }
  const out = new Map();
  for (const h of half.values()) {
    const p = at.get(h.a), q = at.get(h.b);
    h.angle = Math.atan2(q[1] - p[1], q[0] - p[0]);
    if (!out.has(h.a)) out.set(h.a, []);
    out.get(h.a).push(h);
  }
  const used = new Set(), contours = [];
  for (const start of half.values()) {
    if (used.has(start)) continue;
    const walk = [];
    let h = start;
    while (h && !used.has(h)) {
      used.add(h);
      walk.push(h);
      const options = (out.get(h.b) || []).filter(x => !used.has(x) || x === start);
      if (options.length < 2) { h = options[0]; continue; }
      // where contours touch in a point: the next step clockwise from the way back keeps them apart
      const back = h.angle + Math.PI;
      h = options.sort((x, y) => wrap(back - x.angle) - wrap(back - y.angle))[0];
    }
    if (walk.length < 2 || h !== start) continue;
    contours.push({ points: walk.map(x => at.get(x.a)), sides: walk.map(x => x.ids) });
  }
  return contours;
}

/** The runs of a contour on one curve each, as exact pieces. */
function piecesOf(contour, curves) {
  const n = contour.points.length, P = i => contour.points[((i % n) + n) % n];
  // the curve of every step: of the entities it lies on, the one of the step before when it can go on, else the nearest
  const pick = new Array(n).fill(null);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const m = mix(P(i), P(i + 1), 0.5), before = pick[(i - 1 + n) % n];
      let best = null, d = Infinity;
      for (const c of contour.sides[i].flatMap(id => curves.get(id) || [])) {
        // both ends count: the middle of a chord is off a round curve by its sagitta
        const off = c.t === 'line' ? segment(m, c) + segment(P(i), c) + segment(P(i + 1), c) : dist(nearest(c, P(i)).q, P(i)) + dist(nearest(c, P(i + 1)).q, P(i + 1));
        const score = off - (c === before ? 1e-5 : 0);
        if (score < d) { d = score; best = c; }
      }
      pick[i] = best;
    }
  }
  if (pick.some(c => !c)) return null;
  let first = pick.findIndex((c, i) => c !== pick[(i - 1 + n) % n]);
  if (first < 0) {
    // one curve all round: a circle, an ellipse or a closed spline
    const c = pick[0], ccw = area2(contour.points) > 0;
    if (c.t === 'circle') return [{ t: 'circle', c: c.c, r: c.r, name: c.name, mid: [c.c[0] - c.r, c.c[1]] }];
    if (c.t === 'ellipse') return [{ t: 'ellipse', c: c.c, rx: c.rx, ry: c.ry, rot: c.rot, name: c.name, mid: ellipseAt(c, Math.PI) }];
    if (c.t === 'spline') { const [a] = endsOf(c); const spans = ccw === area2(c.spans.map(s => s.p[0])) > 0 ? c.spans : [...c.spans].reverse().map(s => ({ p: [...s.p].reverse(), w: s.w })); return [{ t: 'spline', spans, a, b: a, name: c.name, mid: bezier(spans[Math.floor(spans.length / 2)].p, 0) }]; }
    first = 0;
  }
  const runs = [];
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n;
    if (k && pick[i] === runs[runs.length - 1].c) runs[runs.length - 1].to = first + k + 1;
    else runs.push({ c: pick[i], from: first + k, to: first + k + 1 });
  }
  if (runs.length === 1) return null;
  const joints = runs.map((r, i) => meet(runs[(i - 1 + runs.length) % runs.length].c, r.c, P(r.from)));
  const out = [];
  runs.forEach((r, i) => {
    const a = joints[i], b = joints[(i + 1) % runs.length];
    if (dist(a, b) < 1e-7 && r.c.t === 'line') return;
    // which way along the curve: the direction of its first step against the tangent there
    const p = P(r.from), q = P(r.from + 1), near = nearest(r.c, mix(p, q, 0.5));
    out.push(piece(r.c, a, b, (q[0] - p[0]) * near.tan[0] + (q[1] - p[1]) * near.tan[1] > 0));
  });
  return out;
}
const segment = (p, c) => { const { u } = nearest(c, p), t = Math.max(0, Math.min(1, u)); return dist(p, mix(c.a, c.b, t)); };

/**
 * The faces the chosen regions of a sketch make: [{ outer: [curve], holes: [[curve]], points }] with exact curves, each contour in its order. Regions side by side are one
 * face; a region inside another is a hole of it, one inside the hole a face again (even-odd). holes: see joinRegions (models of format 2).
 */
export function exactFaces(entities, loops, holes = false) {
  const curves = new Map();
  for (const e of entities) if (!e.cons && e.t !== 'point') curves.set(e.id, curvesOf(e));
  const contours = joinRegions(loops, holes).map(c => ({ ...c, area: Math.abs(area2(c.points)) })).filter(c => c.area > 1e-9);
  for (const c of contours) {
    // a point just inside the contour
    const ccw = area2(c.points) > 0, n = c.points.length;
    let k = 0, longest = 0;
    c.points.forEach((p, i) => { const l = dist(p, c.points[(i + 1) % n]); if (l > longest) { longest = l; k = i; } });
    const a = c.points[k], b = c.points[(k + 1) % n], l = longest || 1, off = Math.min(1e-5, l * 1e-3) * (ccw ? 1 : -1);
    c.probe = [(a[0] + b[0]) / 2 - (b[1] - a[1]) / l * off, (a[1] + b[1]) / 2 + (b[0] - a[0]) / l * off];
    c.curves = piecesOf(c, curves) || polyline(c);
  }
  contours.sort((a, b) => b.area - a.area);
  contours.forEach((c, i) => { c.around = contours.slice(0, i).filter(o => inside(c.probe, o.points)); });
  const faces = contours.filter(c => c.around.length % 2 === 0).map(c => ({ outer: c.curves, holes: [], points: c.points, contour: c }));
  for (const c of contours) {
    if (c.around.length % 2 === 0) continue;
    // the smallest face around it
    const owner = c.around.filter(o => o.around.length % 2 === 0).sort((a, b) => a.area - b.area)[0];
    faces.find(f => f.contour === owner)?.holes.push(c.curves);
  }
  // from left to right, so that several bodies keep their order when the sketch changes a little
  return faces.map(({ outer, holes, points }) => ({ outer, holes, points }));
}
const polyline = c => c.points.map((p, i) => { const q = c.points[(i + 1) % c.points.length]; return { t: 'line', a: p, b: q, name: c.sides[i][0], mid: mix(p, q, 0.5) }; });
