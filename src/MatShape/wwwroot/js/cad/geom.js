/* MatShape – plain geometry: vectors, the frames of planes, and the profiles of a sketch.
   World axes like in most CAD tools: Z is up. Top = XY plane (normal +Z), Front = XZ plane (normal -Y), Right = YZ plane (normal +X).
   A frame is { o, x, y, n } (origin and three unit vectors, n = x × y); a point (u, v) of a sketch is o + u·x + v·y. */

export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]),
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
};

export const STANDARD_PLANES = {
  top: { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] },
  front: { o: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], n: [0, -1, 0] },
  right: { o: [0, 0, 0], x: [0, 1, 0], y: [0, 0, 1], n: [1, 0, 0] },
};

export const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** A frame from an origin and a normal (the x axis is chosen to be as "horizontal" as possible). */
export function frameFromNormal(o, n, xHint) {
  const nn = v3.norm(n);
  let x = xHint ? v3.sub(xHint, v3.scale(nn, v3.dot(xHint, nn))) : null;
  if (!x || v3.len(x) < 1e-6) {
    // level, like the standard planes; on a face that is almost level itself along X, put into the plane
    const along = [nn[2] > 0 ? 1 : -1, 0, 0];
    x = Math.abs(nn[2]) > 0.9 ? v3.sub(along, v3.scale(nn, v3.dot(along, nn))) : v3.cross([0, 0, 1], nn);
  }
  x = v3.norm(x);
  const y = v3.norm(v3.cross(nn, x));
  return { o: [...o], x, y, n: nn };
}

export function offsetFrame(f, d, flip) {
  const n = flip ? v3.scale(f.n, -1) : f.n;
  const x = flip ? v3.scale(f.x, -1) : f.x;
  return { o: v3.add(f.o, v3.scale(f.n, d)), x, y: f.y, n };
}

export const toWorld = (f, u, v) => [f.o[0] + f.x[0] * u + f.y[0] * v, f.o[1] + f.x[1] * u + f.y[1] * v, f.o[2] + f.x[2] * u + f.y[2] * v];

/** A direction or its opposite: up, else back, else to the right. For what has two sides that mean the same, like the axis of a round face. */
export const upwards = d => { const i = Math.abs(d[2]) > 0.5 ? 2 : Math.abs(d[1]) > Math.abs(d[0]) ? 1 : 0; return d[i] < 0 ? v3.scale(d, -1) : d; };

export function toLocal(f, p) {
  const d = v3.sub(p, f.o);
  return [v3.dot(d, f.x), v3.dot(d, f.y)];
}

/** The matrix that turns the world so that a direction points up: the third number of a place is then how far along it the place is. */
export function upright(d) {
  const { x, y, n } = frameFromNormal([0, 0, 0], d);
  return [x[0], y[0], n[0], 0, x[1], y[1], n[1], 0, x[2], y[2], n[2], 0, 0, 0, 0, 1];
}

/** The 4x4 matrix (column-major, as Manifold and three.js want it) that puts the local frame into the world. */
export function frameMatrix(f) {
  return [f.x[0], f.x[1], f.x[2], 0, f.y[0], f.y[1], f.y[2], 0, f.n[0], f.n[1], f.n[2], 0, f.o[0], f.o[1], f.o[2], 1];
}

/** A rotation about an axis through a point, as a column-major 4x4 matrix. Degrees. */
export function rotationMatrix(axis, degrees, pivot = [0, 0, 0]) {
  const [x, y, z] = v3.norm(axis);
  const a = degrees * Math.PI / 180;
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  const r = [
    t * x * x + c, t * x * y + s * z, t * x * z - s * y,
    t * x * y - s * z, t * y * y + c, t * y * z + s * x,
    t * x * z + s * y, t * y * z - s * x, t * z * z + c,
  ];
  // p' = R(p - pivot) + pivot
  const rp = [
    r[0] * pivot[0] + r[3] * pivot[1] + r[6] * pivot[2],
    r[1] * pivot[0] + r[4] * pivot[1] + r[7] * pivot[2],
    r[2] * pivot[0] + r[5] * pivot[1] + r[8] * pivot[2],
  ];
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, pivot[0] - rp[0], pivot[1] - rp[1], pivot[2] - rp[2], 1];
}

/** The mirror at a plane through o with normal n, as a column-major 4x4 matrix. */
export function mirrorMatrix(o, n) {
  const [a, b, c] = v3.norm(n);
  const d = -(a * o[0] + b * o[1] + c * o[2]);
  return [
    1 - 2 * a * a, -2 * a * b, -2 * a * c, 0,
    -2 * a * b, 1 - 2 * b * b, -2 * b * c, 0,
    -2 * a * c, -2 * b * c, 1 - 2 * c * c, 0,
    -2 * a * d, -2 * b * d, -2 * c * d, 1,
  ];
}

// ---- sketches ---------------------------------------------------------------------------------------------------------------

const TAU = Math.PI * 2;
const STEP = 5 * Math.PI / 180;

export function arcPoints(cx, cy, r, a0, a1, step = STEP) {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += TAU;
  while (sweep > TAU) sweep -= TAU;
  const n = Math.max(2, Math.ceil(sweep / step));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + sweep * i / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function circlePoints(cx, cy, r, step = STEP) {
  const n = Math.ceil(TAU / step);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = TAU * i / n;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

export function polygonPoints(e) {
  const n = Math.max(3, Math.min(64, Math.round(e.n || 6)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (e.rot || 0) * Math.PI / 180 + TAU * i / n;
    pts.push([e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)]);
  }
  return pts;
}

export function rectPoints(e) {
  const [x0, y0] = e.a, [x1, y1] = e.b;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** The start and end of an open entity (a line or an arc), for chaining. */
export function ends(e) {
  if (e.t === 'line') return [e.a, e.b];
  if (e.t === 'spline') return [e.pts[0], e.pts[e.pts.length - 1]];
  if (e.t === 'arc') return [[e.c[0] + e.r * Math.cos(e.a0), e.c[1] + e.r * Math.sin(e.a0)], [e.c[0] + e.r * Math.cos(e.a1), e.c[1] + e.r * Math.sin(e.a1)]];
  return null;
}

/** The points of an entity as a polyline (for drawing); closed shapes repeat their first point. */
export function entityPolyline(e, step = STEP) {
  switch (e.t) {
    case 'line': return [e.a, e.b];
    case 'arc': return arcPoints(e.c[0], e.c[1], e.r, e.a0, e.a1, step);
    case 'circle': { const p = circlePoints(e.c[0], e.c[1], e.r, step); return [...p, p[0]]; }
    case 'rect': { const p = rectPoints(e); return [...p, p[0]]; }
    case 'polygon': { const p = polygonPoints(e); return [...p, p[0]]; }
    case 'spline': return splinePoints(e.pts);
    case 'ellipse': { const p = ellipsePoints(e, step); return [...p, p[0]]; }
    default: return [];
  }
}

export { sketchLoops } from './regions.js';

/** The signed area of a polygon (counter-clockwise > 0). */
export function area2(points) {
  let a = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) a += (points[j][0] + points[i][0]) * (points[j][1] - points[i][1]);
  return -a / 2;
}

export function pointInPolygon(p, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if (((yi > p[1]) !== (yj > p[1])) && (p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/** The distance from a point to a segment (2D). */
export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Turned about an axis in its plane (through a along d) a profile keeps the side with more of it. Is something missing then? Not when a full turn covers the other side as well (a whole circle
    makes a ball). */
export function lostBeyond(points, a, d, full) {
  const off = q => (q[1] - a[1]) * d[0] - (q[0] - a[0]) * d[1], sum = points.reduce((s, q) => s + off(q), 0), side = sum >= 0 ? 1 : -1, near = 5e-3 * Math.max(...points.map(q => Math.abs(off(q))));
  return points.some(q => {
    const h = off(q), m = [q[0] + 2 * h * d[1], q[1] - 2 * h * d[0]];
    return h * side < -1e-6 && (!full || (!pointInPolygon(m, points) && points.every((p, i) => distToSegment(m, p, points[(i + 1) % points.length]) > near)));
  });
}

/** The distance from a point to the drawn line of an entity (2D, in sketch units). */
export function distToEntity(p, e) {
  if (e.t === 'point') return Math.hypot(p[0] - e.p[0], p[1] - e.p[1]);
  if (e.t === 'circle') return Math.abs(Math.hypot(p[0] - e.c[0], p[1] - e.c[1]) - e.r);
  const pts = entityPolyline(e);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, distToSegment(p, pts[i - 1], pts[i]));
  return best;
}

/** The circle through three points (for the three-point arc), or null when they are on one line. */
function circleThrough(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
  const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { c: [ux, uy], r: Math.hypot(a[0] - ux, a[1] - uy) };
}

/** The arc from a to c through b (start angle, end angle counter-clockwise). */
export function arcThrough(a, b, c) {
  const circle = circleThrough(a, b, c);
  if (!circle) return null;
  const ang = p => Math.atan2(p[1] - circle.c[1], p[0] - circle.c[0]);
  let a0 = ang(a), a1 = ang(c);
  const am = ang(b);
  const norm = x => ((x % TAU) + TAU) % TAU;
  // is b on the counter-clockwise way from a to c? if not, go the other way round
  if (norm(am - a0) > norm(a1 - a0)) [a0, a1] = [a1, a0];
  return { c: circle.c, r: circle.r, a0, a1 };
}

/**
 * Lines, arcs and circles that follow a polyline from the model (a cut, an outline, an edge): a closed run on one circle becomes a circle, runs of short steps
 * that turn evenly become arcs, points in a straight row become one line. Returns entities without ids ({ t: 'line', a, b } …).
 */
export function curvesFromPoints(points, closed) {
  const pts = [];
  for (const p of points) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 1e-7) pts.push([p[0], p[1]]);
  if (closed && pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-7) pts.pop();
  // points in a straight row between their neighbours add nothing (a cut through a mesh has them where it crosses the diagonals of the triangles)
  for (let changed = true; changed && pts.length > (closed ? 3 : 2);) {
    changed = false;
    for (let i = closed ? 0 : 1; i < pts.length - (closed ? 0 : 1) && pts.length > (closed ? 3 : 2); i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), dt = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
      if (dt > 0 && Math.abs(Math.atan2(cr, dt)) < 1e-3) { pts.splice(i, 1); i--; changed = true; }
    }
  }
  if (pts.length < 2) return [];
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const tol = Math.max(1e-4, size * 2e-4);
  const r4 = p => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
  // a whole circle
  if (closed && pts.length >= 8) {
    const c = [xs.reduce((s, x) => s + x, 0) / pts.length, ys.reduce((s, y) => s + y, 0) / pts.length];
    const r = pts.reduce((s, p) => s + Math.hypot(p[0] - c[0], p[1] - c[1]), 0) / pts.length;
    if (r > 0 && pts.every(p => Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - r) < Math.max(tol, r * 2e-3))) return [{ t: 'circle', c: r4(c), r: Math.round(r * 1e4) / 1e4 }];
  }
  const n = pts.length;
  const turn = i => {
    const a = pts[(i - 1 + n) % n], b = pts[i % n], c = pts[(i + 1) % n];
    return Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]));
  };
  // a closed loop starts at its sharpest corner, or where an arc meets a line (the length of the steps changes), so that no arc is cut in two
  let start = 0;
  if (closed) {
    const len = i => Math.hypot(pts[(i + 1) % n][0] - pts[i][0], pts[(i + 1) % n][1] - pts[i][1]);
    let best = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(turn(i)), l0 = len((i - 1 + n) % n), l1 = len(i);
      const score = a > 25 * Math.PI / 180 ? 100 + a : Math.max(l0 / l1, l1 / l0);
      if (score > best) { best = score; start = i; }
    }
  }
  const P = i => pts[(start + i) % n];
  const T = i => turn((start + i) % n);
  const segments = closed ? n : n - 1;
  const MIN = 0.2 * Math.PI / 180, MAX = 30 * Math.PI / 180;
  const out = [];
  let i = 0;
  while (i < segments) {
    // the longest arc from here: at least three steps of about the same length, each turning the same way by a little, all points on the circle through the first, middle and last
    let end = 0, fit = null;
    const step = k => Math.hypot(P(k + 1)[0] - P(k)[0], P(k + 1)[1] - P(k)[1]);
    const first = step(i);
    for (let j = i + 2; j <= segments; j++) {
      const s = step(j - 1);
      if (s > first * 1.6 || s < first / 1.6) break;
      if (j - 1 > i) {
        const tj = T(j - 1), sign = Math.sign(T(i + 1));
        if (!(Math.abs(tj) > MIN && Math.abs(tj) < MAX && Math.sign(tj) === sign)) break;
      }
      if (j < i + 3) continue;
      const circle = circleThrough(P(i), P(Math.round((i + j) / 2)), P(j));
      if (!circle || circle.r > size * 50) break;
      let ok = true;
      for (let k = i; k <= j && ok; k++) ok = Math.abs(Math.hypot(P(k)[0] - circle.c[0], P(k)[1] - circle.c[1]) - circle.r) < Math.max(tol, circle.r * 2e-3);
      if (!ok) break;
      end = j; fit = { ...circle, ccw: T(i + 1) > 0 };
    }
    if (fit && Math.abs(T(i + 1)) > MIN) {
      const ang = p => Math.atan2(p[1] - fit.c[1], p[0] - fit.c[0]);
      const [from, to] = fit.ccw ? [P(i), P(end)] : [P(end), P(i)];
      out.push({ t: 'arc', c: r4(fit.c), r: Math.round(fit.r * 1e4) / 1e4, a0: ang(from), a1: ang(to) });
      i = end;
      continue;
    }
    // a line as long as the points stay in a row
    let j = i + 1;
    while (j < segments && distToSegment(P(j), P(i), P(j + 1)) < tol) j++;
    out.push({ t: 'line', a: r4(P(i)), b: r4(P(j)) });
    i = j;
  }
  // the pieces meet exactly (arcs end where their angles say)
  for (let k = 0; k < out.length; k++) {
    const e = out[k], next = out[(k + 1) % out.length];
    if (!closed && k === out.length - 1) break;
    if (e.t === 'line' && next.t === 'line') next.a = e.b;
  }
  return out;
}

/** A smooth curve through the points (centripetal Catmull-Rom: no loops, no overshoot at sharp turns), as a polyline. */
export function splinePoints(pts) {
  if (!pts || pts.length < 2) return pts ? pts.slice() : [];
  if (pts.length === 2) return [pts[0], pts[1]];
  const P = [[2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]], ...pts, [2 * pts[pts.length - 1][0] - pts[pts.length - 2][0], 2 * pts[pts.length - 1][1] - pts[pts.length - 2][1]]];
  const out = [pts[0]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    const d = (a, b) => Math.max(1e-9, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    const lerp = (a, b, ta, tb, t) => [(a[0] * (tb - t) + b[0] * (t - ta)) / (tb - ta), (a[1] * (tb - t) + b[1] * (t - ta)) / (tb - ta)];
    const n = 16;
    for (let k = 1; k <= n; k++) {
      const t = t1 + (t2 - t1) * k / n;
      const A1 = lerp(p0, p1, t0, t1, t), A2 = lerp(p1, p2, t1, t2, t), A3 = lerp(p2, p3, t2, t3, t);
      const B1 = lerp(A1, A2, t0, t2, t), B2 = lerp(A2, A3, t1, t3, t);
      out.push(lerp(B1, B2, t1, t2, t));
    }
  }
  return out;
}

/** The points of an ellipse (centre, half axes rx along its direction rot (radians) and ry across it). */
function ellipsePoints(e, step = STEP) {
  const n = Math.ceil(TAU / step), c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0), out = [];
  for (let i = 0; i < n; i++) {
    const t = i / n * TAU, x = e.rx * Math.cos(t), y = e.ry * Math.sin(t);
    out.push([e.c[0] + x * c - y * s, e.c[1] + x * s + y * c]);
  }
  return out;
}
