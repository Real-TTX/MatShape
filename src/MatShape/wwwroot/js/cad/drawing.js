/* MatShape – technical drawings. This module makes the views where the kernels are (in the worker, or in Node for the tests); the sheet around them is made in the page:
     drawing-setup.js    what is on a drawing: directions of the views, sections, defaults, drawings of before      drawing-source.js   asks the kernel for the views of a Part Studio or assembly
     drawing-model.js    what notes hold on to (faces, edges, corners by name)      drawing-notes.js   the notes      drawing-text.js   lettering, numbers, signs
     drawing-sheet.js    projection, scale, frame, title block, parts list          drawing-compose.js everything together: the finished sheet      drawing-files.js   SVG, PDF, DXF
     drawing-geom.js     lines, arcs, ellipses and Béziers in the plane             drawing-hidden.js  what hides what
   The views: Parts with exact bodies give their true edges (kernel/views.js), parts
   that are meshes (figures, STL, models of the AI, or everything where the exact kernel does not run) give the borders of their named faces, in which circles and round faces are
   recognised; both stand in one scene, so they hide each other. What comes back is plain data: the curves of every view and the numbers the notes find their places with. */

import { chains, cross, dot, norm, sub, topology } from './topo.js';
import { axisOfFace } from './solids.js';
import { Scene, edgesAlone, project } from './drawing-hidden.js';
import { addExact, cutExact, cutOutline, faceBorder, reach } from './kernel/views.js';

/** The numbers of the cut faces of a mesh, far above those of the model. */
const CUT = 0x70000000;
const FLAT = Math.cos(0.15);
/** Within one face of a mesh a bend like this is an edge. */
const CREASE = 0.55;

/**
 * parts: [{ id, bodies (exact) | null, manifold }]. options:
 *   views: [{ key, view: { d, r, u }, hidden, tangent, cut?: { host: { d, r, u }, pts, look } }],
 *   border: { part (its position), face, at } – only the border of one flat face.
 * Returns { views: [{ key, curves, box, geometry?, areas? }], geometry }: areas = the cut faces [{ n, lines: [[a, b] …] }]; a cut view has a geometry of its own.
 */
export function drawingViews(kernel, parts, options, B = null) {
  if (options.border) { const p = parts[options.border.part || 0]; return { border: p?.bodies && B ? faceBorder(B, p.bodies, options.border.face, options.border.at) : meshBorder(p.manifold.getMesh(), options.border) }; }
  const size = sizeOf(parts, B), scenes = new Map(), out = { views: [], geometry: null };
  const whole = () => { if (!scenes.has('')) scenes.set('', sceneOf(kernel, parts, B, size)); return scenes.get(''); };
  for (const v of options.views) {
    if (!v.cut) {
      const { curves, box } = project(whole(), v.view, v);
      out.views.push({ key: v.key, curves, box });
      continue;
    }
    const scene = sceneOf(kernel, parts, B, size, v.cut), { curves, box } = project(scene, v.view, v), isCut = i => !!scene.faces[i].names?.some(x => /^cut:\d/.test(x)), aside = i => isCut(i) && Math.abs(dot(scene.faces[i].normal, v.view.d)) < 1e-6;
    // where the cut line jumps, the section is drawn as if it lay in one plane: no line there, nor where a half section ends (its place is an axis)
    const shown = curves.filter(c => c.e === undefined || !scene.edges[c.e].s.every(isCut) && !scene.edges[c.e].s.some(aside)), areas = new Map(), to2 = p => [dot(p, v.view.r), dot(p, v.view.u)];
    for (const e of scene.edges) {
      const mine = e.s.map(i => isCut(i) && dot(scene.faces[i].normal, v.view.d) < -0.999);
      if (mine[0] === mine[1]) continue;
      if (!areas.has(e.n)) areas.set(e.n, []);
      for (let i = 1; i < e.item.nodes.length; i++) areas.get(e.n).push([to2(e.item.nodes[i - 1]), to2(e.item.nodes[i])]);
    }
    out.views.push({ key: v.key, curves: shown, box, geometry: scene.geometry(), areas: [...areas].map(([n, lines]) => ({ n, lines })) });
  }
  if (options.geometry !== false) out.geometry = whole().geometry();
  return out;
}

function sizeOf(parts, B) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const b of p.bodies && B ? p.bodies.map(x => B.box(x)) : [p.manifold.boundingBox()]) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], b.min[i]); hi[i] = Math.max(hi[i], b.max[i]); }
  return parts.length ? Math.max(1e-3, Math.hypot(...sub(hi, lo)), ...lo.map(Math.abs), ...hi.map(Math.abs)) : 1;
}

function sceneOf(kernel, parts, B, size, cut = null) {
  const scene = new Scene(), far = size * 4;
  parts.forEach((p, n) => {
    const where = cut ? sideOf(p.bodies && B ? p.bodies.map(b => B.box(b)) : [p.manifold.boundingBox()], cut) : 'behind';
    if (where === 'before') return;
    if (p.bodies && B) {
      const mark = [scene.faces.length, scene.edges.length, scene.corners.length, scene.chunks.length, scene.count];
      try { addExact(scene, B, where === 'behind' ? p.bodies : cutExact(B, p.bodies, cut, far), n, size); return; } catch (e) {
        // a surface the kernel cannot mesh or cut: this part comes from its triangles
        console.warn('MatShape: exact view failed', e?.message || e);
        [scene.faces.length, scene.edges.length, scene.corners.length, scene.chunks.length] = mark;
        scene.count = mark[4];
      }
    }
    if (where === 'behind') { addMesh(scene, p.manifold.getMesh(), n); return; }
    const tool = cutTool(kernel, cut, far), left = p.manifold.subtract(tool);
    addMesh(scene, left.getMesh(), n);
    tool.delete(); left.delete();
  });
  return scene;
}

/** Does a part lie wholly before the cut line (it goes) or wholly behind it (it stays as it is)? */
function sideOf(boxes, cut) {
  const { host, pts, look } = cut, at = p => p[0] * look[0] + p[1] * look[1], line = pts.map(at), n = pts.length;
  const ends = [[pts[0], pts[1]], [pts[n - 2], pts[n - 1]]].some(([a, b]) => Math.abs((b[0] - a[0]) * look[0] + (b[1] - a[1]) * look[1]) > 0.7 * Math.hypot(b[0] - a[0], b[1] - a[1]));
  let lo = Infinity, hi = -Infinity;
  for (const b of boxes) for (let i = 0; i < 8; i++) { const p = [0, 1, 2].map(k => (i >> k & 1 ? b.max[k] : b.min[k])), v = at([dot(p, host.r), dot(p, host.u)]); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  // a cut line at a slant is not across the look: its lowest and highest point do not say enough
  const straight = pts.length > 2 || Math.abs(line[0] - line[n - 1]) < 1e-9;
  if (lo >= Math.max(...line) - 1e-9 && straight) return 'behind';
  return hi <= Math.min(...line) + 1e-9 && straight && !ends ? 'before' : 'cut';
}

/** The body that is taken away, as a mesh whose sides carry the numbers of the cut. */
function cutTool(kernel, cut, far) {
  const sides = cutOutline(cut.pts, cut.look, far), { d, r, u } = cut.host, n = sides.length, positions = [], tris = [], ids = [];
  for (const s of [-far * 2, far * 2]) for (const { a } of sides) positions.push(...[0, 1, 2].map(i => r[i] * a[0] + u[i] * a[1] + d[i] * s));
  const nameOf = s => (s.name === 'cut:out' ? CUT : CUT + 1 + Number(s.name.slice(4)));
  // seen along d the outline runs clockwise: the caps and sides are turned so that they look outwards
  sides.forEach((s, i) => { const j = (i + 1) % n; tris.push(i, i + n, j + n, i, j + n, j); ids.push(nameOf(s), nameOf(s)); });
  for (const t of kernel.triangulate([sides.map(s => s.a)], 1e-9)) { tris.push(t[0], t[1], t[2], t[2] + n, t[1] + n, t[0] + n); ids.push(CUT, CUT); }
  return new kernel.Manifold(new kernel.Mesh({ numProp: 3, vertProperties: Float32Array.from(positions), triVerts: Uint32Array.from(tris), faceID: Uint32Array.from(ids) }));
}

// ---- parts that are meshes -------------------------------------------------------------------------------------------------------------------------------

/** Adds a mesh to a scene: faces by their numbers, edges as chains between two faces, lines and circles recognised. */
export function addMesh(scene, mesh, n) {
  const topo = topology(mesh), { tv, fid, numTri, P, normal } = topo, base = scene.faces.length, number = new Map(), tris = [];
  for (let t = 0; t < numTri; t++) { if (!number.has(fid[t])) { number.set(fid[t], number.size); tris.push([]); } tris[number.get(fid[t])].push(t); }
  const of = Uint32Array.from({ length: numTri }, (_, t) => number.get(fid[t]));
  // the normal of a round face at a corner: of its triangles there that hang together smoothly
  const around = new Map(), normals = new Float64Array(numTri * 9), positions = new Float32Array(numTri * 9);
  for (let t = 0; t < numTri; t++) for (let c = 0; c < 3; c++) { const v = tv[t * 3 + c], key = v * (tris.length + 1) + of[t]; if (!around.has(key)) around.set(key, []); around.get(key).push(t); }
  for (let t = 0; t < numTri; t++) {
    const own = normal(t);
    for (let c = 0; c < 3; c++) {
      const v = tv[t * 3 + c], sum = [0, 0, 0];
      for (const o of around.get(v * (tris.length + 1) + of[t])) { const m = normal(o); if (dot(m, own) > 0.8) { const w = angleAt(topo, o, v); for (let i = 0; i < 3; i++) sum[i] += m[i] * w; } }
      normals.set(norm(sum), t * 9 + c * 3);
      positions.set(P(v), t * 9 + c * 3);
    }
  }
  tris.forEach((list, i) => {
    const num = [...number.keys()][i], names = num >= CUT ? [num === CUT ? 'cut:out' : `cut:${num - CUT - 1}`] : undefined, first = normal(list[0]);
    const f = names ? { n, names } : { n, num };
    if (list.every(t => dot(normal(t), first) > 1 - 1e-7)) Object.assign(f, { kind: 'plane', o: P(tv[list[0] * 3]), normal: first });
    else {
      // round? then the points lie on one circle around one axis
      const own = { numTri: list.length, fid: new Uint32Array(list.length), tv: Uint32Array.from(list.flatMap(t => [tv[t * 3], tv[t * 3 + 1], tv[t * 3 + 2]])), P, normal: t => normal(list[t]) };
      const axis = list.length >= 4 ? axisOfFace(own, 0) : null, off = axis ? Math.max(...own.tv.filter((_, k) => k < 600).map(v => { const p = sub(P(v), axis.o), z = dot(p, axis.a); return Math.abs(Math.hypot(...p.map((x, k) => x - axis.a[k] * z)) - axis.r); })) : 1;
      Object.assign(f, axis && off < 2e-3 * axis.r + 1e-4 && list.every(t => Math.abs(dot(normal(t), axis.a)) < 0.02) ? { kind: 'cylinder', o: axis.o, a: axis.a, r: axis.r, out: axis.outward } : { kind: 'free' });
    }
    scene.faces.push(f);
  });
  reach(scene, { triangles: numTri, positions, face: of }, base);
  // how far the triangles of a round face stay behind the surface they stand for, and the creases within a face (an imported mesh can be one face all over)
  const most = 5e-3 * extent(positions), creases = [];
  for (let t = 0; t < numTri; t++) for (let c = 0; c < 3; c++) {
    const a = tv[t * 3 + c], b = tv[t * 3 + (c + 1) % 3], o = a < b ? topo.half.get(b * topo.numVert + a) : undefined;
    if (o === undefined || of[o] !== of[t]) continue;
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(normal(t), normal(o)))));
    if (turn > CREASE) { creases.push({ a, b, L: t, R: o }); continue; }
    const face = scene.faces[base + of[t]];
    if (turn < 1e-6 || face.kind === 'plane') continue;
    const way = norm(sub(P(b), P(a))), high = (tri, k) => Math.hypot(...cross(sub(P(tv[tri * 3 + k]), P(a)), way)), other = [0, 1, 2].find(k => tv[o * 3 + k] !== a && tv[o * 3 + k] !== b);
    face.chord = Math.max(face.chord || 0, Math.min(most, Math.max(high(t, (c + 2) % 3), high(o, other)) * turn / 6));
  }
  // the edges: per pair of faces the chains between them
  const pairs = new Map(), ends = new Map(), edges = [];
  for (const e of [...topo.edges, ...creases]) { const a = of[e.L], b = of[e.R], key = a < b ? `${a},${b}` : `${b},${a}`; if (!pairs.has(key)) pairs.set(key, []); pairs.get(key).push(e); }
  const meets = new Map();
  for (const e of topo.edges) for (const v of [e.a, e.b]) { if (!meets.has(v)) meets.set(v, new Set()); meets.get(v).add(of[e.L]).add(of[e.R]); }
  for (const [key, list] of pairs) {
    const [a, b] = key.split(',').map(Number);
    const bends = (e, o, v) => { const x = norm(sub(P(e.a === v ? e.b : e.a), P(v))), y = norm(sub(P(o.a === v ? o.b : o.a), P(v))); return meets.get(v).size > 2 || dot(x, y) > -0.7; };
    for (const c of chains(list, bends)) {
      const nodes = (c.closed ? [...c.verts, c.verts[0]] : c.verts).map(P);
      if (!c.closed) for (const v of [c.verts[0], c.verts[c.verts.length - 1]]) ends.set(v, P(v));
      edges.push({ n, s: [base + a, base + b], nodes: nodes.map(p => p.map(Math.fround)), flat: FLAT, ...recognise(nodes, c.closed) });
    }
  }
  scene.add({ positions, normals, face: of, count: numTri, base, edges });
  for (const [v, p] of ends) if (meets.get(v).size > 1) scene.corners.push({ n, p, f: [...meets.get(v)].map(i => base + i) });
}

function extent(positions) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { const k = i % 3, v = positions[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  return positions.length ? Math.hypot(...sub(hi, lo)) : 0;
}

function angleAt(topo, t, v) {
  const c = [0, 1, 2].find(k => topo.tv[t * 3 + k] === v), p = topo.P(v), a = norm(sub(topo.P(topo.tv[t * 3 + (c + 1) % 3]), p)), b = norm(sub(topo.P(topo.tv[t * 3 + (c + 2) % 3]), p));
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
}

/** A chain of points as the line or circle it was made from. */
function recognise(nodes, closed) {
  const p = nodes[0], q = nodes[nodes.length - 1], l = Math.hypot(...sub(q, p)), n = nodes.length;
  if (!closed && l > 0 && nodes.every(x => Math.hypot(...cross(sub(x, p), sub(q, p))) / l < 1e-4 + l * 1e-6)) return { kind: 'line', p, q };
  if (n > (closed ? 8 : 5)) {
    // the circle through three points far from each other
    const a = nodes[0], b = nodes[Math.floor(n / 3)], c = nodes[Math.floor(n * 2 / 3)], u = sub(b, a), v = sub(c, a), w = cross(u, v), ww = dot(w, w);
    if (ww > 1e-18) {
      const k = [0, 1, 2].map(i => (dot(u, u) * cross(v, w)[i] + dot(v, v) * cross(w, u)[i]) / (2 * ww)), centre = a.map((x, i) => x + k[i]), r = Math.hypot(...k), axis = norm(w), tol = 1e-3 * r + 1e-4;
      if (r < 1e6 && nodes.every(x => { const d = sub(x, centre); return Math.abs(Math.hypot(...d) - r) < tol && Math.abs(dot(d, axis)) < tol; })) {
        const x = norm(sub(a, centre)).map(s => s * r);
        return { kind: 'circle', c: centre, a: axis, r, closed, x, y: cross(axis, x) };
      }
    }
  }
  return { kind: 'free', closed };
}

/** The border of a flat face of a mesh at 1:1, as curves: lines and circles recognised. border: { face: its number, at }. */
function meshBorder(mesh, { face }) {
  const scene = new Scene();
  addMesh(scene, mesh, 0);
  const i = scene.faces.findIndex(f => f.num === face && f.kind === 'plane');
  if (i < 0) return null;
  const n = scene.faces[i].normal, r = Math.abs(n[2]) > 0.9 ? norm(cross([0, 1, 0], n)) : norm(cross([0, 0, 1], n));
  return edgesAlone(scene, scene.edges.filter(e => e.s.includes(i)), { r, u: cross(n, r) });
}
