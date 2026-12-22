/* MatShape – the parametric model: the list of features is run from the top (the "regeneration") and gives the parts, the sketches, the planes and the variables.
   Two kernels: OpenCascade for exact bodies (planes, cylinders, splines …; kernel/features.js on kernel/bodies.js), Manifold (robust booleans of triangle meshes) for bodies that are
   meshes by nature (figures, STL, the 3D generation) and for everything where a browser cannot run OpenCascade. A part is either exact (bodies) or a mesh (manifold); a feature that
   meets both works on meshes. The engine (kernel/engine.js) keeps the kernels, the objects and the state after every feature, so that only what changed is computed again.
   A feature that fails gets an error and is left out; the ones after it still run (they may fail too when they needed it). */

import { evalAngle, evalLength, evalNumber, evalVariable, errorKey, ExprError, isVariableName } from './expr.js';
import { AXES, STANDARD_PLANES, area2, distToEntity, distToSegment, entityPolyline, frameMatrix, lostBeyond, mirrorMatrix, polygonPoints, rectPoints, rotationMatrix, toLocal, toWorld, upright, v3 } from './geom.js';
import { findRegions, sketchLoops } from './regions.js';
import { intoPlane, planeFrom } from './planes.js';
import { placesOf } from './feature-patterns.js';
import { pathRefs, spaceFeatures } from './feature-space.js';
import { derivedFeature, sourceMark } from './feature-derived.js';
import { configured } from './configure.js';
import { UNITS } from './util.js';
import { CONSTRAINTS, constraintsOf, solveSketch } from './sketchsolve.js';
import { distToSegment3, topology } from './topo.js';
import { blendTools } from './blend.js';
import { unpackArray } from './step.js';
import { axisOfFace, counterFits, holeProfile, loftMesh, loftRings, offsetVertices, pathFrames, sweepMesh, threadTool } from './solids.js';
import { crosses } from './crossing.js';
import { figureMeshes } from './figure.js';
import { brepFeatures } from './kernel/features.js';
import { colourOf, lookOf, numbersOf } from './part-look.js';
import { settleTexts } from './sketch-text.js';

/** The face numbers the model gives (every triangle carries one); smaller numbers are ones the kernel made itself. */
export const FACE_BASE = 1 << 20;
/** The number of a face name in a table { keys, nums }; several faces of one name (copies: again) have a number each. */
export function faceNumber(table, key, again = 0) {
  const id = again ? `${key}\u0001${again}` : key;
  let n = table.nums.get(id);
  if (n === undefined) { n = FACE_BASE + table.keys.length; table.keys.push(key); table.nums.set(id, n); }
  return n;
}
/** Edges flatter than this (radians between the normals) are tangent edges: they cannot be rounded and are left out of drawings. */
const TANGENT = 0.05;

let kernelPromise = null;

/** The geometry kernel (loaded once). */
export function loadKernel() {
  if (!kernelPromise) {
    kernelPromise = import('/lib/manifold/manifold.js').then(async m => {
      const wasm = await m.default();
      wasm.setup();
      return wasm;
    });
  }
  return kernelPromise;
}

/** The kinds of features and their default parameters. */
export const FEATURES = {
  sketch: { icon: 'sketch', params: () => ({ plane: { kind: 'std', name: 'top' }, entities: [] }) },
  plane: { icon: 'plane', params: () => ({ base: { kind: 'std', name: 'top' }, offset: '10', flip: false }) },
  // axes and points to build on (feature-datum.js says which kind takes what)
  axis: { icon: 'axis', params: () => ({ kind: 'line', ref: null, points: [], base: null, base2: null, point: null, flip: false }) },
  point: { icon: 'datum-point', params: () => ({ kind: 'point', point: { origin: true }, dx: '0', dy: '0', dz: '0', ref: null, points: [], at: '0.5', curve: null, axis: 'z', base: null }) },
  // curves in space (feature-curves.js, feature-space.js): paths of sweeps and patterns
  helix: { icon: 'helix', params: () => ({ kind: 'face', face: null, circle: null, axis: 'z', radius: '10', full: true, by: 'pitchturns', pitch: '5', turns: '5', height: '25', taper: '0', start: '0', left: false, flip: false }) },
  curve: { icon: 'curve', params: () => ({ kind: 'points', points: [], closed: false, curves: [], sketch: null, faces: [] }) },
  extrude: { icon: 'extrude', params: () => ({ sketch: null, profiles: null, depth: '10', end: 'blind', flip: false, op: 'new', scope: null }) },
  revolve: { icon: 'revolve', params: () => ({ sketch: null, profiles: null, axis: 'y', angle: '360', symmetric: false, flip: false, op: 'new', scope: null }) },
  boolean: { icon: 'boolean', params: () => ({ op: 'union', targets: [], tools: [], keep: false }) },
  transform: { icon: 'move', params: () => ({ parts: [], dx: '0', dy: '0', dz: '0', axis: 'z', angle: '0', copy: false }) },
  mirror: { icon: 'mirror', params: () => ({ parts: [], plane: { kind: 'std', name: 'right' }, merge: true }) },
  lpattern: { icon: 'pattern-linear', params: () => ({ parts: [], dir: 'x', flip: false, distance: '20', count: '3', spacing: 'each', second: false, dir2: 'y', flip2: false, distance2: '20', count2: '2', spacing2: 'each', merge: false, skip: [] }) },
  cpattern: { icon: 'pattern-circular', params: () => ({ parts: [], axis: 'z', count: '6', angle: '360', spacing: 'equal', flip: false, merge: false, skip: [] }) },
  // parts of another Part Studio of the model: source its tab, configuration one of its variants, parts their ids there (none: all)
  derived: { icon: 'derived', params: () => ({ source: null, configuration: null, parts: [], dx: '0', dy: '0', dz: '0', axis: 'z', angle: '0' }) },
  curvepattern: { icon: 'pattern-curve', params: () => ({ parts: [], curves: [], count: '5', spacing: 'equal', distance: '10', keep: false, merge: false, skip: [] }) },
  split: { icon: 'split', params: () => ({ parts: [], by: 'plane', plane: { kind: 'std', name: 'top' }, face: null, sketch: null, keep: 'both' }) },
  thicken: { icon: 'thicken', params: () => ({ faces: [], thickness: '2', thickness2: '0', flip: false, op: 'new', scope: null }) },
  // direct editing (exact bodies): faces: [{ part, face, at }]
  replaceface: { icon: 'replace-face', params: () => ({ faces: [], target: null, offset: '0', flip: false }) },
  moveface: { icon: 'move-face', params: () => ({ faces: [], distance: '2', flip: false }) },
  deleteface: { icon: 'delete-face', params: () => ({ faces: [] }) },
  // repeating features: what they added or took away is put in again at the other places
  fpattern: { icon: 'pattern-feature', params: () => ({ features: [], kind: 'linear', dir: 'x', flip: false, distance: '20', count: '3', second: false, dir2: 'y', flip2: false, distance2: '20', count2: '2', spacing2: 'each', axis: 'z', angle: '360', curves: [], keep: false, skip: [] }) },
  fmirror: { icon: 'mirror-feature', params: () => ({ features: [], plane: { kind: 'std', name: 'right' } }) },
  deletepart: { icon: 'delete-part', params: () => ({ parts: [] }) },
  variable: { icon: 'variable', params: () => ({ name: '', value: '10 mm' }) },
  // edges: [{ part, faces: [face, face], at }] an edge (by the names of its two faces, at = where it was picked), { part, face } every edge of a face, { part } every edge of a part
  fillet: { icon: 'fillet', params: () => ({ edges: [], radius: '2' }) },
  chamfer: { icon: 'chamfer', params: () => ({ edges: [], mode: 'equal', distance: '1', distance2: '2', flip: false }) },
  // hole: at every point (and circle centre) of a sketch, into the material (against the normal of the sketch plane)
  hole: { icon: 'hole', params: () => ({ sketch: null, kind: 'simple', diameter: '6', end: 'through', depth: '10', cbDiameter: '11', cbDepth: '6', csDiameter: '12', csAngle: '90', tipAngle: '118', flip: false, thread: false, pitch: '1', threadLength: '', cosmetic: true, scope: null }) },
  // shell: faces (refs like the edges of a fillet: { part, face }) are opened, the rest becomes a wall; { part } alone: a closed hollow part
  shell: { icon: 'shell', params: () => ({ faces: [], thickness: '2' }) },
  rib: { icon: 'rib', params: () => ({ sketch: null, thickness: '3', flip: false, scope: null }) },
  sweep: { icon: 'sweep', params: () => ({ sketch: null, profiles: null, path: null, curves: [], orient: 'path', twist: '0', op: 'new', scope: null }) },
  loft: { icon: 'loft', params: () => ({ sketches: [], smooth: true, closed: false, start: 'free', startSize: '1', end: 'free', endSize: '1', curves: [], op: 'new', scope: null }) },
  draft: { icon: 'draft', params: () => ({ faces: [], neutral: { kind: 'std', name: 'top' }, angle: '3', flip: false }) },
  thread: { icon: 'thread', params: () => ({ faces: [], pitch: '1.5', depth: '', length: '', flip: false, left: false, cosmetic: true }) },
  // import: bodies of a STEP, IGES, BREP or STL file or of the 3D generation, kept as meshes (base64 of the arrays: p positions, i indices, f the face of the source
  // per triangle; kept: the faces are final, also a single one)
  import: { icon: 'upload', params: () => ({ file: '', bodies: [] }) },
  // figure: a free form of building blocks that melt into each other (figure.js); each group is a part in its colour
  figure: { icon: 'figure', params: () => ({ scale: '1', detail: 'normal', flat: true, parts: [{ name: 'Figure', color: '#3cb764', smooth: 3, blocks: [{ t: 'ellipsoid', c: [0, 0, 14], r: [10, 8, 14] }, { t: 'sphere', c: [0, -1, 33], r: 8 }] }] }) },
};

class FeatureError extends Error {
  constructor(key, ...args) { super(key); this.key = key; this.args = args; }
}

/** A part while the features run: exact bodies ([{ shape, names }], see kernel/bodies.js) or a mesh (Manifold). Reading .manifold of an exact part gives its triangles. */
class Part {
  constructor(id, body, created, info, solidOf) {
    this.id = id; this.created = created; this.info = info; this.solidOf = solidOf;
    if (Array.isArray(body)) this.bodies = body; else this.manifold = body;
  }
  get manifold() { return this.bodies ? this.solidOf(this.bodies) : this.solid; }
  set manifold(m) { this.solid = m; this.bodies = null; }
  copy() { return new Part(this.id, this.bodies || this.solid, this.created, this.info, this.solidOf); }
}

/** Runs the features; returns the result (free it with dispose when it is replaced). engine: the exact kernel and the states kept between runs (kernel/engine.js); without it
    everything is made of meshes. */
export function regenerate(kernel, content, units = 'mm', engine = null) {
  const arena = [];
  try { return build(kernel, content, units, engine, arena); } catch (e) { dispose({ arena }); throw e; }
}

/** chain: the Part Studios this one is made for (a Derived feature); then the parts are given as they are, without triangles for the view. */
function build(kernel, content, units, engine, arena, chain = null) {
  const { CrossSection, Manifold, Mesh } = kernel;
  content = configured(content);           // the variant that is shown (configure.js)
  const keep = obj => { if (engine) engine.keep(obj); else arena.push(obj); return obj; };
  const unit = UNITS[units] || 1;
  const exact = engine?.exact || null;
  const table = engine?.table || { keys: [], nums: new Map() };

  const ctx = {
    parts: [],               // { id, manifold, created }
    sketches: new Map(),     // fid -> { frame, entities, loops }
    planes: new Map(),       // fid -> { frame }
    axes: new Map(),         // fid -> { o, d }
    points: new Map(),       // fid -> { o }
    curves: new Map(),       // fid -> { pieces, closed, points } curves in space (feature-curves.js)
    places: new Map(),       // fid -> [{ key, at, skipped }]: where a pattern has its copies, for the marks in its dialog
    threads: new Map(),      // fid -> { pitch, depth, … }: threads that are only drawn; their faces carry the name "<fid>:thread"
    variables: {},
    status: {},
    created: 0,
    used: new Set(),         // sketches used by a later feature
    faceKeys: table.keys,    // face number - FACE_BASE -> the name of the face
    faceNums: table.nums,    // the name of a face -> its number
    tools: new Map(),        // fid -> { op, bodies, scope }: the exact bodies a feature put in (for repeating features)
    pieces: new Map(),       // fid -> the ids of the parts it made, in their order (several bodies of one feature)
    format: content.format || 1,
    warnings: [],            // what the running feature has to say although it worked
  };
  const strict = ctx.format >= 2;
  /** Something is not as it was asked for, but the feature works: shown on it in the list. */
  const warn = (key, ...args) => { if (!ctx.warnings.some(w => w.key === key)) ctx.warnings.push({ state: 'warn', key, args }); };

  // ---- the names of the faces: every triangle of a new body is given the number of its face; the kernel keeps them through all operations
  const faceNum = (key, again) => faceNumber(table, key, again);
  const keyOf = n => (n >= FACE_BASE ? ctx.faceKeys[n - FACE_BASE] : `?${n}`);
  /** A copy of a body whose triangles carry the face numbers labelOf(centre, normal, number before) names (null keeps the number). */
  const labelled = (manifold, labelOf) => {
    const mesh = manifold.getMesh();
    const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts, before = mesh.faceID;
    const ids = new Uint32Array(tv.length / 3);
    for (let t = 0; t < ids.length; t++) {
      const a = tv[t * 3] * np, b = tv[t * 3 + 1] * np, c = tv[t * 3 + 2] * np;
      const A = [vp[a], vp[a + 1], vp[a + 2]], B = [vp[b], vp[b + 1], vp[b + 2]], C = [vp[c], vp[c + 1], vp[c + 2]];
      const n = v3.norm(v3.cross(v3.sub(B, A), v3.sub(C, A)));
      const key = labelOf([(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3], n, before?.[t] ?? 0);
      ids[t] = key === null ? before?.[t] ?? 0 : faceNum(key);
    }
    const options = { numProp: np, vertProperties: vp, triVerts: tv, faceID: ids };
    if (mesh.mergeFromVert?.length) { options.mergeFromVert = mesh.mergeFromVert; options.mergeToVert = mesh.mergeToVert; }
    return keep(new Manifold(new Mesh(options)));
  };
  /** A body after it was moved to its place. Meshes are single precision: 12.7 comes out as 12.69999981 on one body and 12.7 on the other, and two bodies that should share a face have a
      gap between them. So coordinates within that noise of a ten-thousandth of a millimetre are put on it. */
  const placed = manifold => {
    keep(manifold);
    const mesh = manifold.getMesh(), np = mesh.numProp, vp = mesh.vertProperties.slice();
    for (let i = 0; i < vp.length; i += np) for (let c = 0; c < 3; c++) { const x = vp[i + c], r = Math.round(x * 1e4) / 1e4; if (Math.abs(x - r) <= Math.max(1e-6, Math.abs(x) * 2.4e-7)) vp[i + c] = r; }
    const options = { numProp: np, vertProperties: vp, triVerts: mesh.triVerts, faceID: mesh.faceID };
    if (mesh.mergeFromVert?.length) { options.mergeFromVert = mesh.mergeFromVert; options.mergeToVert = mesh.mergeToVert; }
    const out = keep(new Manifold(new Mesh(options)));
    return out.status() === 'NoError' && !out.isEmpty() ? out : manifold;
  };
  /** The face of a side of an extrude or revolve: the sketch entity (a side of a rectangle or polygon) the point is next to. */
  const sideOf = (entities, q) => {
    let best = Infinity, key = '';
    for (const e of entities) {
      if (e.t === 'rect' || e.t === 'polygon') {
        const pts = e.t === 'rect' ? rectPoints(e) : polygonPoints(e);
        pts.forEach((p, k) => { const d = distToSegment(q, p, pts[(k + 1) % pts.length]); if (d < best) { best = d; key = `${e.id}.${k}`; } });
      } else {
        const d = distToEntity(q, e);
        if (d < best) { best = d; key = e.id; }
      }
    }
    return key;
  };
  const profileEntities = sketch => sketch.entities.filter(e => !e.cons && e.t !== 'point');

  const features = content.features || [];
  const rollback = Number.isInteger(content.rollback) ? content.rollback : features.length;

  const len = text => {
    try { return evalLength(text, ctx.variables, unit, ctx.format); } catch (e) { throw exprFail(e); }
  };
  const ang = text => {
    try { return evalAngle(text, ctx.variables, unit, ctx.format); } catch (e) { throw exprFail(e); }
  };
  const num = text => {
    try { return evalNumber(text, ctx.variables, unit, ctx.format); } catch (e) { throw exprFail(e); }
  };
  const exprFail = e => {
    if (!(e instanceof ExprError)) return e;
    const [key, ...args] = errorKey(e);
    return new FeatureError(key, ...args);
  };

  const plane = ref => {
    if (!ref) throw new FeatureError('Feature.NoPlane');
    if (ref.kind === 'std' && STANDARD_PLANES[ref.name]) return STANDARD_PLANES[ref.name];
    if (ref.kind === 'plane') { const p = ctx.planes.get(ref.id); if (!p) throw new FeatureError('Feature.MissingPlane'); return p.frame; }
    if (ref.kind === 'face' && ref.frame) {
      // a plane on a face goes where the face is now; when it is gone (or bent), it stays where it was picked
      if (!ref.face) return ref.frame;
      const now = ops?.follow(ref) || followMesh(ref);
      if (!now) warn('Feature.PlaneFaceGone');
      return now || ref.frame;
    }
    throw new FeatureError('Feature.NoPlane');
  };
  /** The plane of a face of a mesh part: the frame it was picked with, moved into the plane of the triangles of this name today (the ones nearest to where it was picked). */
  const followMesh = ref => {
    const own = ctx.parts.find(p => p.id === ref.part), order = own ? [own, ...ctx.parts.filter(p => p !== own)] : ctx.parts;
    for (const part of order) {
      if (part.bodies || !hasFace(part, ref.face)) continue;
      const topo = topology(part.manifold.getMesh()), n = ctx.faceNums.get(ref.face), f = ref.frame, at = ref.at || f.o;
      let best = null, dist = Infinity;
      for (let t = 0; t < topo.numTri; t++) {
        if (topo.fid[t] !== n) continue;
        const m = topo.normal(t), c = topo.P(topo.tv[t * 3]), d = Math.abs(v3.dot(v3.sub(at, c), m)) + 1e-3 * v3.dist(at, c) + (v3.dot(m, f.n) < 0.5 ? 1e6 : 0);
        if (d < dist) { dist = d; best = { m, c }; }
      }
      return best && v3.dot(best.m, f.n) > 0.5 ? intoPlane(f, best.c, best.m) : null;
    }
    return null;
  };

  /** A direction with a point: x, y, z of the world, a straight or round edge, a flat (its normal) or round face (its axis): { o, d }. */
  const axis = ref => {
    if (typeof ref === 'string') return { o: [0, 0, 0], d: AXES[ref] || AXES.z };
    if (ref?.kind === 'axis') { const a = ctx.axes.get(ref.id); if (!a) throw new FeatureError('Feature.MissingAxis'); return a; }
    if (ref?.sketch) {
      // a line of a sketch, or a circle: the axis through its centre
      const s = ctx.sketches.get(ref.sketch), e = s?.entities.find(x => x.id === ref.entity);
      if (e?.c && e.r > 0) return { o: toWorld(s.frame, ...e.c), d: s.frame.n };
      if (e?.t !== 'line') throw new FeatureError('Feature.NoAxis');
      const a = toWorld(s.frame, ...e.a), b = toWorld(s.frame, ...e.b);
      if (v3.dist(a, b) < 1e-9) throw new FeatureError('Feature.NoAxis');
      return { o: a, d: v3.norm(v3.sub(b, a)) };
    }
    const found = ref && ops?.axisOf(ref);
    if (found) return found;
    throw new FeatureError(ref && !ops ? 'Feature.NeedsExact' : 'Feature.NoAxis');
  };

  /** The matrix of a turn about an axis through a point. */
  const rotation = (d, degrees, o = [0, 0, 0]) => rotationMatrix(d, degrees, o);

  /** The parts of a list of ids. "<feature>.0" and "<feature>" both mean its first body, "<feature>.<n>" its n-th one (the ids of format 1, which the assistant still writes). */
  const partOf = id => {
    const direct = ctx.parts.find(p => p.id === id);
    if (direct || !strict) return direct;
    const m = /^([^.~]+)\.(\d+)$/.exec(String(id)), list = m && ctx.pieces.get(m[1]);
    return list ? ctx.parts.find(p => p.id === list[Number(m[2])]) : undefined;
  };
  const findParts = ids => {
    const found = [...new Set((ids || []).map(partOf).filter(Boolean))], gone = new Set((ids || []).filter(id => !partOf(id))).size;
    if (gone && found.length) warn('Feature.PartsMissing', gone);
    return found;
  };

  // info: the name and colour a feature gives its part (a group of a figure), used unless the person gave their own
  const newPart = (id, body, info = null) => {
    ctx.created++;
    ctx.parts.push(new Part(id, body, ctx.created, info, meshed));
  };
  /**
   * The new parts of several bodies of one feature. Format 1 numbers them in the order they come. From format 2 on the first one keeps the id of the feature and the others are
   * named after the sketch entity they were made of, so that a part stays the same part when the bodies are moved past each other or another one is added.
   */
  const newParts = (fid, list, namesOf) => {
    if (!strict) { list.forEach((body, i) => newPart(list.length === 1 ? fid : `${fid}.${i}`, body)); return; }
    const sketch = ctx.sketches.get(features.find(f => f.id === fid)?.params?.sketch), order = new Map((sketch?.entities || []).map((e, i) => [e.id, i]));
    const made = list.map((body, i) => {
      let rank = Infinity, tag = String(i);
      for (const n of list.length > 1 ? namesOf(body) : []) {
        const id = n.startsWith(`${fid}:`) ? n.slice(fid.length + 1).replace(/^side:/, '') : '', e = order.has(id) ? id : id.replace(/\.[^.]*$/, '');
        if (order.has(e) && order.get(e) < rank) { rank = order.get(e); tag = e; }
      }
      return { body, rank, tag, i };
    }).sort((a, b) => a.rank - b.rank || a.i - b.i);
    const ids = made.map((x, i) => (i ? `${fid}.${x.tag}` : fid)).map((id, i, all) => { const again = all.slice(0, i).filter(x => x === id).length; return again ? `${id}-${again + 1}` : id; });
    made.forEach((x, i) => newPart(ids[i], x.body));
    ctx.pieces.set(fid, ids);
  };
  const namesOfMesh = m => [...new Set(m.getMesh().faceID)].map(keyOf);
  /** A part that fell apart: from format 2 on every piece is a part of its own (the largest one stays the part), before it was one part of several bodies. */
  const pieceIds = (part, fid, n) => Array.from({ length: n - 1 }, (_, i) => `${part.id}~${fid}${i ? '.' + (i + 1) : ''}`);
  const bySize = (list, sizeOf, placeOf) => {
    // copies are equally large, and the last digits of a box are noise: they must not decide which of them stays the part
    const place = (a, b) => [0, 1, 2].map(i => a[i] - b[i]).find(d => Math.abs(d) > 1e-4) || 0;
    return list.map(x => ({ x, v: sizeOf(x), p: placeOf(x) })).sort((a, b) => (Math.abs(a.v - b.v) > 1e-6 * Math.max(a.v, b.v) ? b.v - a.v : place(a.p, b.p))).map(o => o.x);
  };
  /** No crumb: where round faces of two meshes nearly meet, the corners of one stick out of the other. */
  const solid = m => { const v = m.volume(); return v > 1e-9 && (v > 1 || 2 * v / m.surfaceArea() > 0.04); };
  const putMesh = (part, next, fid) => {
    if (next.isEmpty()) { removePart(part); return; }
    if (strict) {
      const pieces = next.decompose().map(keep).filter(solid);
      if (pieces.length > part.manifold.decompose().map(keep).length) {
        const [first, ...rest] = bySize(pieces, m => m.volume(), m => m.boundingBox().min), ids = pieceIds(part, fid, pieces.length);
        part.manifold = first;
        rest.forEach((m, i) => newPart(ids[i], m, part.info));
        return;
      }
    }
    part.manifold = next;
  };

  /** The mesh of exact bodies as the mesh kernel wants it, its triangles with the numbers of the faces (made once per body). */
  const meshed = bodies => {
    const list = bodies.map(b => {
      if (b.solid) return b.solid;
      for (const quality of [{}, { angle: 0.12 }]) {
        const m = exact.mesh(b, quality), nums = b.names.map(n => faceNum(n[0]));
        const mesh = new Mesh({ numProp: 3, vertProperties: m.positions, triVerts: Uint32Array.from({ length: m.triangles * 3 }, (_, i) => i), faceID: Uint32Array.from(m.face, f => nums[f]) });
        mesh.merge();
        const solid = keep(new Manifold(mesh));
        if (solid.status() === 'NoError' && !solid.isEmpty()) { b.solid = solid; return solid; }
      }
      throw new FeatureError('Feature.BodyFailed');
    });
    return list.length === 1 ? list[0] : keep(Manifold.compose(list));
  };

  /** A copy of a part moved by a matrix (column-major; mirror: { o, n } instead), as the body of a new part. */
  const moved = (part, matrix, mirror = null) => {
    if (part.bodies) return part.bodies.map(b => (mirror ? exact.mirror(b, mirror.o, mirror.n) : exact.transform(b, matrix)));
    return placed(part.manifold.transform(matrix));
  };
  /** A part united with copies of itself. */
  const merged = (part, copies, fid) => {
    if (part.bodies) ops.put(part, exact.boolean(0, part.bodies, copies.flat(), i => `${fid}:x${i}`), fid);
    else putMesh(part, keep(Manifold.union([part.manifold, ...copies])), fid);
  };
  const shifted = d => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1];

  const removePart = part => { ctx.parts = ctx.parts.filter(p => p !== part); };

  const boxesTouch = (a, b) => {
    const A = a.boundingBox(), B = b.boundingBox();
    const eps = 1e-6;
    for (let i = 0; i < 3; i++) {
      if (A.max[i] < B.min[i] - eps || B.max[i] < A.min[i] - eps) return false;
    }
    return true;
  };

  /** Does a body really hang together with another one? Their boxes may touch without it. (Format 1 went by the boxes.) */
  const joins = (a, b) => {
    if (!boxesTouch(a, b)) return false;
    if (!strict) return true;
    const count = m => m.decompose().map(keep).length;
    return count(keep(a.add(b))) < count(a) + count(b);
  };
  /** Did cutting or intersecting change anything? Format 1 did not ask: such a feature works there, but says so. */
  const noEffect = op => {
    const key = op === 'remove' ? 'Feature.NothingToRemove' : 'Feature.NothingToIntersect';
    if (strict) throw new FeatureError(key);
    warn(key);
  };

  /** Puts a new body into the Part Studio the way the operation says. */
  const apply = (fid, body, op, scope) => {
    if (body.isEmpty()) throw new FeatureError('Feature.EmptyBody');
    const targets = targetsOf(op, scope), joined = op === 'add' ? targets.filter(p => joins(p.manifold, body)) : [];
    if (op === 'new' || (op === 'add' && !joined.length)) { newParts(fid, body.decompose().map(keep), namesOfMesh); return; }
    if (op === 'add') {
      joined[0].manifold = keep(Manifold.union([...joined.map(p => p.manifold), body]));
      joined.slice(1).forEach(removePart);
      return;
    }
    const met = targets.filter(p => boxesTouch(p.manifold, body)).map(p => ({ p, next: keep(op === 'remove' ? p.manifold.subtract(body) : p.manifold.intersect(body)) }));
    if (!met.length && (op === 'remove' || !targets.length)) throw new FeatureError(op === 'remove' ? 'Feature.NothingToRemove' : 'Feature.NothingToIntersect');
    // nothing in common with any part: all of them would be gone (in format 1 they were)
    if (strict && op === 'intersect' && met.every(x => x.next.isEmpty())) noEffect(op);
    let changed = 0;
    if (op === 'intersect') for (const p of targets) if (!met.some(x => x.p === p)) { removePart(p); changed++; }
    for (const { p, next } of met) {
      const before = p.manifold.volume();
      if (Math.abs(next.volume() - before) > 1e-7 * before + 1e-9) changed++;
      else if (strict) continue;
      putMesh(p, next, fid);
    }
    if (!changed) noEffect(op);
  };
  /** The parts a feature works on: the chosen ones, or all. */
  const targetsOf = (op, scope) => {
    if (!scope?.length) return ctx.parts.slice();
    const found = findParts(scope);
    if (!found.length && op !== 'new') warn('Feature.PartsMissing', scope.length);
    return found;
  };

  /** The chosen regions of a sketch. None chosen: all – from format 2 on without the ones that lie loose in another one (the holes of a plate). */
  const regionsOf = (sketch, profiles) => {
    if (!profiles?.length) return strict ? sketch.loops.filter(l => !l.inner) : sketch.loops;
    const { loops, missing } = findRegions(sketch.loops, profiles);
    if (missing && loops.length) warn('Feature.ProfilesMissing', missing);
    return loops;
  };

  /** The cross-section of regions of a sketch; map: into other coordinates. */
  const crossSection = (loops, map = null) => {
    // from format 2 on a region has its holes; before, regions in each other were holes of each other (even-odd)
    const rings = loops.flatMap(l => (strict ? [l, ...l.holes] : [l])).map(l => (map ? l.points.map(map) : l.points));
    const cs = keep(new CrossSection(rings, !strict ? 'EvenOdd' : map && area2([map([0, 0]), map([1, 0]), map([0, 1])]) < 0 ? 'Negative' : 'Positive'));
    if (cs.isEmpty()) throw new FeatureError('Feature.NoProfile');
    return cs;
  };
  const section = (sketchId, profiles) => {
    const sketch = ctx.sketches.get(sketchId);
    if (!sketch) throw new FeatureError(sketchId ? 'Feature.MissingSketch' : 'Feature.NoSketch');
    ctx.used.add(sketchId);
    const loops = regionsOf(sketch, profiles);
    if (!loops.length) throw new FeatureError('Feature.NoProfile');
    return { cs: crossSection(loops), sketch, loops };
  };

  const extent = () => {
    let size = 100;
    for (const p of ctx.parts) {
      const b = p.manifold.boundingBox();
      for (let i = 0; i < 3; i++) size = Math.max(size, Math.abs(b.min[i]), Math.abs(b.max[i]));
    }
    return size * 4 + 1000;
  };
  /** How far a mesh goes along a direction. */
  const meshReach = (m, d) => { const turned = m.transform(upright(d)), far = turned.boundingBox().max[2]; turned.delete(); return far; };
  /**
   * How long "through all" is from a place in a direction, for what becomes a body (new, add): it ends with the last part, 0: none lies there. null: no end, it goes far beyond everything
   * (what cuts, and all of format 1). reach: how far a part goes along a direction.
   */
  const throughAll = (op, o, d, reach = p => meshReach(p.manifold, d)) => (!strict || op === 'remove' || op === 'intersect' ? null : Math.max(0, ...ctx.parts.map(p => reach(p) - v3.dot(o, d))));
  /** The same both ways: [from, to] along the direction. */
  const throughBoth = (op, o, d, reachOf) => {
    const way = s => { const to = v3.scale(d, s); return throughAll(op, o, to, reachOf?.(to)) ?? extent() / 2; }, from = -way(-1), to = way(1);
    if (!(to - from > 1e-9)) throw new FeatureError('Feature.NothingAhead');
    return [from, to];
  };

  /** Curves of a sketch that were taken from the model (use, from: the edge they came from) are taken from it again: they follow it. One that is gone stays as it was. */
  const projected = (entities, frame) => {
    if (!ops || !entities.some(e => e.from)) return entities;
    let gone = 0;
    const out = entities.map(e => {
      if (!e.from) return e;
      const now = ops.project(e.from, frame);
      if (now) return { ...now, id: e.id, use: true, from: e.from, ...(e.cons ? { cons: true } : {}) };
      gone++;
      return e;
    });
    if (gone) warn('Feature.UsedMissing', gone);
    return out;
  };

  /** A turn about an axis and a move after it, as the features Transform and Derived ask for it. */
  const movement = p => {
    const angle = ang(p.angle || '0'), move = [len(p.dx || '0'), len(p.dy || '0'), len(p.dz || '0')], { o, d } = axis(p.axis || 'z'), matrix = angle ? rotation(d, angle, o) : shifted([0, 0, 0]);
    for (let c = 0; c < 3; c++) matrix[12 + c] += move[c];
    return matrix;
  };
  const still = shifted([0, 0, 0]);
  const derived = derivedFeature(ctx, {
    FeatureError, sources: content.sources, chain: chain || [], warn, newPart, moved,
    build: (source, key) => build(kernel, { ...source, sources: content.sources }, units, engine, arena, [...(chain || []), key]),
    matrix: p => { const m = movement(p); return m.every((v, i) => Math.abs(v - still[i]) < 1e-12) ? null : m; },
    relabel: (body, name) => (Array.isArray(body) ? body.map(b => ({ ...b, names: b.names.map(list => list.map(name)) })) : labelled(body, (c, n, before) => name(keyOf(before)))),
  });

  /** Where a pattern puts its copies (feature-patterns.js): [{ key, m }]. at: a point of what is repeated; the view marks its places, there copies are left out and taken in again. */
  const places = (f, kind, at, limits) => {
    const p = f.params, all = placesOf(p, kind, { axis, len, ang, num, rotation, fail: (key, ...args) => new FeatureError(key, ...args), path: () => space.path(p.curves) }, limits);
    ctx.places.set(f.id, all.map(({ key, m, skipped }) => ({ key, skipped, at: [0, 1, 2].map(i => m[i] * at[0] + m[4 + i] * at[1] + m[8 + i] * at[2] + m[12 + i]) })));
    return all.filter(x => !x.skipped);
  };
  const centreOf = part => { const b = ops ? ops.partBox(part) : part.manifold.boundingBox(); return b.min.map((v, i) => (v + b.max[i]) / 2); };
  /** Copies of parts at the places of a pattern: parts of their own ("<feature>.<number of the part>.<place>") or united with the original. */
  const copies = (f, parts, places) => {
    if (!places.length) throw new FeatureError('Feature.NoCopies');
    parts.forEach((part, i) => {
      const list = places.map(({ key, m }) => ({ id: `${f.id}.${i}.${key.replace(',', '-')}`, body: moved(part, m) }));
      if (f.params.merge) merged(part, list.map(x => x.body), f.id); else list.forEach(x => newPart(x.id, x.body));
    });
  };
  const space = spaceFeatures(ctx, { FeatureError, len, ang, num, plane, axis, ops: () => ops, warn });

  const run = {
    ...space.run,
    derived,

    sketch(f) {
      const frame = plane(f.params.plane);
      // the constraints and dimensions drive the geometry: values are expressions (variables before the sketch count)
      const cons = constraintsOf(f.params);
      for (const c of cons) if (CONSTRAINTS[c.type]?.dimension) (CONSTRAINTS[c.type].angle ? ang : len)(c.value);
      const solved = solveSketch(projected(f.params.entities || [], frame), cons, c => (CONSTRAINTS[c.type]?.angle ? ang(c.value) : len(c.value)), { analyse: cons.length > 0, before: f.params.entities });
      const entities = settleTexts(solved.entities);   // outlines of texts go with their anchor
      const a = solved.analysis, free = cons.length ? a?.dof > 0 : entities.some(e => !e.use);   // can something in it still be dragged?
      ctx.sketches.set(f.id, { frame, entities, loops: sketchLoops(entities), free });
      if (a && (a.conflicts.length || a.errors.length)) return { state: 'warn', key: 'Feature.SketchConflict', args: [a.conflicts.length + a.errors.length] };
    },

    plane(f) {
      ctx.planes.set(f.id, { frame: planeFrom(f.params, space.resolve) });
    },

    variable(f) {
      const name = (f.params.name || '').trim();
      if (!isVariableName(name)) throw new FeatureError('Feature.VariableName');
      try { ctx.variables[name] = evalVariable(f.params.value, ctx.variables, unit, ctx.format); } catch (e) { throw exprFail(e); }
    },

    extrude(f) {
      const p = f.params;
      if (p.thin || p.faces?.length || (p.draft && ang(p.draftAngle || '0')) || [p.end, p.second ? p.end2 : ''].some(e => e === 'next' || e === 'face')) throw new FeatureError('Feature.NeedsExact');
      const { cs, sketch } = section(p.sketch, p.profiles);
      const { o, n } = sketch.frame, all = p.end === 'through' && !p.second, both = p.end === 'symmetric' || all, flipped = !both && !!p.flip, dir = flipped ? v3.scale(n, -1) : n;
      const offset = !both && p.offset ? len(p.offset) * (p.offsetFlip ? -1 : 1) : 0, base = v3.add(o, v3.scale(dir, offset));
      const reach = (end, text, sign = 1) => {
        const through = end === 'through' || end === 'all', d = through ? throughAll(p.op || 'new', base, v3.scale(dir, sign)) ?? extent() : len(text);
        if (!(d > 1e-9)) throw new FeatureError(through ? 'Feature.NothingAhead' : 'Feature.DepthPositive');
        return d;
      };
      // from and to: along the normal of the sketch
      let from, to;
      if (all) [from, to] = throughBoth(p.op || 'new', o, n);
      else if (both) { const d = reach(p.end, p.depth); from = -d / 2; to = d / 2; }
      else { from = offset - (p.second ? reach(p.end2 || 'blind', p.depth2, -1) : 0); to = offset + reach(p.end, p.depth); if (flipped) [from, to] = [-to, -from]; }
      // the faces: "start" lies on the sketch plane (or below it), "end" opposite, a side is named after its sketch entity
      const sides = profileEntities(sketch), low = p.second ? 'end2' : 'start';
      let body = labelled(keep(cs.extrude(to - from)), (c, n) => (Math.abs(n[2]) > 0.999 ? `${f.id}:${(n[2] < 0) !== flipped ? low : 'end'}` : `${f.id}:${sideOf(sides, c)}`));
      if (from) body = keep(body.translate([0, 0, from]));
      apply(f.id, placed(body.transform(frameMatrix(sketch.frame))), p.op || 'new', p.scope);
    },

    revolve(f) {
      const p = f.params;
      const sketch = ctx.sketches.get(p.sketch);
      if (!sketch) throw new FeatureError(p.sketch ? 'Feature.MissingSketch' : 'Feature.NoSketch');
      // the axis in the sketch: its x or y axis, or a line of the sketch
      let a = [0, 0], d = [0, 1];
      if (p.axis === 'x') d = [1, 0];
      else if (p.axis && typeof p.axis === 'object') {
        // an edge, a round face or an Axis feature: meshes can only be turned about what lies in the plane of the profile
        const x = axis(p.axis), { o, n } = sketch.frame;
        if (Math.abs(v3.dot(v3.sub(x.o, o), n)) > 1e-6 || Math.abs(v3.dot(x.d, n)) > 1e-6) throw new FeatureError('Feature.NeedsExact');
        a = toLocal(sketch.frame, x.o); d = toLocal(sketch.frame, v3.add(o, x.d));
      } else if (p.axis !== 'y') {
        const line = sketch.entities.find(e => e.id === p.axis && e.t === 'line');
        if (!line) throw new FeatureError('Feature.NoAxis');
        a = line.a;
        const l = Math.hypot(line.b[0] - line.a[0], line.b[1] - line.a[1]);
        if (l < 1e-9) throw new FeatureError('Feature.NoAxis');
        d = [(line.b[0] - line.a[0]) / l, (line.b[1] - line.a[1]) / l];
      }
      ctx.used.add(p.sketch);
      const loops = regionsOf(sketch, p.profiles);
      if (!loops.length) throw new FeatureError('Feature.NoProfile');
      const angle = Math.min(360, Math.abs(ang(p.angle))), second = p.second ? Math.min(360 - angle, Math.abs(ang(p.angle2 || '0'))) : 0, sweep = Math.min(360, angle + second);
      if (!(angle > 0)) throw new FeatureError('Feature.AnglePositive');
      const segments = Math.max(8, Math.round(72 * sweep / 360)), partial = sweep < 360 - 1e-9, sides = profileEntities(sketch);
      if (strict && loops.some(l => lostBeyond(l.points, a, d, !partial))) warn('Feature.AxisCut');
      // profiles on both sides of the axis are turned each on its own side (the kernel takes the half with positive distances)
      const left = [-d[1], d[0]], off = l => l.points.reduce((s, q) => s + (q[0] - a[0]) * left[0] + (q[1] - a[1]) * left[1], 0);
      const bodies = [loops.filter(l => off(l) >= 0), loops.filter(l => off(l) < 0)].map((list, k) => {
        if (!list.length) return null;
        const perp = k ? [-left[0], -left[1]] : left;
        const cs = crossSection(list, q => [(q[0] - a[0]) * perp[0] + (q[1] - a[1]) * perp[1], (q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]]);
        // the faces: a side is named after the sketch entity it was turned from; a revolve of less than a full turn has a "start" and an "end"
        let body = labelled(keep(cs.revolve(segments, sweep)), (c, n) => {
          const th = Math.atan2(c[1], c[0]);
          if (partial && Math.abs(n[0] * -Math.sin(th) + n[1] * Math.cos(th)) > 0.999) return `${f.id}:${(th < 0 ? th + 2 * Math.PI : th) < (sweep * Math.PI / 180) / 2 ? 'start' : 'end'}`;
          const r = Math.hypot(c[0], c[1]);
          return `${f.id}:${sideOf(sides, [a[0] + perp[0] * r + d[0] * c[2], a[1] + perp[1] * r + d[1] * c[2]])}`;
        });
        const turn = p.symmetric ? -sweep / 2 : p.flip ? -angle : -second;
        if (turn) body = keep(body.rotate([0, 0, turn]));
        const f3 = sketch.frame, dir2 = v => v3.add(v3.scale(f3.x, v[0]), v3.scale(f3.y, v[1]));
        const lx = v3.norm(dir2(perp)), lz = v3.norm(dir2(d)), ly = v3.cross(lz, lx), origin = v3.add(f3.o, dir2(a));
        return placed(body.transform([lx[0], lx[1], lx[2], 0, ly[0], ly[1], ly[2], 0, lz[0], lz[1], lz[2], 0, origin[0], origin[1], origin[2], 1]));
      }).filter(Boolean);
      apply(f.id, bodies.length > 1 ? keep(Manifold.union(bodies)) : bodies[0], p.op || 'new', p.scope);
    },

    boolean(f) {
      const p = f.params;
      const targets = findParts(p.targets);
      const tools = findParts(p.tools).filter(t => !targets.includes(t));
      if (!targets.length) throw new FeatureError('Feature.NoTargets');
      if (p.op === 'union') {
        const all = [...targets, ...tools];
        if (all.length < 2) throw new FeatureError('Feature.TwoParts');
        targets[0].manifold = keep(Manifold.union(all.map(x => x.manifold)));
        all.slice(1).forEach(x => { if (targets.includes(x) || !p.keep) removePart(x); });
        return;
      }
      if (!tools.length) throw new FeatureError('Feature.NoTools');
      const tool = keep(Manifold.union(tools.map(x => x.manifold)));
      const made = targets.map(x => keep(p.op === 'intersect' ? x.manifold.intersect(tool) : x.manifold.subtract(tool)));
      if (made.every((m, i) => (p.op === 'intersect' ? m.isEmpty() : Math.abs(m.volume() - targets[i].manifold.volume()) <= 1e-7 * targets[i].manifold.volume() + 1e-9))) noEffect(p.op === 'intersect' ? 'intersect' : 'remove');
      targets.forEach((x, i) => putMesh(x, made[i], f.id));
      if (!p.keep) tools.forEach(removePart);
    },

    transform(f) {
      const p = f.params;
      const parts = findParts(p.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      const matrix = movement(p);
      parts.forEach((part, i) => {
        const body = moved(part, matrix);
        if (p.copy) newPart(`${f.id}.${i}`, body);
        else if (part.bodies) part.bodies = body;
        else part.manifold = body;
      });
    },

    mirror(f) {
      const p = f.params;
      const parts = findParts(p.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      const frame = plane(p.plane);
      const matrix = mirrorMatrix(frame.o, frame.n);
      parts.forEach((part, i) => {
        const copy = moved(part, matrix, frame);
        if (p.merge) merged(part, [copy], f.id);
        else newPart(`${f.id}.${i}`, copy);
      });
    },

    lpattern(f) {
      const p = f.params;
      const parts = findParts(p.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      copies(f, parts, places(f, 'linear', centreOf(parts[0]), { least: p.second ? 1 : 2, most: 200 }));
    },

    cpattern(f) {
      const parts = findParts(f.params.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      copies(f, parts, places(f, 'circular', centreOf(parts[0]), { least: 2, most: 200 }));
    },

    curvepattern(f) {
      const parts = findParts(f.params.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      copies(f, parts, places(f, 'curve', centreOf(parts[0]), { least: 2, most: 200 }));
    },

    split(f) {
      const p = f.params;
      const parts = findParts(p.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      if (p.by === 'face' || p.by === 'sketch') throw new FeatureError('Feature.NeedsExact');
      const frame = plane(p.plane);
      let cut = 0;
      for (const part of parts) {
        let [above, below] = part.manifold.splitByPlane(frame.n, v3.dot(frame.n, frame.o));
        keep(above); keep(below);
        if (above.isEmpty() || below.isEmpty()) continue;
        // the new faces of the cut get a name of their own
        const fresh = (c, n, before) => (before >= FACE_BASE ? null : `${f.id}:cut`);
        above = labelled(above, fresh);
        below = labelled(below, fresh);
        cut++;
        const halves = p.keep === 'front' ? [above] : p.keep === 'back' ? [below] : [above, below];
        if (!strict) { part.manifold = halves[0]; if (halves[1]) newPart(`${part.id}~${f.id}`, halves[1]); continue; }
        // every loose piece is a part of its own; the front stays the part
        const [[first, ...loose], rest = []] = halves.map(m => bySize(m.decompose().map(keep).filter(solid), x => x.volume(), x => x.boundingBox().min)), more = [...rest, ...loose], ids = pieceIds(part, f.id, more.length + 1);
        part.manifold = first;
        more.forEach((m, i) => newPart(ids[i], m, part.info));
      }
      if (!cut) throw new FeatureError('Feature.NothingToSplit');
    },

    deletepart(f) {
      const parts = findParts(f.params.parts);
      if (!parts.length) throw new FeatureError('Feature.NoParts');
      parts.forEach(removePart);
    },

    fillet(f) { return blend(f); },

    import(f) {
      const bodies = Array.isArray(f.params.bodies) ? f.params.bodies : [];
      if (!bodies.length) throw new FeatureError('Feature.ImportEmpty');
      let made = 0, failed = 0;
      // the arrays are base64 text, or bytes the engine was given beforehand
      const data = (v, Type) => (v?.blob ? new Type(engine.blobs.get(v.blob).slice().buffer) : unpackArray(v, Type));
      bodies.forEach((b, k) => {
        if (b.x) {
          // an exact body (STEP, BREP)
          if (!exact) throw new FeatureError('Feature.NeedsExact');
          const body = exact.fromBrep(data(b.x, Uint8Array), i => `${f.id}:${k}.${i}`);
          if (!body) { failed++; return; }
          newPart(bodies.length > 1 ? `${f.id}.${k}` : f.id, [body]);
          made++;
          return;
        }
        const mesh = new Mesh({ numProp: 3, vertProperties: data(b.p, Float32Array), triVerts: data(b.i, Uint32Array) });
        const faces = b.f ? data(b.f, Int32Array) : null;
        mesh.faceID = Uint32Array.from({ length: mesh.triVerts.length / 3 }, (_, t) => faceNum(`${f.id}:${k}.${faces ? faces[t] : 0}`));
        // the corners of the faces of the file are welded into one closed body
        mesh.merge();
        let m;
        try { m = keep(new Manifold(mesh)); } catch { failed++; return; }      // (an open mesh is refused outright)
        if (m.status() !== 'NoError' || m.isEmpty()) { failed++; return; }
        // a file without faces (STL): the faces are the regions between sharp edges (more than 20°), so that edges can be picked and rounded;
        // a generated figure (meshgen.js) brings its faces along and keeps them, even a single one
        if (!faces || (!b.kept && new Set(faces).size < 2)) {
          const topo = topology(m.getMesh()), group = new Int32Array(topo.numTri).fill(-1), limit = Math.cos(20 * Math.PI / 180);
          let groups = 0;
          for (let s = 0; s < topo.numTri; s++) {
            if (group[s] >= 0) continue;
            group[s] = groups;
            const stack = [s];
            while (stack.length) {
              const t = stack.pop(), n = topo.normal(t);
              for (let c = 0; c < 3; c++) {
                const u = topo.half.get(topo.tv[t * 3 + (c + 1) % 3] * topo.numVert + topo.tv[t * 3 + c]);
                if (u === undefined || group[u] >= 0 || v3.dot(n, topo.normal(u)) < limit) continue;
                group[u] = groups;
                stack.push(u);
              }
            }
            groups++;
          }
          const ids = Uint32Array.from(group, g => faceNum(`${f.id}:${k}.${g}`));
          m = keep(new Manifold(new Mesh({ numProp: 3, vertProperties: topo.vp, triVerts: topo.tv, faceID: ids })));
        }
        newPart(bodies.length > 1 ? `${f.id}.${k}` : f.id, m);
        made++;
      });
      if (!made) throw new FeatureError('Feature.ImportNotSolid');
      if (failed) return { state: 'warn', key: 'Feature.ImportSomeOpen', args: [failed] };
    },

    figure(f) {
      const p = f.params;
      const scale = num(p.scale || '1');
      if (!(scale > 0)) throw new FeatureError('Feature.FigureScale');
      let groups;
      try { groups = figureMeshes(kernel, p, scale); } catch (e) { if (e?.key) throw new FeatureError(e.key, ...(e.args || [])); throw e; }
      const made = groups.filter(g => g.mesh).map(g => {
        const faceID = new Uint32Array(g.mesh.triVerts.length / 3).fill(faceNum(`${f.id}:${g.index}`));
        const m = keep(new Manifold(new Mesh({ numProp: g.mesh.numProp, vertProperties: g.mesh.vertProperties, triVerts: g.mesh.triVerts, faceID })));
        return { g, m, box: m.boundingBox() };
      });
      if (!made.length) throw new FeatureError('Feature.FigureEmpty');
      // a later group is cut out of the earlier ones it reaches into (an eye out of the head): separate parts only touch
      const meets = (a, b) => [0, 1, 2].every(k => a.min[k] < b.max[k] && b.min[k] < a.max[k]);
      made.forEach((x, i) => {
        const later = made.slice(i + 1).filter(y => meets(x.box, y.box)).map(y => y.m);
        if (later.length) x.m = keep(x.m.subtract(later.length > 1 ? keep(Manifold.union(later)) : later[0]));
      });
      // flat underneath (it stands, and prints without supports): what melted below the Top plane is cut off
      if (p.flat !== false) made.forEach(x => { x.m = keep(x.m.trimByPlane([0, 0, 1], 0)); });
      const several = made.length > 1;
      let shown = 0;
      made.forEach(({ g, m }) => { if (!m.isEmpty()) { newPart(several ? `${f.id}.${g.index}` : f.id, m, { name: g.name, color: g.color }); shown++; } });
      if (shown < made.length) return { state: 'warn', key: 'Feature.FigureHidden', args: [made.length - shown] };
    },

    hole(f) {
      const p = f.params;
      const sketch = ctx.sketches.get(p.sketch);
      if (!sketch) throw new FeatureError(p.sketch ? 'Feature.MissingSketch' : 'Feature.NoSketch');
      ctx.used.add(p.sketch);
      const at = holePoints(sketch, p);
      if (!at.length) throw new FeatureError('Feature.NoHolePoints');
      const r = len(p.diameter) / 2;
      if (!(r > 0)) throw new FeatureError('Feature.DiameterPositive');
      const through = p.end === 'through';
      const spec = { kind: p.kind || 'simple', r, through, depth: through ? extent() : len(p.depth), tipAngle: through ? 0 : ang(p.tipAngle || '118') };
      if (spec.kind === 'cbore') { spec.cbR = len(p.cbDiameter) / 2; spec.cbDepth = len(p.cbDepth); }
      if (spec.kind === 'csink') { spec.csR = len(p.csDiameter) / 2; spec.csAngle = ang(p.csAngle || '90'); }
      if (!through && !(spec.depth > 0)) throw new FeatureError('Feature.DepthPositive');
      if (strict && !counterFits(spec)) throw new FeatureError('Feature.HoleCounter');
      const profile = holeProfile(spec);
      // the faces of the hole: named after the piece of the profile they were turned from
      const segName = (c) => {
        const q = [Math.hypot(c[0], c[1]), c[2]];
        let best = 0, bd = Infinity;
        profile.forEach((a, k) => { const d = distToSegment(q, a, profile[(k + 1) % profile.length]); if (d < bd) { bd = d; best = k; } });
        return `${f.id}:${best}`;
      };
      const tool = labelled(keep(keep(new CrossSection([profile])).revolve(48, 360)), segName);
      const fr = sketch.frame, s = p.flip ? -1 : 1;
      const tools = at.map(q => {
        const o = toWorld(fr, q[0], q[1]);
        const x = v3.scale(fr.x, s), n = v3.scale(fr.n, s);
        return placed(tool.transform([x[0], x[1], x[2], 0, fr.y[0], fr.y[1], fr.y[2], 0, n[0], n[1], n[2], 0, o[0], o[1], o[2], 1]));
      });
      apply(f.id, keep(Manifold.union(tools)), 'remove', p.scope);
      // a tapped hole: the thread is cut into its wall (internal, 60°)
      if (p.thread && !p.cosmetic) {
        const pitch = len(p.pitch);
        if (!(pitch > 0)) throw new FeatureError('Feature.PitchPositive');
        const reach = through ? extentOfParts(fr) : spec.depth;
        const threads = at.map(q => {
          const o = toWorld(fr, q[0], q[1]);
          const axis = { o, a: v3.scale(fr.n, -s), u: fr.x, v: v3.scale(fr.y, -s), r, outward: false };
          return solidOf(threadTool(axis, { pitch, depth: 0.5413 * pitch, from: through ? -reach : 0, to: reach, left: !!p.left }), () => `${f.id}:thread`);
        });
        for (const part of (p.scope?.length ? findParts(p.scope) : ctx.parts)) {
          const next = keep(part.manifold.subtract(keep(Manifold.union(threads))));
          if (!next.isEmpty()) part.manifold = next;
        }
      }
    },

    shell(f) {
      const p = f.params;
      const t = len(p.thickness);
      if (!(t > 0)) throw new FeatureError('Feature.ThicknessPositive');
      const byPart = facesByPart(p.faces);
      if (!byPart.size) throw new FeatureError('Feature.NoFaces');
      for (const [part, open] of byPart) {
        const topo = topology(part.manifold.getMesh());
        // the wall is inside: a smaller body is cut out of this one; or outside: this one is cut out of a larger one, which ends at the open faces
        const inner = offsetVertices(topo, face => (p.outward ? (open.has(face) ? 0 : t) : open.has(face) ? t : -t));
        const ids = Uint32Array.from(topo.fid, n => faceNum(`${f.id}:in:${keyOf(n)}`));
        const cavity = keep(new Manifold(new Mesh({ numProp: 3, vertProperties: inner, triVerts: topo.tv, faceID: ids })));
        if (cavity.status() !== 'NoError' || cavity.isEmpty()) throw new FeatureError('Feature.ShellFailed');
        // walls that do not fit turn the cavity inside out
        const room = cavity.volume();
        if (turnedOver(topo, inner) || !(room > 0) || (!p.outward && !open.size && room >= part.manifold.volume())) throw new FeatureError('Feature.ShellFailed');
        const next = keep(p.outward ? cavity.subtract(part.manifold) : part.manifold.subtract(cavity));
        if (next.isEmpty() || (!p.outward && part.manifold.volume() - next.volume() < 1e-9)) throw new FeatureError('Feature.ShellFailed');
        putMesh(part, next, f.id);
      }
    },

    rib(f) {
      const p = f.params;
      const sketch = ctx.sketches.get(p.sketch);
      if (!sketch) throw new FeatureError(p.sketch ? 'Feature.MissingSketch' : 'Feature.NoSketch');
      ctx.used.add(p.sketch);
      const t = len(p.thickness);
      if (!(t > 0)) throw new FeatureError('Feature.ThicknessPositive');
      const targets = p.scope?.length ? findParts(p.scope) : ctx.parts.slice();
      if (!targets.length) throw new FeatureError('Feature.NoParts');
      // the region between the rib line and the parts: the side of the line towards the parts, in a slab as thick as the rib, within the hull of the parts
      const solids = targets.map(x => x.manifold), hull = keep(Manifold.hull(solids)), around = keep(Manifold.union(solids));
      const L = extent();
      const regions = [];
      const slabOf = poly => keep(keep(keep(keep(new CrossSection([poly])).extrude(t)).translate([0, 0, -t / 2])).transform(frameMatrix(sketch.frame)));
      const ccw = poly => { let s = 0; poly.forEach((q, k) => { const w = poly[(k + 1) % poly.length]; s += q[0] * w[1] - w[0] * q[1]; }); return s < 0 ? poly.reverse() : poly; };
      const material = poly => { const m = keep(slabOf(ccw(poly.map(q => [...q]))).intersect(around)); return m.volume(); };
      for (const e of sketch.entities.filter(x => !x.cons && x.t !== 'point')) {
        const pts = entityPolyline(e);
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (l < 1e-9) continue;
          const d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
          const side = n => [[a[0] - d[0] * L, a[1] - d[1] * L], [b[0] + d[0] * L, b[1] + d[1] * L], [b[0] + d[0] * L + n[0] * L, b[1] + d[1] * L + n[1] * L], [a[0] - d[0] * L + n[0] * L, a[1] - d[1] * L + n[1] * L]];
          const n = [-d[1], d[0]], m = [d[1], -d[0]];
          let toward = material(side(n)) >= material(side(m)) ? n : m;
          if (p.flip) toward = toward === n ? m : n;
          regions.push(ccw(side(toward)));
        }
      }
      if (!regions.length) throw new FeatureError('Feature.NoRibCurve');
      let body = labelled(keep(Manifold.union(regions.map(slabOf))), () => `${f.id}:side`);
      body = keep(body.intersect(hull));
      apply(f.id, body, 'add', p.scope);
    },

    sweep(f) {
      const p = f.params;
      const { cs, sketch, loops } = section(p.sketch, p.profiles);
      if (p.orient === 'keep' || ang(p.twist || '0')) throw new FeatureError('Feature.NeedsExact');
      if (p.path && !ctx.sketches.has(p.path)) throw new FeatureError('Feature.MissingSketch');
      const path = space.line(pathRefs(p), middleOf(loops, sketch.frame));
      if (!path) throw new FeatureError('Feature.NoPath');
      const frames = pathFrames(path.points, sketch.frame.x, path.closed);
      const f0 = frames[0].lead || frames[0];
      const polygons = cs.toPolygons().map(l => l.map(q => [q[0], q[1]]));
      const rings = polygons.map(l => l.map(q => { const w = v3.sub(toWorld(sketch.frame, q[0], q[1]), f0.p); return [v3.dot(w, f0.n), v3.dot(w, f0.b), v3.dot(w, f0.t)]; }));
      const caps = path.closed ? null : kernel.triangulate(polygons, 1e-6).flat();
      const mesh = sweepMesh(frames, rings, caps, path.closed);
      if (strict && crosses(mesh.vertProperties, mesh.triVerts)) throw new FeatureError('Feature.SweepCrosses');
      const body = solidOf(mesh, (k, side) => `${f.id}:${side === -1 ? 'start' : side === -2 ? 'end' : 'side' + side}`);
      apply(f.id, body, p.op || 'new', p.scope);
    },

    loft(f) {
      const p = f.params;
      const ids = loftSketches(p);
      if (p.closed || p.start === 'normal' || p.end === 'normal' || p.curves?.length) throw new FeatureError('Feature.NeedsExact');
      const profiles = ids.map(id => {
        ctx.used.add(id);
        const s = ctx.sketches.get(id);
        // the biggest closed profile of each sketch
        const loop = [...s.loops].sort((a, b) => Math.abs(area2(b.points)) - Math.abs(area2(a.points)))[0];
        if (!loop) throw new FeatureError('Feature.NoProfile');
        if (loop.holes.length) warn('Feature.LoftHoles');
        return { frame: s.frame, pts: loop.points.map(q => toWorld(s.frame, q[0], q[1])) };
      });
      const least = Math.min(240, Math.max(64, ...profiles.map(x => x.pts.length)));
      const rings = loftRings(profiles.map(x => x.pts), least);
      const cap = (ring, frame) => kernel.triangulate([ring.map(q => toLocal(frame, q))], 1e-6).flat();
      const mesh = loftMesh(rings, cap(rings[0], profiles[0].frame), cap(rings[rings.length - 1], profiles[profiles.length - 1].frame));
      if (strict && crosses(mesh.vertProperties, mesh.triVerts)) throw new FeatureError('Feature.LoftFailed');
      const body = solidOf(mesh, (k, side) => `${f.id}:${side === -1 ? 'start' : side === -2 ? 'end' : 'side'}`);
      apply(f.id, body, p.op || 'new', p.scope);
    },

    draft(f) {
      const p = f.params;
      const byPart = facesByPart(p.faces);
      if (!byPart.size) throw new FeatureError('Feature.NoFaces');
      const neutral = plane(p.neutral);
      const pull = p.flip ? v3.scale(neutral.n, -1) : neutral.n;
      const k = Math.tan(ang(p.angle) * Math.PI / 180);
      for (const [part, faces] of byPart) {
        const topo = topology(part.manifold.getMesh());
        // a face is turned about the line where it meets the neutral plane: its points move inwards by their height times the tangent of the angle.
        // the angle is measured from the direction of the mould, so a face that leans already only gets the rest (documents of the old format: all of it once more)
        const moved = offsetVertices(topo, (face, q, n) => {
          if (!faces.has(face)) return 0;
          const sin = strict ? v3.dot(n, pull) : 0, cos = Math.sqrt(1 - sin * sin);
          return -v3.dot(v3.sub(q, neutral.o), pull) * (k * cos - sin);
        });
        const m = keep(new Manifold(new Mesh({ numProp: 3, vertProperties: moved, triVerts: topo.tv, faceID: topo.fid })));
        if (m.status() !== 'NoError' || m.isEmpty() || turnedOver(topo, moved)) throw new FeatureError('Feature.DraftFailed');
        part.manifold = m;
      }
    },

    thread(f) {
      const p = f.params;
      const byPart = facesByPart(p.faces);
      if (!byPart.size) throw new FeatureError('Feature.NoFaces');
      const pitch = len(p.pitch);
      if (!(pitch > 0)) throw new FeatureError('Feature.PitchPositive');
      for (const [part, faces] of byPart) {
        const topo = topology(part.manifold.getMesh());
        if (p.cosmetic) { drawn(f.id, part, topo, faces, { pitch, depth: p.depth ? len(p.depth) : null, length: p.length ? len(p.length) : null, flip: !!p.flip, left: !!p.left }); continue; }
        const tools = [];
        for (const face of faces) {
          const axis = axisOfFace(topo, face);
          if (!axis || !(axis.r > 0)) throw new FeatureError('Feature.NotRound');
          const depth = p.depth ? len(p.depth) : (axis.outward ? 0.6134 : 0.5413) * pitch;
          const reach = p.length ? Math.min(len(p.length), axis.z1 - axis.z0) : axis.z1 - axis.z0;
          const [from, to] = p.flip ? [axis.z1 - reach, axis.z1 + pitch] : [axis.z0 - pitch, axis.z0 + reach];
          tools.push(solidOf(threadTool(axis, { pitch, depth, from, to, left: !!p.left }), () => `${f.id}:thread`));
        }
        const next = keep(part.manifold.subtract(keep(Manifold.union(tools))));
        if (next.isEmpty()) throw new FeatureError('Feature.EmptyBody');
        part.manifold = next;
      }
    },
    chamfer(f) { return blend(f); },
  };

  /** A thread that is only drawn on round faces of a mesh: where it is now (exact parts: kernel/features.js, threadMarks). */
  const drawn = (fid, part, topo, faces, s) => {
    const marks = ctx.threads.get(fid)?.marks || [];
    for (const face of faces) {
      const c = axisOfFace(topo, face);
      if (!c || !(c.r > 0)) throw new FeatureError('Feature.NotRound');
      const full = c.z1 - c.z0, length = s.length ? Math.min(s.length, full) : full, start = s.flip ? c.z1 : c.z0;
      marks.push({ fid, part: part.id, face: keyOf(face), o: v3.add(c.o, v3.scale(c.a, start)), a: v3.scale(c.a, s.flip ? -1 : 1), x: c.u, r: c.r, out: c.outward, pitch: s.pitch, depth: s.depth ?? (c.outward ? 0.6134 : 0.5413) * s.pitch, length, left: s.left });
    }
    ctx.threads.set(fid, { ...s, marks });
  };

  /** Fillet / chamfer: the chosen edges are found again by the names of their faces, the tools of blend.js are cut away (outer edges) or added (inner edges). */
  const blend = f => {
    const p = f.params;
    const refs = Array.isArray(p.edges) ? p.edges.filter(r => r && typeof r === 'object') : [];
    if (!refs.length) throw new FeatureError('Feature.NoEdges');
    let spec;
    if (p.variable && f.type === 'fillet') throw new FeatureError('Feature.NeedsExact');
    if (f.type === 'fillet') {
      const r = len(p.radius);
      if (!(r > 0)) throw new FeatureError('Feature.RadiusPositive');
      spec = { kind: 'fillet', r };
    } else {
      const d1 = len(p.distance), d2 = p.mode === 'two' ? len(p.distance2) : p.mode === 'angle' ? d1 * Math.tan(ang(p.angle || '45') * Math.PI / 180) : d1;
      if (!(d1 > 0) || !(d2 > 0)) throw new FeatureError('Feature.DistancePositive');
      // with two distances: the first goes to the face whose name comes first (the same face every time), "flip" swaps them
      spec = { kind: 'chamfer', d1, d2, firstFace: (a, b) => (keyOf(a) <= keyOf(b)) !== !!p.flip };
    }
    const topos = new Map();
    const topoOf = part => { if (!topos.has(part)) topos.set(part, topology(part.manifold.getMesh())); return topos.get(part); };
    const chosen = new Map();
    let missing = 0;
    for (const ref of refs) {
      let part = partOf(ref.part);
      let edges = part ? edgesOf(topoOf(part), ref, part) : [];
      // the part may have another name now (a merge, a split): the faces tell where the edge is
      if (!edges.length && (ref.faces || ref.face)) {
        for (const other of ctx.parts) {
          if (other === part) continue;
          const found = edgesOf(topoOf(other), { ...ref, at: null, near: ref.at }, other);
          if (found.length) { part = other; edges = found; break; }
        }
      }
      if (!edges.length) { missing++; continue; }
      if (!chosen.has(part)) chosen.set(part, new Set());
      edges.forEach(e => chosen.get(part).add(e));
    }
    if (!chosen.size) throw new FeatureError('Feature.EdgesMissing', refs.length);
    let chain = 0, corner = 0;
    for (const [part, set] of chosen) {
      const tools = blendTools(topoOf(part), [...set], spec);
      if (tools.tooLarge) throw new FeatureError('Feature.BlendFailed');
      const other = faceNum(`${f.id}:x`);
      const solid = mesh => {
        const key = faceNum(`${f.id}:${chain++}`);
        const m = keep(new Manifold(new Mesh({ numProp: 3, vertProperties: mesh.vertProperties, triVerts: mesh.triVerts, faceID: mesh.faceID.map(x => (x === 1 ? key : other)) })));
        if (m.status() !== 'NoError' || m.isEmpty()) throw new FeatureError('Feature.BlendFailed');
        return m;
      };
      const cut = tools.cut.map(solid), fill = tools.add.map(solid);
      for (const c of tools.corners) {
        const box = labelled(keep(Manifold.hull(c.hull)), () => `${f.id}:x`);
        const ball = labelled(keep(keep(Manifold.sphere(c.r, 72)).translate(c.centre)), () => `${f.id}:c${corner}`);
        corner++;
        cut.push(keep(box.subtract(ball)));
      }
      let m = part.manifold;
      if (cut.length) m = keep(m.subtract(keep(Manifold.union(cut))));
      if (fill.length) m = keep(Manifold.union([m, ...fill]));
      if (m.isEmpty()) throw new FeatureError('Feature.EmptyBody');
      part.manifold = m;
    }
    if (missing) return { state: 'warn', key: 'Feature.EdgesMissing', args: [missing] };
  };

  /** A solid from a mesh of solids.js; nameOf(triangle, side) names its faces. */
  const solidOf = (mesh, nameOf) => {
    const ids = new Uint32Array(mesh.triVerts.length / 3);
    for (let t = 0; t < ids.length; t++) ids[t] = faceNum(nameOf(t, mesh.side?.[t]));
    const m = keep(new Manifold(new Mesh({ numProp: 3, vertProperties: mesh.vertProperties, triVerts: mesh.triVerts, faceID: ids })));
    if (m.status() !== 'NoError' || m.isEmpty()) throw new FeatureError('Feature.BodyFailed');
    return m;
  };

  /** Face references ({ part, face } or { part }) as the parts with the numbers of those faces (an empty set: the part as a whole). */
  const facesByPart = refs => {
    const out = new Map(), list = (Array.isArray(refs) ? refs : []).filter(Boolean);
    let missing = 0;
    for (const ref of list) {
      const own = partOf(ref.part), part = !ref.face || (own && hasFace(own, ref.face)) ? own : ctx.parts.find(x => hasFace(x, ref.face));
      if (!part) { missing++; continue; }
      if (!out.has(part)) out.set(part, new Set());
      if (ref.face) out.get(part).add(ctx.faceNums.get(ref.face));
    }
    if (missing) { if (!out.size) throw new FeatureError('Feature.FacesMissing', missing); warn('Feature.FacesMissing', missing); }
    return out;
  };
  const hasFace = (part, name) => { const n = ctx.faceNums.get(name); return n !== undefined && part.manifold.getMesh().faceID?.includes(n); };

  /** The reach of the parts along the normal of a frame, both ways from it (for threads through all). */
  const extentOfParts = fr => {
    let r = 1;
    for (const x of ctx.parts) { const b = x.manifold.boundingBox(); for (let k = 0; k < 8; k++) { const c = [k & 1 ? b.max[0] : b.min[0], k & 2 ? b.max[1] : b.min[1], k & 4 ? b.max[2] : b.min[2]]; r = Math.max(r, Math.abs(v3.dot(v3.sub(c, fr.o), fr.n))); } }
    return r;
  };

  /** The middle of regions of a sketch, in the world. */
  const middleOf = (loops, frame) => {
    const all = loops.flatMap(l => l.points), lo = [0, 1].map(c => Math.min(...all.map(q => q[c]))), hi = [0, 1].map(c => Math.max(...all.map(q => q[c])));
    return toWorld(frame, (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2);
  };
  /** Where a Hole feature drills: at the chosen points, or at every point and every circle that is not construction geometry. */
  const holePoints = (sketch, p) => {
    const all = sketch.entities.filter(e => e.t === 'point' || (e.t === 'circle' && (!e.cons || p.points?.includes(e.id))));
    if (!p.points?.length) return all.map(e => e.p || e.c);
    const found = p.points.map(id => all.find(e => e.id === id)).filter(Boolean);
    if (found.length && found.length < p.points.length) warn('Feature.PointsMissing', p.points.length - found.length);
    return found.map(e => e.p || e.c);
  };
  const loftSketches = p => {
    const all = p.sketches || [], ids = all.filter(id => ctx.sketches.has(id));
    if (ids.length < 2) throw new FeatureError('Feature.LoftTwo');
    if (ids.length < all.length) warn('Feature.SketchesMissing', all.length - ids.length);
    return ids;
  };
  /** Did moving the faces of a mesh turn more than a tenth of its surface over? Then the walls run through each other. (The narrow triangles of a rounding may: it closes up.) */
  const turnedOver = (topo, moved) => {
    const P = i => [moved[i * 3], moved[i * 3 + 1], moved[i * 3 + 2]];
    let all = 0, over = 0;
    for (let t = 0; t < topo.numTri; t++) {
      const [a, b, c] = [0, 1, 2].map(k => topo.tv[t * 3 + k]), n = v3.cross(v3.sub(P(b), P(a)), v3.sub(P(c), P(a))), before = v3.cross(v3.sub(topo.P(b), topo.P(a)), v3.sub(topo.P(c), topo.P(a)));
      all += v3.len(before);
      if (v3.dot(n, before) < 0) over += v3.len(before);
    }
    return over > all * 0.1;
  };

  /** The edges of a part a reference means (see FEATURES.fillet). */
  const edgesOf = (topo, ref, part) => {
    const names = e => [keyOf(topo.fid[e.L]), keyOf(topo.fid[e.R])];
    const sharp = topo.edges.filter(e => e.angle > TANGENT);
    if (Array.isArray(ref.faces) && ref.faces.length === 2) {
      const [k1, k2] = ref.faces;
      let hits = sharp.filter(e => { const [a, b] = names(e); return (a === k1 && b === k2) || (a === k2 && b === k1); });
      // no edge between these faces any more: the nearest edge where it was picked (when it is close)
      if (!hits.length && ref.at) {
        const box = part.manifold.boundingBox();
        const tol = Math.max(0.5, 0.02 * Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]));
        let best = null, dist = tol;
        for (const e of sharp) { const d = distToSegment3(ref.at, topo.P(e.a), topo.P(e.b)); if (d < dist) { dist = d; best = e; } }
        if (best) hits = sharp.filter(e => topo.fid[e.L] === topo.fid[best.L] && topo.fid[e.R] === topo.fid[best.R] || topo.fid[e.L] === topo.fid[best.R] && topo.fid[e.R] === topo.fid[best.L]);
      }
      return nearestGroup(topo, hits, ref.at || ref.near);
    }
    if (typeof ref.face === 'string') return sharp.filter(e => names(e).includes(ref.face));
    return sharp;
  };

  // the features on exact bodies; they hand the parts that are meshes on to the functions above
  const ops = exact ? brepFeatures(exact, ctx, { FeatureError, len, ang, num, plane, axis, rotation, findParts, partOf, newPart, newParts, removePart, putMesh, bySize, pieceIds, targetsOf, regionsOf, holePoints, loftSketches, middleOf, space, places, joins, noEffect, warn, keep, meshReach, throughAll, throughBoth, once: (from, make) => engine.once(from, make), meshed, unite: list => keep(Manifold.union(list)), mesh: run }) : null;
  const EXACT_ONLY = new Set(['moveface', 'deleteface', 'fpattern', 'fmirror', 'thicken', 'replaceface']);

  // the state after a feature, kept by the engine under a key made of everything before it
  const snapshot = () => ({ parts: ctx.parts.map(p => p.copy()), sketches: new Map(ctx.sketches), planes: new Map(ctx.planes), axes: new Map(ctx.axes), points: new Map(ctx.points), curves: new Map(ctx.curves), threads: new Map(ctx.threads), places: new Map(ctx.places), variables: { ...ctx.variables }, created: ctx.created, used: new Set(ctx.used), tools: new Map(ctx.tools), pieces: new Map(ctx.pieces) });
  const restore = s => Object.assign(ctx, { parts: s.parts.map(p => p.copy()), sketches: new Map(s.sketches), planes: new Map(s.planes), axes: new Map(s.axes), points: new Map(s.points), curves: new Map(s.curves), threads: new Map(s.threads), places: new Map(s.places), variables: { ...s.variables }, created: s.created, used: new Set(s.used), tools: new Map(s.tools), pieces: new Map(s.pieces) });
  const keys = engine ? engine.chain(features.slice(0, rollback), `${units}|${ctx.format}`, f => sourceMark(f, content.sources)) : [];
  let from = 0;
  for (let i = keys.length - 1; i >= 0 && !from; i--) {
    const kept = engine.state(keys[i]);
    if (!kept) continue;
    restore(kept.state);
    for (let j = 0; j <= i; j++) ctx.status[features[j].id] = kept.status[j];
    from = i + 1;
  }

  features.forEach((f, index) => {
    if (index < from) return;
    if (index >= rollback) { ctx.status[f.id] = { state: 'rolled' }; return; }
    if (engine?.stuck.has(keys[index])) ctx.status[f.id] = { state: 'error', key: 'Feature.TooLong' };
    else { engine?.begin?.(keys[index]); runFeature(f); }
    engine?.store(keys[index], { state: snapshot(), status: features.slice(0, index + 1).map(x => ctx.status[x.id]) });
  });

  function runFeature(f) {
    if (f.suppressed) { ctx.status[f.id] = { state: 'suppressed' }; return; }
    const step = ops?.run[f.type] || run[f.type];
    if (!step) { ctx.status[f.id] = { state: 'error', key: EXACT_ONLY.has(f.type) ? 'Feature.NeedsExact' : 'Feature.Unknown' }; return; }
    ctx.warnings = [];
    const started = performance.now(), before = ctx.parts.slice(), bodies = before.map(p => p.bodies), solids = before.map(p => p.solid);
    try {
      const result = step(f);
      ctx.status[f.id] = result?.state ? result : ctx.warnings[0] || { state: 'ok' };
    } catch (e) {
      if (e instanceof FeatureError) ctx.status[f.id] = { state: 'error', key: e.key, args: e.args };
      else { console.warn('MatShape: feature failed', f.type, f.id, e?.message || e); ctx.status[f.id] = { state: 'error', key: 'Feature.Failed' }; }
      // a feature that failed half way leaves the parts as they were
      ctx.parts = before;
      before.forEach((p, i) => { p.bodies = bodies[i]; p.solid = solids[i]; });
      for (const made of [ctx.tools, ctx.threads, ctx.pieces, ctx.places]) made.delete(f.id);
    }
    ctx.status[f.id] = { ...ctx.status[f.id], ms: Math.round(performance.now() - started) };
  }

  // the parts with their names, colours and meshes
  const meta = content.parts || {}, numbers = numbersOf(ctx.parts, content);
  const named = p => {
    const own = meta[p.id] || {}, fid = String(p.id).split(/[.~]/)[0], base = meta[fid] || {};
    const body = /\.(\d+)$/.exec(String(p.id)), nth = ctx.pieces.has(fid) ? ctx.pieces.get(fid).indexOf(p.id) : body ? Number(body[1]) : 0;
    const number = numbers.get(p.id), { material, density } = lookOf(content, p.id);
    return { number, name: own.name || p.info?.name || (base.name && (nth > 0 || body) ? `${base.name} ${nth + 1}` : null), color: colourOf(content, p.id, number, p.info?.color), material: material ?? p.info?.material ?? null, density: density ?? p.info?.density ?? null,
      // what the feature brought along (the material a derived part has in its own Part Studio), for whoever reads the looks out of the content again (parts.js)
      given: p.info?.material || p.info?.density ? { material: p.info.material ?? null, density: p.info.density ?? null } : null };
  };
  if (chain) return { parts: ctx.parts.map(p => ({ id: p.id, ...named(p), bodies: p.bodies, get manifold() { return p.manifold; } })), status: ctx.status, threads: ctx.threads };
  const parts = ctx.parts.map((p, i) => {
    return {
      id: p.id,
      ...named(p),
      bodies: p.bodies,
      get manifold() { return p.manifold; },
      mesh: p.bodies ? meshOfBodies(p.bodies, exact, faceNum) : meshOf(p.manifold),
      index: i,
    };
  });

  const sketches = [];
  ctx.sketches.forEach((s, fid) => sketches.push({ fid, ...s, used: ctx.used.has(fid) }));
  const planes = [];
  ctx.planes.forEach((s, fid) => planes.push({ fid, ...s }));

  const listed = map => [...map].map(([fid, x]) => ({ fid, ...x }));
  const threads = [...(ops?.threadMarks() || []), ...[...ctx.threads.values()].flatMap(t => (t.marks || []).filter(m => parts.some(p => p.id === m.part)))];

  return { parts, sketches, planes, axes: listed(ctx.axes), points: listed(ctx.points), curves: listed(ctx.curves).map(c => ({ ...c, used: ctx.used.has(c.fid) })), threads, places: Object.fromEntries(ctx.places), variables: ctx.variables, status: ctx.status, arena, rollback, faceKeys: ctx.faceKeys, exact: !!exact, format: ctx.format };
}

/** The matrix that takes world coordinates into the coordinates of a frame (x, y in the plane, z along its normal). */
function intoFrame(f) {
  return [f.x[0], f.y[0], f.n[0], 0, f.x[1], f.y[1], f.n[1], 0, f.x[2], f.y[2], f.n[2], 0, -v3.dot(f.x, f.o), -v3.dot(f.y, f.o), -v3.dot(f.n, f.o), 1];
}

/** The cut of parts by a plane: per part its outlines in the plane (2D loops in the coordinates of the frame) and triangles that fill them (world, with uv = the 2D point). */
export function sectionOf(kernel, parts, frame) {
  const m = intoFrame(frame);
  return parts.map(part => {
    const local = part.manifold.transform(m);
    const cs = local.slice(0);
    const polygons = cs.toPolygons().map(loop => loop.map(p => [p[0], p[1]]));
    cs.delete(); local.delete();
    const flat = polygons.flat();
    const triangles = [], uv = [];
    if (polygons.length) {
      for (const t of kernel.triangulate(polygons, 1e-6)) for (const i of t) { const [u, v] = flat[i]; triangles.push(...toWorld(frame, u, v)); uv.push(u, v); }
    }
    return { partId: part.id, color: part.color, polygons, triangles, uv };
  });
}

/** The outline of parts seen along the normal of a plane (their shadow on it), as 2D loops in the coordinates of the frame, one list per part. */
export function outlineOf(parts, frame) {
  const m = intoFrame(frame);
  return parts.map(part => {
    const local = part.manifold.transform(m);
    const cs = local.project();
    const polygons = cs.toPolygons().map(loop => loop.map(p => [p[0], p[1]]));
    cs.delete(); local.delete();
    return { partId: part.id, polygons };
  });
}

/** The name of a face number of a result ("<feature>:end", "<feature>:<entity>" …). */
export function faceKey(result, n) {
  return n >= FACE_BASE ? result?.faceKeys?.[n - FACE_BASE] ?? `?${n}` : `?${n}`;
}

/** Of edges that may lie apart (a face pair that meets twice, copies), the connected group nearest to a point. */
function nearestGroup(topo, edges, at) {
  if (edges.length < 2 || !at) return edges;
  const parent = new Map();
  const find = v => { while (parent.get(v) !== v) { parent.set(v, parent.get(parent.get(v))); v = parent.get(v); } return v; };
  for (const e of edges) for (const v of [e.a, e.b]) if (!parent.has(v)) parent.set(v, v);
  for (const e of edges) { const ra = find(e.a), rb = find(e.b); if (ra !== rb) parent.set(ra, rb); }
  const groups = new Map();
  for (const e of edges) { const r = find(e.a); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(e); }
  if (groups.size < 2) return edges;
  let best = edges, dist = Infinity;
  for (const g of groups.values()) for (const e of g) { const d = distToSegment3(at, topo.P(e.a), topo.P(e.b)); if (d < dist) { dist = d; best = g; } }
  return best;
}

/** A triangle mesh for drawing and picking: positions (3 per corner, 3 corners per triangle), the face number of every triangle, and the edges between faces
    (pos: 2 points each, faces: the face numbers left and right, verts: the vertex numbers for chains, angle: between the normals, radians). */
function meshOf(manifold) {
  const mesh = manifold.getMesh();
  const props = mesh.vertProperties, tris = mesh.triVerts, np = mesh.numProp;
  const count = tris.length / 3;
  const positions = new Float32Array(count * 9);
  for (let t = 0; t < count; t++) {
    for (let c = 0; c < 3; c++) {
      const v = tris[t * 3 + c];
      positions[t * 9 + c * 3] = props[v * np];
      positions[t * 9 + c * 3 + 1] = props[v * np + 1];
      positions[t * 9 + c * 3 + 2] = props[v * np + 2];
    }
  }
  const faceIds = mesh.faceID && mesh.faceID.length === count ? Uint32Array.from(mesh.faceID) : new Uint32Array(count);
  const topo = topology(mesh);
  const E = topo.edges.length;
  const edges = { pos: new Float32Array(E * 6), faces: new Uint32Array(E * 2), verts: new Uint32Array(E * 2), angle: new Float32Array(E), count: E };
  topo.edges.forEach((e, i) => {
    edges.pos.set([...topo.P(e.a), ...topo.P(e.b)], i * 6);
    edges.faces[i * 2] = faceIds[e.L]; edges.faces[i * 2 + 1] = faceIds[e.R];
    edges.verts[i * 2] = e.a; edges.verts[i * 2 + 1] = e.b;
    edges.angle[i] = e.angle;
  });
  return { positions, faceIds, triangles: count, edges };
}

/** The same of exact bodies: the triangles with their exact normals, a number for every single face; edges.edge: the number of the edge each segment belongs to. */
function meshOfBodies(bodies, exact, faceNum) {
  const list = bodies.map(b => exact.mesh(b)), sum = f => list.reduce((n, m) => n + f(m), 0);
  if (bodies.length === 1 && bodies[0].view) return bodies[0].view;
  const count = sum(m => m.triangles), E = sum(m => m.edges.count);
  const out = { positions: new Float32Array(count * 9), normals: new Float32Array(count * 9), faceIds: new Uint32Array(count), triangles: count, exact: true,
    edges: { pos: new Float32Array(E * 6), faces: new Uint32Array(E * 2), verts: new Uint32Array(E * 2), angle: new Float32Array(E), edge: new Uint32Array(E), count: E } };
  const seen = new Map();
  let t = 0, e = 0, v = 0, lines = 0;
  list.forEach((m, k) => {
    const nums = bodies[k].names.map(n => { const again = seen.get(n[0]) || 0; seen.set(n[0], again + 1); return faceNum(n[0], again); });
    out.positions.set(m.positions, t * 9);
    out.normals.set(m.normals, t * 9);
    for (let i = 0; i < m.triangles; i++) out.faceIds[t + i] = nums[m.face[i]];
    out.edges.pos.set(m.edges.pos, e * 6);
    out.edges.angle.set(m.edges.angle, e);
    let max = 0;
    for (let i = 0; i < m.edges.count; i++) {
      for (let c = 0; c < 2; c++) { out.edges.faces[(e + i) * 2 + c] = nums[m.edges.sides[i * 2 + c]]; out.edges.verts[(e + i) * 2 + c] = v + m.edges.verts[i * 2 + c]; }
      out.edges.edge[e + i] = lines + m.edges.edge[i];
      max = Math.max(max, m.edges.edge[i] + 1);
    }
    t += m.triangles; e += m.edges.count; v += m.edges.points; lines += max;
  });
  if (bodies.length === 1) bodies[0].view = out;
  return out;
}

/** Frees everything the kernel made for a result. */
export function dispose(result) {
  if (!result) return;
  for (const obj of result.arena) {
    try { obj.delete(); } catch { /* freed already */ }
  }
  result.arena.length = 0;
}

/**
 * Separate parts that interpenetrate: [{ a, b, volume }] (part ids, mm³). Touching parts share no volume; a common volume that is tiny next to the parts (numerical noise
 * of faces that lie on each other) does not count. Only pairs whose boxes overlap are intersected, and at most `limit` parts are looked at (the kernel does the work).
 */
export function overlapsOf(parts, limit = 60) {
  const list = parts.slice(0, limit).map(p => ({ id: p.id, m: p.manifold, box: p.manifold.boundingBox(), v: p.manifold.volume() }));
  const found = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const A = list[i].box, B = list[j].box;
      let apart = false;
      for (let k = 0; k < 3; k++) if (A.max[k] <= B.min[k] + 1e-6 || B.max[k] <= A.min[k] + 1e-6) apart = true;
      if (apart) continue;
      const both = list[i].m.intersect(list[j].m);
      const volume = both.volume();
      both.delete();
      if (volume > Math.max(0.01, 1e-6 * Math.min(list[i].v, list[j].v))) found.push({ a: list[i].id, b: list[j].id, volume });
    }
  }
  return found;
}

/** Volume, surface and bounding box of a part (mm³, mm², mm). */
export function properties(part, exact = null) {
  if (part.bodies && exact) {
    const list = part.bodies.map(b => exact.properties(b)), volume = list.reduce((s, x) => s + x.volume, 0), boxes = part.bodies.map(b => exact.box(b));
    return {
      volume, area: list.reduce((s, x) => s + x.area, 0), exact: true,
      centre: [0, 1, 2].map(i => list.reduce((s, x) => s + x.centre[i] * x.volume, 0) / volume),
      box: { min: [0, 1, 2].map(i => Math.min(...boxes.map(b => b.min[i]))), max: [0, 1, 2].map(i => Math.max(...boxes.map(b => b.max[i]))) },
    };
  }
  const box = part.manifold.boundingBox();
  return { volume: part.manifold.volume(), area: part.manifold.surfaceArea(), box };
}
