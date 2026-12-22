/* MatShape – the section view: planes cut the parts away on the side their normal points to, and the cut faces are filled and hatched. The outlines of the cut are taken from the
   triangles of the parts (picking.js, cut), so the filled faces follow the hand while a plane is dragged, and instances of an assembly are cut like single parts. */

import * as THREE from '../../lib/three/three.module.js';
import { meshIndex, regions } from './picking.js';
import { dispose } from './view-materials.js';
import { segments } from './view-parts.js';

const HATCH = 6;                      // millimetres between two lines at a view of 200 mm; the hatching grows with the parts
const TURNS = [0, 90, 25, 115, 65, 155];   // degrees the hatching is turned by from part to part, so that parts that touch can be told apart

/** A frame seen from inside a part that stands at a matrix (column-major, a move and a turn): inverse = the inverse of that matrix. */
export function frameInside(frame, inverse) {
  const m = inverse, dir = v => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];
  const o = dir(frame.o);
  return { o: [o[0] + m[12], o[1] + m[13], o[2] + m[14]], x: dir(frame.x), y: dir(frame.y), n: dir(frame.n) };
}

/** The filled cut of a mesh: { positions (world), uv (mm in the plane), outline (pairs of points in the world), regions: [{ outer, holes }] } or null. */
export function capOf(mesh, frame, inverse) {
  const list = regions(meshIndex(mesh).cut(inverse ? frameInside(frame, inverse) : frame));
  if (!list.length) return null;
  const positions = [], uv = [], outline = [], world = (into, [u, v]) => { for (let k = 0; k < 3; k++) into.push(frame.o[k] + frame.x[k] * u + frame.y[k] * v); };
  for (const { outer, holes } of list) {
    const to2 = l => l.map(p => new THREE.Vector2(p[0], p[1])), all = [outer, ...holes].flat();
    for (const tri of THREE.ShapeUtils.triangulateShape(to2(outer), holes.map(to2))) for (const i of tri) {
      uv.push(...all[i]);
      world(positions, all[i]);
    }
    for (const loop of [outer, ...holes]) loop.forEach((p, i) => { world(outline, p); world(outline, loop[(i + 1) % loop.length]); });
  }
  return { positions, uv, outline, regions: list };
}

export class SectionLayer {
  /** materials: the pool, whose planes cut everything that belongs to a part. */
  constructor(materials) {
    this.materials = materials;
    this.group = new THREE.Group();
    this.frames = [];
    this.caps = [];                    // { partId, plane (number), frame, regions, mesh }
    this.keep = [];                    // the kept side of every plane as [nx, ny, nz, d]: n·p + d >= 0
    this.made = new Map();             // part id + plane -> { mesh, key, cap }
  }

  /** The cutting planes (frames), none = the whole parts. */
  setFrames(frames) {
    this.frames = frames;
    this.keep = frames.map(({ o, n }) => [-n[0], -n[1], -n[2], n[0] * o[0] + n[1] * o[1] + n[2] * o[2]]);
    const planes = this.keep.map(p => new THREE.Plane(new THREE.Vector3(p[0], p[1], p[2]), p[3]));
    this.materials.planes.splice(0, Infinity, ...planes);
    this.others = planes.map((_, i) => planes.filter((_, j) => j !== i));
  }

  /** Fills the cut faces of the parts (entries of PartLayer) that are shown. size: how big the scene is (for the hatching), palette: the colours of the lines. */
  fill(entries, size, palette) {
    for (const c of this.group.children) dispose(c);
    this.group.clear();
    this.caps = [];
    if (!this.frames.length) { this.made.clear(); return; }
    const made = new Map(), pitch = HATCH * Math.min(8, size / 100);
    const turns = new Map(entries.map((e, i) => { const a = TURNS[i % TURNS.length] * Math.PI / 180; return [e.id, [Math.cos(a) / pitch, Math.sin(a) / pitch]]; }));
    this.frames.forEach((frame, plane) => {
      const place = JSON.stringify(frame);
      for (const e of entries) {
        if (!e.visible) continue;
        // a part that did not change is not cut again (a colour, a selection, another part was changed)
        const id = plane + '/' + e.id, was = this.made.get(id), key = place + (e.moved ? e.matrix.join() : ''), cap = was?.mesh === e.part.mesh && was.key === key ? was.cap : capOf(e.part.mesh, frame, e.moved ? e.inverse : null);
        made.set(id, { mesh: e.part.mesh, key, cap });
        if (!cap) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(cap.positions, 3));
        const [c, s] = turns.get(e.id), { uv } = cap;
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv.map((v, i) => (i & 1 ? s * uv[i - 1] + c * v : c * v - s * uv[i + 1])), 2));
        const mesh = new THREE.Mesh(g, this.materials.cap(e.part.color, this.others[plane], plane + '/' + this.frames.length));
        const line = segments(cap.outline, this.materials.capLine(palette.edge, palette.edgeWidth, palette.edgeOpacity, this.others[plane], plane + '/' + this.frames.length), 2);
        this.group.add(mesh, line);
        this.caps.push({ partId: e.id, plane, frame, regions: cap.regions, mesh });
      }
    });
    this.made = made;
  }
}
