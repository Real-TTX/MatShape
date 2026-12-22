/* A picture becomes sketches (imagetrace.js): the colours, the shapes that are recognised, and sketches that can be worked on afterwards. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { backgroundOf, buildFeatures, clean, hex, quantize, shapesOf, simplify, traceMask } from '../../src/MatShape/wwwroot/js/cad/imagetrace.js';
import { adoptSketch, SketchDrag } from '../../src/MatShape/wwwroot/js/cad/sketchsolve.js';
import { curvesAlong } from '../../src/MatShape/wwwroot/js/cad/sketchtools.js';
import { P, areas, id, solve, value } from './sketch-helpers.mjs';

const RED = [220, 30, 30], BLUE = [30, 60, 200], WHITE = [255, 255, 255], w = 240, h = 160;
/** A ring with a disc in it (red), a star (red), a bar and a disc (blue) on white. */
function logo() {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ring = Math.hypot(x - 60, y - 80), star = Math.hypot(x - 180, y - 110) < 22 + 10 * Math.cos(5 * Math.atan2(y - 110, x - 180));
    const colour = (ring < 45 && ring > 25) || ring < 10 || star ? RED : Math.hypot(x - 180, y - 40) < 18 || (x > 110 && x < 140 && y > 20 && y < 140) ? BLUE : WHITE;
    data.set([...colour, 255], (y * w + x) * 4);
  }
  const { palette, labels } = quantize({ width: w, height: h, data }, 4);
  return { palette, labels: clean(labels, w, h, {}) };
}

test('a picture: its colours, the background, circles, a rectangle and an outline', () => {
  const { palette, labels } = logo(), of = i => shapesOf(labels, w, h, i).map(s => s.kind).sort();
  assert.deepEqual(palette.map(p => hex(p.rgb)), ['#ffffff', '#dc1e1e', '#1e3cc8']);
  assert.equal(backgroundOf(labels, w, h), 0);
  assert.deepEqual(of(1), ['circle', 'circle', 'circle', 'polygon']);
  assert.deepEqual(of(2), ['circle', 'rect']);
});

test('a traced sketch can be worked on: its outlines are joined when it is opened', () => {
  const { palette, labels } = logo();
  const colours = palette.map((p, i) => ({ label: i, include: i > 0, height: 2, color: hex(p.rgb), name: 'c' + i }));
  const { features } = buildFeatures({ w, h, labels }, { width: 120, base: 'none', colours }, { base: 'Base', top: 'Top', sketch: n => n, extrude: n => n }, id);
  assert.deepEqual(features.map(f => f.type), ['sketch', 'extrude', 'sketch', 'extrude']);
  for (const { params } of features.filter(f => f.type === 'sketch')) {
    const { entities, cons } = adoptSketch(params.entities, params.cons || [], { infer: !params.cons, id }), line = entities.find(e => e.t === 'line'), before = areas(entities).length;
    const pulled = new SketchDrag(entities, cons, value, [P(line.id, 'b')]).to([[line.b[0] + 1, line.b[1] + 1]]);
    assert.equal(areas(pulled).length, before, 'a corner that is dragged does not open the outline');
    assert.deepEqual(solve(pulled, cons).analysis.conflicts, []);
  }
});

test('the outline of a letter is closed whatever its size: no letter of a text is lost', () => {
  const W = 320, H = 420, letter = inside => Uint8Array.from({ length: W * H }, (_, i) => Number(inside(i % W, Math.floor(i / W))));
  const letters = {
    U: letter((x, y) => x > 40 && x < 280 && y > 40 && (y < 240 ? x < 100 || x > 220 : Math.hypot(x - 160, y - 240) < 120 && Math.hypot(x - 160, y - 240) > 60)),
    C: letter((x, y) => x < 230 && Math.hypot(x - 170, y - 210) < 150 && Math.hypot(x - 170, y - 210) > 90),
  };
  for (const [name, mask] of Object.entries(letters)) {
    const [outline] = traceMask(mask, W, H).map(l => simplify(l, 1.4));
    for (let height = 3; height <= 40; height += 0.5) {
      const k = height / 256, curves = curvesAlong(outline.map(([x, y]) => [(x - 30) * k, (396 - y) * k]), true).map(c => ({ ...c, id: id() }));
      assert.ok(curves.some(c => c.t === 'arc'));
      assert.equal(areas(curves).length, 1, `${name}, ${height} mm high`);
    }
  }
});
