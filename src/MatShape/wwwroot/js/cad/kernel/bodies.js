/* MatShape – exact bodies: a thin layer over OpenCascade (occt-wasm) in which every face carries its names. A body is { shape (a solid), names: [[name, …] per face, in the
   order of the kernel] } and never changes; an operation gives new bodies. The names follow the history the kernel reports for every operation (which face came from which),
   by position, never by guessing. A face can have several names: two flush faces that were united keep both, so whatever was picked on either of them is still found.
   Runs in the worker of the kernel and in Node (tests). Lengths in mm, points as [x, y, z]. */

import { v3 } from '../geom.js';
import { nearest } from '../curves.js';

const HASH = 2 ** 31 - 1;
const FACE = 4;
export const V = p => ({ x: p[0], y: p[1], z: p[2] });
export const A = p => [p.x, p.y, p.z];

/** The reports of the kernel by position: [input, sub-shape, count, (kind, position) …] …, flattened. */
function records(list) {
  const out = [];
  for (let i = 0; i < list.length;) {
    const input = list[i], from = list[i + 1], count = list[i + 2];
    for (let k = 0; k < count; k++) out.push({ input, from, kind: list[i + 3 + k * 2], at: list[i + 4 + k * 2] });
    i += 3 + count * 2;
  }
  return out;
}

/** The share of a mesh whose triangles do not lie along the surface: they are far off the normals at two of their corners (at one it may be the tip of a cone, which has none). */
function astray({ positions: p, normals: n, indices }) {
  let all = 0, off = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3], ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, area = Math.hypot(x, y, z);
    all += area;
    if ([a, b, c].filter(i => x * n[i] + y * n[i + 1] + z * n[i + 2] < 0.6 * area).length > 1) off += area;
  }
  return all ? off / all : 0;
}

export class Bodies {
  constructor(occ) {
    this.k = occ;
    this.alive = new Set();       // the handles of the arena that were not freed yet
    this.mark = occ.checkpoint();
  }

  // ---- memory: every handle made since the last look belongs to a living body or is freed -----------------------------------------------------------------

  /** Notes the new handles; frees the ones no body of the list (nor its sub-shapes) owns. all: look at the old ones too. */
  sweep(bodies, all = false) {
    const now = this.k.checkpoint(), keep = new Set();
    for (const b of bodies) for (const h of b.owned) keep.add(h);
    const candidates = all ? [...this.alive] : [];
    for (let h = this.mark; h < now; h++) candidates.push(h);
    for (const h of candidates) {
      if (keep.has(h)) { this.alive.add(h); continue; }
      this.alive.delete(h);
      try { this.k.release(h); } catch { /* not a shape */ }
    }
    this.mark = now;
  }

  body(shape, names) { return { shape, names, owned: [shape], topo: null, meshes: new Map() }; }

  hashes(shape, type = 'face') { return this.k.subShapeHashes(shape, type, HASH); }

  // ---- names -----------------------------------------------------------------------------------------------------------------------------------------------

  /** The names of the faces of a result: untouched faces keep theirs, changed ones hand them on. */
  carry(result, inputs, history) {
    const k = this.k, names = Array.from({ length: k.subShapeCount(result, 'face') }, () => []);
    const add = (at, list) => { for (const n of list) if (names[at] && !names[at].includes(n)) names[at].push(n); };
    inputs.forEach(b => k.subShapesIndexed(result, b.shape, 'face').forEach((at, i) => { if (at >= 0) add(at, b.names[i]); }));
    if (history) for (const r of records(history.modifiedIndexed)) if (r.kind === FACE && inputs[r.input]) add(r.at, inputs[r.input].names[r.from]);
    return names;
  }

  /** The solids of a result with their share of the names. fallback(number) names a face nothing is known of. */
  solids(result, names, fallback) {
    const k = this.k;
    this.unknown(result, names, fallback?.length > 0).forEach((i, n) => names[i].push(fallback ? fallback(n) : `?${n}`));
    if (k.isSolid(result)) return [this.body(result, names)];
    return k.getSubShapes(result, 'solid').map(s => this.body(s, k.subShapesIndexed(result, s, 'face').map(i => names[i] || ['?'])));
  }

  /** The faces without a name. numbered: in an order that is the same every time (the kernel gives them in another one from run to run): by the faces around them, then by their place. */
  unknown(result, names, numbered) {
    const k = this.k, list = names.flatMap((n, i) => (n.length ? [] : [i]));
    if (!numbered || list.length < 2) return list;
    const an = k.ancestorsIndexed(result, 'edge', 'face'), faces = k.getSubShapes(result, 'face'), about = new Map(list.map(i => [i, { near: new Set(), at: A(k.getSurfaceCenterOfMass(faces[i])) }]));
    for (let e = 0; e + 1 < an.offsets.length; e++) {
      const sides = Array.from(an.values.slice(an.offsets[e], an.offsets[e + 1]));
      for (const i of sides) for (const j of sides) if (names[j].length) about.get(i)?.near.add(names[j][0]);
    }
    for (const x of about.values()) x.key = [...x.near].sort().join('|');
    const apart = (p, q) => { const c = [0, 1, 2].find(i => Math.abs(p[i] - q[i]) > 1e-5); return c === undefined ? 0 : p[c] - q[c]; };
    return list.sort((i, j) => { const a = about.get(i), b = about.get(j); return a.key < b.key ? -1 : a.key > b.key ? 1 : apart(a.at, b.at); });
  }

  // ---- booleans --------------------------------------------------------------------------------------------------------------------------------------------

  /** op: 0 unite, 1 cut the tools away, 2 keep what is common. Returns the solids that are left. */
  boolean(op, args, tools, fallback) {
    const k = this.k, inputs = [...args, ...tools];
    const run = fuzzy => k.booleanOp(op, args.map(b => b.shape), tools.map(b => b.shape), { inputFaceHashes: inputs.flatMap(b => this.hashes(b.shape)), hashUpperBound: HASH, ...(fuzzy ? { fuzzyValue: fuzzy } : {}) });
    let r = run(0);
    // faces that nearly lie on each other can spoil a result: once more with a little tolerance
    if (k.subShapeCount(r.result, 'solid') && !k.isValid(r.result)) { try { const again = run(1e-5); if (k.isValid(again.result)) r = again; } catch { /* the first one stays */ } }
    const out = this.solids(r.result, this.carry(r.result, inputs, r), fallback);
    return op === 0 ? out.map(b => this.unify(b, args)) : out;
  }

  /** Joins faces that continue each other (flush faces after a union), like every CAD with exact faces; the joined face has the names of both, those of `first` in front. */
  unify(body, first = []) {
    const k = this.k;
    try {
      const u = k.unifySameDomainWithHistory(body.shape, this.hashes(body.shape), HASH);
      if (k.subShapeCount(u.result, 'face') === body.names.length) return body;
      const names = this.carry(u.result, [body], u);
      if (names.some(n => !n.length)) return body;
      const before = new Set(first.flatMap(b => b.names.flat()));
      names.forEach(n => n.sort((x, y) => (before.has(y) ? 1 : 0) - (before.has(x) ? 1 : 0)));
      const [solid] = this.solids(u.result, names);
      return solid && Math.abs(k.getVolume(solid.shape) - k.getVolume(body.shape)) < 1e-6 * Math.max(1, k.getVolume(body.shape)) ? solid : body;
    } catch { return body; }
  }

  // ---- moving ----------------------------------------------------------------------------------------------------------------------------------------------

  /** A copy moved by a column-major 4x4 matrix (rotation and shift). The faces keep their order. */
  transform(body, m) {
    const out = this.body(this.k.transform(body.shape, [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]]), body.names);
    // a copy that only stands somewhere else has the triangles of the first one of its kind that gets some (mesh)
    if (isRigid(m)) { body.kin ||= { seen: new Map([...body.meshes].map(([key, mesh]) => [key, { mesh, place: STILL }])), place: STILL }; out.kin = { seen: body.kin.seen, place: times(m, body.kin.place) }; }
    return out;
  }

  mirror(body, o, n) {
    const r = this.k.mirrorWithHistory(body.shape, V(o), V(n), this.hashes(body.shape), HASH);
    const names = this.carry(r.result, [body], r);
    return this.solids(r.result, names)[0];
  }

  scale(body, centre, factor) { return this.body(this.k.scale(body.shape, V(centre), factor), body.names); }

  // ---- outlines: curves of a sketch in the world --------------------------------------------------------------------------------------------------------------

  edge(c, W) {
    const k = this.k, n = V(W.n);
    switch (c.t) {
      case 'line': return k.makeLineEdge(V(W.at(c.a)), V(W.at(c.b)));
      case 'circle': return k.makeCircleEdge(V(W.at(c.c)), n, c.r);
      case 'arc': return k.makeArcEdge(V(W.at(c.a)), V(W.at(c.m)), V(W.at(c.b)));
      case 'ellipse': case 'earc': {
        // the kernel wants the longer half axis first
        const swap = c.ry > c.rx, rot = c.rot + (swap ? Math.PI / 2 : 0), shift = swap ? -Math.PI / 2 : 0, x = V(W.dir([Math.cos(rot), Math.sin(rot)]));
        const [major, minor] = swap ? [c.ry, c.rx] : [c.rx, c.ry];
        const t0 = c.t === 'ellipse' ? 0 : c.t0 + shift, t1 = c.t === 'ellipse' ? Math.PI * 2 : t0 + c.sweep;
        return t1 > t0 ? k.makeEllipseArc(V(W.at(c.c)), n, major, minor, t0, t1, x) : k.makeEllipseArc(V(W.at(c.c)), n, major, minor, t1, t0, x);
      }
      case 'spline': {
        // Bézier spans as one curve: the points where spans meet are left out (the curve is smooth there), every inner knot counts twice
        const poles = [c.spans[0].p[0], ...c.spans.flatMap(s => [s.p[1], s.p[2]]), c.spans[c.spans.length - 1].p[3]].flatMap(p => W.at(p));
        const knots = [0];
        for (const s of c.spans) knots.push(knots[knots.length - 1] + s.w);
        return k.makeBSplineEdge(poles, new Array(poles.length / 3).fill(1), knots, knots.map((_, i) => (i === 0 || i === knots.length - 1 ? 4 : 2)), 3, false);
      }
      default: throw new Error('curve ' + c.t);
    }
  }

  wire(curves, frame) {
    const W = world(frame);
    return this.k.makeWire(curves.map(c => this.edge(c, W)));
  }

  /** A flat face from a region of profiles.js: { face, names (per edge) }. */
  face(region, frame) {
    const k = this.k;
    let face = k.makeFace(this.wire(region.outer, frame));
    if (region.holes.length) face = k.addHolesInFace(face, region.holes.map(h => this.wire(h, frame)));
    return { face, names: this.edgeNames(face, [...region.outer, ...region.holes.flat()], frame) };
  }

  /** Which curve of the sketch each edge of a face or wire lies on: the name of its entity. */
  edgeNames(shape, curves, frame) {
    const k = this.k;
    return k.getSubShapes(shape, 'edge').map(e => {
      const { first, last } = k.curveParameters(e), d = v3.sub(A(k.curvePointAtParam(e, (first + last) / 2)), frame.o), p = [v3.dot(d, frame.x), v3.dot(d, frame.y)];
      let best = Infinity, name = '';
      for (const c of curves) {
        const q = nearest(c.t === 'earc' ? { ...c, t: 'ellipse' } : c, p).q, s = Math.hypot(q[0] - p[0], q[1] - p[1]) * 1e4 + (c.mid ? Math.hypot(c.mid[0] - p[0], c.mid[1] - p[1]) : 0);
        if (s < best) { best = s; name = c.name; }
      }
      return name;
    });
  }

  // ---- bodies from outlines ----------------------------------------------------------------------------------------------------------------------------------

  /** The solid of a swept face: sides named after the edges (side(name)), the caps start and end. */
  swept(ev, names, { side, start, end, other }) {
    const k = this.k, out = Array.from({ length: k.subShapeCount(ev.result, 'face') }, () => []);
    for (const r of records(ev.edgeGeneratedIndexed)) if (r.kind === FACE && names[r.from] !== undefined) out[r.at].push(...[side(names[r.from])].flat());
    ev.firstShapeIndexed.forEach(i => { out[i] = [start]; });
    ev.lastShapeIndexed.forEach(i => { out[i] = [end]; });
    const bodies = this.solids(ev.result, out.map(n => [...new Set(n)]), other);
    return bodies.map(b => (k.getVolume(b.shape) < 0 ? this.body(k.reverseShape(b.shape), b.names) : b));
  }

  extrude({ face, names }, vector, naming) {
    return this.swept(this.k.extrudeWithHistory(face, vector[0], vector[1], vector[2], this.hashes(face, 'edge'), HASH), names, naming);
  }

  /** angle in degrees, from the plane of the face. */
  revolve({ face, names }, point, axis, angle, naming) {
    return this.swept(this.k.revolveWithHistory(face, { point: V(point), direction: V(axis) }, angle * Math.PI / 180, this.hashes(face, 'edge'), HASH), names, naming);
  }

  /** A closed wire along a wire. */
  sweep3({ wire, names }, spine, options, naming) {
    return this.swept(this.k.sweepWithHistory(wire, spine, this.hashes(wire, 'edge'), HASH, options), names, naming);
  }

  loft(wires, names, ruled, naming) {
    const ev = this.k.loftWithHistory(wires, true, ruled, wires.flatMap(w => this.hashes(w, 'edge')), HASH);
    const k = this.k, out = Array.from({ length: k.subShapeCount(ev.result, 'face') }, () => []);
    for (const r of records(ev.edgeGeneratedIndexed)) if (r.kind === FACE && r.input === 0 && names[r.from] !== undefined) out[r.at].push(...[naming.side(names[r.from])].flat());
    ev.firstShapeIndexed.forEach(i => { out[i] = [naming.start]; });
    ev.lastShapeIndexed.forEach(i => { out[i] = [naming.end]; });
    return this.solids(ev.result, out, naming.other).map(b => (k.getVolume(b.shape) < 0 ? this.body(k.reverseShape(b.shape), b.names) : b));
  }

  // ---- changing a solid ------------------------------------------------------------------------------------------------------------------------------------

  /** Rounds edges: list = [{ edge (position), radius | { start, end } }]; made(edge) names the face an edge became. */
  fillet(body, list, made, other) {
    const e = this.topo(body).edges;
    return this.blended(body, this.k.filletWithHistory(body.shape, list.map(x => e[x.edge]), list.map(x => x.radius), this.hashes(body.shape), HASH), made, other);
  }

  /** Bevels edges: list = [{ edge, distance | { distance1, distance2, face (position) } }]. */
  chamfer(body, list, made, other) {
    const t = this.topo(body);
    const d = list.map(x => (typeof x.distance === 'number' ? x.distance : { distance1: x.distance.distance1, distance2: x.distance.distance2, referenceFace: t.faces[x.distance.face] }));
    return this.blended(body, this.k.chamferWithHistory(body.shape, list.map(x => t.edges[x.edge]), d, this.hashes(body.shape), HASH), made, other);
  }

  blended(body, ev, made, other) {
    const names = this.carry(ev.result, [body], ev), fresh = names.map(n => !n.length);
    for (const r of records(ev.edgeGeneratedIndexed)) {
      if (r.kind !== FACE || !fresh[r.at]) continue;
      for (const name of [made(r.from)].flat()) if (!names[r.at].includes(name)) names[r.at].push(name);
    }
    return this.solids(ev.result, names, other);
  }

  /** Hollows a solid out (thickness inwards; negative: outwards); open: the positions of the faces that are taken away. inner(names) names the new inside faces. */
  shell(body, open, thickness, inner, other) {
    const k = this.k, t = this.topo(body);
    const named = (ev, keepOld) => {
      const names = keepOld ? this.carry(ev.result, [body], ev) : Array.from({ length: k.subShapeCount(ev.result, 'face') }, () => []);
      for (const r of records(keepOld ? ev.generatedIndexed : [...ev.generatedIndexed, ...ev.modifiedIndexed])) if (r.kind === FACE && names[r.at] && !names[r.at].length) names[r.at].push(...body.names[r.from].map(inner));
      return this.solids(ev.result, names, other);
    };
    const walls = new Map();
    body.names.forEach((m, i) => { if (!open.includes(i)) for (const n of m) walls.set(inner(n), [...(walls.get(inner(n)) || []), t.faces[i]]); });
    const good = list => this.sound(list) && this.farEnough(list, thickness, n => walls.get(n));
    if (open.length) {
      // the walls meet in sharp corners (2) or in round ones (0): that is the same where nothing is concave, and beside a spline it takes a tenth of the time (and any other way only longer)
      const quick = thickness > 0 && t.faces.some(f => k.surfaceType(f) === 'extrusion') && !t.edges.some((_, e) => this.concave(body, e));
      for (const join of quick ? [0] : [2, 0]) {
        try {
          const r = named(k.shellWithHistory(body.shape, open.map(i => t.faces[i]), thickness, 1e-4, this.hashes(body.shape), HASH, join), true);
          if (good(r)) return r;
        } catch { /* the other way */ }
      }
      if (quick) throw new Error('shell');
    }
    // hollow: the body made smaller all round is cut out of it (or it is cut out of the larger one); flat open faces with upright walls are cut through
    if (open.some(i => k.surfaceType(t.faces[i]) !== 'plane' || t.sides.some((s, e) => s.length === 2 && s.includes(i) && Math.abs(this.angle(body, e) - Math.PI / 2) > 1e-6))) throw new Error('open face');
    const off = named(k.offsetWithHistory(body.shape, -thickness, 1e-4, this.hashes(body.shape), HASH), false);
    if (!good(off)) throw new Error('offset');
    const lids = [];
    for (const i of open) {
      // several faces can have one name (what is left of a top around a groove): the ones that lie by the wall above or below this one
      const lid = body.names[i].map(inner), over = o => o.names.flatMap((m, j) => (lid.some(x => m.includes(x)) && this.samples(this.topo(o).faces[j]).some(({ p }) => Math.abs(this.k.distanceBetween(this.k.makeVertex(...p), t.faces[i]) - Math.abs(thickness)) < 1e-5) ? [j] : []));
      const n = this.normal(body, i), named = name => ({ side: () => name, start: name, end: name, other: () => name });
      if (thickness < 0) {
        // outwards all of the layer goes that lies above the open face, with its round rim
        const o = this.faceCentre(body, i), x = this.perpendicular(n), box = this.box(body), s = v3.dist(box.min, box.max) - 2 * thickness, sq = [[-s, -s], [s, -s], [s, s], [-s, s]];
        const above = this.extrude(this.face({ outer: sq.map((a, j) => ({ t: 'line', a, b: sq[(j + 1) % 4], name: 'lid' })), holes: [] }, { o, x, y: v3.cross(n, x), n }), v3.scale(n, -2 * thickness), named('above'));
        lids.push(...this.boolean(2, off, above).filter(b => over(b).length).map(b => this.body(b.shape, b.names.map(m => (m.includes('above') ? [lid[0]] : m)))));
        continue;
      }
      const caps = off.flatMap(o => over(o).map(j => this.topo(o).faces[j]));
      if (!caps.length) throw new Error('open face');
      for (const face of caps) lids.push(...this.extrude({ face, names: k.getSubShapes(face, 'edge').map(() => 'lid') }, v3.scale(n, thickness * 2), named(lid[0])));
    }
    return thickness < 0 ? this.boolean(1, off, [body, ...lids], other) : this.boolean(1, [body], [...off, ...lids], other);
  }

  /** Tilts faces about the line where they meet the neutral plane, to an angle (degrees) from the direction in which the mould opens (pull); more: the angle comes on top of what they lean already. */
  draft(body, faces, angle, { pull, origin, normal, more = false }, other) {
    const t = this.topo(body), rad = angle * Math.PI / 180, lean = faces.map(i => { const n = this.normalAt(body, i, this.pointOn(t.faces[i])), up = v3.dot(n, pull); return { i, up: Math.asin(Math.max(-1, Math.min(1, up))), across: v3.norm(v3.sub(n, v3.scale(pull, up))) }; });
    const still = f => Math.abs(f.to) < 1e-4, move = lean.map(f => ({ ...f, to: more ? f.up + rad : rad })).filter(f => Math.abs(f.to - f.up) > 1e-7);
    if (!move.length) return [body];
    let way = pull;
    if (move.some(still)) {
      // the kernel leaves a face alone whose angle is to be nothing, also one that leans: upright again it gets by its angle to another direction
      if (move.some(f => this.k.surfaceType(t.faces[f.i]) !== 'plane')) throw new Error('draft');
      const x = this.perpendicular(pull), y = v3.cross(pull, x), at = a => v3.add(v3.scale(x, Math.cos(a)), v3.scale(y, Math.sin(a))), least = a => Math.min(...move.map(f => Math.abs(v3.dot(f.across, at(a)))));
      way = v3.norm(v3.add(pull, v3.scale(at(Array.from({ length: 24 }, (_, i) => i * Math.PI / 24 + 0.01).reduce((a, b) => (least(b) > least(a) ? b : a))), 0.1)));
      for (const f of move) f.to = Math.asin(v3.dot(v3.add(v3.scale(f.across, Math.cos(f.to)), v3.scale(pull, Math.sin(f.to))), way));
    }
    const ev = this.k.draftWithHistory(body.shape, move.map(f => t.faces[f.i]), move.map(f => f.to), V(way), this.hashes(body.shape), HASH, { origin: V(origin), normal: V(normal) });
    const names = this.carry(ev.result, [body], ev);
    for (const r of records(ev.generatedIndexed)) if (r.kind === FACE && !names[r.at].length) names[r.at].push(...body.names[r.from]);
    return this.solids(ev.result, names, other);
  }

  /** Moves faces along their normals (out of the material: positive); the faces around them follow. */
  offsetFaces(body, faces, distance, other) {
    const t = this.topo(body), ev = this.k.offsetFacesWithHistory(body.shape, faces.map(i => t.faces[i]), distance, 1e-6, this.hashes(body.shape), HASH);
    const names = this.carry(ev.result, [body], ev);
    for (const r of records(ev.generatedIndexed)) if (r.kind === FACE && !names[r.at].length) names[r.at].push(...body.names[r.from]);
    return this.solids(ev.result, names, other);
  }

  /** Takes faces away and closes the gap (a hole, a fillet, a boss disappears). The kernel gives no history: the faces are found again by where they lie. */
  removeFaces(body, faces, other) {
    const t = this.topo(body), result = this.k.defeature(body.shape, faces.map(i => t.faces[i]), 0);
    const out = this.solids(result, this.carryByPlace(result, [body], true), other);
    // a neighbour that cannot close the gap above is sometimes extended to the other side (the wall of a post without its top becomes a hole through the plate): what was outside of a face is inside then
    for (const b of out) b.names.forEach((names, i) => {
      const p = this.pointOn(this.topo(b).faces[i]), kind = this.k.surfaceType(this.topo(b).faces[i]), old = body.names.map((n, j) => j).filter(j => !faces.includes(j) && body.names[j].some(n => names.includes(n)) && this.k.surfaceType(t.faces[j]) === kind);
      if (old.length && old.every(j => v3.dot(this.normalAt(b, i, p), this.normalAt(body, j, p)) < 0)) throw new Error('turned over');
    });
    return out;
  }

  /** Names by geometry: a face of the result has the names of the input face its middle lies on (for operations without history). grown: round faces may be larger than before, as flat ones always may. */
  carryByPlace(result, inputs, grown = false) {
    const k = this.k, names = this.carry(result, inputs, null);
    k.getSubShapes(result, 'face').forEach((f, i) => {
      if (names[i].length) return;
      const kind = k.surfaceType(f), point = this.pointOn(f), p = k.makeVertex(...point);
      let best = null, dist = kind === 'plane' || grown ? Infinity : 1e-5;
      for (const b of inputs) {
        const t = this.topo(b);
        t.faces.forEach((g, at) => {
          if (k.surfaceType(g) !== kind) return;
          // a flat face may have grown over a gap that was closed: the same plane counts, the nearest face of it wins
          if (kind === 'plane') { const d = this.faceData(b, at); if (Math.abs(v3.dot(v3.sub(point, d.o), d.n)) > 1e-5) return; } else if (grown) { const { u, v } = k.uvFromPoint(g, V(point)); if (v3.dist(A(k.pointOnSurface(g, u, v)), point) > 1e-5) return; }
          const d = k.distanceBetween(p, g);
          if (d < dist) { dist = d; best = b.names[at]; }
        });
      }
      if (best) names[i] = [...best];
    });
    return names;
  }

  // ---- looking at a body -----------------------------------------------------------------------------------------------------------------------------------

  /** The faces and edges of a body and which faces each edge joins, made once. */
  topo(body) {
    if (body.topo) return body.topo;
    const k = this.k, faces = k.getSubShapes(body.shape, 'face'), edges = k.getSubShapes(body.shape, 'edge'), an = k.ancestorsIndexed(body.shape, 'edge', 'face');
    // (one by one: a file can have more faces than a call takes arguments)
    for (const list of [faces, edges]) for (const h of list) body.owned.push(h);
    body.topo = { faces, edges, sides: edges.map((_, i) => Array.from(an.values.slice(an.offsets[i], an.offsets[i + 1]))), angles: new Map() };
    return body.topo;
  }

  /** A point of a face that lies inside its border. */
  pointOn(face) {
    const k = this.k, b = k.uvBounds(face), lerp = (a, c, s) => a + (c - a) * s;
    for (const [s, t] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75], [0.25, 0.75], [0.75, 0.25], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9], [0.05, 0.05], [0.95, 0.95], [0.05, 0.95], [0.95, 0.05]]) {
      const u = lerp(b.uMin, b.uMax, s), v = lerp(b.vMin, b.vMax, t);
      if (k.classifyPointOnFace(face, u, v) === 'in') return A(k.pointOnSurface(face, u, v));
    }
    // a thin or bent face: the middle of one of its triangles
    const m = k.meshShape(face, { linearDeflection: 0.1, angularDeflection: 0.3 }), i = m.indices, p = m.positions;
    return [0, 1, 2].map(c => (p[i[0] * 3 + c] + p[i[1] * 3 + c] + p[i[2] * 3 + c]) / 3);
  }

  /** The outward normal of a flat face. */
  normal(body, face) {
    const f = this.topo(body).faces[face], uv = this.k.uvBounds(f);
    return v3.norm(A(this.k.surfaceNormal(f, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2)));
  }

  normalAt(body, face, p) {
    const f = this.topo(body).faces[face], { u, v } = this.k.uvFromPoint(f, V(p));
    return v3.norm(A(this.k.surfaceNormal(f, u, v)));
  }

  middle(body, edge) {
    const k = this.k, e = this.topo(body).edges[edge], { first, last } = k.curveParameters(e);
    return A(k.curvePointAtParam(e, (first + last) / 2));
  }

  /** The angle between the faces at the middle of an edge (radians; 0 = they run into each other smoothly, no edge to round). Seams and free edges: 0. */
  angle(body, edge) {
    const t = this.topo(body);
    if (t.angles.has(edge)) return t.angles.get(edge);
    let a = 0;
    if (t.sides[edge].length === 2) {
      try { const p = this.middle(body, edge), [f, g] = t.sides[edge]; a = Math.acos(Math.max(-1, Math.min(1, v3.dot(this.normalAt(body, f, p), this.normalAt(body, g, p))))); } catch { a = Math.PI / 2; }
    }
    t.angles.set(edge, a);
    return a;
  }

  /** Is there an inner corner at an edge? */
  concave(body, edge) {
    if (!(this.angle(body, edge) > 0.05)) return false;
    const p = this.middle(body, edge), [a, b] = this.topo(body).sides[edge].map(f => this.normalAt(body, f, p)), size = Math.min(1e-3, this.k.curveLength(this.topo(body).edges[edge]) * 1e-3);
    // a step out of one face and into the other one: only at an inner corner there is material
    return this.k.containsPoint(body.shape, V(v3.add(p, v3.scale(v3.sub(a, v3.scale(b, (1 + v3.dot(a, b)) / 2)), size))));
  }

  /** Can one go on with what an operation gave? The kernel lets pass what only looks like a solid: an invalid shape, a cone that runs through its tip and opens again behind it, a ring thicker than its own hole. */
  sound(bodies) {
    const k = this.k;
    return !!bodies?.length && bodies.every(b => this.properties(b).volume > 1e-9 && k.isValid(b.shape) && !this.topo(b).faces.some(f => {
      const kind = k.surfaceType(f);
      if (kind !== 'cone' && kind !== 'torus') return false;
      const s = k.surfaceData(f), { vMin, vMax } = k.uvBounds(f), r = Array.from({ length: 17 }, (_, i) => vMin + (vMax - vMin) * i / 16).map(v => (kind === 'cone' ? s.refRadius + v * Math.sin(s.semiAngle) : s.majorRadius + s.minorRadius * Math.cos(v)));
      return Math.min(...r) < -1e-6 && Math.max(...r) > 1e-6;
    }));
  }

  /** Are the round faces that an operation moved by a distance that far from where they were? One that moves by more than its radius comes out behind its own axis, and a wall over a tight curve
      crosses itself: both look fine to the kernel. from(name): the faces of old that a name belongs to, if it was moved. */
  farEnough(bodies, distance, from) {
    const least = Math.abs(distance) * 0.999 - 1e-5;
    return bodies.every(b => this.topo(b).faces.every((f, i) => {
      const old = this.k.surfaceType(f) === 'plane' ? [] : b.names[i].flatMap(n => from(n) || []);
      return !old.length || this.samples(f).every(({ p }) => { const at = this.k.makeVertex(...p); return old.every(o => this.k.distanceBetween(at, o) >= least); });
    }));
  }

  /** Can a face have a parallel one at a distance (positive: outside)? Not where the bend is tighter than that. (A cone always can: only its tip moves.) */
  bendsFor(face, distance) {
    const k = this.k, kind = k.surfaceType(face);
    if (kind === 'plane' || kind === 'cone') return true;
    // the kernel gives the bend against the normal of the surface, which a face may have the other way round
    const s = k.shapeOrientation(face) === 'reversed' ? 1 : -1;
    return this.samples(face).every(({ u, v }) => { if (u === undefined) return true; const c = k.surfaceCurvature(face, u, v); return 1 + s * c.min * distance > 1e-4 && 1 + s * c.max * distance > 1e-4; });
  }

  /** Some points of a face, more where the bend changes: [{ p, u, v }]. */
  samples(face) {
    const k = this.k, [nu, nv] = { cylinder: [1, 1], sphere: [1, 1], cone: [1, 3], torus: [4, 8], extrusion: [24, 1] }[k.surfaceType(face)] || [6, 6], { uMin, uMax, vMin, vMax } = k.uvBounds(face), out = [];
    for (let a = 0; a < nu; a++) for (let c = 0; c < nv; c++) {
      const u = uMin + (uMax - uMin) * (a + 0.5) / nu, v = vMin + (vMax - vMin) * (c + 0.5) / nv;
      if (k.classifyPointOnFace(face, u, v) === 'in') out.push({ p: A(k.pointOnSurface(face, u, v)), u, v });
    }
    return out.length ? out : [{ p: this.pointOn(face) }];
  }

  distanceToEdge(body, edge, p) { return this.k.distanceBetween(this.k.makeVertex(...p), this.topo(body).edges[edge]); }
  distanceToFace(body, face, p) { return this.k.distanceBetween(this.k.makeVertex(...p), this.topo(body).faces[face]); }

  /** The box around a body. The exact box of a round face takes the kernel milliseconds, a rough one that is a little too large nearly nothing: so only the faces are measured that can be the outermost ones. */
  box(body) {
    if (body.box) return body.box;
    const { k } = this, sides = b => [-b.xmin, -b.ymin, -b.zmin, b.xmax, b.ymax, b.zmax], best = Array(6).fill(-Infinity);
    const list = this.topo(body).faces.map(face => ({ face, rough: sides(k.getBoundingBox(face, { precise: false })), exact: false }));
    for (let side = 0; side < 6; side++) for (const f of [...list].sort((a, b) => b.rough[side] - a.rough[side])) {
      if (f.rough[side] <= best[side] + 1e-6) break;
      if (f.exact) continue;
      f.exact = true;
      sides(k.getBoundingBox(f.face)).forEach((v, i) => { best[i] = Math.max(best[i], v); });
    }
    return body.box = { min: best.slice(0, 3).map(v => -v), max: best.slice(3) };
  }

  /** The numbers of a body: { volume, area, centre, inertia }; each only measured when somebody asks (a threaded body takes the kernel a quarter of a second for one of them). */
  properties(body) {
    if (body.props) return body.props;
    const { k } = this, { shape } = body, once = make => { let v; return () => (v ??= make()); };
    const volume = once(() => k.getVolume(shape)), area = once(() => k.getSurfaceArea(shape)), centre = once(() => A(k.getCenterOfMass(shape))), inertia = once(() => [...k.getInertia(shape)]), known = body.known || {};
    body.props = { get volume() { return known.volume ?? volume(); }, get area() { return known.area ?? area(); }, get centre() { return known.centre ?? centre(); }, get inertia() { return inertia(); } };
    return body.props;
  }

  /** What a face is, in plain numbers: { kind, o, n | a, r … }. */
  faceData(body, i) {
    const t = this.topo(body);
    t.faceData ||= [];
    if (!t.faceData[i]) {
      const s = this.k.surfaceData(t.faces[i]), d = { kind: s.kind };
      if (s.kind === 'plane') { d.o = A(s.location); d.n = this.normal(body, i); d.x = A(s.xDirection); }
      else if (s.location) {
        d.o = A(s.location); d.a = A(s.axis); d.x = A(s.xDirection);
        if (s.kind === 'cylinder' || s.kind === 'sphere') d.r = s.radius;
        if (s.kind === 'cone') { d.r = s.refRadius; d.half = s.semiAngle * 180 / Math.PI; }
        if (s.kind === 'torus') { d.R = s.majorRadius; d.r = s.minorRadius; }
      }
      if (s.kind === 'cylinder' || s.kind === 'cone') {
        const p = this.pointOn(t.faces[i]), n = this.normalAt(body, i, p), rel = v3.sub(p, d.o);
        d.out = v3.dot(n, v3.sub(rel, v3.scale(d.a, v3.dot(rel, d.a)))) > 0;
      }
      d.area = this.k.getSurfaceArea(t.faces[i]);
      t.faceData[i] = d;
    }
    return t.faceData[i];
  }

  edgeData(body, i) {
    const t = this.topo(body), k = this.k;
    t.edgeData ||= [];
    if (!t.edgeData[i]) {
      const kind = k.curveType(t.edges[i]), d = { kind, length: k.curveLength(t.edges[i]) };
      if (kind === 'circle') { const c = k.curveData(t.edges[i]); d.c = A(c.center); d.a = A(c.axis); d.r = c.radius; d.closed = k.curveIsClosed(t.edges[i]); }
      else if (kind === 'line') { const { first, last } = k.curveParameters(t.edges[i]); d.p = A(k.curvePointAtParam(t.edges[i], first)); d.q = A(k.curvePointAtParam(t.edges[i], last)); }
      t.edgeData[i] = d;
    }
    return t.edgeData[i];
  }

  /** Any direction across another one. */
  perpendicular(n) { const h = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; return v3.norm(v3.cross(h, n)); }

  /** How far a face reaches along an axis: [from, to], measured from o. */
  along(body, i, o, a) {
    const m = this.mesh(body);
    let lo = Infinity, hi = -Infinity;
    for (let t = 0; t < m.triangles; t++) if (m.face[t] === i) for (let j = t * 9; j < t * 9 + 9; j += 3) { const s = (m.positions[j] - o[0]) * a[0] + (m.positions[j + 1] - o[1]) * a[1] + (m.positions[j + 2] - o[2]) * a[2]; lo = Math.min(lo, s); hi = Math.max(hi, s); }
    // the points of the mesh are single precision
    return lo > hi ? [0, 0] : [lo, hi].map(v => Math.round(v * 1e5) / 1e5);
  }

  /** The corners of a body with the faces that meet there: [{ p, faces }]. */
  corners(body) {
    const t = this.topo(body);
    if (!t.corners) {
      const k = this.k, verts = k.getSubShapes(body.shape, 'vertex'), an = k.ancestorsIndexed(body.shape, 'vertex', 'face');
      for (const h of verts) body.owned.push(h);
      t.corners = verts.map((v, i) => ({ p: A(k.vertexPosition(v)), faces: Array.from(an.values.slice(an.offsets[i], an.offsets[i + 1])) }));
    }
    return t.corners;
  }

  faceCentre(body, i) { return A(this.k.getSurfaceCenterOfMass(this.topo(body).faces[i])); }

  perimeter(body, i) {
    const t = this.topo(body);
    return t.sides.reduce((s, f, e) => s + (f.includes(i) && f.length > 1 ? this.k.curveLength(t.edges[e]) : 0), 0);
  }

  /** The cut of a body by the plane of a frame, or some of its edges seen on this plane, as curves of a sketch in the frame (entities without ids). */
  sectionCurves(body, frame) {
    const cut = this.k.sectionPlane(body.shape, V(frame.o), V(frame.n));
    return this.k.isNull(cut) ? [] : this.k.getSubShapes(cut, 'edge').map(e => this.sketchCurve(e, frame)).filter(Boolean);
  }

  sketchCurve(edge, frame) {
    const k = this.k, to = p => { const d = v3.sub(A(p), frame.o); return [v3.dot(d, frame.x), v3.dot(d, frame.y)]; };
    const { first, last } = k.curveParameters(edge), at = s => to(k.curvePointAtParam(edge, first + (last - first) * s)), kind = k.curveType(edge);
    const a = at(0), b = at(1), far = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-7;
    if (kind === 'line') return far(a, b) ? { t: 'line', a, b } : null;
    if (kind === 'circle') {
      const c = k.curveData(edge), centre = to(c.center);
      if (Math.abs(v3.dot(A(c.axis), frame.n)) > 1 - 1e-9) {
        if (k.curveIsClosed(edge)) return { t: 'circle', c: centre, r: c.radius };
        const angle = p => Math.atan2(p[1] - centre[1], p[0] - centre[0]), m = at(0.5), turn = (x, y) => ((y - x) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        const [from, to2] = turn(angle(a), angle(m)) < turn(angle(a), angle(b)) ? [a, b] : [b, a];
        return { t: 'arc', c: centre, r: c.radius, a0: angle(from), a1: angle(from) + turn(angle(from), angle(to2)) };
      }
    }
    if (kind === 'ellipse' && k.curveIsClosed(edge)) {
      const c = k.curveData(edge), x = A(c.majorDirection);
      if (Math.abs(v3.dot(A(c.axis), frame.n)) > 1 - 1e-9) return { t: 'ellipse', c: to(c.center), rx: c.majorRadius, ry: c.minorRadius, rot: Math.atan2(v3.dot(x, frame.y), v3.dot(x, frame.x)) };
    }
    const n = Math.min(40, Math.max(4, Math.ceil(Math.abs(last - first) / (Math.PI / 8)))), pts = Array.from({ length: n + 1 }, (_, i) => at(i / n));
    return pts.some(p => far(p, pts[0])) ? { t: 'spline', pts } : null;
  }

  // ---- files -------------------------------------------------------------------------------------------------------------------------------------------------

  /** A STEP file (AP214, exact surfaces, names, colours) of parts [{ name, color, bodies, matrix?, key }]: with matrices an assembly in which a part that is used several times is
      written once. */
  step(parts, title) {
    const doc = this.k.createXCAFDocument(), whole = p => (p.bodies.length === 1 ? p.bodies[0].shape : this.k.makeCompound(p.bodies.map(b => b.shape)));
    try {
      // (the numbers of the colour as they are: that is how CAD programs write and read them)
      const color = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return undefined; const v = parseInt(m[1], 16); return [v >> 16, (v >> 8) & 255, v & 255].map(x => x / 255); };
      if (!parts.some(p => p.matrix)) for (const p of parts) doc.addShape(whole(p), { name: p.name, color: color(p.color) });
      else {
        const made = new Map(), root = doc.addShape(this.k.makeCompound([]), { name: title, assembly: true });
        for (const p of parts) {
          const m = p.matrix || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
          if (!made.has(p.key)) made.set(p.key, doc.addShape(whole(p), { name: p.name.split(' / ').pop().replace(/ <\d+>$/, ''), color: color(p.color) }));
          doc.addReference(root, made.get(p.key), { name: p.name, matrix: [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]] });
        }
      }
      return doc.exportSTEP();
    } finally { doc.close(); }
  }

  /** The solids of a STEP or BREP file: [{ name, color, brep (bytes) }], every instance of an assembly at its place. */
  read(bytes, kind) {
    const k = this.k, out = [], put = (shape, name, color) => {
      const solids = k.isSolid(shape) ? [shape] : k.getSubShapes(shape, 'solid');
      solids.forEach((s, i) => {
        const fixed = k.isValid(s) ? s : k.healSolid(s), good = k.getVolume(fixed) < 0 ? k.reverseShape(fixed) : fixed;
        out.push({ name: solids.length > 1 ? `${name || 'Body'} ${i + 1}` : name, color, brep: k.toBREPBinary(good).slice() });
      });
    };
    if (kind === 'brep') { put(k.fromBREP(new TextDecoder().decode(bytes)), '', null); return out; }
    const doc = k.importXCAFFromSTEP(new TextDecoder().decode(bytes));
    try {
      const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], mul = (a, b) => [0, 1, 2].flatMap(r => [0, 1, 2, 3].map(c => a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0)));
      const hex = i => (i?.hasColor ? '#' + i.color.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('') : null);
      const walk = (label, at, name, color, depth) => {
        const own = doc.getLabelInfo(label), ref = own.isComponent ? doc.getReferredLabel(label) : null, place = own.isComponent ? mul(at, doc.getLocation(label)) : at;
        const info = ref === null ? own : doc.getLabelInfo(ref), target = ref === null ? label : ref, c = hex(own) || hex(info) || color, title = own.isComponent && info.name ? info.name : own.name || info.name || name;
        const children = info.isAssembly && depth < 40 ? doc.getChildren(target) : [];
        if (children.length) children.forEach(x => walk(x, place, title, c, depth + 1));
        else if (info.shapeHandle) put(place.every((v, i) => Math.abs(v - I[i]) < 1e-12) ? info.shapeHandle : k.transform(info.shapeHandle, place), title, c || hex(this.coloured(doc, target)));
      };
      doc.getRoots().forEach(r => walk(r, I, '', null, 0));
    } finally { doc.close(); }
    return out;
  }

  /** The first face of a part with a colour of its own. */
  coloured(doc, label) { return doc.getSubShapes(label).map(s => doc.getLabelInfo(s)).find(i => i.hasColor); }

  /** A body from the bytes of read(); names(i) names its faces. */
  fromBrep(bytes, names) {
    const shape = this.k.fromBREPBinary(bytes), solid = this.k.isSolid(shape) ? shape : this.k.getSubShapes(shape, 'solid')[0];
    return solid === undefined ? null : this.body(solid, Array.from({ length: this.k.subShapeCount(solid, 'face') }, (_, i) => [names(i)]));
  }

  // ---- triangles for the view, the export and the mesh kernel ---------------------------------------------------------------------------------------------------

  /** A long thin wire: with as many triangles around it as around a thick one it would take the kernel up to 15 seconds. */
  wiry(body, size) {
    const { faces } = this.topo(body);
    return faces.length < 12 && faces.some(f => this.k.surfaceType(f) === 'bspline') && 2 * this.properties(body).volume / this.properties(body).area < 0.01 * size;
  }

  /** Triangles with exact normals and the edges as polylines. quality: { chord (mm; default by the size), angle (radians) }. Cached on the body. */
  mesh(body, quality = {}) {
    const size = v3.dist(this.box(body).min, this.box(body).max), angle = quality.angle || (this.wiry(body, size) ? 0.5 : 0.22), chord = quality.chord || Math.min(0.25, Math.max(0.004, size * 6e-4));
    const key = quality.angle || quality.chord ? `${chord}|${angle}` : '';
    if (body.meshes.has(key)) return body.meshes.get(key);
    const twin = body.kin?.seen.get(key);
    if (twin) { const mesh = movedMesh(twin.mesh, times(body.kin.place, backwards(twin.place))); body.meshes.set(key, mesh); return mesh; }
    const k = this.k, t = this.topo(body);
    let m = null;
    // on long wound faces the kernel sometimes leaves a stretch out and spans it with a few triangles: a little finer it does not
    for (let turn = 0, f = 1; turn < 5 && (!m || astray(m) > 1e-4); turn++, f *= 0.6) m = k.meshShape(body.shape, { linearDeflection: chord * f, angularDeflection: angle * f });
    const count = m.indices.length / 3, positions = new Float32Array(count * 9), normals = new Float32Array(count * 9), face = new Uint32Array(count);
    for (let c = 0; c < m.indices.length; c++) {
      const v = m.indices[c] * 3;
      positions[c * 3] = m.positions[v]; positions[c * 3 + 1] = m.positions[v + 1]; positions[c * 3 + 2] = m.positions[v + 2];
      normals[c * 3] = m.normals[v]; normals[c * 3 + 1] = m.normals[v + 1]; normals[c * 3 + 2] = m.normals[v + 2];
    }
    // the normals at the points of each face: an edge finds the angle between its faces there
    const at = t.faces.map(() => new Map()), keyAt = (a, i) => `${a[i]},${a[i + 1]},${a[i + 2]}`;
    for (let g = 0; g < m.faceGroupsIndexed.length; g++) {
      const start = m.faceGroups[g * 3], n = m.faceGroups[g * 3 + 1], f = m.faceGroupsIndexed[g];
      face.fill(f, start / 3, (start + n) / 3);
      for (let i = start; i < start + n; i++) { const v = m.indices[i] * 3; at[f].set(keyAt(m.positions, v), v); }
    }
    const w = k.wireframe(body.shape, { source: 'triangulation' }), pos = [], sides = [], verts = [], angles = [], edge = [], ids = new Map();
    const vertex = i => { const s = keyAt(w.points, i); if (!ids.has(s)) ids.set(s, ids.size); return ids.get(s); };
    for (let g = 0; g < w.edgeGroupsIndexed.length; g++) {
      const e = w.edgeGroupsIndexed[g], [f1, f2] = t.sides[e];
      if (f2 === undefined) continue;                                  // the seam of a round face
      const start = w.edgeGroups[g * 3], n = w.edgeGroups[g * 3 + 1];
      for (let i = start; i + 5 < start + n; i += 3) {
        for (let c = 0; c < 6; c++) pos.push(w.points[i + c]);
        sides.push(f1, f2);
        verts.push(vertex(i), vertex(i + 3));
        edge.push(e);
        let a = null;
        for (const j of [i, i + 3]) {
          const s = keyAt(w.points, j), v1 = at[f1].get(s), v2 = at[f2].get(s);
          if (v1 === undefined || v2 === undefined) continue;
          const d = m.normals[v1] * m.normals[v2] + m.normals[v1 + 1] * m.normals[v2 + 1] + m.normals[v1 + 2] * m.normals[v2 + 2];
          a = Math.max(a ?? 0, Math.acos(Math.max(-1, Math.min(1, d))));
        }
        angles.push(a ?? this.angle(body, e));
      }
    }
    const mesh = { positions, normals, face, triangles: count, edges: { pos: new Float32Array(pos), sides: new Uint32Array(sides), verts: new Uint32Array(verts), angle: new Float32Array(angles), edge: new Uint32Array(edge), count: edge.length, points: ids.size } };
    body.meshes.set(key, mesh);
    body.kin?.seen.set(key, { mesh, place: body.kin.place });
    return mesh;
  }
}

// ---- moving without deforming: matrices by columns, as three.js has them ----------------------------------------------------------------------------------------

const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const times = (a, b) => Array.from({ length: 16 }, (_, i) => { const c = i >> 2, r = i & 3; return a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; });
const column = (m, i) => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];
const isRigid = m => { const [x, y, z] = [0, 1, 2].map(i => column(m, i)); return [v3.dot(x, x) - 1, v3.dot(y, y) - 1, v3.dot(x, y), v3.dist(v3.cross(x, y), z)].every(d => Math.abs(d) < 1e-9); };
const backwards = m => { const [x, y, z, o] = [0, 1, 2, 3].map(i => column(m, i)); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -v3.dot(x, o), -v3.dot(y, o), -v3.dot(z, o), 1]; };

function movedMesh(mesh, m) {
  const put = (from, o) => { const out = new Float32Array(from.length); for (let i = 0; i < from.length; i += 3) for (let r = 0; r < 3; r++) out[i + r] = m[r] * from[i] + m[4 + r] * from[i + 1] + m[8 + r] * from[i + 2] + o * m[12 + r]; return out; };
  return { ...mesh, positions: put(mesh.positions, 1), normals: put(mesh.normals, 0), edges: { ...mesh.edges, pos: put(mesh.edges.pos, 1) } };
}

/** The world coordinates of a frame: at(point of the sketch), dir(direction in the sketch), n. */
export function world(f) {
  return {
    at: p => [f.o[0] + f.x[0] * p[0] + f.y[0] * p[1], f.o[1] + f.x[1] * p[0] + f.y[1] * p[1], f.o[2] + f.x[2] * p[0] + f.y[2] * p[1]],
    dir: p => [f.x[0] * p[0] + f.y[0] * p[1], f.x[1] * p[0] + f.y[1] * p[1], f.x[2] * p[0] + f.y[2] * p[1]],
    n: f.n,
  };
}
