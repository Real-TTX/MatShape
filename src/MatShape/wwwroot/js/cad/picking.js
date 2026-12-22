/* MatShape – finding things in the 3D view, without DOM and without WebGL (tested in Node): what a ray meets, which edges and corners lie near it, what a box holds, where a
   plane cuts a mesh. A part may have half a million triangles and the question comes with every move of the pointer, so the triangles and the edges stand in a tree of boxes
   (Bvh). Everything is made when it is first asked for and kept with the mesh, which never changes: the kernel gives a new mesh object when the shape of a part is new. */

/** Items per leaf of the tree. */
const LEAF = 4;

/**
 * A tree of boxes. The items are sorted along a Z-order curve and stand LEAF by LEAF in the leaves of a complete binary tree, so there is no structure to store: the children of
 * node i are 2i and 2i + 1, the leaves start at `first`. It is made in one pass (half a million triangles in about a tenth of a second) and is good enough for a pointer.
 */
export class Bvh {
  /** boxes: six numbers per item, the lowest and the highest corner. */
  constructor(boxes) {
    const n = this.count = boxes.length / 6;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < boxes.length; i += 6) for (let a = 0; a < 3; a++) {
      const c = boxes[i + a] + boxes[i + a + 3];
      if (c < lo[a]) lo[a] = c;
      if (c > hi[a]) hi[a] = c;
    }
    const k = [0, 1, 2].map(a => (hi[a] > lo[a] ? 1023 / (hi[a] - lo[a]) : 0));
    const codes = new Uint32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 6) {
      codes[i] = spread((boxes[j] + boxes[j + 3] - lo[0]) * k[0]) | spread((boxes[j + 1] + boxes[j + 4] - lo[1]) * k[1]) << 1 | spread((boxes[j + 2] + boxes[j + 5] - lo[2]) * k[2]) << 2;
    }
    this.order = sorted(codes);
    let first = 1;
    while (first * LEAF < n) first *= 2;
    this.first = first;
    const nodes = this.nodes = new Float32Array(first * 12);
    for (let i = 0; i < nodes.length; i += 6) { nodes[i] = nodes[i + 1] = nodes[i + 2] = Infinity; nodes[i + 3] = nodes[i + 4] = nodes[i + 5] = -Infinity; }
    for (let i = 0; i < n; i++) grow(nodes, (first + (i / LEAF | 0)) * 6, boxes, this.order[i] * 6);
    for (let i = first - 1; i > 0; i--) { grow(nodes, i * 6, nodes, i * 12); grow(nodes, i * 6, nodes, i * 12 + 6); }
  }

  /** The box of everything: [x0, y0, z0, x1, y1, z1]. */
  get box() { return this.nodes.subarray(6, 12); }

  /** Goes down where enter(nodes, offset of a box) says so and gives the items found there to visit(item); visit may end the walk by returning true. */
  walk(enter, visit) {
    const { nodes, order, first, count } = this, stack = [1];
    while (stack.length) {
      const i = stack.pop();
      if (nodes[i * 6] > nodes[i * 6 + 3] || !enter(nodes, i * 6)) continue;
      if (i < first) { stack.push(i * 2 + 1, i * 2); continue; }
      for (let j = (i - first) * LEAF, end = Math.min(count, j + LEAF); j < end; j++) if (visit(order[j])) return true;
    }
    return false;
  }
}

const spread = v => {
  v = v < 0 ? 0 : v > 1023 ? 1023 : v | 0;
  v = (v | v << 16) & 0x030000ff;
  v = (v | v << 8) & 0x0300f00f;
  v = (v | v << 4) & 0x030c30c3;
  return (v | v << 2) & 0x09249249;
};

/** The positions of the codes (30 bits) in rising order. */
function sorted(codes) {
  const n = codes.length;
  let from = new Uint32Array(n), to = new Uint32Array(n);
  for (let i = 0; i < n; i++) from[i] = i;
  for (let shift = 0; shift < 30; shift += 10) {
    const at = new Uint32Array(1025);
    for (let i = 0; i < n; i++) at[(codes[i] >>> shift & 1023) + 1]++;
    for (let i = 0; i < 1024; i++) at[i + 1] += at[i];
    for (let i = 0; i < n; i++) to[at[codes[from[i]] >>> shift & 1023]++] = from[i];
    [from, to] = [to, from];
  }
  return from;
}

function grow(nodes, at, boxes, from) {
  for (let a = 0; a < 3; a++) {
    if (boxes[from + a] < nodes[at + a]) nodes[at + a] = boxes[from + a];
    if (boxes[from + a + 3] > nodes[at + a + 3]) nodes[at + a + 3] = boxes[from + a + 3];
  }
}

const indices = new WeakMap();

/** What can be asked about a mesh ({ positions, faceIds, edges }, see model.js), made once per mesh. */
export function meshIndex(mesh) {
  let index = indices.get(mesh);
  if (!index) indices.set(mesh, index = new MeshIndex(mesh));
  return index;
}

class MeshIndex {
  constructor(mesh) {
    this.mesh = mesh;
    this.made = {};
  }

  once(name, make) { return this.made[name] ??= make(); }

  /** The tree over the triangles. */
  get triangles() {
    return this.once('triangles', () => {
      const p = this.mesh.positions, n = p.length / 9, boxes = new Float32Array(n * 6);
      for (let t = 0; t < n; t++) for (let a = 0; a < 3; a++) {
        const x = p[t * 9 + a], y = p[t * 9 + a + 3], z = p[t * 9 + a + 6];
        boxes[t * 6 + a] = x < y ? (x < z ? x : z) : y < z ? y : z;
        boxes[t * 6 + a + 3] = x > y ? (x > z ? x : z) : y > z ? y : z;
      }
      return new Bvh(boxes);
    });
  }

  /** The tree over the segments of the edges. */
  get segments() {
    return this.once('segments', () => {
      const p = this.mesh.edges?.pos || new Float32Array(0), n = p.length / 6, boxes = new Float32Array(n * 6);
      for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { boxes[i * 6 + a] = Math.min(p[i * 6 + a], p[i * 6 + a + 3]); boxes[i * 6 + a + 3] = Math.max(p[i * 6 + a], p[i * 6 + a + 3]); }
      return new Bvh(boxes);
    });
  }

  /** The triangles of every face: Map face number -> Uint32Array. */
  get faces() {
    return this.once('faces', () => {
      const ids = this.mesh.faceIds, n = ids.length, count = new Map();
      for (let t = 0; t < n;) { const id = ids[t]; let e = t; while (e < n && ids[e] === id) e++; count.set(id, (count.get(id) || 0) + e - t); t = e; }
      const out = new Map(), at = new Map();
      for (const [id, k] of count) { out.set(id, new Uint32Array(k)); at.set(id, 0); }
      for (let t = 0; t < n;) { const id = ids[t], list = out.get(id); let i = at.get(id); while (t < n && ids[t] === id) list[i++] = t++; at.set(id, i); }
      return out;
    });
  }

  /** The segments of the edges put together: of (segment -> number of its edge), list (number of an edge -> its segments), chain (segment -> number of its chain), chains. An edge is one
      edge of an exact body; a chain is what hangs together between the same two faces – what a reference by two faces means. Meshes know no edges: there the chains are the edges. */
  get edges() {
    return this.once('edges', () => {
      const e = this.mesh.edges, n = e?.count || 0, parent = Uint32Array.from({ length: n }, (_, i) => i);
      const root = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
      const met = new Map();
      for (let i = 0; i < n; i++) {
        const a = e.faces[i * 2], b = e.faces[i * 2 + 1], pair = a < b ? a + '/' + b : b + '/' + a;
        for (let k = 0; k < 2; k++) {
          const key = pair + '/' + e.verts[i * 2 + k], j = met.get(key);
          if (j === undefined) met.set(key, i); else parent[root(i)] = root(j);
        }
      }
      const chain = new Uint32Array(n), chains = new Map(), list = new Map(), of = e?.edge || chain;
      for (let i = 0; i < n; i++) { chain[i] = root(i); push(chains, chain[i], i); }
      if (of === chain) return { of, list: chains, chain, chains };
      for (let i = 0; i < n; i++) push(list, of[i], i);
      return { of, list, chain, chains };
    });
  }

  /** The corners: points where different edges meet or an edge ends. [{ point, faces (numbers) }], and of which corner a point of the edges is (byVertex). */
  get corners() {
    return this.once('corners', () => {
      const e = this.mesh.edges, list = [], byVertex = new Map(), { of } = this.edges, seen = new Map();
      for (let i = 0; i < (e?.count || 0); i++) for (let k = 0; k < 2; k++) {
        const v = e.verts[i * 2 + k], s = seen.get(v);
        if (!s) seen.set(v, { edge: of[i], times: 1, corner: false, at: i * 6 + k * 3, segments: [i] });
        else { s.times++; s.corner ||= s.edge !== of[i]; s.segments.push(i); }
      }
      for (const [v, s] of seen) {
        if (!s.corner && s.times === 2) continue;
        byVertex.set(v, list.length);
        list.push({ point: [e.pos[s.at], e.pos[s.at + 1], e.pos[s.at + 2]], faces: [...new Set(s.segments.flatMap(i => [e.faces[i * 2], e.faces[i * 2 + 1]]))].sort((a, b) => a - b) });
      }
      return { list, byVertex };
    });
  }

  /** Makes what a move of the pointer needs, so that the first move does not wait for it. */
  warm() { return this.triangles && this.segments && this.edges && true; }

  triangle(t) { const p = this.mesh.positions, i = t * 9; return [[p[i], p[i + 1], p[i + 2]], [p[i + 3], p[i + 4], p[i + 5]], [p[i + 6], p[i + 7], p[i + 8]]]; }

  /** The normal of a triangle itself (the ones for shading are those of the surface). */
  normal(t) {
    const [a, b, c] = this.triangle(t), n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n);
    return l ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 1];
  }

  /** The normal of a flat face, null for a round one. */
  flat(face) {
    const list = this.faces.get(face);
    if (!list) return null;
    let normal = null;
    for (const t of list) {
      const [a, b, c] = this.triangle(t), n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n);
      if (l < 1e-6) continue;
      if (!normal) normal = [n[0] / l, n[1] / l, n[2] / l];
      else if (dot(normal, n) < 0.9999 * l) return null;
    }
    return normal;
  }

  /**
   * The nearest triangle a ray o + t·d meets: { t, triangle } or null. accept(t) may refuse a place (it was cut away). With every the function is called for each hit and nothing is
   * returned. The ray counts from t = from on to t = to; d need not have the length 1.
   */
  ray(o, d, { accept, from = -Infinity, to = Infinity, every } = {}) {
    const { nodes, order, first, count } = this.triangles, p = this.mesh.positions, ix = 1 / d[0], iy = 1 / d[1], iz = 1 / d[2];
    if (!count) return null;
    let best = to, hit = -1;
    const enter = i => {
      let a = (nodes[i] - o[0]) * ix, b = (nodes[i + 3] - o[0]) * ix, lo = from, hi = best;
      if (d[0] === 0) { if (o[0] < nodes[i] || o[0] > nodes[i + 3]) return Infinity; } else { if (a > b) [a, b] = [b, a]; if (a > lo) lo = a; if (b < hi) hi = b; }
      a = (nodes[i + 1] - o[1]) * iy; b = (nodes[i + 4] - o[1]) * iy;
      if (d[1] === 0) { if (o[1] < nodes[i + 1] || o[1] > nodes[i + 4]) return Infinity; } else { if (a > b) [a, b] = [b, a]; if (a > lo) lo = a; if (b < hi) hi = b; }
      a = (nodes[i + 2] - o[2]) * iz; b = (nodes[i + 5] - o[2]) * iz;
      if (d[2] === 0) { if (o[2] < nodes[i + 2] || o[2] > nodes[i + 5]) return Infinity; } else { if (a > b) [a, b] = [b, a]; if (a > lo) lo = a; if (b < hi) hi = b; }
      // a little wider than the box: the numbers of the boxes are rounded
      return lo <= hi + 1e-7 * (Math.abs(lo) + Math.abs(hi)) ? lo : Infinity;
    };
    const stack = [1, enter(6)];
    while (stack.length) {
      const near = stack.pop(), i = stack.pop();
      if (near === Infinity || near > best) continue;
      if (i < first) {
        const a = enter(i * 12), b = enter(i * 12 + 6);
        if (a <= b) stack.push(i * 2 + 1, b, i * 2, a); else stack.push(i * 2, a, i * 2 + 1, b);
        continue;
      }
      for (let j = (i - first) * LEAF, end = Math.min(count, j + LEAF); j < end; j++) {
        const t = rayTriangle(o, d, p, order[j] * 9);
        if (t < from || t === Infinity || (!every && t >= best) || (accept && !accept(t))) continue;
        if (every) every(t, order[j]); else { best = t; hit = order[j]; }
      }
    }
    return hit < 0 ? null : { t: best, triangle: hit };
  }

  /** The segments of edges near a ray (d of length 1): visit(segment, distance, t of the ray, share s of the segment). reach(t) = how near counts as near at the distance t. */
  near(o, d, reach, visit) {
    const p = this.mesh.edges?.pos;
    if (!p) return;
    this.segments.walk((nodes, i) => {
      // the ball about the box against the ray
      const cx = (nodes[i] + nodes[i + 3]) / 2 - o[0], cy = (nodes[i + 1] + nodes[i + 4]) / 2 - o[1], cz = (nodes[i + 2] + nodes[i + 5]) / 2 - o[2];
      const r = Math.hypot(nodes[i + 3] - nodes[i], nodes[i + 4] - nodes[i + 1], nodes[i + 5] - nodes[i + 2]) / 2, t = cx * d[0] + cy * d[1] + cz * d[2];
      return Math.sqrt(Math.max(0, cx * cx + cy * cy + cz * cz - t * t)) <= r + reach(t + r);
    }, i => {
      const c = raySegment(o, d, [p[i * 6], p[i * 6 + 1], p[i * 6 + 2]], [p[i * 6 + 3], p[i * 6 + 4], p[i * 6 + 5]]);
      if (c.distance <= reach(c.t)) visit(i, c.distance, c.t, c.s);
    });
  }

  /**
   * Does a volume hold the mesh? volume and keep are lists of planes [nx, ny, nz, d] with the inside at n·p + d >= 0; only what lies inside keep is there at all (the section view).
   * crossing: a piece of it is enough; else everything that is there has to be inside.
   */
  held(volume, keep = [], crossing = false) {
    const all = [...keep, ...volume];
    let some = false;
    const ended = this.triangles.walk((nodes, i) => {
      if (all.length && outside(nodes, i, keep)) return false;
      if (crossing) return !outside(nodes, i, volume);
      return true;
    }, t => {
      const piece = clip(this.triangle(t), keep);
      if (!piece.length) return false;
      if (crossing) return clip(piece, volume).length > 0;
      some = true;
      return piece.some(p => !inside(p, volume));
    });
    return crossing ? ended : some && !ended;
  }

  /** The faces (numbers) a volume holds (see held). With seen(point) only the ones seen somewhere; facing(triangle): does it look to where one stands? */
  facesHeld(volume, keep = [], crossing = false, { facing, seen } = {}) {
    const near = new Map(), ids = this.mesh.faceIds, all = [...keep, ...volume];
    this.triangles.walk((nodes, i) => !outside(nodes, i, all), t => { if (!facing || facing(t)) push(near, ids[t], t); });
    return [...near.keys()].filter(face => (crossing || !this.faces.get(face).some(t => clip(this.triangle(t), keep).some(p => !inside(p, volume)))) && somewhere(near.get(face), t => clip(this.triangle(t), all), seen));
  }

  /** The edges (numbers) a volume holds (see held). With seen(point) only the ones seen somewhere. */
  edgesHeld(volume, keep = [], crossing = false, { seen } = {}) {
    const near = new Map(), p = this.mesh.edges?.pos, { of, list } = this.edges, all = [...keep, ...volume];
    if (!p) return [];
    const ends = i => [[p[i * 6], p[i * 6 + 1], p[i * 6 + 2]], [p[i * 6 + 3], p[i * 6 + 4], p[i * 6 + 5]]];
    this.segments.walk((nodes, i) => !outside(nodes, i, all), i => push(near, of[i], i));
    return [...near.keys()].filter(edge => (crossing || !list.get(edge).some(i => clipLine(ends(i), keep)?.some(q => !inside(q, volume)))) && somewhere(near.get(edge), i => clipLine(ends(i), all) || [], seen));
  }

  /**
   * The cut by a plane (frame { o, x, y, n }): closed outlines in the coordinates of the frame. A point on the plane counts as beyond it (on the side of the normal), so the outlines
   * close also when the plane goes through corners or lies in a face.
   */
  cut(frame) {
    const { o, x, y, n } = frame, p = this.mesh.positions, base = dot(o, n), segments = [];
    let size = 0;
    this.triangles.walk((nodes, i) => {
      let lo = -base, hi = -base;
      for (let a = 0; a < 3; a++) { const u = n[a] * nodes[i + a], v = n[a] * nodes[i + a + 3]; lo += Math.min(u, v); hi += Math.max(u, v); }
      const slack = 1e-6 * (Math.abs(lo) + Math.abs(hi));
      return lo <= slack && hi >= -slack;
    }, t => {
      const d = [0, 3, 6].map(k => p[t * 9 + k] * n[0] + p[t * 9 + k + 1] * n[1] + p[t * 9 + k + 2] * n[2] - base), pts = [];
      for (let k = 0; k < 3; k++) {
        let a = k, b = (k + 1) % 3;
        if (d[a] >= 0 === d[b] >= 0) continue;
        if (d[a] >= 0) [a, b] = [b, a];                                 // the same edge of two triangles gives the same point
        const s = d[a] / (d[a] - d[b]), q = [0, 1, 2].map(c => p[t * 9 + a * 3 + c] + (p[t * 9 + b * 3 + c] - p[t * 9 + a * 3 + c]) * s - o[c]);
        pts.push([dot(q, x), dot(q, y)]);
      }
      if (pts.length === 2) { segments.push(pts); size = Math.max(size, Math.abs(pts[0][0]), Math.abs(pts[0][1])); }
    });
    return loops(segments, Math.max(1e-5, size * 2e-6));
  }
}

function push(map, key, value) { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); }

/** Segments put together to closed outlines; ends nearer than the tolerance are one point. What does not close (a mesh with holes) is closed straight. */
function loops(segments, tolerance) {
  // a cell is at least 4e-6 of the size: its numbers stay below 2^20 and two of them fit into one key
  const cell = tolerance * 2, cells = new Map(), points = [], key = (a, b) => a * 0x200000 + b;
  const node = p => {
    const i = Math.round(p[0] / cell), j = Math.round(p[1] / cell);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const k of cells.get(key(a, b)) || []) if (Math.hypot(points[k][0] - p[0], points[k][1] - p[1]) <= tolerance) return k;
    points.push(p);
    push(cells, key(i, j), points.length - 1);
    return points.length - 1;
  };
  const at = new Map(), ends = [];
  for (const [p, q] of segments) {
    const a = node(p), b = node(q);
    if (a === b) continue;
    push(at, a, ends.length); push(at, b, ends.length);
    ends.push([a, b]);
  }
  const used = new Uint8Array(ends.length), out = [];
  const next = v => at.get(v).find(i => !used[i]);
  // from the open ends first, then around what is closed
  for (const start of [...[...at].filter(([, list]) => list.length % 2).map(([v]) => v), ...ends.map(e => e[0])]) {
    let v = start, i = next(v);
    if (i === undefined) continue;
    const loop = [];
    while (i !== undefined) {
      used[i] = 1;
      loop.push(points[v]);
      v = ends[i][0] === v ? ends[i][1] : ends[i][0];
      if (v === start) break;
      i = next(v);
    }
    if (v !== start) loop.push(points[v]);
    if (loop.length > 2) out.push(loop);
  }
  return out.map(l => straightened(l, tolerance)).filter(l => l.length > 2 && Math.abs(area(l)) > tolerance * tolerance);
}

/** An outline without the points that lie on the line between their neighbours (a flat face is cut once per triangle). */
function straightened(loop, tolerance) {
  const out = [];
  for (const [i, p] of loop.entries()) {
    const a = out.length ? out[out.length - 1] : loop[loop.length - 1], b = loop[(i + 1) % loop.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > 0 && Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / l < tolerance * 0.5 && (p[0] - a[0]) * (p[0] - b[0]) + (p[1] - a[1]) * (p[1] - b[1]) <= 0) continue;
    out.push(p);
  }
  return out;
}

export function area(loop) {
  let s = 0;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) s += loop[j][0] * loop[i][1] - loop[i][0] * loop[j][1];
  return s / 2;
}

function pointInLoop(p, loop) {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [x0, y0] = loop[j], [x1, y1] = loop[i];
    if (y0 > p[1] !== y1 > p[1] && p[0] < (x1 - x0) * (p[1] - y0) / (y1 - y0) + x0) odd = !odd;
  }
  return odd;
}

/** Outlines sorted into regions: [{ outer, holes }]. An outline inside an odd number of others is a hole of the smallest one around it. */
export function regions(list) {
  const all = list.map(loop => ({ loop, size: Math.abs(area(loop)) })).sort((a, b) => b.size - a.size), out = [];
  all.forEach((x, i) => {
    const around = all.slice(0, i).filter(y => pointInLoop(x.loop[0], y.loop));
    if (around.length % 2) around[around.length - 1].region?.holes.push(x.loop);
    else out.push(x.region = { outer: x.loop, holes: [] });
  });
  return out;
}

// ---- rays, planes, order ------------------------------------------------------------------------------------------------------------------------------------------------

/** Where a ray meets a triangle (nine numbers at i), seen from both sides: t, or Infinity. */
function rayTriangle(o, d, p, i) {
  const ax = p[i], ay = p[i + 1], az = p[i + 2];
  const ux = p[i + 3] - ax, uy = p[i + 4] - ay, uz = p[i + 5] - az, vx = p[i + 6] - ax, vy = p[i + 7] - ay, vz = p[i + 8] - az;
  const qx = d[1] * vz - d[2] * vy, qy = d[2] * vx - d[0] * vz, qz = d[0] * vy - d[1] * vx, det = ux * qx + uy * qy + uz * qz;
  if (det === 0) return Infinity;
  const inv = 1 / det, sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = (sx * qx + sy * qy + sz * qz) * inv;
  if (!(u >= -1e-9 && u <= 1 + 1e-9)) return Infinity;
  const rx = sy * uz - sz * uy, ry = sz * ux - sx * uz, rz = sx * uy - sy * ux, v = (d[0] * rx + d[1] * ry + d[2] * rz) * inv;
  if (!(v >= -1e-9 && u + v <= 1 + 1e-9)) return Infinity;
  return (vx * rx + vy * ry + vz * rz) * inv;
}

/** The nearest approach of a ray (d of length 1) and a segment: { distance, t (of the ray), s (share of the segment) }. */
export function raySegment(o, d, a, b) {
  const u = sub(b, a), w = sub(a, o), uu = dot(u, u), ud = dot(u, d), wd = dot(w, d), wu = dot(w, u), det = uu - ud * ud;
  let s = det > 1e-12 * uu ? (ud * wd - wu) / det : 0;
  s = Math.max(0, Math.min(1, s));
  const q = [a[0] + u[0] * s, a[1] + u[1] * s, a[2] + u[2] * s], t = dot(sub(q, o), d);
  return { distance: Math.hypot(q[0] - o[0] - d[0] * t, q[1] - o[1] - d[1] * t, q[2] - o[2] - d[2] * t), t, s };
}

const height = (p, f) => p[0] * f[0] + p[1] * f[1] + p[2] * f[2] + f[3];

export const inside = (p, planes, slack = 0) => planes.every(f => height(p, f) >= -slack);

/** Is a box (six numbers at i) wholly outside of one of the planes? */
function outside(nodes, i, planes) {
  for (const f of planes) if (f[0] * nodes[f[0] > 0 ? i + 3 : i] + f[1] * nodes[f[1] > 0 ? i + 4 : i + 1] + f[2] * nodes[f[2] > 0 ? i + 5 : i + 2] + f[3] < 0) return true;
  return false;
}

/** The piece of a polygon inside planes. */
export function clip(polygon, planes) {
  let poly = polygon;
  for (const f of planes) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], da = height(a, f), db = height(b, f);
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) { const s = da / (da - db); out.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]); }
    }
    if (!out.length) return out;
    poly = out;
  }
  return poly;
}

function clipLine([a, b], planes) {
  let s = 0, e = 1;
  for (const f of planes) {
    const da = height(a, f), db = height(b, f);
    if (da < 0 && db < 0) return null;
    if (da >= 0 !== db >= 0) { const k = da / (da - db); if (da < 0) s = Math.max(s, k); else e = Math.min(e, k); }
  }
  const at = k => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  return s <= e ? [at(s), at(e)] : null;
}

/** What comes first of things at one place: a corner is small and hard to meet, a face is everywhere, planes are behind everything else. */
const RANK = { vertex: 0, point: 1, edge: 2, curve: 3, face: 4, cap: 4, plane: 5 };
/** The pixels a corner or a point may be farther away than a line and still be meant: they lie on lines, so a line is always as near. */
const LEAD = { vertex: 5, point: 4 };

/**
 * Puts hits in order: what is seen under the pointer (small things by their distance, areas by their rank, the nearer one first), then everything that is hidden from the front to the back.
 * hits: { kind, depth, px, visible }; coarse: how much less exact the pointer is than a mouse (a finger: 2).
 */
export function inOrder(hits, coarse = 1) {
  const area = h => RANK[h.kind] >= RANK.face, off = h => Math.round((h.px / coarse - (LEAD[h.kind] || 0)) * 20);
  return hits.sort((a, b) => {
    if (a.visible !== b.visible) return a.visible ? -1 : 1;
    if (!a.visible) return a.depth - b.depth || RANK[a.kind] - RANK[b.kind];
    if (area(a) !== area(b)) return area(a) ? 1 : -1;
    return (area(a) ? 0 : off(a) - off(b)) || RANK[a.kind] - RANK[b.kind] || a.depth - b.depth;
  });
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** So many places of a face or an edge are asked whether they are seen. */
const TRIES = 24;

/** Is one of the pieces there, and with seen(point): seen at one of TRIES places? Their middles come first, taken from all over the list, then places nearer to their corners: what lies before the middle does not hide the rest. */
function somewhere(items, pieceOf, seen) {
  const n = items.length;
  let step = Math.max(1, Math.round(n * 0.618)), left = TRIES;
  const common = (a, b) => (b ? common(b, a % b) : a);
  while (common(step, n) > 1) step++;
  for (const share of [0, 0.5, 0.9]) for (let k = 0, i = 0; k < n; k++, i = (i + step) % n) {
    const piece = pieceOf(items[i]);
    if (!piece.length) continue;
    if (!seen) return true;
    const m = mean(piece);
    for (const p of share ? piece.map(q => q.map((v, a) => m[a] + (v - m[a]) * share)) : [m]) { if (seen(p)) return true; if (!--left) return false; }
  }
  return false;
}

const mean = list => [0, 1, 2].map(c => list.reduce((s, p) => s + p[c], 0) / list.length);
