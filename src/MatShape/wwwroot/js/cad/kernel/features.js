/* MatShape – the features on exact bodies (OpenCascade, see bodies.js). model.js runs the list of features; whatever works on exact parts comes here, parts that are
   meshes (figures, STL, the 3D generation) stay with the mesh kernel. Same parameters, same names of parts and faces as the mesh kernel gave them, so models made before
   keep their references. ctx, h: the state and the helpers of regenerate() in model.js. */

import { lostBeyond, toLocal, toWorld, upright, upwards, v3 } from '../geom.js';
import { intoPlane } from '../planes.js';
import { counterFits, holeProfile } from '../solids.js';
import { A, V, world } from './bodies.js';
import { chainsOf, pathFrom, wallOf } from '../curves.js';
import { exactFaces } from './profiles.js';
import { references } from './refs.js';
import { cutThreads, threadMark } from './threads.js';
import { pathOver, pathThrough } from './paths.js';
import { pathRefs } from '../feature-space.js';
import { surfaceFeatures } from './surfacing.js';
import { flattened, loftThrough } from './lofting.js';
import { apart } from './spans.js';
import { hollow } from './hollow.js';
import { crosses } from '../crossing.js';

const RAD = Math.PI / 180;

export function brepFeatures(B, ctx, h) {
  const k = B.k;
  const { FeatureError, len, ang, num } = h, strict = ctx.format >= 2;

  // ---- parts and boxes --------------------------------------------------------------------------------------------------------------------------------------

  const boxOf = bodies => bodies.reduce((b, x) => { const c = B.box(x); return { min: b.min.map((v, i) => Math.min(v, c.min[i])), max: b.max.map((v, i) => Math.max(v, c.max[i])) }; }, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
  const partBox = p => (p.bodies ? boxOf(p.bodies) : p.manifold.boundingBox());
  const touch = (a, b) => [0, 1, 2].every(i => a.max[i] >= b.min[i] - 1e-6 && b.max[i] >= a.min[i] - 1e-6);

  /** Gives a part its new bodies; nothing left: the part is gone. A part that fell apart becomes several (models of format 2, like OnShape), the largest piece keeps the id. */
  const put = (part, bodies, fid) => {
    if (!bodies.length) { h.removePart(part); return; }
    if (strict && bodies.length > part.bodies.length) {
      const [first, ...rest] = h.bySize(bodies, b => B.properties(b).volume, b => B.box(b).min), ids = h.pieceIds(part, fid, bodies.length);
      part.bodies = [first];
      rest.forEach((b, i) => h.newPart(ids[i], [b], part.info));
      return;
    }
    part.bodies = bodies;
  };

  /** A part that was cut into what is in front and what is behind; keep: which of them stays (both: the front stays the part). Every loose piece is a part of its own (format 2). */
  const halved = (part, front, back, { id, params: { keep } }) => {
    const halves = keep === 'front' ? [front] : keep === 'back' ? [back] : [front, back];
    if (!strict) { part.bodies = halves[0]; if (halves[1]) h.newPart(`${part.id}~${id}`, halves[1]); return; }
    const [[first, ...loose], rest = []] = halves.map(list => h.bySize(list, b => B.properties(b).volume, b => B.box(b).min)), more = [...rest, ...loose], ids = h.pieceIds(part, id, more.length + 1);
    part.bodies = [first];
    more.forEach((b, i) => h.newPart(ids[i], [b], part.info));
  };

  /** The order in which several bodies of a feature are numbered: the one the mesh kernel gave them (by the lowest corner on a Z-order curve through the box of all, in the
      coordinates the bodies were made in), so that the parts of older models keep their ids. */
  const inOrder = (bodies, frame) => {
    const f = frame || { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };
    const corners = bodies.map(b => { const p = B.mesh(b).positions, out = []; for (let i = 0; i < p.length; i += 3) { const d = [p[i] - f.o[0], p[i + 1] - f.o[1], p[i + 2] - f.o[2]]; out.push([v3.dot(d, f.x), v3.dot(d, f.y), v3.dot(d, f.n)]); } return out; });
    const lo = [0, 1, 2].map(c => corners.reduce((m, l) => l.reduce((n, q) => Math.min(n, q[c]), m), Infinity)), hi = [0, 1, 2].map(c => corners.reduce((m, l) => l.reduce((n, q) => Math.max(n, q[c]), m), -Infinity));
    const code = q => {
      const v = q.map((x, c) => Math.trunc(Math.min(1023, Math.max(0, 1024 * (x - lo[c]) / ((hi[c] - lo[c]) || 1)))));
      let r = 0;
      for (let bit = 9; bit >= 0; bit--) for (let c = 0; c < 3; c++) r = r * 2 + ((v[c] >> bit) & 1);
      return r;
    };
    return bodies.map((b, i) => ({ b, c: Math.min(...corners[i].map(code)) })).sort((x, y) => x.c - y.c).map(x => x.b);
  };

  const newParts = (fid, tool, frame) => h.newParts(fid, (strict || tool.length < 2 ? tool : inOrder(tool, frame)).map(b => [b]), ([b]) => b.names.map(n => n[0]));

  const unchanged = before => after => Math.abs(after - before) <= 1e-9 * before + 1e-9;

  /** Puts new bodies into the Part Studio the way the operation says (new, add, remove, intersect). */
  const apply = (fid, tool, op, scope, frame = null) => {
    if (!tool.length) throw new FeatureError('Feature.EmptyBody');
    ctx.tools.set(fid, { op, bodies: tool, scope });
    if (op === 'new') { newParts(fid, tool, frame); return; }
    const targets = h.targetsOf(op, scope), box = boxOf(tool), other = i => `${fid}:x${i}`;
    if (op === 'add') { add(fid, tool, targets.filter(p => touch(partBox(p), box)), frame, other); return; }
    const met = targets.filter(p => touch(partBox(p), box)).map(p => {
      if (p.bodies) return { p, next: B.boolean(op === 'remove' ? 1 : 2, p.bodies, tool, other) };
      const m = h.meshed(tool);
      return { p, mesh: h.keep(op === 'remove' ? p.manifold.subtract(m) : p.manifold.intersect(m)) };
    });
    if (!met.length && (op === 'remove' || !targets.length)) throw new FeatureError(op === 'remove' ? 'Feature.NothingToRemove' : 'Feature.NothingToIntersect');
    // nothing in common with any part: all of them would be gone (in format 1 they were)
    if (strict && op === 'intersect' && met.every(x => (x.mesh ? x.mesh.isEmpty() : !x.next.length))) h.noEffect(op);
    let changed = 0;
    if (op === 'intersect') for (const p of targets) if (!met.some(x => x.p === p)) { h.removePart(p); changed++; }
    for (const { p, next, mesh } of met) {
      if (!unchanged(p.bodies ? volume(p.bodies) : p.manifold.volume())(mesh ? mesh.volume() : volume(next))) changed++; else if (strict) continue;
      if (mesh) h.putMesh(p, mesh, fid); else put(p, next, fid);
    }
    if (!changed) h.noEffect(op);
  };
  const volume = bodies => bodies.reduce((sum, b) => sum + B.properties(b).volume, 0);

  /** Adds bodies to the parts they hang together with. A body without contact to any becomes a part of its own; a part that is only near stays as it is (format 1 went by the boxes). */
  const add = (fid, tool, near, frame, other) => {
    if (!near.length) { newParts(fid, tool, frame); return; }
    if (near.some(p => !p.bodies)) {
      // a mesh among them: the union is a mesh
      const m = h.meshed(tool), joined = strict ? near.filter(p => h.joins(p.manifold, m)) : near;
      if (!joined.length) { newParts(fid, tool, frame); return; }
      joined[0].manifold = h.unite([...joined.map(p => p.manifold), m]);
      joined.slice(1).forEach(h.removePart);
      return;
    }
    if (!strict) {
      const all = B.boolean(0, near.flatMap(p => p.bodies), tool, other);
      near.slice(1).forEach(h.removePart);
      put(near[0], all, fid);
      return;
    }
    const parts = near.filter(p => p.bodies.some(b => tool.some(t => touch(B.box(b), B.box(t)) && k.distanceBetween(b.shape, t.shape) < 1e-5)));
    if (!parts.length) { newParts(fid, tool, frame); return; }
    const solids = B.boolean(0, parts.flatMap(p => p.bodies), tool, other);
    if (solids.length === 1) { parts.slice(1).forEach(h.removePart); parts[0].bodies = solids; return; }
    // several solids are left: which part and which body went into which
    const home = body => { const at = B.pointOn(B.topo(body).faces[0]), v = k.makeVertex(...at); return solids.map((x, i) => ({ i, d: k.distanceBetween(v, x.shape) })).reduce((a, b) => (b.d < a.d ? b : a)).i; };
    const into = tool.map(home), of = parts.map(p => p.bodies.map(home)), loose = [];
    solids.forEach((x, i) => {
      const inside = parts.filter((_, n) => of[n].includes(i)), fresh = into.includes(i);
      if (!inside.length) loose.push(x);
      else if (fresh || inside.length > 1) { inside[0].bodies = [...new Set(of[parts.indexOf(inside[0])])].map(n => solids[n]); inside.slice(1).forEach(h.removePart); }
    });
    if (loose.length) newParts(fid, loose, frame);
  };

  // ---- references: faces and edges by the names of faces (refs.js) ----------------------------------------------------------------------------------------------

  const { facesOf, faceOf, chosenEdges, edgeOf, vertexOf, placeOf } = references(B, { parts: () => ctx.parts, format: ctx.format });

  const replace = (part, body, next) => { part.bodies = part.bodies.flatMap(b => (b === body ? next : [b])); };

  // ---- outlines --------------------------------------------------------------------------------------------------------------------------------------------

  const sketchOf = (id, missing = 'Feature.NoSketch') => {
    const s = ctx.sketches.get(id);
    if (!s) throw new FeatureError(id ? 'Feature.MissingSketch' : missing);
    ctx.used.add(id);
    return s;
  };

  const loopsOf = (sketch, profiles) => {
    const loops = h.regionsOf(sketch, profiles);
    if (!loops.length) throw new FeatureError('Feature.NoProfile');
    return loops;
  };

  /** The flat faces of the chosen profiles of a sketch, and of flat faces of parts picked as profiles: [{ face, names, frame }]. */
  const regionsOf = p => {
    const out = [];
    if (p.sketch || !p.faces?.length) {
      const sketch = sketchOf(p.sketch);
      const regions = exactFaces(sketch.entities, loopsOf(sketch, p.profiles), strict);
      if (!regions.length) throw new FeatureError('Feature.NoProfile');
      out.push(...regions.map(r => ({ region: r, frame: sketch.frame })));
    }
    for (const ref of p.faces || []) {
      const hit = faceOf(ref);
      if (!hit) throw new FeatureError('Feature.FaceMissing');
      const d = B.faceData(hit.body, hit.face);
      if (d.kind !== 'plane') throw new FeatureError('Feature.FaceNotFlat');
      const face = B.topo(hit.body).faces[hit.face], y = v3.cross(d.n, d.x);
      out.push({ face, names: k.getSubShapes(face, 'edge').map((_, i) => `${ref.face}/${i}`), frame: { o: d.o, x: d.x, y, n: d.n } });
    }
    return out;
  };
  const faceFor = (r, frame) => (r.region ? B.face(r.region, frame) : { face: B.k.translate(r.face, ...v3.sub(frame.o, r.frame.o)), names: r.names });

  const naming = (fid, flip = false) => ({ side: n => `${fid}:${n}`, start: `${fid}:${flip ? 'end' : 'start'}`, end: `${fid}:${flip ? 'start' : 'end'}`, other: i => `${fid}:x${i}` });

  /** How far the parts reach from the origin of a plane, both ways along its normal. */
  const extent = () => {
    let size = 100;
    for (const p of ctx.parts) { const b = partBox(p); for (let i = 0; i < 3; i++) size = Math.max(size, Math.abs(b.min[i]), Math.abs(b.max[i])); }
    return size * 4 + 1000;
  };

  // ---- extrude ---------------------------------------------------------------------------------------------------------------------------------------------

  /** How far a part goes along a direction. */
  const reachAlong = d => p => {
    if (!p.bodies) return h.meshReach(p.manifold, d);
    const axis = d.findIndex(v => Math.abs(v) > 1 - 1e-12);
    if (axis >= 0) { const b = partBox(p); return d[axis] > 0 ? b.max[axis] : -b.min[axis]; }
    return Math.max(...p.bodies.map(b => B.box(B.transform(b, upright(d))).max[2]));
  };

  /** One direction (d, from the place o) of an extrusion: { depth }, with next or face it is cut there (stopAt). */
  const reachOf = (end, depthText, ref, op, o, d) => {
    if (end === 'through' || end === 'all') { const depth = h.throughAll(op, o, d, reachAlong(d)) ?? extent(); if (!(depth > 1e-9)) throw new FeatureError('Feature.NothingAhead'); return { depth }; }
    if (end === 'next') return { depth: extent(), next: true };
    if (end === 'face') { if (!ref) throw new FeatureError('Feature.NoEndFace'); return { depth: extent(), face: ref }; }
    const depth = len(depthText);
    if (!(depth > 0)) throw new FeatureError('Feature.DepthPositive');
    return { depth };
  };

  /** Ends extruded bodies at a face, or at the next part they meet: the piece at the start stays. */
  const stopAt = (bodies, reach, start, dir, fid, end) => {
    const other = () => end;
    if (reach.next) {
      const targets = ctx.parts.filter(p => p.bodies).flatMap(p => p.bodies);
      if (!targets.length) throw new FeatureError('Feature.NoParts');
      const cut = bodies.flatMap(b => { const box = B.box(b), near = targets.filter(t => touch(B.box(t), box)); return near.length ? B.boolean(1, [b], near, other) : [b]; });
      const kept = cut.filter(b => b.names.some(n => n.includes(start)));
      if (!kept.length || kept.some(b => b.names.some(n => n.includes(end) && n.length === 1) && !near(b, dir))) throw new FeatureError('Feature.NothingInTheWay');
      return kept;
    }
    const ref = reach.face;
    if (ref.kind === 'std' || ref.kind === 'plane' || (ref.kind === 'face' && ref.frame && !ref.face)) { const f = h.plane(ref); return cutByPlane(bodies, f.o, f.n, start, end); }
    const hit = faceOf(ref);
    if (!hit) throw new FeatureError('Feature.FaceMissing');
    const d = B.faceData(hit.body, hit.face);
    if (d.kind === 'plane') return cutByPlane(bodies, d.o, d.n, start, end);
    // a bent face: the piece between the sketch and it (it has to cover the profile)
    const kept = bodies.flatMap(b => {
      const r = k.split(b.shape, [B.topo(hit.body).faces[hit.face]]);
      return B.solids(r, B.carryByPlace(r, [b]), other).filter(x => x.names.some(n => n.includes(start)));
    });
    if (!kept.length || kept.some((b, i) => Math.abs(B.properties(b).volume - B.properties(bodies[i] || b).volume) < 1e-9)) throw new FeatureError('Feature.EndFaceMissed');
    return kept;
  };
  const near = (b, dir) => { const box = B.box(b); return Math.abs(v3.dot(v3.sub(box.max, box.min), dir)) < extent() * 0.9; };

  /** A solid block on one side of a plane, large enough for everything. */
  const block = (o, n, name) => {
    const E = extent() * 1.5, f = frameOn(o, n), sq = [[-E, -E], [E, -E], [E, E], [-E, E]];
    const region = { outer: sq.map((a, i) => ({ t: 'line', a, b: sq[(i + 1) % 4], name: 'x', mid: [(a[0] + sq[(i + 1) % 4][0]) / 2, (a[1] + sq[(i + 1) % 4][1]) / 2] })), holes: [] };
    return B.extrude(B.face(region, f), v3.scale(f.n, E), { side: () => name, start: name, end: name, other: () => name });
  };
  const frameOn = (o, n) => { const z = v3.norm(n), x = v3.norm(Math.abs(z[2]) < 0.9 ? v3.cross([0, 0, 1], z) : v3.cross([1, 0, 0], z)); return { o, x, y: v3.cross(z, x), n: z }; };

  const cutByPlane = (bodies, o, n, start, end) => {
    const kept = bodies.flatMap(b => {
      const box = B.box(b);
      const from = b.names.findIndex(x => x.includes(start)), p = from >= 0 ? B.pointOn(B.topo(b).faces[from]) : box.min;
      const side = v3.dot(v3.sub(p, o), n) > 0 ? -1 : 1;             // the block lies on the other side of the plane than the start
      return B.boolean(1, [b], block(o, v3.scale(n, side), end), () => end).filter(x => x.names.some(m => m.includes(start)));
    });
    if (!kept.length || kept.some(b => !near(b, v3.norm(n)))) throw new FeatureError('Feature.EndFaceMissed');
    return kept;
  };

  /** Tilted sides: the walls lean by the angle (outwards: negative) from the plane they start on. */
  const lean = (bodies, angle, frame, dir, fid) => {
    if (!angle) return bodies;
    return bodies.flatMap(b => {
      const caps = new Set([`${fid}:start`, `${fid}:end`]);
      const sides = b.names.map((n, i) => i).filter(i => !b.names[i].some(n => caps.has(n)));
      let next;
      try { next = B.draft(b, sides, angle, { pull: dir, origin: frame.o, normal: dir }, i => `${fid}:x${i}`); } catch { /* below */ }
      if (!B.sound(next)) throw new FeatureError('Feature.DraftFailed');
      return next;
    });
  };

  /** The walls of a thin extrude: outlines and open lines of the sketch with a thickness to one or both sides. */
  const thinRegions = (sketch, p) => {
    const t1 = len(p.thickness || '2'), side = p.thinSide || 'mid', t2 = side === 'two' ? len(p.thickness2 || p.thickness || '2') : 0;
    if (!(t1 > 0)) throw new FeatureError('Feature.ThicknessPositive');
    const [left, right] = side === 'mid' ? [t1 / 2, t1 / 2] : side === 'in' ? [0, t1] : side === 'two' ? [t1, t2] : [t1, 0];
    const chains = chainsOf(sketch.entities);
    if (!chains.length) throw new FeatureError('Feature.NoProfile');
    return chains.map(c => {
      const region = wallOf(c, left, right);
      if (!region) throw new FeatureError('Feature.ThinFailed');
      return { region, frame: sketch.frame };
    });
  };

  // ---- the features ----------------------------------------------------------------------------------------------------------------------------------------

  const run = {
    extrude(f) {
      const p = f.params, end = p.end || 'blind', op = p.op || 'new';
      const regions = p.thin ? thinRegions(sketchOf(p.sketch), p) : regionsOf(p);
      const angle = p.draft ? ang(p.draftAngle || '0') * (p.draftFlip ? -1 : 1) : 0, offset = p.offset ? len(p.offset) * (p.offsetFlip ? -1 : 1) : 0;
      const bodies = regions.flatMap(r => {
        const n = r.frame.n, dir = p.flip && end !== 'symmetric' ? v3.scale(n, -1) : n, base = { ...r.frame, o: v3.add(r.frame.o, v3.scale(dir, offset)) };
        const make = (from, to) => {
          const at = { ...base, o: v3.add(base.o, v3.scale(dir, from)) }, face = faceFor(r, at);
          return B.extrude(face, v3.scale(dir, to - from), naming(f.id));
        };
        if (end === 'symmetric') {
          const depth = len(p.depth);
          if (!(depth > 0)) throw new FeatureError('Feature.DepthPositive');
          if (!angle) return make(-depth / 2, depth / 2);
          // leaning walls start in the middle
          const a = lean(make(0, depth / 2), angle, base, dir, f.id), b = lean(make(0, -depth / 2), angle, base, v3.scale(dir, -1), f.id);
          b.forEach(x => x.names.forEach(m => { const i = m.indexOf(`${f.id}:end`); if (i >= 0) m[i] = `${f.id}:start~`; }));
          return B.boolean(0, a, b).map(x => { x.names.forEach(m => { const i = m.indexOf(`${f.id}:start~`); if (i >= 0) m[i] = `${f.id}:start`; }); return x; });
        }
        const back = v3.scale(dir, -1);
        // "through" goes both ways, as it always did, unless a second direction is asked for; "all" goes one way
        if (end === 'through' && !p.second) return make(...h.throughBoth(op, base.o, dir, reachAlong));
        const first = reachOf(end, p.depth, p.endFace, op, base.o, dir);
        const one = (reach, sign) => {
          const start = `${f.id}:start`, stop = `${f.id}:end`;
          let b = make(0, sign * reach.depth);
          if (reach.next || reach.face) b = stopAt(b, reach, start, v3.scale(dir, sign), f.id, stop);
          return lean(b, angle, base, v3.scale(dir, sign), f.id);
        };
        const a = one(first, 1);
        if (!p.second) return a;
        const b = one(reachOf(p.end2 || 'blind', p.depth2, p.endFace2, op, base.o, back), -1);
        // the other end has its own name; the two halves melt together at the sketch
        b.forEach(x => x.names.forEach(m => { for (let i = 0; i < m.length; i++) if (m[i] === `${f.id}:end`) m[i] = `${f.id}:end2`; }));
        return B.boolean(0, a, b);
      });
      apply(f.id, bodies, op, p.scope, regions[0].frame);
    },

    revolve(f) {
      const p = f.params, regions = regionsOf(p), sketch = p.sketch ? ctx.sketches.get(p.sketch) : null, frame = regions[0].frame, W = world(frame);
      let a = [0, 0], d = [0, 1], point, axis;
      if (p.axis && typeof p.axis === 'object') { const x = h.axis(p.axis); point = x.o; axis = x.d; }
      else {
        if (p.axis === 'x') d = [1, 0];
        else if (p.axis !== 'y') {
          const line = sketch?.entities.find(e => e.id === p.axis && e.t === 'line'), l = line ? Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]) : 0;
          if (!(l > 1e-9)) throw new FeatureError('Feature.NoAxis');
          a = line.a; d = [(line.b[0] - line.a[0]) / l, (line.b[1] - line.a[1]) / l];
        }
        point = W.at(a); axis = W.dir(d);
      }
      const angle = Math.min(360, Math.abs(ang(p.angle)));
      if (!(angle > 0)) throw new FeatureError('Feature.AnglePositive');
      const second = p.second ? Math.min(360 - angle, Math.abs(ang(p.angle2 || '0'))) : 0, sweep = Math.min(360, angle + second);
      const from = p.symmetric ? -angle / 2 : p.flip ? -angle : -second;
      const bodies = regions.flatMap(r => {
        let face = faceFor(r, r.frame);
        // the part of a profile beyond the axis is left out
        if (r.region && !(p.axis && typeof p.axis === 'object')) {
          if (strict && lostBeyond(r.region.points, a, d, sweep >= 360 - 1e-9)) h.warn('Feature.AxisCut');
          face = halfOf(face, r, a, d, frame);
        }
        if (from) face = { face: k.rotate(face.face, { point: V(point), direction: V(axis) }, from * RAD), names: face.names };
        try { return B.revolve(face, point, axis, sweep >= 360 - 1e-9 ? 360 : sweep, naming(f.id)); } catch { throw new FeatureError('Feature.RevolveFailed'); }
      });
      // turned about something that stands across its plane a profile stays flat
      if (strict && !(volume(bodies) > 1e-9)) throw new FeatureError('Feature.RevolveFailed');
      const z = v3.norm(axis), rel = v3.sub(B.pointOn(B.topo(bodies[0]).faces[0]), point), x = v3.norm(v3.sub(rel, v3.scale(z, v3.dot(rel, z))));
      apply(f.id, bodies, p.op || 'new', p.scope, { o: point, x, y: v3.cross(z, x), n: z });
    },

    hole(f) {
      const p = f.params, sketch = sketchOf(p.sketch);
      const at = h.holePoints(sketch, p);
      if (!at.length) throw new FeatureError('Feature.NoHolePoints');
      const r = len(p.diameter) / 2;
      if (!(r > 0)) throw new FeatureError('Feature.DiameterPositive');
      const through = p.end === 'through', spec = { kind: p.kind || 'simple', r, through, depth: through ? extent() : len(p.depth), tipAngle: through ? 0 : ang(p.tipAngle || '118') };
      if (spec.kind === 'cbore') { spec.cbR = len(p.cbDiameter) / 2; spec.cbDepth = len(p.cbDepth); }
      if (spec.kind === 'csink') { spec.csR = len(p.csDiameter) / 2; spec.csAngle = ang(p.csAngle || '90'); }
      if (!through && !(spec.depth > 0)) throw new FeatureError('Feature.DepthPositive');
      if (strict && !counterFits(spec)) throw new FeatureError('Feature.HoleCounter');
      const pts = holeProfile(spec), curves = pts.map((a, i) => { const b = pts[(i + 1) % pts.length]; return { t: 'line', a, b, name: String(i), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; });
      const s = p.flip ? -1 : 1, fr = sketch.frame, n = v3.scale(fr.n, s);
      const tools = at.map(q => {
        const o = toWorld(fr, q[0], q[1]), half = { o, x: fr.x, y: n, n: v3.cross(fr.x, n) };
        return B.revolve(B.face({ outer: curves, holes: [] }, half), o, n, 360, naming(f.id))[0];
      });
      if (!p.thread) { apply(f.id, tools, 'remove', p.scope); return; }
      const pitch = len(p.pitch);
      if (!(pitch > 0)) throw new FeatureError('Feature.PitchPositive');
      const isWall = (body, i) => { const c = B.faceData(body, i); return c.kind === 'cylinder' && Math.abs(c.r - r) < 1e-6; };
      // it starts at the mouth: which end of the wall that is (every copy of the hole has its axis the same way round)
      const wall = tools[0].names.findIndex((_, i) => isWall(tools[0], i)), length = p.threadLength ? len(p.threadLength) : null, spec2 = { pitch, depth: 0.5413 * pitch, length, flip: !!length && wall >= 0 && v3.dot(B.faceData(tools[0], wall).a, n) > 0, left: !!p.left };
      if (length !== null && !(length > 0)) throw new FeatureError('Feature.DepthPositive');
      if (p.cosmetic) { ctx.threads.set(f.id, spec2); apply(f.id, tools.map(b => tagged(b, b.names.map((_, i) => i).filter(i => isWall(b, i)), f.id)), 'remove', p.scope); return; }
      apply(f.id, tools, 'remove', p.scope);
      ctx.tools.get(f.id).thread = { r, spec: spec2 };
      tap(f.id, { r, spec: spec2 }, p.scope);
    },

    fillet(f) {
      const p = f.params, refs = refsOf(p.edges);
      if (!refs.length) throw new FeatureError('Feature.NoEdges');
      const r = len(p.radius), r2 = p.variable ? len(p.radius2 || p.radius) : 0;
      if (!(r > 0) || (p.variable && !(r2 >= 0))) throw new FeatureError('Feature.RadiusPositive');
      return blend(f, refs, (body, edges) => B.fillet(body, edges.map(edge => ({ edge, radius: p.variable ? (p.flip ? { start: r2, end: r } : { start: r, end: r2 }) : r })), ...namesFor(f.id, body, edges)), h.mesh.fillet);
    },

    chamfer(f) {
      const p = f.params, refs = refsOf(p.edges);
      if (!refs.length) throw new FeatureError('Feature.NoEdges');
      const d1 = len(p.distance), mode = p.mode || 'equal';
      const d2 = mode === 'two' ? len(p.distance2) : mode === 'angle' ? d1 * Math.tan(ang(p.angle || '45') * RAD) : d1;
      if (!(d1 > 0) || !(d2 > 0)) throw new FeatureError('Feature.DistancePositive');
      return blend(f, refs, (body, edges) => {
        const t = B.topo(body);
        // the first distance goes to the face whose name comes first (the same face every time), "flip" swaps them
        const first = e => { const [a, b] = t.sides[e]; return (body.names[a][0] <= body.names[b][0]) !== !!p.flip ? a : b; };
        return B.chamfer(body, edges.map(edge => ({ edge, distance: mode === 'equal' ? d1 : { distance1: d1, distance2: d2, face: first(edge) } })), ...namesFor(f.id, body, edges));
      }, h.mesh.chamfer);
    },

    shell(f) {
      const p = f.params, t = len(p.thickness);
      if (!(t > 0)) throw new FeatureError('Feature.ThicknessPositive');
      const byBody = facesByBody(p.faces, true, h.mesh.shell && (faces => h.mesh.shell({ ...f, params: { ...p, faces } }))), before = new Map([...byBody.values()].map(({ part }) => [part, part.bodies]));
      for (const [body, { part, faces }] of byBody) {
        const { body: whole, from } = apart(B, body), open = from.flatMap((i, n) => (faces.has(i) ? [n] : []));
        // an opening that runs smoothly into a rounded face has no rim the wall could end at: that is said, the thickness is not to blame
        const flows = () => B.topo(body).sides.some(([a, b], i) => b !== undefined && a !== b && faces.has(a) !== faces.has(b) && B.angle(body, i) < 0.01);
        const failed = () => new FeatureError(flows() ? 'Feature.ShellSmooth' : 'Feature.ShellFailed');
        let next;
        try { next = hollow(B, whole, open, p.outward ? -t : t, n => `${f.id}:in:${n}`, i => `${f.id}:x${i}`); } catch {
          // a rounded or beveled edge along a spline cannot be moved inwards by the kernel, whatever the thickness
          throw ['extrusion', 'bspline'].every(s => B.topo(body).faces.some(x => k.surfaceType(x) === s)) ? new FeatureError('Feature.ShellSpline') : failed();
        }
        // a wall that does not fit leaves a body that is wrong or no hollow at all
        const solid = B.properties(body).volume, left = volume(next);
        if (!B.sound(next) || Math.abs(left - solid) < 1e-9 * solid || (!p.outward && left > solid)) throw failed();
        replace(part, body, next);
      }
      // walls that do not touch are parts of their own
      for (const [part, old] of before) { const now = part.bodies; part.bodies = old; put(part, now, f.id); }
    },

    draft(f) {
      const p = f.params, neutral = h.plane(p.neutral), pull = p.flip ? v3.scale(neutral.n, -1) : neutral.n, angle = ang(p.angle);
      for (const [body, { part, faces }] of facesByBody(p.faces, false, faces => h.mesh.draft({ ...f, params: { ...p, faces } }))) {
        if (!faces.size) throw new FeatureError('Feature.NoFaces');
        let next;
        try { next = B.draft(body, [...faces], angle, { pull, origin: neutral.o, normal: neutral.n, more: !strict }, i => `${f.id}:x${i}`); } catch { throw new FeatureError('Feature.DraftFailed'); }
        if (!B.sound(next)) throw new FeatureError('Feature.DraftFailed');
        replace(part, body, next);
      }
    },

    thread(f) {
      const p = f.params, pitch = len(p.pitch);
      if (!(pitch > 0)) throw new FeatureError('Feature.PitchPositive');
      for (const [body, { part, faces }] of facesByBody(p.faces, false, faces => h.mesh.thread({ ...f, params: { ...p, faces } }))) {
        if (![...faces].length || [...faces].some(i => B.faceData(body, i).kind !== 'cylinder')) throw new FeatureError('Feature.NotRound');
        const spec = { pitch, depth: p.depth ? len(p.depth) : null, length: p.length ? len(p.length) : null, flip: !!p.flip, left: !!p.left };
        if (p.cosmetic) { ctx.threads.set(f.id, spec); replace(part, body, [tagged(body, [...faces], f.id)]); } else replace(part, body, cutThread(body, [...faces], { ...spec, pointed: !strict, name: `${f.id}:thread` }));
      }
    },

    rib(f) {
      const p = f.params, sketch = sketchOf(p.sketch), t = len(p.thickness);
      if (!(t > 0)) throw new FeatureError('Feature.ThicknessPositive');
      const targets = p.scope?.length ? h.findParts(p.scope) : ctx.parts.slice();
      if (!targets.length) throw new FeatureError('Feature.NoParts');
      if (targets.some(x => !x.bodies)) return h.mesh.rib(f);
      // the slab on one side of the line, minus the parts: the pieces that are closed in by the parts are the rib
      const all = targets.flatMap(x => x.bodies), L = extent(), fr = sketch.frame, low = { ...fr, o: v3.add(fr.o, v3.scale(fr.n, -t / 2)) };
      const chains = chainsOf(sketch.entities).filter(c => !c.closed);
      if (!chains.length) throw new FeatureError('Feature.NoRibCurve');
      const pieces = [];
      for (const c of chains) {
        const first = c.curves[0], last = c.curves[c.curves.length - 1], away = (from, to) => { const l = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1; return [(to[0] - from[0]) / l, (to[1] - from[1]) / l]; };
        const d0 = away(first.t === 'line' ? first.b : first.mid, first.a), d1 = away(last.t === 'line' ? last.a : last.mid, last.b);
        const A0 = [first.a[0] + d0[0] * L, first.a[1] + d0[1] * L], B0 = [last.b[0] + d1[0] * L, last.b[1] + d1[1] * L], chord = away(first.a, last.b);
        const make = n => {
          const line = (a, b, name) => ({ t: 'line', a, b, name, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }), far = q => [q[0] + n[0] * L, q[1] + n[1] * L];
          const outer = [line(A0, first.a, first.name), ...c.curves, line(last.b, B0, last.name), line(B0, far(B0), 'far'), line(far(B0), far(A0), 'far'), line(far(A0), A0, 'far')];
          const slab = B.extrude(B.face({ outer, holes: [] }, low), v3.scale(fr.n, t), { side: q => (q === 'far' ? 'far' : `${f.id}:${q}`), start: `${f.id}:side`, end: `${f.id}:side2`, other: () => `${f.id}:side` });
          const space = boxOf(slab), met = all.filter(b => touch(B.box(b), space));
          return !met.length ? [] : B.boolean(1, slab, met, i => `${f.id}:x${i}`).filter(b => !b.names.some(m => m.includes('far')));
        };
        const sides = [[-chord[1], chord[0]], [chord[1], -chord[0]]].map(make), size = list => list.reduce((s, b) => s + B.properties(b).volume, 0);
        const best = size(sides[0]) >= size(sides[1]) ? 0 : 1;
        pieces.push(...sides[p.flip ? 1 - best : best]);
      }
      if (!pieces.length) throw new FeatureError('Feature.RibOpen');
      apply(f.id, pieces, 'add', p.scope);
    },

    sweep(f) {
      const p = f.params, regions = regionsOf(p), near = h.middleOf(regions.map(r => (r.region ? { points: r.region.points } : { points: [[0, 0]] })), regions[0].frame), { spine, ways, from } = spineOf(p, near);
      const along = curves => (frame, tag) => {
        const wire = B.wire(curves, frame), names = B.edgeNames(wire, curves, frame);
        for (const o of ways) {
          let r;
          try { r = B.sweep3({ wire, names }, spine, o, { ...naming(f.id), side: n => [`${f.id}:side:${n}`, `${f.id}:side${tag}`] }); } catch { continue; }
          if (!r.length || !r.every(b => B.properties(b).volume > 1e-9 && k.isValid(b.shape))) continue;
          if (strict && r.some(b => crosses(B.mesh(b).positions))) throw new FeatureError('Feature.SweepCrosses');
          return r;
        }
        throw new FeatureError('Feature.SweepFailed');
      };
      if (regions.some(r => !r.region)) throw new FeatureError('Feature.NoSketch');
      const bodies = h.once(['sweep', f.id, regions.map(r => [r.region.outer, r.region.holes, r.frame]), from], () => regions.flatMap(r => {
        const outer = along(r.region.outer)(r.frame, 0);
        const holes = r.region.holes.flatMap((x, i) => along(x)(r.frame, i + 1));
        return holes.length ? B.boolean(1, outer, holes, i => `${f.id}:x${i}`) : outer;
      }));
      apply(f.id, bodies, p.op || 'new', p.scope);
    },

    loft(f) {
      const p = f.params, ids = h.loftSketches(p), profiles = [];
      ids.forEach(id => {
        const s = sketchOf(id), regions = exactFaces(s.entities, loopsOf(s, null), strict);
        const best = regions.map(r => ({ r, a: Math.abs(r.points.reduce((x, q, j) => { const w = r.points[(j + 1) % r.points.length]; return x + q[0] * w[1] - w[0] * q[1]; }, 0)) })).sort((x, y) => y.a - x.a)[0];
        if (!best) throw new FeatureError('Feature.NoProfile');
        profiles.push({ frame: s.frame, outer: best.r.outer, holes: best.r.holes, centre: q => toWorld(s.frame, ...q) });
      });
      const start = p.start === 'normal' ? num(p.startSize || '1') : null, end = p.end === 'normal' ? num(p.endSize || '1') : null, way = p.curves?.length ? h.space.path(p.curves, profiles[0].centre([0, 0])) : null;
      if (p.closed && ids.length < 3) throw new FeatureError('Feature.LoftThree');
      if ((start !== null && !(start > 0)) || (end !== null && !(end > 0))) throw new FeatureError('Feature.LoftStrength');
      const guided = p.closed || way || start !== null || end !== null;
      const through = rings => {
        if (guided) return [loftThrough(B, rings.map((curves, i) => ({ curves, frame: profiles[i].frame })), { closed: !!p.closed, start, end, path: way, side: n => [`${f.id}:side:${n}`, `${f.id}:side`], startName: `${f.id}:start`, endName: `${f.id}:end` })];
        const wires = rings.map((r, i) => B.wire(r, profiles[i].frame)), names = B.edgeNames(wires[0], rings[0], profiles[0].frame);
        return B.loft(wires, names, !p.smooth || ids.length < 3, { side: n => [`${f.id}:side:${n}`, `${f.id}:side`], start: `${f.id}:start`, end: `${f.id}:end`, other: i => `${f.id}:side${i || ''}` }).map(b => { try { return flattened(B, b); } catch { return b; } });
      };
      let bodies;
      try {
        bodies = through(profiles.map(x => x.outer));
        if (strict && bodies.some(b => crosses(B.mesh(b).positions))) throw new FeatureError('Feature.LoftFailed');
        // the holes run through as well when every profile has as many; each one goes to the nearest one of the next profile
        const count = profiles[0].holes.length;
        if (profiles.some(x => x.holes.length !== count)) h.warn('Feature.LoftHoles');
        else if (count) {
          const middle = (x, ring) => x.centre(ring.reduce((m, c) => [m[0] + c.mid[0] / ring.length, m[1] + c.mid[1] / ring.length], [0, 0]));
          const tools = profiles[0].holes.flatMap(first => {
            const rings = [first];
            profiles.slice(1).forEach((x, i) => { const from = middle(profiles[i], rings[i]); rings.push([...x.holes].sort((a, b) => v3.dist(middle(x, a), from) - v3.dist(middle(x, b), from))[0]); });
            return through(rings);
          });
          bodies = B.boolean(1, bodies, tools, i => `${f.id}:x${i}`);
        }
      } catch (e) { if (e instanceof FeatureError) throw e; throw new FeatureError(e?.key || (guided ? 'Feature.LoftFailed' : 'Feature.BodyFailed')); }
      if (!bodies.length) throw new FeatureError('Feature.BodyFailed');
      apply(f.id, bodies, p.op || 'new', p.scope);
    },

    boolean(f) {
      const p = f.params, targets = h.findParts(p.targets), tools = h.findParts(p.tools || []).filter(t => !targets.includes(t));
      if (!targets.length) throw new FeatureError('Feature.NoTargets');
      if ([...targets, ...tools].some(x => !x.bodies)) return h.mesh.boolean(f);
      const other = i => `${f.id}:x${i}`;
      if (p.op === 'union') {
        const all = [...targets, ...tools];
        if (all.length < 2) throw new FeatureError('Feature.TwoParts');
        const next = B.boolean(0, all[0].bodies, all.slice(1).flatMap(x => x.bodies), other);
        if (strict && next.length >= all.reduce((n, x) => n + x.bodies.length, 0)) throw new FeatureError('Feature.NotTouching');
        all.slice(1).forEach(x => { if (targets.includes(x) || !p.keep) h.removePart(x); });
        put(targets[0], next, f.id);
        return;
      }
      if (!tools.length) throw new FeatureError('Feature.NoTools');
      const tool = tools.flatMap(x => x.bodies);
      const made = targets.map(target => B.boolean(p.op === 'intersect' ? 2 : 1, target.bodies, tool, other));
      // like a cut of an extrude that meets nothing: an error, or a warning in models of format 1
      if (made.every((list, i) => (p.op === 'intersect' ? !list.length : unchanged(volume(targets[i].bodies))(volume(list))))) h.noEffect(p.op === 'intersect' ? 'intersect' : 'remove');
      targets.forEach((target, i) => put(target, made[i], f.id));
      if (!p.keep) tools.forEach(h.removePart);
    },

    split(f) {
      const p = f.params, parts = h.findParts(p.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      if (p.by === 'face' || p.by === 'sketch') { surfaces.split(f, parts); return; }
      const frame = h.plane(p.plane), rest = parts.filter(x => !x.bodies);
      let cut = 0;
      for (const part of parts.filter(x => x.bodies)) {
        const name = `${f.id}:cut`, above = B.boolean(2, part.bodies, block(frame.o, frame.n, name), () => name), below = B.boolean(2, part.bodies, block(frame.o, v3.scale(frame.n, -1), name), () => name);
        if (!above.length || !below.length) continue;
        cut++;
        halved(part, above, below, f);
      }
      if (rest.length) { try { h.mesh.split({ ...f, params: { ...p, parts: rest.map(x => x.id) } }); cut++; } catch (e) { if (!cut) throw e; } }
      if (!cut) throw new FeatureError('Feature.NothingToSplit');
    },

    // ---- direct editing: faces of a finished part, whatever feature made them ------------------------------------------------------------------------------------------

    moveface(f) {
      const p = f.params, byBody = facesByBody(p.faces, false);
      const d = len(p.distance) * (p.flip ? -1 : 1);
      if (!d) throw new FeatureError('Feature.DistancePositive');
      for (const [body, { part, faces }] of byBody) {
        let next;
        // a face that shares its name with one that stays cannot be told from it in the result
        const t = B.topo(body), stays = new Set(body.names.flatMap((m, i) => (faces.has(i) ? [] : m))), from = n => (stays.has(n) ? null : [...faces].filter(i => body.names[i].includes(n)).map(i => t.faces[i]));
        const move = (b, list) => { const r = B.offsetFaces(b, list, d, i => `${f.id}:x${i}`); if (!B.sound(r) || !B.farEnough(r, d, from)) throw new Error('moved'); return r; };
        const inParts = () => { const { body: whole, from: old } = apart(B, body); if (whole === body) throw new Error('whole'); return move(whole, old.flatMap((i, n) => (faces.has(i) ? [n] : []))); }, asIs = () => move(body, [...faces]);
        // a wall over a spline goes in parts; a flat face beside one mostly goes as it is
        for (const way of [...faces].some(i => k.surfaceType(t.faces[i]) === 'extrusion') ? [inParts, asIs] : [asIs, inParts]) if (!next) try { next = way(); } catch { /* the other way */ }
        if (!next) throw new FeatureError('Feature.MoveFaceFailed');
        replace(part, body, next);
      }
    },

    deleteface(f) {
      for (const [body, { part, faces }] of facesByBody(f.params.faces, false)) {
        let next;
        try { next = B.removeFaces(body, [...faces], i => `${f.id}:x${i}`); } catch { throw new FeatureError('Feature.DeleteFaceFailed'); }
        // the kernel may fill a whole pocket when only one of its walls was to go: more than was asked for
        const left = new Set(next.flatMap(b => b.names.flat()));
        if (!B.sound(next) || next.reduce((s, b) => s + b.names.length, 0) >= body.names.length || body.names.some((n, i) => !faces.has(i) && !n.some(x => left.has(x)))) throw new FeatureError('Feature.DeleteFaceFailed');
        replace(part, body, next);
      }
    },

    // ---- repeating features: their tools are put in again at the new places -----------------------------------------------------------------------------------------------

    fpattern(f) {
      const p = f.params, kind = p.kind === 'circular' || p.kind === 'curve' ? p.kind : 'linear';
      const first = ctx.tools.get(p.features?.[0])?.bodies[0], box = first && B.box(first);
      repeat(f, h.places(f, kind, box ? box.min.map((v, i) => (v + box.max[i]) / 2) : [0, 0, 0]).map(({ m }) => b => B.transform(b, m)));
    },

    fmirror(f) {
      const frame = h.plane(f.params.plane);
      repeat(f, [b => B.mirror(b, frame.o, frame.n)]);
    },
  };

  /** A reference with the id its part has here ("<feature>.0" is "<feature>"). */
  const named = ref => { const p = h.partOf(ref.part); return p && p.id !== ref.part ? { ...ref, part: p.id } : ref; };
  const refsOf = list => (Array.isArray(list) ? list.filter(r => r && typeof r === 'object') : []);

  /** The features chosen in params.features, their tools moved by each of the moves and put in like the first time. */
  const repeat = (f, moves) => {
    const list = (f.params.features || []).map(id => ({ id, tool: ctx.tools.get(id) }));
    if (!list.length) throw new FeatureError('Feature.NoFeatures');
    if (list.some(x => !x.tool)) throw new FeatureError('Feature.NotRepeatable');
    for (const { id, tool } of list) {
      const copies = moves.flatMap(move => tool.bodies.map(b => { const c = move(b); return B.body(c.shape, c.names.map(n => n.map(x => x.replace(/^[^:]+/, m => `${f.id}/${m}`)))); }));
      const before = ctx.tools.get(f.id);
      apply(f.id, copies, tool.op === 'new' ? 'new' : tool.op, tool.scope);
      // the copies of a tapped hole are tapped too (format 1 left them plain)
      if (tool.thread && strict) tap(`${f.id}/${id}`, tool.thread, tool.scope);
      // a pattern can be repeated itself: all its tools together
      if (before && list[0].id !== id) ctx.tools.set(f.id, { op: tool.op, scope: tool.scope, bodies: [...before.bodies, ...copies] });
    }
  };

  /** Names of the faces a fillet or chamfer makes: after the number of the reference the edge came from. */
  let current = null;
  const namesFor = (fid, body, edges) => {
    const seen = new Map();
    const made = e => {
      const n = current?.get(e) ?? 't', list = seen.get(n) || [];      // t: an edge that was rounded along because it runs on smoothly
      if (!list.includes(e)) list.push(e);
      seen.set(n, list);
      const i = list.indexOf(e);
      return i ? [`${fid}:${n}.${i}`, `${fid}:${n}`] : `${fid}:${n}`;
    };
    return [made, i => `${fid}:c${i}`];
  };

  const blend = (f, refs, make, onMesh) => {
    // edges of meshes stay with the mesh kernel
    const meshRefs = refs.filter(r => { const p = h.partOf(r.part); return p && !p.bodies; });
    if (meshRefs.length) { const result = onMesh({ ...f, params: { ...f.params, edges: meshRefs } }); if (meshRefs.length === refs.length) return result; }
    const { groups, missing } = chosenEdges(refs.filter(r => !meshRefs.includes(r)).map(named));
    if (!groups.size) throw new FeatureError('Feature.EdgesMissing', refs.length);
    for (const [body, { part, edges }] of groups) {
      current = edges;
      let next;
      try { next = make(body, [...edges.keys()]); } catch (e) { console.debug('MatShape: blend', e?.message); throw new FeatureError('Feature.BlendFailed'); } finally { current = null; }
      if (!next.length) throw new FeatureError('Feature.BlendFailed');
      replace(part, body, next);
    }
    if (missing) return { state: 'warn', key: 'Feature.EdgesMissing', args: [missing] };
  };

  /** Face references per body; { part } alone means the whole part (whole: allowed). Faces of meshes go to onMesh. */
  const facesByBody = (list, whole, onMesh) => {
    const refs = refsOf(list).map(named), out = new Map(), mesh = [];
    if (!refs.length) throw new FeatureError('Feature.NoFaces');
    let missing = 0;
    for (const ref of refs) {
      const part = h.partOf(ref.part);
      if (part && !part.bodies) { mesh.push(ref); continue; }
      if (!ref.face) { if (whole && part) for (const body of part.bodies) if (!out.has(body)) out.set(body, { part, faces: new Set() }); if (!part) missing++; continue; }
      // of several faces of one name (copies, the walls of the holes of one feature) the one that was picked; format 1 took all of them
      const one = strict && ref.at ? faceOf(ref) : null, hits = one ? [one] : facesOf(ref);
      if (!hits.length) missing++;
      for (const x of hits) {
        if (!out.has(x.body)) out.set(x.body, { part: x.part, faces: new Set() });
        out.get(x.body).faces.add(x.face);
      }
    }
    if (mesh.length && onMesh) onMesh(mesh);
    else if (mesh.length) throw new FeatureError('Feature.MeshPart');
    if (!out.size && !mesh.length) throw new FeatureError('Feature.FacesMissing', missing || refs.length);
    if (missing) h.warn('Feature.FacesMissing', missing);
    return out;
  };

  /** The part of a face on the side of an axis (in the plane of the sketch) where more of it lies, when it reaches over the axis. */
  const halfOf = (face, r, a, d, frame) => {
    const perp = [-d[1], d[0]], off = q => (q[0] - a[0]) * perp[0] + (q[1] - a[1]) * perp[1], s = r.region.points.map(off), lo = Math.min(...s), hi = Math.max(...s);
    if (lo > -1e-6 || hi < 1e-6) return face;
    const sum = r.region.points.reduce((x, q) => x + off(q), 0), n = sum >= 0 ? perp : [-perp[0], -perp[1]], E = extent();
    const c = [[-E, 0], [E, 0], [E, E], [-E, E]].map(([u, v]) => [a[0] + d[0] * u + n[0] * v, a[1] + d[1] * u + n[1] * v]);
    const half = B.face({ outer: c.map((q, i) => ({ t: 'line', a: q, b: c[(i + 1) % 4], name: 'axis', mid: [(q[0] + c[(i + 1) % 4][0]) / 2, (q[1] + c[(i + 1) % 4][1]) / 2] })), holes: [] }, frame);
    const parts = k.getSubShapes(k.common(face.face, half.face), 'face');
    if (parts.length !== 1) throw new FeatureError('Feature.CrossesAxis');
    return { face: parts[0], names: B.edgeNames(parts[0], [...r.region.outer, ...r.region.holes.flat(), { t: 'line', a: c[0], b: c[1], name: 'axis' }], frame) };
  };

  /** A body whose faces know that they carry a thread that is only drawn: a second name that goes with them through everything that is done to the part (threadMarks). */
  const tagged = (body, faces, fid) => ({ ...body, names: body.names.map((n, i) => (faces.includes(i) ? [...n, `${fid}:thread`] : n)) });

  /** The threads that are only drawn, where they are at the end: [{ fid, part, face, … }] (threads.js, threadMark). */
  const threadMarks = () => (!ctx.threads.size ? [] : ctx.parts.flatMap(part => (part.bodies || []).flatMap(body => body.names.flatMap((names, i) => names.flatMap(n => {
    if (!n.endsWith(':thread')) return [];
    // the copies of a pattern have its id in front, the parts of another studio that of their Derived feature
    let id = n.slice(0, -7);
    while (!ctx.threads.has(id) && id.includes('/')) id = id.slice(id.indexOf('/') + 1);
    const spec = ctx.threads.get(id);
    return spec && !spec.marks && B.faceData(body, i).kind === 'cylinder' ? [{ fid: id, part: part.id, face: names[0], ...threadMark(B, body, i, spec) }] : [];
  })))));

  /** Cuts the threads of a tapped hole into its walls: the faces named after it with the radius of the hole. */
  const tap = (name, { r, spec }, scope) => {
    for (const part of h.targetsOf('remove', scope)) for (const body of part.bodies?.slice() || []) {
      const walls = body.names.map((_, i) => i).filter(i => body.names[i].some(x => x.startsWith(`${name}:`))).filter(i => { const c = B.faceData(body, i); return c.kind === 'cylinder' && !c.out && Math.abs(c.r - r) < 1e-6; });
      if (walls.length) replace(part, body, cutThread(body, walls, { ...spec, pointed: !strict, name: `${name}:thread` }));
    }
  };

  /** Threads into the round faces of a body (threads.js), as errors a person can read. */
  const cutThread = (body, faces, spec) => {
    let out;
    try { out = cutThreads(B, body, faces, { ...spec, over: !strict }); } catch (e) { throw e.key ? new FeatureError(e.key) : new FeatureError('Feature.ThreadFailed'); }
    if (!out.length) throw new FeatureError('Feature.EmptyBody');
    return out;
  };

  /** Where a plane on a face is now: the frame it was picked with, moved into the plane the face lies in today. null: the face is gone or bent. */
  const follow = ref => {
    const hit = faceOf(ref);
    if (!hit) return null;
    const d = B.faceData(hit.body, hit.face);
    return d.kind === 'plane' ? intoPlane(ref.frame, d.o, d.n) : null;
  };

  /** An edge or a corner of a part as a curve or a point of a sketch in a frame; null: gone. */
  const project = (ref, frame) => {
    if (ref.vertex) { const v = vertexOf(ref); return v ? { t: 'point', p: toLocal(frame, v.o).slice(0, 2) } : null; }
    const hit = edgeOf(ref);
    return hit ? B.sketchCurve(B.topo(hit.body).edges[hit.edge], frame) : null;
  };

  /** The point of an edge at a part of its way (0 … 1) and the direction there. */
  const curveAt = (ref, at) => {
    const hit = edgeOf(ref);
    if (!hit) throw new FeatureError('Feature.ReferenceGone');
    const e = B.topo(hit.body).edges[hit.edge], { first, last } = k.curveParameters(e), u = first + (last - first) * at, p = k.curvePointAtParam(e, u), t = k.curveTangent(e, u);
    return { p: [p.x, p.y, p.z], t: [t.x, t.y, t.z] };
  };

  /** The way of a sweep: { spine: its wire, ways: the settings that are tried one after the other until one gives a solid }. */
  const spineOf = (p, near) => {
    // mode 0: the profile turns as little as it can. Mode 1 (Frenet) follows the bend and turns over where an S goes from one bend into the other: never here
    const twist = ang(p.twist || '0'), keep = p.orient === 'keep', along = [1, 0, 2].map(transitionMode => ({ mode: 0, transitionMode }));
    if (!p.curves?.length && !twist && !keep) {
      const path = ctx.sketches.get(p.path);
      if (!path) throw new FeatureError(p.path ? 'Feature.MissingSketch' : 'Feature.NoPath');
      ctx.used.add(p.path);
      const chain = pathFrom(path.entities, toLocal(path.frame, near));
      if (!chain) throw new FeatureError('Feature.NoPath');
      if (chain.rest) h.warn('Feature.PathRest', chain.rest);
      return { from: [chain.curves, path.frame], spine: B.wire(chain.curves, path.frame), ways: along };
    }
    const way = h.space.path(pathRefs(p), near), spine = way.wire(), smooth = way.smooth, { pieces, axis } = way.data(), from = [pieces, axis || null, keep, twist];
    if (keep) return { from, spine, ways: [1, 0, 2].map(transitionMode => ({ mode: 4, transitionMode })) };
    if (twist) {
      if (!smooth) throw new FeatureError('Feature.TwistCorner');
      // a second curve beside the path that turns around it: the profile keeps looking at it
      const n = Math.max(24, Math.ceil(Math.abs(twist) / 10), Math.ceil(way.length / 2)), off = way.length / 10, points = way.frames(Array.from({ length: Math.min(n, 2000) + 1 }, (_, i) => way.length * i / Math.min(n, 2000))).map((x, i, all) => {
        const a = twist * RAD * i / (all.length - 1);
        return v3.add(x.p, v3.add(v3.scale(x.u, off * Math.cos(a)), v3.scale(x.w, off * Math.sin(a))));
      });
      return { from, spine, ways: [false, true].map(curvilinearEquivalence => ({ mode: 3, auxSpine: throughPoints(points, false).wire(), curvilinearEquivalence, transitionMode: 0 })) };
    }
    return { from, spine, ways: way.axis ? [{ mode: 2, up: V(way.axis.d), transitionMode: 0 }, ...along] : along };
  };

  /** A round face to wind something around: { o: the lower end of its axis, d, x, r (there), length, half (cones: degrees, positive where it opens upwards), out }. null: it is not round. */
  const roundOf = ref => {
    const hit = faceOf(ref), d = hit && B.faceData(hit.body, hit.face);
    if (!d || !['cylinder', 'cone'].includes(d.kind)) return null;
    // (the kernel's axis may look down)
    const a = upwards(d.a), [lo, hi] = B.along(hit.body, hit.face, d.o, a), half = (d.half || 0) * (a === d.a ? 1 : -1);
    return { o: v3.add(d.o, v3.scale(a, lo)), d: a, x: d.x, r: d.r + lo * Math.tan(half * RAD), length: hi - lo, half, out: d.out };
  };

  /** The path through edges, curves of sketches and curves of features (paths.js). */
  const path = (refs, x, near, turn) => pathThrough(B, refs, { ...x, edge: ref => { const hit = edgeOf(ref); return hit && B.topo(hit.body).edges[hit.edge]; } }, near, turn);

  /** A smooth curve through points. */
  const throughPoints = (points, closed) => pathOver(k, [points.length === 2 ? k.makeLineEdge(V(points[0]), V(points[1])) : k.interpolatePoints(points.map(V), closed)]);

  /** The curves of a sketch dropped onto faces along the normal of the sketch. Where they meet the faces more than once, the crossing nearest to the sketch counts. */
  const projectedCurve = (sketch, faces) => {
    const groups = facesByBody(faces, false, null), W = world(sketch.frame), n = sketch.frame.n, far = extent(), found = [];
    const targets = [...groups].flatMap(([body, g]) => [...g.faces].map(i => B.topo(body).faces[i]));
    for (const chain of chainsOf(sketch.entities.filter(e => !e.cons && e.t !== 'point'))) for (const c of chain.curves) {
      const wall = k.extrude(k.translate(B.edge(c, W), ...v3.scale(n, -far)), ...v3.scale(n, 2 * far));
      for (const f of targets) found.push(...k.getSubShapes(k.section(f, wall), 'edge'));
    }
    if (!found.length) throw new FeatureError('Feature.ProjectionMisses');
    const all = found.map(edge => { const { first, last } = k.curveParameters(edge); return { edge, d: Math.abs(v3.dot(v3.sub(A(k.curvePointAtParam(edge, (first + last) / 2)), sketch.frame.o), n)) }; }).sort((a, b) => a.d - b.d);
    // the pieces that hang together with the nearest one
    return pathOver(k, all.map(x => x.edge));
  };

  const axisOf = ref => {
    const at = placeOf(ref);
    return at && at.type !== 'vertex' && ['line', 'circle', 'plane', 'cylinder', 'cone', 'sphere', 'torus'].includes(at.kind) ? { o: at.o, d: at.n } : null;
  };

  const surfaces = surfaceFeatures(B, ctx, h, { facesByBody, faceOf, sketchOf, regionsFor: sketch => regionsOf({ sketch }), apply, replace, halved, block, frameOn, extent });
  Object.assign(run, { thicken: surfaces.thicken, replaceface: surfaces.replaceface });

  return { run, put, partBox, faceOf, facesOf, edgeOf, follow, axisOf, roundOf, placeOf, project, curveAt, chosenEdges, path, throughPoints, projectedCurve, threadMarks };
}
