/* MatShape – the centre of gravity and the main axes of parts in the 3D view: the usual sign (a disc in four quarters) and three lines through it, as long as the parts are in their direction,
   in the colours the panel names the axes with. They shine through the parts. */

import * as THREE from '../../lib/three/three.module.js';
import { segments } from './view-parts.js';

/** The colours of three axes that are square to each other: each one that of the direction of the model it is nearest to. */
export function axisColours(palette, axes) {
  const out = [], free = new Set([0, 1, 2]);
  for (const { i, k } of axes.flatMap((d, i) => d.map((v, k) => ({ i, k, v: Math.abs(v) }))).sort((a, b) => b.v - a.v)) if (out[i] === undefined && free.delete(k)) out[i] = palette.axes['xyz'[k]];
  return out;
}

const NAME = 'mass', SIZE = 18;

/** The sign of the centre of gravity: quarters in dark and light, always the same size on the screen. */
function sign(materials, dark, light) {
  return materials.get(['masspoint', dark, light].join('|'), () => {
    const m = new THREE.PointsMaterial({ color: light, size: SIZE, sizeAttenuation: false, depthTest: false, transparent: true });
    m.onBeforeCompile = shader => {
      shader.uniforms.msDark = { value: new THREE.Color(dark) };
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform vec3 msDark;\nvoid main() {')
        .replace('#include <opaque_fragment>', `#include <opaque_fragment>
          vec2 msP = gl_PointCoord - 0.5;
          float msR = length(msP), msAa = fwidth(msR), msQ = msP.x * msP.y;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, msDark, max(smoothstep(-msAa * 0.3, msAa * 0.3, msQ), smoothstep(0.42 - msAa, 0.42, msR)));
          gl_FragColor.a *= 1.0 - smoothstep(0.5 - msAa, 0.5, msR);`);
    };
    m.customProgramCacheKey = () => 'ms-masspoint';
    return m;
  });
}

/** Shows them: centre [x, y, z], axes [direction] (the smallest moment first), box { min, max } of the parts. */
export function showMass(viewport, centre, axes, box) {
  const { materials, palette } = viewport, group = new THREE.Group(), colours = axisColours(palette, axes), half = [0, 1, 2].map(i => Math.max(box.max[i] - centre[i], centre[i] - box.min[i]));
  const reach = d => 1.15 * Math.min(...[0, 1, 2].filter(i => Math.abs(d[i]) > 1e-9).map(i => half[i] / Math.abs(d[i])));
  axes.forEach((d, i) => {
    const r = Math.max(reach(d), Math.hypot(...half) * 0.12), at = k => centre.map((v, j) => v + d[j] * r * k);
    group.add(segments([...at(-1), ...at(1)], materials.line(colours[i], 2, { depthTest: false }), 10));
  });
  const point = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(centre, 3)), sign(materials, 0x111827, 0xffffff));
  point.renderOrder = 11;
  group.add(point);
  viewport.extra(NAME, group);
}

export const hideMass = viewport => viewport.extra(NAME, null);
