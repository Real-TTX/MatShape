/* MatShape – features that work with the surfaces of faces: Thicken (faces become a solid), Replace face (a face is moved into another surface) and Split by a face or a sketch.
   features.js hands over what it knows of parts and references (x). */

import { toWorld, v3 } from '../geom.js';
import { chainsOf } from '../curves.js';
import { A, V } from './bodies.js';
import { SMOOTH } from './refs.js';
import { apart } from './spans.js';

/** x: { facesByBody, faceOf, facesOf, sketchOf, regionsFor(sketch id) -> [{ region, frame }], apply, replace, block(o, n, name), frameOn, extent() } of features.js. */
export function surfaceFeatures(B, ctx, h, x) {
  const { k } = B, { FeatureError, len } = h;

  const distanceTo = (face, p) => k.distanceBetween(k.makeVertex(...p), face);
  const cylinder = (c, r, name) => {
    // a round bar along the axis of a face, long enough for everything
    const E = x.extent(), a = v3.sub(c.o, v3.scale(c.a, E)), f = x.frameOn(a, c.a), face = B.face({ outer: [{ t: 'circle', c: [0, 0], r, name: 'c', mid: [r, 0] }], holes: [] }, f);
    return B.extrude(face, v3.scale(c.a, 2 * E), { side: () => name, start: name, end: name, other: () => name });
  };

  // ---- thicken ----------------------------------------------------------------------------------------------------------------------------------------------

  /** Faces of a body in groups that hang together, with the edges around each group: [{ faces, rim: [edge] }]. */
  const patches = (body, chosen) => {
    const t = B.topo(body), left = new Set(chosen), out = [];
    while (left.size) {
      const faces = [left.values().next().value], rim = [];
      left.delete(faces[0]);
      for (let i = 0; i < faces.length; i++) t.sides.forEach((s, e) => {
        if (!s.includes(faces[i])) return;
        const next = s.find(f => f !== faces[i]);
        if (next === undefined) return;
        if (left.has(next)) { left.delete(next); faces.push(next); } else if (!faces.includes(next)) rim.push(e);
      });
      out.push({ faces, rim });
    }
    return out;
  };

  /** One layer on a patch: t to the outside of the body (negative: into it). */
  const layer = (body, { faces, rim }, t, fid, end) => {
    const topo = B.topo(body), shell = faces.length > 1 ? k.sew(faces.map(i => topo.faces[i]), 1e-6) : topo.faces[faces[0]];
    // the walls stand on the edges around the patch and are named after the faces on the other side of these edges
    const walls = rim.map(e => ({ at: B.middle(body, e), name: `${fid}:side:${body.names[topo.sides[e].find(f => !faces.includes(f))][0]}` }));
    const named = shape => B.body(shape, k.getSubShapes(shape, 'face').map(f => {
      const p = B.pointOn(f), near = Math.min(...faces.map(i => distanceTo(topo.faces[i], p)));
      if (near < 1e-5) return [`${fid}:start`];
      const wall = walls.find(w => distanceTo(f, w.at) < 1e-5);
      return wall && near < Math.abs(t) - 1e-5 ? [wall.name] : near > Math.abs(t) - 1e-5 ? [`${fid}:${end}`] : [`${fid}:round`];
    }));
    if (!faces.every(i => B.bendsFor(topo.faces[i], t))) throw new FeatureError('Feature.ThickenFailed');
    const checked = b => { if (!B.sound([b])) throw new FeatureError('Feature.ThickenFailed'); return b; };
    // at a sharp edge between the faces the kernel rounds the outside; where the walls around stand upright the body itself knows the sharp corner (with splines that would take half a minute)
    const corner = !faces.some(i => k.surfaceType(topo.faces[i]) === 'extrusion') && topo.sides.some((s, e) => s.length === 2 && s.every(f => faces.includes(f)) && B.angle(body, e) > SMOOTH);
    if (corner && rim.every(e => Math.abs(B.angle(body, e) - Math.PI / 2) < 1e-6)) {
      try {
        const moved = B.offsetFaces(body, faces, t, () => 'x'), made = t > 0 ? B.boolean(1, moved, [body], () => 'x') : B.boolean(1, [body], moved, () => 'x');
        if (made.length === 1 && B.sound(made)) return checked(named(made[0].shape));
      } catch { /* the rounded one */ }
    }
    const shape = k.thicken(shell, t, 1e-6);
    const solids = k.isSolid(shape) ? [shape] : k.getSubShapes(shape, 'solid');
    if (solids.length !== 1) throw new FeatureError('Feature.ThickenFailed');
    return checked(named(k.getVolume(solids[0]) < 0 ? k.reverseShape(solids[0]) : solids[0]));
  };

  const thicken = f => {
    const p = f.params, t1 = len(p.thickness), t2 = len(p.thickness2 || '0'), s = p.flip ? -1 : 1;
    if (!(t1 >= 0) || !(t2 >= 0) || t1 + t2 < 1e-6) throw new FeatureError('Feature.ThicknessPositive');
    const made = [];
    for (const [solid, { faces }] of x.facesByBody(p.faces, false)) {
      const { body, from } = apart(B, solid);
      for (const patch of patches(body, new Set(from.flatMap((i, n) => (faces.has(i) ? [n] : []))))) {
        let layers;
        try { layers = [[t1, s, 'end'], [t2, -s, 'end2']].filter(([t]) => t > 1e-6).map(([t, side, end]) => layer(body, patch, t * side, f.id, end)); } catch { throw new FeatureError('Feature.ThickenFailed'); }
        made.push(...(layers.length > 1 ? B.boolean(0, [layers[0]], [layers[1]], () => `${f.id}:x`) : layers));
      }
    }
    x.apply(f.id, made, p.op || 'new', p.scope);
  };

  // ---- replace a face -----------------------------------------------------------------------------------------------------------------------------------------

  /** The surface a reference means: { kind: 'plane', o, n } or { kind: 'cylinder', o, a, r }. */
  const surfaceOf = ref => {
    if (!ref) throw new FeatureError('Feature.NoTarget');
    if (ref.kind) { const f = h.plane(ref); return { kind: 'plane', o: f.o, n: f.n }; }
    const hit = x.faceOf(ref);
    if (!hit) throw new FeatureError('Feature.FaceMissing');
    const d = B.faceData(hit.body, hit.face);
    if (d.kind !== 'plane' && d.kind !== 'cylinder') throw new FeatureError('Feature.TargetKind');
    return d;
  };

  /** Points of the edges of a face. */
  const around = (body, i) => { const t = B.topo(body); return t.edges.flatMap((e, n) => { if (!t.sides[n].includes(i)) return []; const { first, last } = k.curveParameters(e); return Array.from({ length: 9 }, (_, j) => A(k.curvePointAtParam(e, first + (last - first) * j / 8))); }); };

  /** How far a point has to go in a direction to reach a surface; null: never. */
  const reach = (s, q, d) => {
    if (s.kind === 'plane') { const c = v3.dot(d, s.n); return Math.abs(c) < 1e-6 ? null : v3.dot(v3.sub(s.o, q), s.n) / c; }
    const flat = v => v3.sub(v, v3.scale(s.a, v3.dot(v, s.a))), w = flat(v3.sub(q, s.o)), e = flat(d), a = v3.dot(e, e), b = v3.dot(w, e), c = v3.dot(w, w) - s.r * s.r, det = b * b - a * c;
    if (a < 1e-12 || det < 0) return null;
    // from inside the way out, from outside the near side
    return (-b + (s.inside ? 1 : -1) * Math.sqrt(det)) / a;
  };

  /** Is there another top in these bodies, one that does not lie in the outline of the faces (their points)? The post that is lowered into its plate would take the plate with it; the bottom of a
      pocket goes with the face around it. */
  const beside = (bodies, n, points, mine) => {
    const x1 = B.perpendicular(n), y1 = v3.cross(n, x1), ways = Array.from({ length: 64 }, (_, i) => v3.add(v3.scale(x1, Math.cos(i * Math.PI / 32)), v3.scale(y1, Math.sin(i * Math.PI / 32)))).map(d => ({ d, far: Math.max(...points.map(p => v3.dot(p, d))) + 1e-4 }));
    return bodies.some(b => b.names.some((m, i) => {
      const d = B.faceData(b, i);
      return d.kind === 'plane' && v3.dot(d.n, n) > 0.5 && !m.some(t => mine.includes(t)) && around(b, i).some(p => ways.some(w => v3.dot(p, w.d) > w.far));
    }));
  };

  const replaceface = f => {
    const p = f.params, target = surfaceOf(p.target), off = len(p.offset || '0') * (p.flip ? -1 : 1);
    for (const [old, { part, faces }] of x.facesByBody(p.faces, false)) {
      if ([...faces].some(i => B.faceData(old, i).kind !== 'plane')) throw new FeatureError('Feature.ReplaceFlat');
      // the faces are followed by a name of their own: another piece of the same top (behind a groove) has the same names
      const mark = ':picked', body = { ...old, names: old.names.map((m, i) => (faces.has(i) ? [...m, mark] : m)) };
      const [first] = faces, n = B.faceData(body, first).n, name = 'new';
      if ([...faces].some(i => v3.dot(B.faceData(body, i).n, n) < 1 - 1e-6)) throw new FeatureError('Feature.ReplaceOneWay');
      const inside = target.kind === 'cylinder' && v3.len(v3.cross(v3.sub(B.pointOn(B.topo(body).faces[first]), target.o), target.a)) < target.r;
      // the surface moved by the distance, away from the body
      const surface = target.kind === 'plane' ? { ...target, o: v3.add(target.o, v3.scale(target.n, off * Math.sign(v3.dot(target.n, n) || 1))) } : { ...target, r: target.r + (inside ? off : -off), inside };
      if (target.kind === 'cylinder' && !(surface.r > 0)) throw new FeatureError('Feature.ReplaceFailed');
      const ways = b => b.names.flatMap((m, i) => (m.includes(mark) ? around(b, i).map(q => reach(surface, q, n)) : [])), missing = ways(body);
      if (missing.includes(null)) throw new FeatureError('Feature.ReplaceMisses');
      /** The body with the faces moved so far that all of them lie on one side of the surface (sign 1: beyond it), with all of their neighbours; null: it does not go. */
      const past = sign => {
        let far = Math.max(...missing.map(v => v * sign));
        if (far < 1e-7) return body;
        for (let i = 0; i < 6; i++) {
          let moved;
          try { moved = B.offsetFaces(body, [...faces], sign * (far * 1.02 + 0.05), () => 'x'); } catch { return null; }
          const still = moved.length === 1 ? Math.max(...ways(moved[0]).map(v => (v === null ? Infinity : v * sign))) : Infinity;
          if (still <= 0) return moved[0];
          if (!Number.isFinite(still)) return null;
          far = far * 1.02 + 0.05 + still * 1.2;
        }
        return null;
      };
      const out = past(1), back = out && past(-1);
      if (!out) throw new FeatureError('Feature.ReplaceFailed');
      const beyond = surface.kind === 'plane' ? x.block(surface.o, v3.scale(surface.n, Math.sign(v3.dot(surface.n, n))), name)
        : inside ? B.boolean(1, x.block(v3.sub(surface.o, v3.scale(n, x.extent())), n, name), cylinder(surface, surface.r, name), () => name) : cylinder(surface, surface.r, name);
      // what goes: of the layer the faces were moved through, the part beyond the surface; where they cannot be moved back far enough, all that hangs on them there
      const over = back && back !== out ? B.boolean(2, B.boolean(1, [out], [back], () => 'x'), beyond, () => name) : B.boolean(2, [out], beyond, () => name).filter(b => b.names.some(m => m.includes(mark)));
      if (!over.length || (!back && beside(over, n, [...faces].flatMap(i => around(body, i)), [mark, name]))) throw new FeatureError('Feature.ReplaceFailed');
      const next = B.boolean(1, [out], over, () => name).map(b => B.body(b.shape, b.names.map(m => (m.includes(name) ? [...old.names[first]] : m.filter(x => x !== mark))))).map(b => B.unify(b));
      if (!next.length) throw new FeatureError('Feature.EmptyBody');
      x.replace(part, old, next);
    }
  };

  // ---- split by a face or a sketch ------------------------------------------------------------------------------------------------------------------------------

  /** Cuts bodies along a face (its whole plane or cylinder; any other face as it is) or along the curves of a sketch: [front, back], two lists of bodies. In front is what lies
      in front of the face, outside of a cylinder or a closed outline, or on the left of an open line. */
  const splitter = p => {
    const name = 'cut';
    const both = (tool, outside) => body => { const [a, b] = [2, 1].map(op => B.boolean(op, [body], tool, () => name)); return outside ? [b, a] : [a, b]; };
    // sheets: [{ faces, way: 1 or -1, which side of them is in front }]
    const along = sheets => body => {
      const r = k.split(body.shape, sheets.flatMap(s => s.faces)), solids = B.solids(r, B.carryByPlace(r, [body]), () => name);
      const front = b => B.topo(b).faces.every((face, i) => {
        // with several lines: in front of all of them that it touches
        if (!b.names[i].includes(name)) return true;
        const at = B.pointOn(face), [near] = sheets.flatMap(s => s.faces.map(g => ({ g, way: s.way, d: distanceTo(g, at) }))).sort((x, y) => x.d - y.d);
        return v3.dot(B.normalAt(b, i, at), normalOf(near.g, at)) * near.way < 0;
      });
      return [solids.filter(front), solids.filter(b => !front(b))];
    };
    const normalOf = (face, at) => { const { u, v } = k.uvFromPoint(face, V(at)); return A(k.surfaceNormal(face, u, v)); };
    if (p.by === 'sketch') {
      const s = x.sketchOf(p.sketch), n = s.frame.n, E = x.extent(), chains = chainsOf(s.entities);
      if (!chains.length) throw new FeatureError('Feature.NoProfile');
      if (chains.every(c => c.closed)) return both(x.regionsFor(p.sketch).flatMap(r => B.extrude(B.face(r.region, { ...r.frame, o: v3.sub(r.frame.o, v3.scale(n, E)) }), v3.scale(n, 2 * E), { side: () => name, start: name, end: name, other: () => name })), true);
      return along(chains.map(c => {
        const faces = k.getSubShapes(k.extrude(k.translate(B.wire(c.curves, s.frame), ...v3.scale(n, -E)), ...v3.scale(n, 2 * E)), 'face');
        // the left of the line: seen at the middle of its first piece
        const [g] = c.curves, [a, b, mid] = [g.a, g.b, g.mid].map(q => toWorld(s.frame, ...q)), first = faces.reduce((x, y) => (distanceTo(y, mid) < distanceTo(x, mid) ? y : x));
        return { faces, way: Math.sign(v3.dot(normalOf(first, mid), v3.cross(n, v3.sub(b, a)))) || 1 };
      }));
    }
    const hit = p.face && x.faceOf(p.face);
    if (!hit) throw new FeatureError(p.face ? 'Feature.FaceMissing' : 'Feature.NoFaces');
    const d = B.faceData(hit.body, hit.face);
    if (d.kind === 'plane') return both(x.block(d.o, d.n, name));
    if (d.kind === 'cylinder') return both(cylinder(d, d.r, name), true);
    return along([{ faces: [B.topo(hit.body).faces[hit.face]], way: 1 }]);
  };

  const split = (f, parts) => {
    const cut = splitter(f.params), named = list => list.map(b => B.body(b.shape, b.names.map(n => (n.includes('cut') ? [`${f.id}:cut`] : n))));
    if (parts.some(q => !q.bodies)) throw new FeatureError('Feature.MeshPart');
    let done = 0;
    for (const part of parts) {
      let halves;
      try { halves = part.bodies.map(cut); } catch { throw new FeatureError('Feature.SplitFailed'); }
      const [front, back] = [0, 1].map(i => named(halves.flatMap(h => h[i])));
      if (!front.length || !back.length) continue;
      done++;
      x.halved(part, front, back, f);
    }
    if (!done) throw new FeatureError('Feature.NothingToSplit');
  };

  return { thicken, replaceface, split };
}
