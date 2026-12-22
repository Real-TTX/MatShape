/* MatShape – mate connectors in the 3D view: a small cross of axes (x red, y green, z blue, the ring lies in the plane of the connector) that keeps its size on the screen, and dots
   where a face has more places to take hold of. Shown before the click, for the first pick of a mate and for the mate that is chosen in the list. */

import * as THREE from '../../lib/three/three.module.js';
import { matrixOf } from './assembly-math.js';

// in pixels; drawn over everything, so a connector inside a hole can be seen
const SHAFT = 34, RING = 9;
const shapes = {
  shaft: new THREE.CylinderGeometry(1.3, 1.3, SHAFT - 6, 8).translate(0, (SHAFT - 6) / 2, 0),
  tip: new THREE.ConeGeometry(3.4, 8, 12).translate(0, SHAFT - 3, 0),
  ring: new THREE.TorusGeometry(RING, 1.3, 8, 40),
  disc: new THREE.CircleGeometry(RING, 32),
  dot: new THREE.SphereGeometry(3, 12, 8),
};
const materials = new Map();
function paint(color, opacity = 1) {
  const key = color + '/' + opacity;
  if (!materials.has(key)) materials.set(key, new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  return materials.get(key);
}
// the arrows are made along y
const AXES = [['#e5484d', new THREE.Matrix4().makeRotationZ(-Math.PI / 2)], ['#30a46c', new THREE.Matrix4()], ['#3b82f6', new THREE.Matrix4().makeRotationX(Math.PI / 2)]];
const TONES = { hover: '#f59e0b', picked: '#8b5cf6', chosen: '#8b5cf6' };

export class ConnectorMarks {
  constructor(viewport) {
    this.view = viewport;
    this.group = new THREE.Group();
    viewport.overlayGroup.add(this.group);
  }

  /** hover: the connector under the pointer; dots: the other places of the face; picked, chosen: connectors that stay marked. All in the coordinates of the world. */
  show({ hover = null, dots = [], picked = [], chosen = [] } = {}) {
    if (!hover && !dots.length && !picked.length && !chosen.length && !this.group.children.length) return;
    this.group.clear();
    for (const o of dots.slice(0, 80)) this.add(shapes.dot, paint(TONES.hover), new THREE.Matrix4().makeTranslation(...o), new THREE.Matrix4(), 20);
    for (const [frames, tone] of [[picked, TONES.picked], [chosen, TONES.chosen], [hover ? [hover] : [], TONES.hover]]) for (const f of frames) this.triad(f, tone);
    this.view.invalidate();
  }

  clear() { this.show(); }

  triad(frame, tone) {
    const at = new THREE.Matrix4().fromArray(matrixOf(frame)), own = new THREE.Matrix4();
    this.add(shapes.disc, paint(tone, 0.25), at, own, 21);
    this.add(shapes.ring, paint(tone), at, own, 22);
    for (const [color, turn] of AXES) { this.add(shapes.shaft, paint(color), at, turn, 23); this.add(shapes.tip, paint(color), at, turn, 23); }
  }

  add(shape, material, at, own, order) {
    const mesh = new THREE.Mesh(shape, material), size = new THREE.Matrix4();
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
    // the size is one of the screen: it follows the zoom without anybody telling it
    mesh.onBeforeRender = () => { const s = this.view.mmPerPixel; mesh.matrixWorld.copy(at).multiply(size.makeScale(s, s, s)).multiply(own); };
    this.group.add(mesh);
  }
}
