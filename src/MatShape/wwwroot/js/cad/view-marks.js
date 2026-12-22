/* MatShape – what is lit up in the 3D view: the thing under the pointer and the things that are chosen. A thing is named by a reference (the `ref` of a hit of pickAll, or made by hand):
     { part }                                  a whole part
     { part, face: number }                    a face                    { part, cap: number of the cutting plane }   its cut face in the section view
     { part, edge: number }                    an edge                   { part, segments: [positions in mesh.edges] }  any pieces of edges
     { part, vertex: number | [x, y, z] }      a corner (its number in the mesh, or a point in the coordinates of the part)
     { sketch, curve: entity id }              a curve of a sketch       { sketch, point: 'entity.k' }  one of its points
     { plane: key }                            a plane (drawn by the viewport itself) */

import * as THREE from '../../lib/three/three.module.js';
import { meshIndex } from './picking.js';
import { segments } from './view-parts.js';
import { dispose } from './view-materials.js';

const place = (m, p) => (m ? [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]] : p);

/** The triangles of a face (nine numbers each). */
function facePositions(mesh, face) {
  const list = meshIndex(mesh).faces.get(face) || [], out = new Float32Array(list.length * 9);
  list.forEach((t, i) => out.set(mesh.positions.subarray(t * 9, t * 9 + 9), i * 9));
  return out;
}

/** The points of segments of edges, six numbers each. */
export function segmentPositions(mesh, list) {
  const out = new Float32Array(list.length * 6);
  list.forEach((s, i) => out.set(mesh.edges.pos.subarray(s * 6, s * 6 + 6), i * 6));
  return out;
}

export class Marks {
  /** look: { colour (name in the palette), face (opacity), width (added to the width of the edges), dot } ; find(ref) -> the part entry { part, matrix }, sketches, caps. */
  constructor(materials, look, find) {
    Object.assign(this, { materials, look, find });
    this.group = new THREE.Group();
    this.refs = [];
  }

  set(refs, palette) {
    this.refs = refs;
    this.group.children.forEach(dispose);
    this.group.clear();
    const { materials: M, look } = this, colour = palette[look.colour], dots = [];
    const add = (o, matrix) => { if (matrix) { o.matrixAutoUpdate = false; o.matrix.fromArray(matrix); } this.group.add(o); };
    const film = positions => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(positions, 3)); const m = new THREE.Mesh(g, M.film({ color: colour, opacity: look.face })); m.renderOrder = 3; return m; };
    const lines = (positions, width = palette.edgeWidth + look.width) => segments(positions, M.line(colour, width, { depthTest: false, clip: true }), 9);
    for (const ref of refs) {
      if (ref.sketch !== undefined) {
        const s = this.find.sketch(ref);
        if (s?.length === 3) dots.push(...s); else if (s?.length) add(lines(s, palette.sketchWidth + look.width));
        continue;
      }
      if (ref.part === undefined) continue;
      if (ref.cap !== undefined) { const cap = this.find.cap(ref); if (cap) { const m = film(cap.mesh.geometry.attributes.position.array.slice()); m.material = M.film({ color: colour, opacity: look.face, clip: false }); add(m); } continue; }
      const e = this.find.part(ref.part);
      if (!e) continue;
      const { mesh } = e.part, index = meshIndex(mesh);
      if (ref.face !== undefined) { const p = facePositions(mesh, ref.face); if (p.length) add(film(p), e.matrix); }
      const list = ref.segments || (ref.edge !== undefined ? index.edges.list.get(ref.edge) : null);
      if (list?.length) add(lines(segmentPositions(mesh, list)), e.matrix);
      if (ref.vertex !== undefined) { const p = Array.isArray(ref.vertex) ? ref.vertex : index.corners.list[ref.vertex]?.point; if (p) dots.push(...place(e.matrix, p)); }
    }
    if (dots.length) {
      const o = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(dots, 3)), M.dot(colour, look.dot, palette.halo));
      o.renderOrder = 10;
      this.group.add(o);
    }
  }
}
