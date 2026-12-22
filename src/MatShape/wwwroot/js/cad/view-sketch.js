/* MatShape – sketches in the 3D view: the ones that are shown in the model, and the one being edited with its grid, regions, dimensions, preview and guides. The picture of the
   edited sketch is made of layers; a layer is built again only when what it shows is new, so a move of the pointer touches the preview and the guides, not the hundred curves
   that are finished. Lines of one colour and width are one object. */

import * as THREE from '../../lib/three/three.module.js';
import { entityPolyline, toWorld } from './geom.js';
import { pointAt, pointKeys } from './sketcheq.js';
import { segments } from './view-parts.js';
import { dispose } from './view-materials.js';

/** The points of an entity that can be picked: [key, point] (the keys of the constraints: a, b, s, e, c, p …). */
export const pointsOf = e => pointKeys(e).map(k => [k, pointAt(e, k)]);

/** The curve of an entity in the world, six numbers per segment. */
const FINE = 1.5 * Math.PI / 180;      // the steps of a round curve in the view: they are not to be seen when zoomed in
export function curvePositions(frame, e) {
  const p = entityPolyline(e, FINE).map(q => toWorld(frame, q[0], q[1])), out = new Float32Array(Math.max(0, p.length - 1) * 6);
  for (let i = 1; i < p.length; i++) { out.set(p[i - 1], (i - 1) * 6); out.set(p[i], (i - 1) * 6 + 3); }
  return out;
}

/** Things gathered by a key and put into the scene as one object each. */
class Buckets {
  constructor() { this.map = new Map(); }
  add(key, make, positions) { let b = this.map.get(key); if (!b) this.map.set(key, b = { make, list: [], n: 0 }); b.list.push(positions); b.n += positions.length; }
  into(group) {
    for (const { make, list, n } of this.map.values()) {
      const all = new Float32Array(n);
      let at = 0;
      for (const p of list) { all.set(p, at); at += p.length; }
      group.add(make(all));
    }
    return group;
  }
}

function dots(positions, material, order = 7) {
  const o = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)), material);
  o.renderOrder = order;
  o.frustumCulled = false;
  return o;
}

/** The dark border below lines of a width (themes with light lines only). */
function rimmed(buckets, M, palette, width, dash, positions) {
  if (palette.rim !== undefined) buckets.add(['rim', width, dash].join(), all => segments(all, M.line(palette.rim, width + 2.4, { depthTest: false, dash }), 5), positions);
}

/**
 * The lines and points of a sketch. style: { color } for everything (other sketches, previews), or the states of the sketch being edited: status (Map id -> defined | free | conflict:
 * black, blue, red like OnShape), pointStatus (Map 'id.k' -> state), selected (Set of 'e:id' and 'p:id.k'), hover (id), hoverPoint ('id.k'), points (draw the ends).
 */
function sketchObject(M, palette, frame, entities, style) {
  const buckets = new Buckets(), colourOf = state => (state === 'conflict' ? palette.conflict : state === 'defined' ? palette.defined : palette.sketch);
  const line = (colour, width, dash, p) => { rimmed(buckets, M, palette, width, dash, p); buckets.add(['l', colour, width, dash].join(), all => segments(all, M.line(colour, width, { depthTest: false, dash }), 6), p); };
  const dot = (colour, p) => {
    const big = colour === palette.select || colour === palette.hover;
    buckets.add('p' + colour, all => dots(all, M.dot(colour, big ? 10 : palette.rim ? 9 : 7, big ? palette.halo : palette.rim ?? null)), toWorld(frame, p[0], p[1]));
  };
  for (const e of entities || []) {
    const selected = style.selected?.has?.('e:' + e.id), hovered = style.hover === e.id, state = style.status?.get(e.id);
    const colour = selected ? palette.select : hovered ? palette.hover : style.status ? (e.use && !e.of && state !== 'conflict' ? palette.used : colourOf(state)) : style.color;
    if (e.t === 'point') { dot(style.selected?.has?.('p:' + e.id + '.p') ? palette.select : colour, e.p); continue; }
    if (e.cons && !selected && !hovered) line(state === 'conflict' ? palette.conflict : palette.cons, palette.sketchWidth * 0.75, [7, 5], curvePositions(frame, e));
    else line(colour, palette.sketchWidth + (selected || hovered ? 1 : 0), null, curvePositions(frame, e));
    // the ends of geometry taken from the model (fixed) stay quiet: a cut or a text has many
    if (!style.points || (e.use && !selected && !hovered)) continue;
    for (const [k, p] of pointsOf(e)) {
      const key = e.id + '.' + k;
      dot(style.selected?.has?.('p:' + key) ? palette.select : style.hoverPoint === key ? palette.hover : style.pointStatus ? colourOf(style.pointStatus.get(key)) : colour, p);
    }
  }
  return buckets.into(new THREE.Group());
}

/** An axis, a point or a curve in space (feature-view.js): the axis dash-dotted like in a drawing. */
function spaceObject(M, palette, s) {
  const group = new THREE.Group();
  for (const c of s.curves) group.add(segments(c.positions, s.space === 'axis' ? M.line(palette.plane, 1.6, { depthTest: false, dash: [14, 5] }) : M.line(palette.sketch, palette.sketchWidth, { depthTest: false }), 6));
  if (s.points.length) group.add(dots(new Float32Array(s.points.flatMap(p => p.at)), M.dot(palette.plane, 9, palette.halo)));
  return group;
}

/** The grid of a sketch and its two axes. */
function gridObject(M, palette, frame, step, extent) {
  const n = Math.min(200, Math.ceil(extent / step)), lim = n * step, pts = [], group = new THREE.Group();
  for (let i = -n; i <= n; i++) { const s = i * step; pts.push([s, -lim], [s, lim], [-lim, s], [lim, s]); }
  const lines = (list, material) => new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(p => toWorld(frame, p[0], p[1])), 3)), material);
  group.add(lines(pts, M.thin(palette.grid, palette.gridOpacity)), lines([[-lim, 0], [lim, 0], [0, -lim], [0, lim]], M.thin(palette.axis, 0.55)));
  return group;
}

/** A region of a sketch, filled; its holes stay open. */
function fillObject(M, palette, f, loop, selected) {
  const to2 = list => list.map(p => new THREE.Vector2(p[0], p[1])), shape = new THREE.Shape(to2(loop.points));
  shape.holes = (loop.holes || []).map(h => new THREE.Path(to2(h.points || h)));
  const g = new THREE.ShapeGeometry(shape);
  g.applyMatrix4(new THREE.Matrix4().fromArray([...f.x, 0, ...f.y, 0, ...f.n, 0, ...f.o, 1]));
  return new THREE.Mesh(g, M.film({ color: selected ? palette.select : palette.sketch, opacity: selected ? 0.3 : 0.1, clip: false, over: false }));
}

export class SketchLayer {
  constructor(materials, invalidate) {
    this.materials = materials;
    this.invalidate = invalidate;
    this.group = new THREE.Group();       // the sketches that are shown in the model
    this.shown = new Map();               // sketch id -> { sketch, key, object, curves }
    this.edited = new THREE.Group();      // the sketch being edited
    this.layers = new Map();              // name -> { key, object }
    this.pictures = new Map();
  }

  // ---- the sketches of the model --------------------------------------------------------------------------------------------------------------------------------

  /** sketches: { fid, frame, entities }, or what features made in space: { fid, space: 'axis' | 'point' | 'curve', curves, points } (feature-view.js), as things() gives them. */
  setSketches(sketches, palette) {
    const map = new Map();
    for (const s of sketches) {
      const key = JSON.stringify([...(s.space ? [s.key, palette.plane, palette.halo] : [s.frame, s.entities]), palette.sketch, palette.sketchWidth, palette.cons]), was = this.shown.get(s.fid);
      if (was?.key === key) { was.sketch = s; map.set(s.fid, was); this.shown.delete(s.fid); continue; }
      const object = s.space ? spaceObject(this.materials, palette, s) : sketchObject(this.materials, palette, s.frame, s.entities, { color: palette.sketch });
      this.group.add(object);
      map.set(s.fid, { sketch: s, key, object });
    }
    for (const x of this.shown.values()) { this.group.remove(x.object); dispose(x.object); }
    this.shown = map;
  }

  /** The curves and points of a shown sketch for picking (made when first asked for): { curves: [{ id, cons, positions }], points: [{ key, at }] }. */
  things(x) {
    return x.things ||= x.sketch.space ? x.sketch : {
      curves: x.sketch.entities.filter(e => e.t !== 'point').map(e => ({ id: e.id, cons: !!e.cons, positions: curvePositions(x.sketch.frame, e) })),
      points: x.sketch.entities.flatMap(e => pointsOf(e).map(([k, p]) => ({ key: e.id + '.' + k, at: toWorld(x.sketch.frame, p[0], p[1]) }))),
    };
  }

  /** What a reference { sketch, curve } or { sketch, point } means: numbers of its segments (six each) or of its point (three). */
  find({ sketch, curve, point }) {
    const x = this.shown.get(sketch), t = x && this.things(x);
    return t && (point !== undefined ? t.points.find(p => p.key === point)?.at : t.curves.find(c => c.id === curve)?.positions);
  }

  // ---- the sketch being edited ----------------------------------------------------------------------------------------------------------------------------------

  /** Shows a layer; build() is called only when the key is new. */
  layer(name, key, build) {
    const was = this.layers.get(name);
    if (was?.key === key) return;
    const object = key === null ? null : build();
    if (object) this.edited.add(object);
    // the old one goes after the new one is there
    if (was) { this.edited.remove(was.object); dispose(was.object); this.layers.delete(name); }
    if (object) this.layers.set(name, { key, object });
  }

  /** state: see Sketcher.draw; null closes the sketch. mm: the millimetres of a pixel. */
  setOverlay(state, palette) {
    if (!state) { for (const name of [...this.layers.keys()]) this.layer(name, null); return; }
    const M = this.materials, f = state.frame, look = [palette.sketch, palette.select, palette.hover, palette.defined, palette.used, palette.grid, palette.sketchWidth], at = JSON.stringify([f, look]);
    const list = s => (s ? [...s].join() : '');
    this.layer('grid', at + state.grid + '/' + state.gridExtent, () => gridObject(M, palette, f, state.grid, state.gridExtent));
    const image = state.image?.src ? state.image : null;
    this.layer('image', image && at + JSON.stringify([image.src.length, image.src.slice(-64), image.x, image.y, image.width, image.aspect, image.opacity]), () => this.imageObject(f, image));
    const loops = state.loops || [];
    this.layer('fills', loops.length ? at + JSON.stringify([loops.map(l => [l.key, l.points, l.holes]), state.selectedProfiles]) : null, () => {
      const g = new THREE.Group();
      for (const l of loops) g.add(fillObject(M, palette, f, l, state.selectedProfiles?.includes(l.key)));
      return g;
    });
    this.layer('curves', at + JSON.stringify([state.entities, state.hover, state.hoverPoint, state.status && [...state.status], state.pointStatus && [...state.pointStatus]]) + list(state.selected),
      () => sketchObject(M, palette, f, state.entities, { color: palette.sketch, selected: state.selected, hover: state.hover, hoverPoint: state.hoverPoint, points: true, status: state.status, pointStatus: state.pointStatus }));
    const origin = state.selected?.has?.('p:origin.p');
    this.layer('origin', state.origin ? at + origin : null, () => dots(new Float32Array(toWorld(f, 0, 0)), M.dot(origin ? palette.select : palette.defined, 9), 10));
    this.layer('preview', state.preview?.length ? at + JSON.stringify(state.preview) : null, () => sketchObject(M, palette, f, state.preview, { color: palette.select, points: true }));
    // dimensions: extension and dimension lines with arrows, leaders, angle arcs (thin, in the colour of their state), one object per colour
    const marks = new Buckets(), notes = (state.annotations || []).filter(a => a.segs.length);
    this.layer('dims', notes.length ? at + JSON.stringify(notes) : null, () => {
      for (const a of notes) {
        const colour = a.state === 'conflict' ? palette.conflict : a.state === 'selected' ? palette.select : a.state === 'preview' ? palette.hover : a.state === 'driven' ? palette.cons : palette.dim;
        const p = a.segs.flatMap(([p, q]) => [...toWorld(f, p[0], p[1]), ...toWorld(f, q[0], q[1])]);
        rimmed(marks, M, palette, 1.3, null, p);
        marks.add(colour, all => segments(all, M.line(colour, 1.3, { depthTest: false }), 8), p);
      }
      return marks.into(new THREE.Group());
    });
    // the guides of snapping: dashed lines to the point a new point lines up with
    this.layer('guides', state.guides?.length ? at + JSON.stringify(state.guides) : null, () => segments(state.guides.flatMap(([p, q]) => [...toWorld(f, p[0], p[1]), ...toWorld(f, q[0], q[1])]), M.line(palette.hover, 1.2, { depthTest: false, dash: [5, 4] }), 9));
    this.layer('snap', state.snap ? at + state.snap : null, () => dots(new Float32Array(toWorld(f, state.snap[0], state.snap[1])), M.dot(palette.select, 12, palette.halo), 10));
  }

  /** A picture lying in the plane of a sketch (to trace): centred at x, y, width in mm, see-through; the textures are kept per picture. */
  imageObject(f, img) {
    let texture = this.pictures.get(img.src);
    if (!texture) {
      texture = new THREE.TextureLoader().load(img.src, () => this.invalidate());
      texture.colorSpace = THREE.SRGBColorSpace;
      if (this.pictures.size > 8) { this.pictures.forEach(p => p.dispose()); this.pictures.clear(); }
      this.pictures.set(img.src, texture);
    }
    const w = img.width, h = img.width * (img.aspect || 1), corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([u, v]) => toWorld(f, img.x + u, img.y + v)), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap(i => corners[i]), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: img.opacity ?? 0.6, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
    mesh.renderOrder = 4;
    return mesh;
  }
}
