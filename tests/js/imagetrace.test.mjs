// a picture taken apart into its colours (imagetrace.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { clean, quantize, shapesOf } from '../../src/MatShape/wwwroot/js/cad/imagetrace.js';

/** A picture with soft edges: colour(x, y) is asked 16 times per pixel, null is transparent. */
function picture(w, h, colour) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sum = [0, 0, 0, 0];
    for (let k = 0; k < 16; k++) { const c = colour(x + (k % 4 + 0.5) / 4, y + ((k >> 2) + 0.5) / 4); if (c) { c.forEach((v, i) => { sum[i] += v; }); sum[3]++; } }
    data.set([...sum.slice(0, 3).map(v => v / (sum[3] || 1)), sum[3] * 255 / 16], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}
const GREEN = [31, 122, 70], WHITE = [255, 255, 255], RED = [215, 38, 61], DARK = [34, 49, 63], YELLOW = [244, 180, 26];
const badge = (x, y) => { const r = Math.hypot(x - 65, y - 65); return r < 24 ? RED : r < 43 ? WHITE : x > 122 && x < 192 && y > 30 && y < 100 ? (y - 41 > Math.abs(x - 157) * 1.92 && y < 89 ? YELLOW : DARK) : GREEN; };
const close = (palette, c) => palette.some(p => p.rgb.every((v, i) => Math.abs(v - c[i]) < 26));

test('an area is not lost to the blends along soft edges, although they differ more from the other colours', () => {
  for (const k of [5, 6, 8]) {
    const { palette } = quantize(picture(210, 130, badge), k);
    for (const c of [GREEN, WHITE, RED, DARK, YELLOW]) assert.ok(close(palette, c), `${k} colours: ${c} is missing in ${JSON.stringify(palette.map(p => p.rgb))}`);
  }
});

test('thin lines have no inside: their colour is found all the same', () => {
  const { palette } = quantize(picture(80, 60, (x, y) => (Math.abs(x - 40.5) < 0.5 ? RED : WHITE)), 4);
  assert.ok(close(palette, RED) && close(palette, WHITE), JSON.stringify(palette));
});

test('one colour stays one, and what is transparent belongs to none', () => {
  const { palette, labels } = quantize(picture(20, 20, x => (x < 10 ? GREEN : null)), 6);
  assert.equal(palette.length, 1);
  assert.deepEqual([labels[0], labels[19]], [0, -1]);
});

test('a mixed colour along an edge goes to one of the two areas, not to a third one it looks like', () => {
  // yellow on grey: their blend is nearest to the green around the square
  const green = [23, 146, 74], grey = [43, 43, 46], w = 210, h = 130;
  const image = picture(w, h, (x, y) => (x > 122 && x < 192 && y > 30 && y < 100 ? (y - 41 > Math.abs(x - 157) * 1.92 && y < 89 ? YELLOW : grey) : green));
  const { palette, labels } = quantize(image, 6);
  const outside = palette.findIndex(p => p.rgb.every((v, i) => Math.abs(v - green[i]) < 26));
  let wrong = 0;
  for (let y = 33; y < 97; y++) for (let x = 125; x < 189; x++) if (labels[y * w + x] === outside) wrong++;
  assert.equal(wrong, 0);
});

test('a slanted edge comes out straight, whatever its slope: no notches at the steps of the pixels', () => {
  for (const [ax, ay, bx, by, cx, cy] of [[35, 10, 60, 58, 10, 58], [20, 8, 66, 30, 12, 61], [8, 12, 70, 25, 30, 66], [10, 10, 71, 13, 40, 64]]) {
    const side = (x, y, px, py, qx, qy) => (qx - px) * (y - py) - (qy - py) * (x - px) >= 0, w = 80, h = 72;
    const { palette, labels } = quantize(picture(w, h, (x, y) => (side(x, y, ax, ay, bx, by) && side(x, y, bx, by, cx, cy) && side(x, y, cx, cy, ax, ay) ? RED : WHITE)), 4);
    const shapes = shapesOf(clean(labels, w, h, { minArea: 24 }), w, h, palette.findIndex(p => p.rgb[1] < 100), { minArea: 24 });
    assert.equal(shapes.length, 1);
    const points = shapes[0].points;
    // a sharp tip is a pixel or two wide: two corners at most
    assert.ok(points.length <= 6, `${points.length} corners: ${JSON.stringify(points)}`);
    for (const p of [[ax, ay], [bx, by], [cx, cy]]) assert.ok(points.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3.2), `${p} is missing in ${JSON.stringify(points)}`);
  }
});
