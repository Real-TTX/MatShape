/* MatShape – light and shadow of the 3D view. The lamp stays with the viewer (a surface that faces the eye is bright, however the model is turned), the light of the sky stays with the
   model. Under the parts lies a soft shadow where they come near to the ground: the parts are looked at from below, the nearer the darker, and the picture is blurred. It is made anew
   only when a part changed, not when the view turns. */

import * as THREE from '../../lib/three/three.module.js';
import { SOLID_LAYER } from './view-parts.js';

const PIXELS = 512;

export class Light {
  constructor(scene) {
    this.sky = new THREE.HemisphereLight(0xffffff, 0x8a93a3, 1.1);
    this.sky.position.set(0, 0, 1);
    this.lamp = new THREE.DirectionalLight(0xffffff, 1.5);
    scene.add(this.sky, this.lamp, this.lamp.target);
  }

  /** The lamp hangs above the right shoulder of the viewer. */
  follow(camera) {
    this.lamp.target.position.copy(camera.target);
    this.lamp.position.copy(camera.target).add(camera.axis(0.35, 0.6, 1).multiplyScalar(camera.height));
    this.lamp.target.updateMatrixWorld();
  }
}

export class GroundShadow {
  constructor(renderer, planes) {
    this.renderer = renderer;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.camera.layers.set(SOLID_LAYER);
    this.camera.up.set(0, 1, 0);
    this.a = new THREE.WebGLRenderTarget(PIXELS, PIXELS, { samples: 0 });
    this.b = new THREE.WebGLRenderTarget(PIXELS, PIXELS, { depthBuffer: false });
    // the depth from the ground up as darkness
    this.depth = new THREE.ShaderMaterial({
      uniforms: {}, side: THREE.DoubleSide, clipping: true, blending: THREE.NoBlending,
      vertexShader: `#include <clipping_planes_pars_vertex>
        void main() { vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
        }`,
      fragmentShader: `#include <clipping_planes_pars_fragment>
        void main() {
        #include <clipping_planes_fragment>
        float k = 1.0 - gl_FragCoord.z; gl_FragColor = vec4(k * k, 0.0, 0.0, 1.0); }`,
    });
    this.depth.clippingPlanes = planes;
    this.blur = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, by: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D map; uniform vec2 by; varying vec2 at;
        void main() { float s = 0.0, w = 0.0; for (int i = -8; i <= 8; i++) { float x = float(i) / 8.0, g = exp(-3.0 * x * x); s += g * texture2D(map, at + by * x).r; w += g; } gl_FragColor = vec4(s / w, 0.0, 0.0, 1.0); }`,
    });
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blur);
    this.screen.frustumCulled = false;
    this.screen.layers.set(SOLID_LAYER);
    this.look = new THREE.ShaderMaterial({
      uniforms: { map: { value: this.a.texture }, strength: { value: 0.3 } }, transparent: true, depthWrite: false,
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D map; uniform float strength; varying vec2 at; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, texture2D(map, at).r * strength); }',
    });
    // seen from above only
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.look);
    this.ground.renderOrder = -1;
    this.ground.visible = false;
    this.box = null;
  }

  /** The shadow under parts in a box [x0, y0, z0, x1, y1, z1]; null = none. */
  make(scene, box) {
    this.ground.visible = !!box;
    if (!box) return;
    const w = box[3] - box[0], d = box[4] - box[1], tall = box[5] - box[2], size = Math.max(w, d, 1e-3) * 1.35 + tall * 0.1, half = size / 2, c = this.camera, r = this.renderer;
    // what is higher above the ground than this throws no shadow
    const reach = Math.max(size * 0.32, 1e-3), x = (box[0] + box[3]) / 2, y = (box[1] + box[4]) / 2, z = box[2] - size * 1e-4;
    c.left = -half; c.right = half; c.top = half; c.bottom = -half; c.near = 0; c.far = reach;
    c.position.set(x, y, z);
    c.lookAt(x, y, z + 1);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    const was = { target: r.getRenderTarget(), colour: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(), over: scene.overrideMaterial };
    r.setClearColor(0x000000, 0);
    scene.overrideMaterial = this.depth;
    r.setRenderTarget(this.a);
    r.clear();
    r.render(scene, c);
    scene.overrideMaterial = was.over;
    // two rounds of different width give a dense core with a wide, soft border
    for (const wide of [0.02, 0.055]) {
      for (const [from, to, dx, dy] of [[this.a, this.b, wide, 0], [this.b, this.a, 0, wide]]) {
        this.blur.uniforms.map.value = from.texture;
        this.blur.uniforms.by.value.set(dx, dy);
        r.setRenderTarget(to);
        r.render(this.screen, c);
      }
    }
    r.setRenderTarget(was.target);
    r.setClearColor(was.colour, was.alpha);
    this.ground.position.set(x, y, z);
    // seen from below left and right are swapped: the picture is turned back
    this.ground.scale.set(-size, size, 1);
    this.ground.updateMatrixWorld();
  }

  set strength(v) { this.look.uniforms.strength.value = v; }
}
