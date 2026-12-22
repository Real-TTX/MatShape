/* MatShape – what one sees of bodies from a direction: the curves of a view with hidden lines, for exact bodies and for meshes alike (no DOM, no kernel; tested in Node).
   A Scene holds the triangles of the bodies with the normals of the true surfaces, their edges (lines, circles, ellipses and free curves as they really are, with the points where
   the triangles meet them) and their corners. project() draws every edge and every outline of a round face as the exact curve and asks the triangles only where it is covered:
   the plane of the triangle is taken at the very point of the edge, so a pocket on the far side of a thin sheet is hidden however large the sheet is, and the work grows with
   the size of the picture, not with the difficulty of the surfaces (the hidden-line removal of the exact kernel takes minutes for a bolt with a thread). */

import { cross, dot, norm, sub } from './topo.js';
import { TAU, boxOf, conic, dist2, pieceOf, throughPoints, uniqueCurves, withTangents } from './drawing-geom.js';

/** How finely an edge is looked at: the size of a view is this many steps. */
const STEPS = 1100;

export class Scene {
  constructor() {
    this.faces = [];           // { n (part), kind, names | num, o, a, r, half, R, normal, lo, hi, turn, chord }
    this.edges = [];           // { n, kind: line | circle | ellipse | free, s: [face, face], closed, item (for the drawing), + its numbers }
    this.corners = [];         // { n, p, f: [faces] }
    this.chunks = [];
    this.count = 0;
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
  }

  get size() { return this.count ? Math.max(1e-6, Math.hypot(...sub(this.max, this.min))) : 0; }

  /**
   * One body. positions and normals: 9 numbers per triangle (the normals of the surface at the corners), face: the number of the face per triangle, from `base` on;
   * edges: [{ kind, s: [face, face], nodes: [point …], … }] with nodes that are corners of the triangles.
   */
  add({ positions, normals, face, count, base, edges }) {
    const ids = welded(positions, count), half = new Map(), N = ids.count + 1;
    for (let t = 0; t < count; t++) for (let c = 0; c < 3; c++) half.set(ids.of[t * 3 + c] * N + ids.of[t * 3 + (c + 1) % 3], t * 3 + c);
    const flat = new Float64Array(count * 3);
    for (let t = 0; t < count; t++) {
      const i = t * 9, p = positions, n = norm(cross([p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]], [p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]]));
      flat.set(n, t * 3);
      for (let k = 0; k < 9; k += 3) for (let c = 0; c < 3; c++) { const v = p[i + k + c]; if (v < this.min[c]) this.min[c] = v; if (v > this.max[c]) this.max[c] = v; }
    }
    const at = (a, i) => [a[i], a[i + 1], a[i + 2]];
    for (const e of edges) {
      const list = e.nodes.map(p => ids.find(p)), sides = [];
      for (let j = 0; j + 1 < list.length; j++) {
        const seg = [null, null];
        for (const [a, b] of [[list[j], list[j + 1]], [list[j + 1], list[j]]]) {
          const h = a === undefined || b === undefined ? undefined : half.get(a * N + b);
          if (h === undefined) continue;
          const t = Math.floor(h / 3), c = h % 3, d = (c + 1) % 3, own = base + face[t], k = own === e.s[0] && !seg[0] ? 0 : own === e.s[1] ? 1 : -1;
          // the normals of this side where the piece starts and ends, and the one of the triangle
          const first = at(normals, t * 9 + (a === list[j] ? c : d) * 3), last = at(normals, t * 9 + (a === list[j] ? d : c) * 3);
          if (k >= 0) seg[k] = [first, last, at(flat, t * 3)];
        }
        sides.push(seg);
      }
      e.item = itemOf(e);
      e.item.sides = sides;
      e.smooth = sides.every(([a, b]) => a && b && dot(a[0], b[0]) > e.flat && dot(a[1], b[1]) > e.flat);
      this.edges.push(e);
    }
    this.chunks.push({ positions, normals, flat, face, count, base, ids });
    this.count += count;
  }

  /** The numbers of the scene a note needs to find its place again, as plain data for the page: faces with their names, edges with what they are, corners. */
  geometry() {
    const r = v => (Array.isArray(v) ? v.map(r) : Math.round(v * 1e7) / 1e7);
    return {
      faces: this.faces.map(f => { const o = { n: f.n, k: f.kind }; if (f.names) o.names = f.names; else o.num = f.num; for (const k of ['o', 'a', 'r', 'R', 'half', 'normal', 'lo', 'hi']) if (f[k] !== undefined) o[k] = r(f[k]); if (f.out !== undefined) o.out = f.out; if (f.turn) o.turn = f.turn; return o; }),
      edges: this.edges.map(e => {
        const m = e.item.nodes.length % 2 ? e.item.nodes[(e.item.nodes.length - 1) / 2] : null, o = { n: e.n, k: e.kind, s: e.s, p: r(e.item.nodes[0]), q: r(e.item.nodes[e.item.nodes.length - 1]) };
        if (e.closed) o.closed = true;
        if (e.smooth) o.smooth = true;
        if (e.kind === 'line') { o.p = r(e.p); o.q = r(e.q); o.m = r([0, 1, 2].map(i => (e.p[i] + e.q[i]) / 2)); } else o.m = r(m || e.item.nodes[Math.floor(e.item.nodes.length / 2)]);
        if (e.kind === 'circle') { o.c = r(e.c); o.a = r(e.a); o.r = r(e.r); }
        return o;
      }),
      corners: this.corners.map(c => ({ n: c.n, p: r(c.p), f: c.f })),
    };
  }
}

/** Points of single precision that are the same: { of: number per corner, count, find(point) }. */
function welded(positions, count) {
  const n = count * 3, bits = new Uint32Array(positions instanceof Float32Array ? positions.buffer : Float32Array.from(positions).buffer, positions instanceof Float32Array ? positions.byteOffset : 0, n * 3);
  let size = 1024;
  while (size < n * 2) size *= 2;
  const table = new Int32Array(size).fill(-1), first = [], of = new Uint32Array(n), probe = new Float32Array(3), pb = new Uint32Array(probe.buffer);
  const plain = b => (b === 0x80000000 ? 0 : b);
  const slot = (x, y, z) => { let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); h ^= h >>> 15; return h & (size - 1); };
  const look = (x, y, z, put) => {
    let i = slot(x, y, z);
    for (; table[i] >= 0; i = (i + 1) & (size - 1)) { const v = first[table[i]] * 3; if (plain(bits[v]) === x && plain(bits[v + 1]) === y && plain(bits[v + 2]) === z) return table[i]; }
    if (put < 0) return undefined;
    table[i] = first.length;
    first.push(put);
    return table[i];
  };
  for (let c = 0; c < n; c++) of[c] = look(plain(bits[c * 3]), plain(bits[c * 3 + 1]), plain(bits[c * 3 + 2]), c);
  return { of, count: first.length, find: p => { probe.set(p); return look(plain(pb[0]), plain(pb[1]), plain(pb[2]), -1); }, corner: i => first[i] };
}

/** An edge or outline for the drawing: its points, where they are on it (0 … 1) and the true curve. */
function itemOf(e) {
  const { nodes } = e, n = nodes.length;
  if (e.kind === 'line') {
    const p = e.p, d = sub(e.q, e.p), l = dot(d, d) || 1;
    return { nodes, at: nodes.map((x, i) => (i === 0 ? 0 : i === n - 1 ? 1 : dot(sub(x, p), d) / l)), geo: { k: 'line', a: e.p, b: e.q } };
  }
  if (e.x) {
    // round: the angle of every point, going on from the one before; the turn is the one of the points
    const { c, x, y } = e, xx = dot(x, x), yy = dot(y, y), angle = p => { const d = sub(p, c); return Math.atan2(dot(d, y) / yy, dot(d, x) / xx); };
    const a = [angle(nodes[0])];
    for (let i = 1; i < n; i++) { let v = angle(nodes[i]); const b = a[i - 1]; while (v - b > Math.PI) v -= TAU; while (v - b < -Math.PI) v += TAU; a.push(v); }
    if (e.closed && n > 2) a[n - 1] = a[0] + Math.sign(a[n - 1] - a[0]) * TAU;
    const w = a[n - 1] - a[0];
    if (Math.abs(w) > 1e-9) return { nodes, at: a.map(v => (v - a[0]) / w), geo: { k: 'conic', c, x, y, t0: a[0], t1: a[n - 1] } };
  }
  if (e.curve) return { nodes, at: along(nodes, e.curve.points), geo: { k: 'free', p: withTangents(e.curve.points, e.curve.tangents) } };
  // a free curve needs a point only where it has turned by a few degrees; the points between lie on it at their share of the way
  const keep = [0], dir = i => norm(sub(nodes[i + 1], nodes[i]));
  let from = n > 1 ? dir(0) : null;
  for (let i = 1; i < n - 1; i++) { const v = dir(i); if (dot(from, v) < 0.9976 || i - keep[keep.length - 1] >= 6) { keep.push(i); from = v; } }
  if (n > 1) keep.push(n - 1);
  const points = e.closed && keep.length < 5 ? nodes : keep.map(i => nodes[i]);
  return { nodes, at: along(nodes, points), geo: { k: 'free', p: throughPoints(points, !!e.closed && points.length > 3) } };
}

/** Where nodes lie on a curve through points that runs the same way (0 … 1; every stretch between two points counts the same). */
function along(nodes, points) {
  const n = points.length - 1, out = [];
  let i = 0, last = 0;
  for (const x of nodes) {
    let best = null;
    for (let j = i; j < n && (j < i + 4 || !best); j++) {
      const d = sub(points[j + 1], points[j]), s = Math.min(1, Math.max(0, dot(sub(x, points[j]), d) / (dot(d, d) || 1))), off = Math.hypot(...[0, 1, 2].map(k => points[j][k] + d[k] * s - x[k]));
      if (!best || off < best.off - 1e-12) best = { j, off, at: (j + s) / n };
    }
    if (best) { i = best.j; last = Math.max(last, best.at); }
    out.push(last);
  }
  out[0] = 0;
  out[out.length - 1] = 1;
  return out;
}

/**
 * The curves of a view. view: { d (the direction one looks in), r (right), u (up) }. Returns { curves, box }; a curve (drawing-geom.js) has s: 'v' visible, 't' a tangent edge
 * (faces that run into each other smoothly), 'h' hidden, and e (its edge) or f (the round face it is an outline of).
 */
export function project(scene, view, { hidden = true, tangent = true } = {}) {
  if (!scene.count) return { curves: [], box: null };
  const { d, r, u } = view, size = scene.size, eps = 1e-6 * size + 1e-5, noise = 2e-7 * size + 1e-7, to2 = p => [dot(p, r), dot(p, u)];
  const cover = coverOf(scene, view, eps, noise);
  const step = cover.span / STEPS, out = [];

  const draw = (item, f1, f2, smooth, tag) => {
    const { nodes, at, geo, sides } = item, n = nodes.length;
    const X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    let length = 0;
    for (let i = 0; i < n; i++) { X[i] = dot(nodes[i], r); Y[i] = dot(nodes[i], u); Z[i] = dot(nodes[i], d); if (i) length += Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]); }
    if (length < eps) return;                      // seen from its end: a point
    // which way the two faces look along the edge: < 0 towards the viewer; where the surface is just seen from the edge its next triangle decides
    const G = sides && sides.map(pair => pair.map(q => (q ? [facing(dot(q[0], d), dot(q[2], d)), facing(dot(q[1], d), dot(q[2], d))] : null)));
    const state = s => {
      let i = 1;
      while (i < n - 1 && at[i] < s) i++;
      const w = Math.min(1, Math.max(0, (s - at[i - 1]) / ((at[i] - at[i - 1]) || 1)));
      let look = 'v', front = true;
      if (G) {
        const [a, b] = G[i - 1].map(q => (q ? Math.sign(cut(q[0] + (q[1] - q[0]) * w)) : null));
        front = a === null || b === null || a < 0 || b < 0;
        if (smooth && a === b) look = 't';
      }
      if (look === 't' && !tangent) return 'x';
      const far = look === 't' || !hidden ? 'x' : 'h';
      if (!front) return far;
      const x = X[i - 1] + (X[i] - X[i - 1]) * w, y = Y[i - 1] + (Y[i] - Y[i - 1]) * w, z = Z[i - 1] + (Z[i] - Z[i - 1]) * w;
      return cover.hides(x, y, z, X[i] - X[i - 1], Y[i] - Y[i - 1], f1, f2) ? far : look;
    };
    const m = Math.max(3, Math.min(4000, Math.ceil(length / step))), stops = [];
    let last = state(0.5 / m), from = 0;
    for (let i = 1; i < m; i++) {
      const s = (i + 0.5) / m, v = state(s);
      if (v === last) continue;
      let lo = s - 1 / m, hi = s;
      for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (state(mid) === last) lo = mid; else hi = mid; }
      stops.push([from, hi, last]);
      from = hi; last = v;
    }
    stops.push([from, 1, last]);
    for (const [a, b, s] of stops) {
      if (s === 'x') continue;
      const c = curveOf(geo, to2, a, b, eps);
      if (c) out.push({ ...c, s, ...tag, z: depthAt(at, Z, (a + b) / 2) });
    }
  };

  scene.edges.forEach((e, i) => draw(e.item, e.s[0], e.s[1], e.smooth, { e: i }));
  for (const o of outlines(scene, d)) draw(itemOf(o), o.face, -1, false, { f: o.face });
  const curves = uniqueCurves(out, 1e-5 * size + 1e-6).map(({ z, ...c }) => c);
  return { curves, box: boxOf(curves) || cover.box };
}

/** Some edges of a scene in a plane, whatever lies before them. */
export function edgesAlone(scene, edges, { r, u }) {
  const curves = edges.map(e => curveOf(e.item.geo, p => [dot(p, r), dot(p, u)], 0, 1, 1e-6 * scene.size)).filter(Boolean);
  return uniqueCurves(curves.map(c => ({ ...c, s: 'v' })), 1e-5 * scene.size + 1e-6);
}

/** The triangles are single precision: nearer to the edge-on view than this says nothing. */
const facing = (g, tri) => (Math.abs(g) > 1e-4 ? g : Math.abs(tri) > 3e-4 ? 0.01 * Math.sign(tri) : 0);
const cut = g => (Math.abs(g) < 1e-9 ? 0 : g);
const depthAt = (at, Z, s) => { let i = 1; while (i < at.length - 1 && at[i] < s) i++; return Z[i - 1] + (Z[i] - Z[i - 1]) * (s - at[i - 1]) / ((at[i] - at[i - 1]) || 1); };

/** The piece from a to b of a true curve, seen from the view. */
function curveOf(geo, to2, a, b, eps) {
  if (geo.k === 'line') { const p = to2(geo.a), q = to2(geo.b), at = s => [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s]; return { t: 'line', a: at(a), b: at(b) }; }
  if (geo.k === 'conic') {
    const t = s => geo.t0 + (geo.t1 - geo.t0) * s, [from, to] = geo.t1 > geo.t0 ? [t(a), t(b)] : [t(b), t(a)];
    return conic(to2(geo.c), to2(geo.x), to2(geo.y), from, to);
  }
  const c = pieceOf({ t: 'bez', p: geo.p.map(to2) }, a, b), p = c.p[0], q = c.p[c.p.length - 1], l = dist2(p, q);
  const straight = l > eps ? c.p.every(x => Math.abs((q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0])) < eps * l) : false;
  return straight ? { t: 'line', a: p, b: q } : c;
}

/** The triangles that look at the viewer in a grid of the picture: hides() says whether a point of an edge lies behind one of them. */
function coverOf(scene, { d, r, u }, eps, noise) {
  const list = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const ch of scene.chunks) {
    const p = ch.positions;
    for (let t = 0; t < ch.count; t++) {
      const i = t * 9, x = [0, 0, 0], y = [0, 0, 0], z = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const a = p[i + c * 3], b = p[i + c * 3 + 1], q = p[i + c * 3 + 2];
        x[c] = a * r[0] + b * r[1] + q * r[2]; y[c] = a * u[0] + b * u[1] + q * u[2]; z[c] = a * d[0] + b * d[1] + q * d[2];
        if (x[c] < minX) minX = x[c]; if (x[c] > maxX) maxX = x[c]; if (y[c] < minY) minY = y[c]; if (y[c] > maxY) maxY = y[c];
      }
      const g = ch.flat[t * 3] * d[0] + ch.flat[t * 3 + 1] * d[1] + ch.flat[t * 3 + 2] * d[2];
      if (g > -1e-6) continue;
      const area = (x[1] - x[0]) * (y[2] - y[0]) - (y[1] - y[0]) * (x[2] - x[0]);
      if (Math.abs(area) < 1e-18) continue;
      const face = ch.base + ch.face[t], chord = scene.faces[face]?.chord || 0;
      // depth = z0 + zx·x + zy·y on the plane of the triangle
      const zx = ((z[1] - z[0]) * (y[2] - y[0]) - (z[2] - z[0]) * (y[1] - y[0])) / area, zy = ((z[2] - z[0]) * (x[1] - x[0]) - (z[1] - z[0]) * (x[2] - x[0])) / area;
      list.push({ x, y, area, face, z0: z[0] - zx * x[0] - zy * y[0], zx, zy, band: eps + (2 * noise + 1.5 * chord) / -g, own: eps + (2 * noise + 4 * chord) / -g });
    }
  }
  const span = Math.max(maxX - minX, maxY - minY, 1e-6), cell = Math.max(span / Math.min(320, Math.max(12, Math.ceil(Math.sqrt(list.length)))), 1e-9);
  const W = Math.floor((maxX - minX) / cell) + 1, H = Math.floor((maxY - minY) / cell) + 1, start = new Int32Array(W * H + 1);
  const eachCell = (t, fn) => {
    const j0 = Math.max(0, Math.floor((Math.min(...t.y) - minY) / cell - 1e-6)), j1 = Math.min(H - 1, Math.floor((Math.max(...t.y) - minY) / cell + 1e-6));
    for (let j = j0; j <= j1; j++) {
      // how far the triangle reaches within this row
      const lo = minY + (j - 1e-6) * cell, hi = minY + (j + 1 + 1e-6) * cell;
      let a = Infinity, b = -Infinity;
      for (let k = 0; k < 3; k++) {
        const y0 = t.y[k], y1 = t.y[(k + 1) % 3], x0 = t.x[k], x1 = t.x[(k + 1) % 3];
        if (y0 >= lo && y0 <= hi) { a = Math.min(a, x0); b = Math.max(b, x0); }
        for (const y of [lo, hi]) if ((y0 < y) !== (y1 < y)) { const q = x0 + (x1 - x0) * (y - y0) / (y1 - y0); a = Math.min(a, q); b = Math.max(b, q); }
      }
      if (a > b) continue;
      const i1 = Math.min(W - 1, Math.floor((b - minX) / cell + 1e-6));
      for (let i = Math.max(0, Math.floor((a - minX) / cell - 1e-6)); i <= i1; i++) fn(j * W + i);
    }
  };
  for (const t of list) eachCell(t, c => { start[c + 1]++; });
  for (let i = 0; i < W * H; i++) start[i + 1] += start[i];
  const fill = start.slice(), at = new Int32Array(start[W * H]);
  list.forEach((t, i) => eachCell(t, c => { at[fill[c]++] = i; }));

  const side = Math.max(...scene.faces.map(f => f.chord || 0), 0) * 2 + eps;
  /** Is there a triangle in front of the point (x, y, z), looked at a little beside it (px, py)? The depth is always taken at the point itself. */
  const covered = (x, y, z, px, py, f1, f2) => {
    const qx = x + px, qy = y + py, i = Math.floor((qx - minX) / cell), j = Math.floor((qy - minY) / cell);
    if (i < 0 || j < 0 || i >= W || j >= H) return false;
    for (let k = start[j * W + i], e = start[j * W + i + 1]; k < e; k++) {
      const t = list[at[k]];
      if (z - (t.z0 + t.zx * x + t.zy * y) <= (t.face === f1 || t.face === f2 ? t.own : t.band)) continue;
      const [x0, x1, x2] = t.x, [y0, y1, y2] = t.y, w0 = ((x1 - qx) * (y2 - qy) - (y1 - qy) * (x2 - qx)) / t.area, w1 = ((x2 - qx) * (y0 - qy) - (y2 - qy) * (x0 - qx)) / t.area;
      if (w0 >= -1e-9 && w1 >= -1e-9 && w0 + w1 <= 1 + 1e-9) return true;
    }
    return false;
  };
  return {
    span, box: { minX, maxX, minY, maxY },
    // hidden is only what is covered on both sides: an edge right under the border of a face in front of it is its contour
    hides(x, y, z, tx, ty, f1, f2) {
      const l = Math.hypot(tx, ty), nx = l > 0 ? -ty / l * side : side, ny = l > 0 ? tx / l * side : 0;
      return covered(x, y, z, nx, ny, f1, f2) && covered(x, y, z, -nx, -ny, f1, f2);
    },
  };
}

/** Where round faces turn away from the viewer: chains of points within the triangles where the normal of the surface lies across the direction of view, as edges for itemOf. */
function outlines(scene, d) {
  const out = [];
  for (const ch of scene.chunks) {
    const segs = new Map(), P = i => [ch.positions[i], ch.positions[i + 1], ch.positions[i + 2]], N = ch.ids.count + 1, g = [0, 0, 0];
    for (let t = 0; t < ch.count; t++) {
      const face = ch.base + ch.face[t];
      if (scene.faces[face].kind === 'plane') continue;
      for (let c = 0; c < 3; c++) { const i = t * 9 + c * 3, v = ch.normals[i] * d[0] + ch.normals[i + 1] * d[1] + ch.normals[i + 2] * d[2]; g[c] = Math.abs(v) < 1e-7 ? 1e-7 : v; }
      const ends = [];
      for (let c = 0; c < 3; c++) {
        const e = (c + 1) % 3;
        if ((g[c] < 0) === (g[e] < 0)) continue;
        const s = g[c] / (g[c] - g[e]), a = P(t * 9 + c * 3), b = P(t * 9 + e * 3), i = ch.ids.of[t * 3 + c], j = ch.ids.of[t * 3 + e];
        ends.push({ key: Math.min(i, j) * N + Math.max(i, j), p: a.map((v, k) => v + (b[k] - v) * s) });
      }
      if (ends.length !== 2) continue;
      if (!segs.has(face)) segs.set(face, []);
      segs.get(face).push(ends);
    }
    for (const [face, list] of segs) {
      const at = new Map(), used = new Set();
      list.forEach((s, i) => s.forEach(e => { if (!at.has(e.key)) at.set(e.key, []); at.get(e.key).push(i); }));
      const walk = (i, from) => {
        const pts = [from.p];
        for (let key = from.key; i !== undefined && !used.has(i);) {
          used.add(i);
          const next = list[i][0].key === key ? list[i][1] : list[i][0];
          pts.push(next.p);
          key = next.key;
          i = at.get(key).find(j => !used.has(j));
        }
        return pts;
      };
      list.forEach((s, i) => {
        if (used.has(i)) return;
        const ahead = walk(i, s[0]), back = at.get(s[0].key).find(j => !used.has(j)), pts = back === undefined ? ahead : [...walk(back, s[0]).reverse(), ...ahead.slice(1)];
        const e = outlineOf(scene.faces[face], pts.filter((p, k) => !k || Math.hypot(...sub(p, pts[k - 1])) > 1e-7), d);
        if (e) out.push({ ...e, face });
      });
    }
  }
  return out;
}

/** The point of a torus next to p where its surface turns away from the viewer. */
function onTorus(f, p, d) {
  const v = sub(p, f.o), z = dot(v, f.a), m = norm(v.map((x, i) => x - f.a[i] * z)), along = dot(f.a, d), across = dot(m, d);
  const at = Math.atan2(z, dot(v, m) - f.R);
  let t = at;
  // the normal is cos t · m + sin t · a
  if (Math.abs(along) > 1e-9 || Math.abs(across) > 0.02) { t = Math.atan2(-across, along); if (Math.cos(t - at) < 0) t += Math.PI; }
  return f.o.map((x, i) => x + m[i] * (f.R + f.r * Math.cos(t)) + f.a[i] * f.r * Math.sin(t));
}

function outlineOf(f, nodes, d) {
  if (nodes.length < 2) return null;
  const p = nodes[0], q = nodes[nodes.length - 1], closed = nodes.length > 3 && Math.hypot(...sub(p, q)) < 1e-6;
  if (f.kind === 'cylinder' && !closed) {
    // the line on the surface itself, not on its triangles
    const m = norm(cross(f.a, d)), s = Math.sign(dot(sub(p, f.o), m)) || 1, on = x => { const z = dot(sub(x, f.o), f.a); return f.o.map((v, i) => v + f.a[i] * z + m[i] * s * f.r); };
    return { kind: 'line', p: on(p), q: on(q), nodes: [p, q] };
  }
  if (f.kind === 'cone' && !closed) {
    // the normals of the triangles at a tip say nothing: the outline runs into it all the same
    const near = [p, q].map(x => (f.tip ? Math.hypot(...sub(x, f.tip)) : Infinity)), k = near[0] < near[1] ? 0 : 1, ends = [p, q];
    if (near[k] < 0.4 * Math.hypot(...sub(p, q))) ends[k] = f.tip;
    return { kind: 'line', p: ends[0], q: ends[1], nodes: ends };
  }
  if (f.kind === 'torus') nodes = nodes.map(x => onTorus(f, x, d));
  if (f.kind === 'sphere') { const x = norm(sub(p, f.o)), y = norm(cross(d, x)); return { kind: 'circle', c: f.o, x: x.map(v => v * f.r), y: y.map(v => v * f.r), closed, nodes }; }
  // a free outline: neighbours that lie nearly on each other would spoil its tangents
  let l = 0;
  for (let i = 1; i < nodes.length; i++) l += Math.hypot(...sub(nodes[i], nodes[i - 1]));
  const least = l / nodes.length * 0.25, kept = nodes.filter((x, i, a) => i === 0 || i === a.length - 1 || (Math.hypot(...sub(x, a[i - 1])) > least && Math.hypot(...sub(x, q)) > least));
  return { kind: kept.length > 2 ? 'free' : 'line', p, q, closed, nodes: kept };
}
