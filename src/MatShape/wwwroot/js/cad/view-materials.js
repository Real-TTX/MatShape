/* MatShape – the materials of the 3D view, kept in one place. The view asks for a material by what it looks like and gets the same object again: three.js links a new shader program
   when the last material that used it is thrown away, so nothing is thrown away while the pointer moves or a feature is computed (that cost more than a whole frame).
   The surfaces have a small studio of their own instead of a picture of surroundings: a few soft lights around the viewer, reflected sharp or blurred by the roughness, written as a
   formula into the shader – no file, nothing to prepare, and it stays with the viewer like the lamp of a workbench. The outline of round faces is drawn there too. */

import * as THREE from '../../lib/three/three.module.js';
import { LineMaterial } from '../../lib/three/lines/LineMaterial.js';

/** How a part looks that says nothing about it. */
export const PLAIN = { opacity: 1, metalness: 0.08, roughness: 0.55 };
const KEPT = 400;

const STUDIO = /* glsl */`
uniform vec3 msLine;
uniform float msLineWidth;
uniform float msLineOpacity;
uniform vec3 msPaper;
uniform float msFlat;
float msLamp(vec3 r, vec3 to, float size, float soft) { return smoothstep(cos(min(size + soft, 3.1)), cos(max(size - soft, 0.0)), dot(r, to)); }
vec3 msStudio(vec3 r, float roughness) {
  float soft = 0.05 + roughness * 1.1;
  vec3 c = mix(vec3(0.30, 0.31, 0.33), vec3(0.72, 0.76, 0.82), smoothstep(-0.35 - soft, soft + 0.2, r.y));
  float gain = 1.0 / (1.0 + 2.2 * roughness);
  c += vec3(2.1) * gain * msLamp(r, normalize(vec3(-0.45, 0.8, 0.45)), 0.42, soft);
  c += vec3(0.9, 0.95, 1.05) * gain * msLamp(r, normalize(vec3(0.95, 0.25, 0.2)), 0.26, soft);
  c += vec3(0.45) * gain * msLamp(r, normalize(vec3(-0.75, -0.3, 0.6)), 0.5, soft + 0.15);
  return c;
}
`;

const textures = {};

/** The hatching of cut faces: thin diagonal lines that repeat, light enough to keep the colour of the part. */
function hatch() {
  if (textures.hatch) return textures.hatch;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  g.lineWidth = 3;
  for (const o of [-64, 0, 64]) { g.beginPath(); g.moveTo(o, 64); g.lineTo(o + 64, 0); g.stroke(); }
  const t = textures.hatch = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

export class Materials {
  constructor() {
    this.map = new Map();
    /** The planes that cut the parts away: one list for everything that belongs to a part. */
    this.planes = [];
    this.scale = 1;
    // shared by all surfaces: a change is there at once for every one of them
    this.shared = { msLine: { value: new THREE.Color(0) }, msLineWidth: { value: 2 }, msLineOpacity: { value: 0 }, msPaper: { value: new THREE.Color(1, 1, 1) }, msFlat: { value: 0 } };
    this.patch = shader => {
      Object.assign(shader.uniforms, this.shared);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', STUDIO + 'void main() {')
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
          radiance += msStudio(reflect(-geometryViewDir, geometryNormal), material.roughness);
          iblIrradiance += msStudio(geometryNormal, 1.0) * PI * 0.35;`)
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>
          gl_FragColor.rgb = mix(gl_FragColor.rgb, msPaper + totalEmissiveRadiance * 0.6, msFlat);
          float msFacing = abs(dot(normal, geometryViewDir));
          float msOut = msLineOpacity * (1.0 - smoothstep(msLineWidth - 0.6, msLineWidth + 0.6, msFacing / max(fwidth(msFacing), 1e-6)));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, msLine, msOut);
          gl_FragColor.a = mix(gl_FragColor.a, 1.0, msOut);`);
    };
  }

  get(key, make) {
    let m = this.map.get(key);
    if (!m) { this.map.set(key, m = make()); m.userData.pooled = true; }
    return m;
  }

  /** The surface of a part. look: { color, opacity, metalness, roughness, tint (colour of a selection or null) and how much of it, glow (how much of it shines), painted (colours per face) }. */
  surface(look) {
    const { color, opacity = 1, metalness = PLAIN.metalness, roughness = PLAIN.roughness, tint = null, much = 0, glow = 0, painted = false } = look, key = ['surface', color, opacity, metalness, roughness, tint, much, glow, painted].join('|');
    return this.get(key, () => {
      const clear = opacity < 1, own = new THREE.Color(painted ? 0xffffff : color);
      if (tint !== null) own.lerp(new THREE.Color(tint), much);
      const m = new THREE.MeshStandardMaterial({
        color: own, vertexColors: painted, metalness, roughness, side: THREE.DoubleSide, forceSinglePass: true,
        transparent: clear, opacity, depthWrite: !clear, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2,
        emissive: new THREE.Color(tint ?? 0x000000), emissiveIntensity: glow,
      });
      m.clippingPlanes = this.planes;
      m.onBeforeCompile = this.patch;
      return m;
    });
  }

  /** A coloured layer over a face, or a see-through body: { color, opacity, clip, over (above the surface it lies on), behind (only what is hidden) }. */
  film({ color, opacity, clip = true, over = true, behind = false }) {
    return this.get(['film', color, opacity, clip, over, behind].join('|'), () => {
      const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: over ? -1 : 0, polygonOffsetUnits: over ? -1 : 0, depthFunc: behind ? THREE.GreaterDepth : THREE.LessEqualDepth });
      if (clip) m.clippingPlanes = this.planes;
      return m;
    });
  }

  /** A cut face: the colour of the part, hatched. planes: the list of the other planes of the section. */
  cap(color, planes, tag) {
    const m = this.get(['cap', color, tag].join('|'), () => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(0.82), map: hatch(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    m.clippingPlanes = planes;
    return m;
  }

  /** The outline of a cut face. */
  capLine(color, width, opacity, planes, tag) {
    const m = this.get(['capline', color, width, opacity, tag].join('|'), () => new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity }));
    m.clippingPlanes = planes;
    return m;
  }

  /**
   * Lines with a width in pixels. options: opacity, depthTest, clip (cut by the section), dash ([line, gap] in pixels), behind (only where something hides them), offset (drawn a little
   * behind, for quiet lines).
   */
  line(color, width, { opacity = 1, depthTest = true, clip = false, dash = null, behind = false } = {}) {
    return this.get(['line', color, width, opacity, depthTest, clip, dash, behind].join('|'), () => {
      const m = new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity, depthTest, depthWrite: depthTest && !behind && opacity === 1 });
      if (behind) m.depthFunc = THREE.GreaterDepth;
      if (dash) { m.dashed = true; [m.dashSize, m.gapSize] = dash; m.dashScale = 1 / this.scale; m.userData.dash = true; }
      if (clip) m.clippingPlanes = this.planes;
      return m;
    });
  }

  /** Thin lines (1 px) for grids. */
  thin(color, opacity) { return this.get(['thin', color, opacity].join('|'), () => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })); }

  /** A round dot of a size in pixels with a ring in another colour. */
  dot(color, size, ring = null) {
    return this.get(['dot', color, size, ring].join('|'), () => {
      const m = new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false, transparent: true });
      const rim = new THREE.Color(ring ?? color);
      m.onBeforeCompile = shader => {
        shader.uniforms.msRim = { value: rim };
        shader.uniforms.msEdge = { value: ring === null ? 0 : 1.5 / size };
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', 'uniform vec3 msRim;\nuniform float msEdge;\nvoid main() {')
          .replace('#include <opaque_fragment>', `#include <opaque_fragment>
            float msR = length(gl_PointCoord - 0.5), msAa = fwidth(msR);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, msRim, smoothstep(0.5 - msEdge - msAa, 0.5 - msEdge, msR) * step(0.001, msEdge));
            gl_FragColor.a *= 1.0 - smoothstep(0.5 - msAa, 0.5, msR);`);
      };
      m.customProgramCacheKey = () => 'ms-dot';
      return m;
    });
  }

  /** Dashes keep their length on the screen: the millimetres of a pixel. */
  setScale(mmPerPixel) {
    if (mmPerPixel === this.scale) return;
    this.scale = mmPerPixel;
    for (const m of this.map.values()) if (m.userData.dash) m.dashScale = 1 / mmPerPixel;
  }

  /** How the outline of round faces and the paper look of the parts are drawn now. */
  setStyle({ line, width, opacity, paper, flat }) {
    this.shared.msLine.value.set(line);
    this.shared.msLineWidth.value = width;
    this.shared.msLineOpacity.value = opacity;
    this.shared.msPaper.value.set(paper);
    this.shared.msFlat.value = flat ? 1 : 0;
  }

  /** Many colours were tried: the materials nothing in the scene uses go. */
  sweep(scene) {
    if (this.map.size <= KEPT) return;
    const used = new Set();
    scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => used.add(m)); });
    for (const [key, m] of this.map) if (!used.has(m)) { m.dispose(); this.map.delete(key); }
  }
}

/** Frees the geometry of an object and of what hangs on it; materials of the pool stay. */
export function dispose(object) {
  object?.traverse?.(o => {
    o.geometry?.dispose();
    for (const m of o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []) if (!m.userData.pooled) m.dispose();
  });
}
