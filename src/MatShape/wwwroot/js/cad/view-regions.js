/* MatShape – the regions of sketches as filled areas in the 3D view, while a dialog asks which of them it works on: chosen ones strong, the others faint, the one under the pointer lit up. */

import * as THREE from '../../lib/three/three.module.js';

const LOOK = { chosen: ['select', 0.42], free: ['sketch', 0.1], hover: ['hover', 0.4] };

/** The areas of regions ({ points, holes }) in the plane of a frame, one mesh for all of them (a sketch can have thousands). */
function area(viewport, frame, loops, [colour, opacity], order, behind = false) {
  const list = [], path = points => points.map(p => new THREE.Vector2(p[0], p[1]));
  for (const loop of loops) {
    const shape = new THREE.Shape(path(loop.points));
    shape.holes = (loop.holes || []).map(h => new THREE.Path(path(h.points)));
    const g = new THREE.ShapeGeometry(shape), at = g.attributes.position.array;
    for (const i of g.index.array) list.push(at[i * 3], at[i * 3 + 1], 0);
    g.dispose();
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
  const mesh = new THREE.Mesh(geometry, viewport.materials.film({ color: viewport.palette[colour], opacity: behind ? opacity * 0.5 : opacity, clip: false, over: !behind, behind }));
  mesh.matrixAutoUpdate = false;
  mesh.matrix.fromArray([...frame.x, 0, ...frame.y, 0, ...frame.n, 0, ...frame.o, 1]);
  mesh.renderOrder = order;
  return mesh;
}

/** Shows the regions of sketches: [{ frame, loops, chosen: numbers of loops }]; an empty list: none. */
export function showRegions(viewport, sketches) {
  const group = new THREE.Group();
  for (const { frame, loops, chosen } of sketches) {
    const on = new Set(chosen), pick = want => loops.filter((_, i) => on.has(i) === want);
    for (const [want, look] of [[false, LOOK.free], [true, LOOK.chosen]]) { const some = pick(want); if (some.length) group.add(area(viewport, frame, some, look, 5), ...(want ? [area(viewport, frame, some, look, 4, true)] : [])); }
  }
  viewport.extra('regions', group.children.length ? group : null);
}

/** Lights up one region, or none. */
export function hoverRegion(viewport, frame, loop) {
  viewport.extra('region-hover', loop ? new THREE.Group().add(area(viewport, frame, [loop], LOOK.hover, 6), area(viewport, frame, [loop], LOOK.hover, 6, true)) : null);
}
