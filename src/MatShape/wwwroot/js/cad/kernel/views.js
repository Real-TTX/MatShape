/* MatShape – exact bodies for a drawing: their edges as the lines, circles, ellipses and free curves they are, with the names of their faces, on top of fine triangles that say
   what hides what (drawing-hidden.js); bodies cut open for a section, by any upright cut line, with the cut faces named "cut:<piece>"; the border of one flat face for cutting it
   out at 1:1. Runs in the worker of the kernel and in Node (tests). B: the class Bodies (bodies.js). */

import { v3 } from '../geom.js';
import { conic, uniqueCurves, withTangents } from '../drawing-geom.js';

/** Faces that meet flatter than this (cosine) run into each other smoothly: a tangent edge. */
const SMOOTH = Math.cos(0.035);

/** Triangles for a drawing: fine enough that nothing on the sheet shows them. */
const quality = size => ({ chord: Math.min(0.05, Math.max(0.001, size * 1e-4)), angle: 0.15 });

/** Adds the bodies of part n to a scene. */
export function addExact(scene, B, bodies, n, size) {
  for (const body of bodies) {
    const q = quality(size), m = B.mesh(body, q), t = B.topo(body), base = scene.faces.length, nodes = new Map();
    body.names.forEach((names, i) => scene.faces.push({ n, names, ...faceNumbers(B, body, i, q.chord) }));
    const own = scene.faces.slice(base), one = joined(own, t.sides), face = m.face.map(i => one[i]);
    reach(scene, { ...m, face }, base);
    for (let i = 0; i < m.edges.count; i++) {
      const e = m.edges.edge[i], p = Array.from(m.edges.pos.subarray(i * 6, i * 6 + 6));
      if (!nodes.has(e)) nodes.set(e, [p.slice(0, 3)]);
      nodes.get(e).push(p.slice(3));
    }
    const edges = [];
    for (const [i, list] of nodes) {
      const [f, g] = t.sides[i].map(x => one[x]);
      if (f === g && t.sides[i][0] !== t.sides[i][1]) continue;
      const e = edgeNumbers(B, body, i);
      if (list.length > 1) edges.push({ n, s: [base + f, base + g], nodes: list, flat: SMOOTH, ...e });
    }
    scene.add({ positions: m.positions, normals: m.normals, face, count: m.triangles, base, edges });
    for (const c of B.corners(body)) { const at = [...new Set(c.faces.map(f => base + one[f]))]; if (at.length > 1) scene.corners.push({ n, p: c.p, f: at }); }
  }
}

/** Which faces are one to somebody who looks at them: a cut through the axis of a hole leaves its wall in two halves that meet at the seam of the cylinder, and the seam is no edge. For each
    face the number of the first of its group. */
function joined(faces, sides) {
  const first = faces.map((_, i) => i), root = i => (first[i] === i ? i : first[i] = root(first[i]));
  for (const [a, b] of sides) if (a !== b && a !== undefined && b !== undefined && root(a) !== root(b) && sameSurface(faces[a], faces[b])) first[Math.max(root(a), root(b))] = Math.min(root(a), root(b));
  return faces.map((_, i) => root(i));
}

function sameSurface(a, b) {
  if (a.kind !== b.kind || a.names.length !== b.names.length || !a.names.every(n => b.names.includes(n))) return false;
  const near = (p, q) => v3.len(v3.sub(p, q)) < 1e-6, alike = (p, q) => Math.abs(p - q) < 1e-6, line = Math.abs(v3.dot(a.a || [0, 0, 0], b.a || [0, 0, 0])) > 1 - 1e-9;
  if (a.kind === 'plane') return v3.dot(a.normal, b.normal) > 1 - 1e-9 && alike(v3.dot(v3.sub(a.o, b.o), a.normal), 0);
  if (a.kind === 'cylinder') return line && alike(a.r, b.r) && v3.len(v3.cross(v3.sub(a.o, b.o), a.a)) < 1e-6;
  if (a.kind === 'cone') return line && alike(a.half, b.half) && near(a.apex, b.apex);
  if (a.kind === 'sphere') return near(a.o, b.o) && alike(a.r, b.r);
  return a.kind === 'torus' && line && near(a.o, b.o) && alike(a.r, b.r) && alike(a.R, b.R);
}

function faceNumbers(B, body, i, chord) {
  const f = B.faceData(body, i), o = { kind: f.kind };
  if (f.kind === 'plane') return { ...o, o: f.o, normal: f.n };
  if (f.o) Object.assign(o, { o: f.o, a: f.a, r: f.r });
  if (f.kind === 'torus') o.R = f.R;
  if (f.kind === 'cone') { o.half = f.half; o.apex = v3.add(f.o, v3.scale(f.a, -f.r / Math.tan(f.half * Math.PI / 180))); }
  if (f.out !== undefined) o.out = f.out;
  return { ...o, chord: f.r && f.kind !== 'torus' ? Math.min(chord, f.r * 0.002) + 1e-7 : chord };
}

/** How far round faces reach along their axis, and how much of the turn they have (24 fields, one bit each). */
export function reach(scene, m, base) {
  const { faces } = scene;
  for (let t = 0; t < m.triangles; t++) {
    const f = faces[base + m.face[t]];
    if (f.kind !== 'cylinder' && f.kind !== 'cone') continue;
    f.x ||= Math.abs(f.a[2]) < 0.9 ? v3.norm(v3.cross(f.a, [0, 0, 1])) : v3.norm(v3.cross(f.a, [1, 0, 0]));
    f.y ||= v3.cross(f.a, f.x);
    let mx = 0, my = 0;
    if (f.apex && !f.tip) for (let k = 0; k < 9; k += 3) if (Math.hypot(...[0, 1, 2].map(i => m.positions[t * 9 + k + i] - f.apex[i])) < 1e-4) f.tip = f.apex;
    for (let k = 0; k < 9; k += 3) {
      const p = [m.positions[t * 9 + k] - f.o[0], m.positions[t * 9 + k + 1] - f.o[1], m.positions[t * 9 + k + 2] - f.o[2]], z = v3.dot(p, f.a);
      if (!(f.lo <= z)) f.lo = z;
      if (!(f.hi >= z)) f.hi = z;
      mx += v3.dot(p, f.x); my += v3.dot(p, f.y);
    }
    f.turn |= 1 << Math.min(23, Math.floor((Math.atan2(my, mx) / (Math.PI * 2) + 1) % 1 * 24));
  }
}

function edgeNumbers(B, body, i) {
  const d = B.edgeData(body, i), k = B.k, edge = B.topo(body).edges[i];
  if (d.kind === 'line') return { kind: 'line', p: d.p, q: d.q };
  if (d.kind === 'circle') { const x = v3.scale(B.perpendicular(d.a), d.r); return { kind: 'circle', c: d.c, a: d.a, r: d.r, closed: d.closed, x, y: v3.cross(d.a, x) }; }
  if (d.kind === 'ellipse') {
    const c = k.curveData(edge), v = p => [p.x, p.y, p.z], u = v(c.majorDirection);
    return { kind: 'ellipse', c: v(c.center), x: v3.scale(u, c.majorRadius), y: v3.scale(v3.cross(v(c.axis), u), c.minorRadius), closed: k.curveIsClosed(edge) };
  }
  return { kind: 'free', closed: k.curveIsClosed(edge), curve: sampled(k, edge) };
}

/** Points of a free curve with their tangents, closer where it turns more. */
function sampled(k, edge) {
  const { first, last } = k.curveParameters(edge), v = p => [p.x, p.y, p.z], point = t => v(k.curvePointAtParam(edge, t)), tangent = t => v3.norm(v(k.curveTangent(edge, t)));
  let list = Array.from({ length: 9 }, (_, i) => { const t = first + (last - first) * i / 8; return { t, p: point(t), d: tangent(t) }; });
  for (let round = 0; round < 6 && list.length < 200; round++) {
    const next = [list[0]];
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], way = v3.norm(v3.sub(b.p, a.p));
      // half-way stations where the curve turns by more than a few degrees between two
      if (v3.dot(a.d, b.d) < 0.99 || v3.dot(a.d, way) < 0.995 || v3.dot(b.d, way) < 0.995) { const t = (a.t + b.t) / 2; next.push({ t, p: point(t), d: tangent(t) }); }
      next.push(b);
    }
    if (next.length === list.length) break;
    list = next;
  }
  return { points: list.map(x => x.p), tangents: list.map(x => x.d) };
}

/** What is taken away for a section, as an outline in the plane of the view the cut line is drawn in: [{ a, b, name }]. pts: the cut line; look: the direction one looks in; far:
    longer than everything. A last piece along the look (a half section) is where the cut ends. */
export function cutOutline(pts, look, far) {
  const u = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; }, along = d => Math.abs(d[0] * look[0] + d[1] * look[1]) > 0.7;
  const n = pts.length, first = u(pts[0], pts[1]), last = u(pts[n - 2], pts[n - 1]), back = p => [p[0] - look[0] * far * 2, p[1] - look[1] * far * 2];
  // the ends run on beyond everything; at an end that goes along the look they run towards the viewer
  const start = along(first) ? back(pts[1]) : [pts[0][0] - first[0] * far, pts[0][1] - first[1] * far], end = along(last) ? back(pts[n - 2]) : [pts[n - 1][0] + last[0] * far, pts[n - 1][1] + last[1] * far];
  const line = [start, ...pts.slice(1, -1), end], loop = [...line];
  if (!along(last)) loop.push(back(end));
  if (!along(first)) loop.push(back(start));
  const area = loop.reduce((s, p, i) => { const q = loop[(i + 1) % loop.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const sides = loop.map((a, i) => ({ a, b: loop[(i + 1) % loop.length], name: i < line.length - 1 ? `cut:${i}` : 'cut:out' }));
  return area > 0 ? sides : sides.reverse().map(s => ({ ...s, a: s.b, b: s.a }));
}

/** Exact bodies without what lies before a cut line. cut: { host: { d, r, u } (the view the line is drawn in), pts, look }. */
export function cutExact(B, bodies, cut, far) {
  const { d, r, u } = cut.host, frame = { o: v3.scale(d, -far * 2), x: r, y: u, n: v3.cross(r, u) };
  const outer = cutOutline(cut.pts, cut.look, far).map(s => ({ t: 'line', ...s, mid: [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2] }));
  const tool = B.extrude(B.face({ outer, holes: [] }, frame), v3.scale(d, far * 4), { side: q => q, start: 'cut:out', end: 'cut:out', other: () => 'cut:out' });
  return bodies.flatMap(b => B.boolean(1, [b], tool, () => 'cut:out'));
}

/** The border of flat faces of a part at 1:1, seen from outside, as curves of the plane: [{ part, … }]. face: a name; at: a point on the face meant (of several of one name). */
export function faceBorder(B, bodies, face, at = null) {
  const hits = bodies.flatMap(body => body.names.map((names, i) => ({ body, i, names }))).filter(x => x.names.includes(face) && B.faceData(x.body, x.i).kind === 'plane');
  if (!hits.length) return null;
  const { body, i } = hits.length > 1 && at ? hits.map(h => ({ h, d: B.distanceToFace(h.body, h.i, at) })).sort((a, b) => a.d - b.d)[0].h : hits[0];
  const { n, o } = B.faceData(body, i), r = Math.abs(n[2]) > 0.9 ? v3.norm(v3.cross([0, 1, 0], n)) : v3.norm(v3.cross([0, 0, 1], n)), u = v3.cross(n, r);
  const to = p => { const q = v3.sub(p, o); return [v3.dot(q, r), v3.dot(q, u)]; }, dir = p => [v3.dot(p, r), v3.dot(p, u)], t = B.topo(body), k = B.k, out = [];
  t.sides.forEach((s, e) => {
    if (!s.includes(i)) return;
    const d = edgeNumbers(B, body, e), { first, last } = k.curveParameters(t.edges[e]), point = s2 => { const p = k.curvePointAtParam(t.edges[e], first + (last - first) * s2); return [p.x, p.y, p.z]; };
    if (d.kind === 'line') { out.push({ t: 'line', a: to(d.p), b: to(d.q), s: 'v' }); return; }
    if (d.x) {
      const at2 = p => { const q = v3.sub(p, d.c); return Math.atan2(v3.dot(q, d.y) / v3.dot(d.y, d.y), v3.dot(q, d.x) / v3.dot(d.x, d.x)); }, TAU = Math.PI * 2;
      // the turn is the one that passes the middle of the edge
      let a = at2(point(0)), m = at2(point(0.5)), b = at2(point(1));
      if (d.closed) { m = a + Math.PI; b = a + TAU; } else { while (m < a) m += TAU; while (b < a) b += TAU; if (m > b) { [a, b] = [b, a + TAU]; } }
      const c = conic(to(d.c), dir(d.x), dir(d.y), a, b);
      if (c) out.push({ ...c, s: 'v' });
      return;
    }
    out.push({ t: 'bez', p: withTangents(d.curve.points, d.curve.tangents).map(to), s: 'v' });
  });
  return uniqueCurves(out, 1e-5);
}
