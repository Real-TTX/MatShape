/* MatShape – what the kernel can be asked for: make the parts of a Part Studio, cut them, measure them, intersect them, draw their views, write files. The questions and answers
   are plain data, so the kernel can work in a Web Worker (worker.js) while the page stays responsive; client.js asks. A result stays here until it is released and is named by
   its number; a part by { result, part }. */

import { Engine } from './engine.js';
import { drawingViews } from '../drawing.js';
import { axisOfFace } from '../solids.js';
import { topology } from '../topo.js';
import { references } from './refs.js';
import { v3 } from '../geom.js';
import { massOf, numbersOfMesh } from '../mass.js';
import { faceNumber, outlineOf, overlapsOf, properties, sectionOf } from '../model.js';
import { toStep } from '../step.js';

export class KernelServer {
  constructor(kernel, occ = null) {
    this.engine = new Engine(kernel, occ);
    this.sent = 0;                       // how many names of faces the other side has
    this.meshes = new Map();             // mesh -> its number; the other side keeps a mesh as long as one of its results uses it
    this.nextMesh = 1;
  }

  /** Goes on in the place of a kernel that was stopped: what the page still holds of it keeps its numbers (names of faces, results, meshes), and the features it hung in are left out. */
  resume({ names = [], result = 0, mesh = 0, stuck = [] }) {
    const { engine } = this, again = new Map();
    for (const name of names) {
      const n = again.get(name) || 0;
      again.set(name, n + 1);
      faceNumber(engine.table, name, n);
    }
    this.sent = names.length;
    engine.next = result + 1;
    this.nextMesh = mesh + 1;
    engine.stuck = new Set(stuck);
  }

  /** Answers a question: { value, transfer (buffers that may move over) }. */
  ask(op, args) {
    const fn = this.ops[op];
    if (!fn) throw new Error('unknown: ' + op);
    const transfer = [];
    return { value: fn(args, transfer), transfer };
  }

  part({ result, part }) {
    const p = this.engine.results.get(result)?.parts.find(x => x.id === part);
    if (!p) throw new Error('gone');
    return p;
  }

  partsOf({ result, parts }) {
    const all = this.engine.results.get(result)?.parts || [];
    return parts ? parts.map(id => all.find(p => p.id === id)).filter(Boolean) : all;
  }

  ops = {
    /** The parts, sketches, planes and variables of a Part Studio. A mesh the other side has already is only named. */
    regenerate: ({ content, units }, transfer) => {
      const { engine } = this, started = performance.now(), known = this.known(), r = engine.regenerate(content, units);
      const parts = r.parts.map(p => {
        let id = this.meshes.get(p.mesh);
        if (!id) { id = this.nextMesh++; this.meshes.set(p.mesh, id); }
        const { box, volume, area, centre } = this.numbers(p);
        return { id: p.id, name: p.name, number: p.number, color: p.color, given: p.given, index: p.index, exact: !!p.bodies, meshId: id, mesh: known.has(p.mesh) ? null : this.copy(p.mesh, transfer), box, volume, area, centre };
      });
      const names = engine.table.keys.slice(this.sent), from = this.sent;
      this.sent = engine.table.keys.length;
      return { id: r.id, parts, sketches: r.sketches, planes: r.planes, axes: r.axes, points: r.points, curves: r.curves.map(({ pieces, ...c }) => c), threads: r.threads, places: r.places, variables: r.variables, status: r.status, rollback: r.rollback, names, from, ms: performance.now() - started };
    },

    release: ({ id }) => {
      this.engine.release(id);
      const known = this.known();
      for (const m of this.meshes.keys()) if (!known.has(m)) this.meshes.delete(m);
    },

    /** The cut of parts by a plane: outlines in the plane and triangles that fill them. */
    section: ({ result, parts, frame }) => sectionOf(this.engine.kernel, this.partsOf({ result, parts }), frame),
    /** The shadow of parts on a plane. */
    outline: ({ result, parts, frame }) => outlineOf(this.partsOf({ result, parts }), frame),
    /** The cut of exact parts by a plane as curves of a sketch in this plane (lines, arcs, circles, ellipses, splines). */
    curves: ({ result, parts, frame }) => (this.engine.exact ? this.partsOf({ result, parts }).flatMap(p => (p.bodies || []).flatMap(b => this.engine.exact.sectionCurves(b, frame))) : []),
    overlaps: ({ result }) => overlapsOf(this.partsOf({ result })),

    /** Do instances of an assembly overlap? items: [{ result, part, matrix }] -> [{ a, b, volume }] (positions in the list). */
    interference: ({ items }) => {
      const B = this.engine.exact, parts = items.map(x => this.part(x)), placed = new Map(), found = [];
      const list = parts.map((p, i) => { const m = p.manifold.transform(items[i].matrix); return { m, box: m.boundingBox() }; });
      const exact = i => { if (!placed.has(i)) placed.set(i, parts[i].bodies.map(b => B.transform(b, items[i].matrix))); return placed.get(i); };
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        if ([0, 1, 2].some(i => list[a].box.max[i] <= list[b].box.min[i] || list[b].box.max[i] <= list[a].box.min[i])) continue;
        const both = list[a].m.intersect(list[b].m);
        let volume = both.volume();
        both.delete();
        // the triangles only say whether it is worth asking (of a shaft in a hole of its own size the facets overlap): the volume is that of the exact bodies (the engine frees the placed ones
        // with its next model)
        if (volume > 1e-3 && B && parts[a].bodies && parts[b].bodies) {
          try { volume = B.boolean(2, exact(a), exact(b)).reduce((sum, body) => sum + B.properties(body).volume, 0); } catch { /* the meshes have the last word */ }
        }
        if (volume > 1e-3) found.push({ a, b, volume });
      }
      list.forEach(x => x.m.delete());
      return found;
    },

    /** The views of a drawing (drawing.js): of parts of a result, or of instances of an assembly (items: [{ result, part, name, matrix }]). */
    views: ({ result, parts, items, options }) => drawingViews(this.engine.kernel, items ? items.map(x => this.placed(x)) : this.partsOf({ result, parts }), options, this.engine.exact),

    /** Where references (refs.js) are now: items [{ result, ref }] -> for each a frame with what lies there (placeOf in refs.js), null when it is gone. */
    resolve: ({ items }) => items.map(({ result, ref }) => {
      const r = this.engine.results.get(result), B = this.engine.exact;
      if (!r || !ref) return null;
      const exact = B && references(B, { parts: () => r.parts.filter(p => p.bodies), format: r.format || 1 }).placeOf(ref);
      return exact || this.placeOnMesh(r.parts, ref);
    }),

    /** The shortest distance of two things picked: [{ result, part, face | edge | point }] -> { distance } (null: not known here). */
    distance: ({ a, b }) => {
      const B = this.engine.exact, shape = x => {
        if (x.point) return B.k.makeVertex(...x.point);
        // (a result that was given back meanwhile has no parts any more)
        const [p] = this.partsOf({ result: x.result, parts: [x.part] });
        if (!p?.bodies) return null;
        return x.edge === undefined ? this.faceOf(p, x.face, (body, i) => B.topo(body).faces[i]) : this.edgeOf(p, x.edge, (body, i) => B.topo(body).edges[i]);
      };
      const s = B && shape(a), t = B && shape(b);
      return s && t ? { distance: B.k.distanceBetween(s, t) } : null;
    },

    /** What parts would weigh with a density of 1: [{ volume, area, centre, inertia }] (mass.js). */
    mass: ({ result, parts }) => this.partsOf({ result, parts }).map(p => {
      const B = this.engine.exact, { volume, area } = this.numbers(p);
      if (!p.bodies || !B) return { ...numbersOfMesh(p.mesh.positions), area };
      const { centre, inertia } = massOf(p.bodies.map(b => ({ ...B.properties(b), density: null })));
      return { volume, area, centre, inertia };
    }),

    /** Triangles of parts in another quality (files for printing): [{ positions, … }] in the order of the parts. */
    fine: ({ result, parts, quality }, transfer) => this.partsOf({ result, parts }).map(p => {
      if (!p.bodies) return { positions: this.move(p.mesh.positions, transfer), triangles: p.mesh.triangles };
      const list = p.bodies.map(b => this.engine.exact.mesh(b, quality)), n = list.reduce((s, m) => s + m.triangles, 0), positions = new Float32Array(n * 9);
      let at = 0;
      for (const m of list) { positions.set(m.positions, at); at += m.positions.length; }
      transfer.push(positions.buffer);
      return { positions, triangles: n };
    }),

    /** A STEP file of parts or instances: items: [{ result, part, name, color, matrix? }]. Exact parts keep their surfaces; with a mesh among them everything is written as flat faces.
        open: the names of those whose surface has a gap, so that they are no solids in the file. */
    step: ({ items, title }) => {
      const list = items.map(x => ({ ...x, p: this.part(x) }));
      if (this.engine.exact && list.every(x => x.p.bodies)) return { text: this.engine.exact.step(list.map(x => ({ name: x.name, color: x.color, matrix: x.matrix, bodies: x.p.bodies, key: `${x.result}/${x.part}` })), title), open: [] };
      const open = [];
      const text = toStep(list.map(x => ({ manifold: x.matrix ? this.engine.keep(x.p.manifold.transform(x.matrix)) : x.p.manifold, name: x.name, color: x.color })), title, open);
      return { text, open };
    },

    /** The bodies of a STEP, IGES or BREP file, exact: [{ name, color, brep (bytes) }]. */
    read: ({ bytes, kind }, transfer) => {
      const out = this.engine.exact.read(bytes, kind);
      out.forEach(b => transfer.push(b.brep.buffer));
      return out;
    },
    /** Bytes the features refer to as { blob: number }. */
    blob: ({ id, bytes }) => { this.engine.blobs.set(id, bytes); },
  };

  /** A part at the place of an instance: exact bodies and mesh turned by the matrix (column-major). */
  placed({ result, part, name, matrix }) {
    const p = this.part({ result, part }), { engine } = this;
    if (!matrix) return { id: part, name: name ?? p.name, color: p.color, bodies: p.bodies, get manifold() { return p.manifold; } };
    let solid = null;
    return { id: part, name: name ?? p.name, color: p.color, bodies: p.bodies?.map(b => engine.exact.transform(b, matrix)) || null, get manifold() { return solid ||= engine.keep(p.manifold.transform(matrix)); } };
  }

  // ---- helpers ----------------------------------------------------------------------------------------------------------------------------------------------

  /** The meshes of the results in use: the other side has them. */
  known() {
    const set = new Set();
    for (const r of this.engine.results.values()) for (const p of r.parts) set.add(p.mesh);
    return set;
  }

  numbers(p) {
    p.mesh.numbers ||= properties(p, this.engine.exact);
    return p.mesh.numbers;
  }

  move(array, transfer) { const c = array.slice(); transfer.push(c.buffer); return c; }

  /** A mesh for the other side (the arrays here stay). */
  copy(mesh, transfer) {
    const c = a => (a ? this.move(a, transfer) : undefined);
    return { positions: c(mesh.positions), normals: c(mesh.normals), faceIds: c(mesh.faceIds), triangles: mesh.triangles, exact: !!mesh.exact, edges: { pos: c(mesh.edges.pos), faces: c(mesh.edges.faces), verts: c(mesh.edges.verts), angle: c(mesh.edges.angle), edge: c(mesh.edges.edge), count: mesh.edges.count } };
  }

  /** placeOf for a face of a part that is a mesh (flat or round). */
  placeOnMesh(parts, ref) {
    const nums = this.engine.table.nums, own = parts.find(p => p.id === ref.part);
    if (!ref.face) return null;
    for (const p of own ? [own, ...parts.filter(x => x !== own)] : parts) {
      if (p.bodies) continue;
      const m = p.mesh, tris = [];
      const wanted = new Set([...nums].filter(([key]) => key.split('\u0001')[0] === ref.face).map(([, n]) => n));
      for (let t = 0; t < m.triangles; t++) if (wanted.has(m.faceIds[t])) tris.push(t);
      if (!tris.length) continue;
      const P = t => [0, 1, 2].map(c => [0, 1, 2].map(i => m.positions[t * 9 + c * 3 + i])), number = m.faceIds[tris[0]];
      let area = 0;
      const n = [0, 0, 0], o = [0, 0, 0];
      for (const t of tris) {
        const [a, b, c] = P(t), x = v3.cross(v3.sub(b, a), v3.sub(c, a)), s = v3.len(x) / 2;
        area += s;
        for (let i = 0; i < 3; i++) { n[i] += x[i] / 2; o[i] += (a[i] + b[i] + c[i]) / 3 * s; }
      }
      const mid = v3.scale(o, 1 / (area || 1)), perp = d => v3.norm(v3.cross(Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], d));
      if (v3.len(n) > area * (1 - 1e-4)) { const d = v3.norm(n); return { type: 'face', kind: 'plane', part: p.id, area, o: mid, n: d, x: perp(d) }; }
      const axis = axisOfFace(topology(p.manifold.getMesh()), number);
      if (axis) return { type: 'face', kind: 'cylinder', part: p.id, area, o: v3.add(axis.o, v3.scale(axis.a, (axis.z0 + axis.z1) / 2)), n: axis.a, x: axis.u, r: axis.r, out: axis.outward, length: axis.z1 - axis.z0 };
      return { type: 'face', kind: 'free', part: p.id, area, o: mid, n: v3.norm(v3.len(n) > 1e-9 ? n : [0, 0, 1]), x: perp(v3.norm(v3.len(n) > 1e-9 ? n : [0, 0, 1])) };
    }
    return null;
  }

  /** The body and position of a face number of an exact part (the numbers are given in the order of meshOfBodies in model.js). */
  faceOf(p, number, fn) {
    const seen = new Map(), nums = this.engine.table.nums;
    for (const b of p.bodies) for (let i = 0; i < b.names.length; i++) {
      const name = b.names[i][0], again = seen.get(name) || 0;
      seen.set(name, again + 1);
      if (nums.get(again ? `${name}\u0001${again}` : name) === number) return fn(b, i);
    }
    return null;
  }

  edgeOf(p, number, fn) {
    let base = 0;
    for (const b of p.bodies) {
      const m = this.engine.exact.mesh(b);
      let max = 0;
      for (const e of m.edges.edge) max = Math.max(max, e + 1);
      if (number < base + max) return fn(b, number - base);
      base += max;
    }
    return null;
  }
}
