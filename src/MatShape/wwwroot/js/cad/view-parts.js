/* MatShape – the parts in the 3D view. What the graphics card holds of a mesh is made once and stays as long as a part in the view uses that mesh object: after a change of the model
   only the parts with a new mesh are built, instances of an assembly share one mesh and differ by a matrix, and colours, selection and the display mode only swap materials.
   A part: { id, color, mesh, matrix? (column-major, 16 numbers), appearance? { opacity, metalness, roughness }, faceColors? { name of a face: colour } }. */

import * as THREE from '../../lib/three/three.module.js';
import { LineSegments2 } from '../../lib/three/lines/LineSegments2.js';
import { LineSegmentsGeometry } from '../../lib/three/lines/LineSegmentsGeometry.js';
import { boxOf, linesOf, smoothNormals } from './view-mesh.js';
import { PLAIN } from './view-materials.js';

/** shaded: with edges; shaded-plain: without; hidden: edges behind the faces too, dashed; lines: a drawing, faces like paper; wireframe: edges only; ghost: see-through. */
export const DISPLAY_MODES = ['shaded', 'shaded-plain', 'hidden', 'lines', 'wireframe', 'ghost'];
const MODES = {
  shaded: { edges: true, outline: 0.55 },
  'shaded-plain': { edges: false, outline: 0 },
  hidden: { edges: true, behind: true, outline: 0.75 },
  lines: { edges: true, outline: 1, flat: true },
  wireframe: { edges: true, outline: 0.9, opacity: 0.04, through: true },
  ghost: { edges: true, outline: 0.7, opacity: 0.28, through: true },
};
export const SHADOWED = ['shaded', 'shaded-plain', 'hidden'];
/** The parts themselves (not their edges, planes, sketches …) are also in this layer: the shadow on the ground is made from it. */
export const SOLID_LAYER = 1;
const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Lines as an object: positions = six numbers per segment. */
export function segments(positions, material, order = 0) {
  const o = new LineSegments2(new LineSegmentsGeometry().setPositions(positions instanceof Float32Array ? positions : new Float32Array(positions)), material);
  if (material.dashed) o.computeLineDistances();
  o.renderOrder = order;
  return o;
}

/** What the graphics card holds of meshes, by the mesh object, with the number of its users. */
class MeshStore {
  constructor() { this.map = new Map(); }

  take(mesh) {
    let g = this.map.get(mesh);
    if (!g) this.map.set(mesh, g = this.make(mesh));
    g.uses++;
    return g;
  }

  drop(g) {
    if (--g.uses > 0) return;
    this.map.delete(g.mesh);
    g.painted.forEach(p => { p.deleteAttribute('position'); p.deleteAttribute('normal'); p.dispose(); });
    for (const x of [g.surface, g.sharp, g.smooth]) x?.dispose();
  }

  make(mesh) {
    const surface = new THREE.BufferGeometry(), b = boxOf(mesh.positions) || [0, 0, 0, 0, 0, 0];
    surface.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    surface.setAttribute('normal', new THREE.BufferAttribute(mesh.normals || smoothNormals(mesh.positions), 3));
    surface.boundingBox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
    surface.boundingSphere = surface.boundingBox.getBoundingSphere(new THREE.Sphere());
    const { sharp, smooth } = linesOf(mesh), lines = p => (p.length ? new LineSegmentsGeometry().setPositions(p) : null);
    return { mesh, uses: 0, surface, sharp: lines(sharp), smooth: lines(smooth), box: b, painted: new Map() };
  }

  /** The surface with a colour per face; colours: Map face number -> colour, base: the colour of the other faces. The points are shared with the plain surface. */
  painted(g, colours, base) {
    const key = JSON.stringify([base, ...colours]);
    if (!g.painted.has(key)) {
      if (g.painted.size > 8) this.unpaint(g);
      const ids = g.mesh.faceIds, data = new Uint16Array(ids.length * 9), of = new Map(), linear = c => new THREE.Color(c).toArray().map(v => Math.round(Math.min(1, v) * 65535)), rest = linear(base);
      for (const [n, c] of colours) of.set(n, linear(c));
      for (let t = 0; t < ids.length; t++) { const c = of.get(ids[t]) || rest; for (let k = 0; k < 9; k++) data[t * 9 + k] = c[k % 3]; }
      const p = new THREE.BufferGeometry();
      p.setAttribute('position', g.surface.attributes.position);
      p.setAttribute('normal', g.surface.attributes.normal);
      p.setAttribute('color', new THREE.BufferAttribute(data, 3, true));
      p.boundingBox = g.surface.boundingBox;
      p.boundingSphere = g.surface.boundingSphere;
      g.painted.set(key, p);
    }
    return g.painted.get(key);
  }

  /** Colours that are tried one after the other do not pile up; the ones on the screen are made again when they are asked for. */
  unpaint(g) {
    g.painted.forEach(p => { p.deleteAttribute('position'); p.deleteAttribute('normal'); p.dispose(); });
    g.painted.clear();
  }
}

export class PartLayer {
  constructor(materials) {
    this.materials = materials;
    this.group = new THREE.Group();
    this.store = new MeshStore();
    this.map = new Map();             // part id -> { id, part, mesh, sharp, smooth, behind, matrix, inverse, box, gpu, visible }
    this.mode = 'shaded';
    this.selected = new Set();
    this.hovered = null;
    this.faceName = null;             // number of a face -> its name (for faceColors)
  }

  /** The parts of the view; the ones that stay keep their objects. Returns whether a shape or a place is new. */
  set(parts, hidden) {
    const old = this.map, map = new Map(), dropped = [];
    let changed = false;
    for (const part of parts) {
      if (map.has(part.id)) continue;
      let e = old.get(part.id);
      if (!e) { e = this.entry(part.id); changed = true; }
      old.delete(part.id);
      if (e.gpu?.mesh !== part.mesh) { if (e.gpu) dropped.push(e.gpu); this.shape(e, this.store.take(part.mesh)); changed = true; }
      e.part = part;
      changed = this.place(e, part.matrix || ONE) || changed;
      const visible = !hidden.has(part.id);
      changed ||= visible !== e.visible;
      e.visible = visible;
      map.set(part.id, e);
    }
    for (const e of old.values()) { dropped.push(e.gpu); this.group.remove(e.mesh, e.sharp, e.smooth, e.behind); changed = true; }
    this.map = map;
    dropped.forEach(g => this.store.drop(g));
    return changed;
  }

  entry(id) {
    const line = () => { const l = new LineSegments2(undefined, this.materials.line(0, 1)); l.geometry.dispose(); return l; };
    const e = { id, part: null, mesh: new THREE.Mesh(), sharp: line(), smooth: line(), behind: line(), matrix: null, inverse: null, box: null, gpu: null, visible: true };
    e.mesh.layers.enable(SOLID_LAYER);
    e.behind.renderOrder = 1;
    e.smooth.renderOrder = e.sharp.renderOrder = 2;
    for (const o of [e.mesh, e.sharp, e.smooth, e.behind]) { o.matrixAutoUpdate = false; this.group.add(o); }
    return e;
  }

  shape(e, gpu) {
    e.gpu = gpu;
    e.mesh.geometry = gpu.surface;
    e.box = null;
    e.matrix = null;
    if (gpu.sharp) e.sharp.geometry = e.behind.geometry = gpu.sharp;
    if (gpu.smooth) e.smooth.geometry = gpu.smooth;
  }

  /** Moves a part; false when it is there already. */
  place(e, matrix) {
    if (e.matrix && e.matrix.every((v, i) => v === matrix[i])) return false;
    e.matrix = Array.from(matrix);
    const m = new THREE.Matrix4().fromArray(e.matrix);
    e.moved = e.matrix.some((v, i) => v !== ONE[i]);
    e.inverse = m.clone().invert().elements;
    for (const o of [e.mesh, e.sharp, e.smooth, e.behind]) { o.matrix.copy(m); o.matrixWorldNeedsUpdate = true; }
    const b = e.gpu.surface.boundingBox.clone().applyMatrix4(m);
    e.box = [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
    return true;
  }

  /** The materials of all parts for the display mode, the colours and the selection of now. */
  dress(palette) {
    const mode = MODES[this.mode] || MODES.shaded, M = this.materials;
    M.setStyle({ line: palette.edge, width: palette.edgeWidth * 1.7, opacity: mode.outline * palette.edgeOpacity, paper: palette.paper, flat: !!mode.flat });
    const sharp = M.line(palette.edge, palette.edgeWidth, { opacity: palette.edgeOpacity, clip: true }), smooth = M.line(palette.edge, Math.max(1, palette.edgeWidth * 0.6), { opacity: palette.edgeOpacity * 0.45, clip: true });
    const behind = M.line(palette.edge, 1.1, { opacity: palette.edgeOpacity * 0.5, clip: true, dash: [5, 4], behind: true });
    for (const e of this.map.values()) {
      const { part } = e, a = part.appearance || PLAIN, on = this.selected.has(part.id), lit = this.hovered === part.id, colours = part.faceColors && !mode.flat ? this.colours(e) : null;
      e.mesh.geometry = colours?.size ? this.store.painted(e.gpu, colours, part.color) : e.gpu.surface;
      e.mesh.material = M.surface({
        color: part.color, opacity: Math.min(mode.opacity ?? 1, a.opacity ?? 1), metalness: a.metalness, roughness: a.roughness, painted: !!colours?.size,
        tint: on ? palette.select : lit ? palette.hover : null, much: on ? 0.8 : lit ? 0.3 : 0, glow: mode.flat && (on || lit) ? 0.35 : on || lit ? 0.1 : 0,
      });
      e.sharp.material = sharp;
      e.smooth.material = smooth;
      e.behind.material = behind;
      e.mesh.visible = e.visible;
      e.sharp.visible = e.visible && mode.edges && !!e.gpu.sharp;
      e.smooth.visible = e.visible && mode.edges && !!e.gpu.smooth;
      e.behind.visible = e.visible && !!mode.behind && !!e.gpu.sharp;
      if (e.behind.visible && !e.gpu.sharp.attributes.instanceDistanceStart) e.behind.computeLineDistances();
    }
  }

  /** The colours of single faces by their numbers (looked up again only when the shape, the colours or the names are new). */
  colours(e) {
    const given = e.part.faceColors, key = JSON.stringify(given), was = e.tints;
    if (was?.key === key && was.gpu === e.gpu && was.names === this.faceName) return was.map;
    const out = new Map();
    let last = -1;
    for (const n of e.part.mesh.faceIds) {
      if (n === last) continue;
      last = n;
      const colour = given[this.faceName?.(n) ?? n];
      if (colour) out.set(n, colour);
    }
    e.tints = { key, gpu: e.gpu, names: this.faceName, map: out };
    return out;
  }

  /** Are faces of this mode no obstacle for the eye (hidden edges can be picked like the others)? */
  get through() { return !!MODES[this.mode]?.through; }

  /** The box of the parts that are shown (or of some of them): [x0, y0, z0, x1, y1, z1] or null. */
  bounds(ids = null) {
    let b = null;
    for (const e of this.map.values()) {
      if (ids ? !ids.has(e.id) : !e.visible) continue;
      b ||= [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = 0; i < 3; i++) { b[i] = Math.min(b[i], e.box[i]); b[i + 3] = Math.max(b[i + 3], e.box[i + 3]); }
    }
    return b;
  }
}
