/* The 3D mouse (spacemouse.js): what the device reports becomes a motion. Run: node --test tests/js/view-spacemouse.test.mjs */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { DEAD, FULL, isAtRest, isSpaceMouse, motionOf, readReport, shaped } = await import('../../src/MatShape/wwwroot/js/cad/spacemouse.js');

const words = (...v) => { const d = new DataView(new ArrayBuffer(v.length * 2)); v.forEach((x, i) => d.setInt16(i * 2, x, true)); return d; };
const rest = () => ({ t: [0, 0, 0], r: [0, 0, 0], buttons: 0 });

test('reports of older devices (shifts and turns apart) and newer ones (all six in one)', () => {
  const old = rest(), now = rest();
  assert.equal(readReport(old, 1, words(10, -20, 30)), 'motion');
  assert.equal(readReport(old, 2, words(-1, 2, -3)), 'motion');
  readReport(now, 1, words(10, -20, 30, -1, 2, -3));
  assert.deepEqual(now, old);
  assert.equal(readReport(old, 3, new DataView(Uint8Array.of(1, 0x80).buffer)), 'buttons');
  assert.equal(old.buttons, 0x8001);
  // too short or unknown: nothing changes
  assert.equal(readReport(old, 1, words(1)), null);
  assert.equal(readReport(old, 23, words(1, 2, 3)), null);
  assert.deepEqual(old.t, [10, -20, 30]);
});

test('a cap that does not sit exactly at 0 moves nothing, a full push has the full speed', () => {
  assert.equal(shaped(FULL * DEAD * 0.9), 0);
  assert.ok(isAtRest({ t: [5, -9, 3], r: [0, 8, -8] }) && !isAtRest({ t: [0, 0, 0], r: [0, 60, 0] }));
  assert.equal(shaped(FULL), 1);
  assert.equal(shaped(-2 * FULL), -1);
  for (let v = 0; v < FULL; v += 10) assert.ok(shaped(v + 10) >= shaped(v) && shaped(-v) === -shaped(v) + 0);
});

test('"move the camera" is "move the model" the other way round', () => {
  const state = { t: [350, 200, -100], r: [-300, 120, 350] }, a = motionOf(state, 'object', 2), b = motionOf(state, 'camera', 2), flat = m => [...m.pan, m.zoom, ...m.turn];
  flat(a).forEach((v, i) => assert.equal(v, -flat(b)[i]));
  // the cap pushed to the right: the model goes to the right, the camera to the left
  assert.ok(motionOf({ t: [350, 0, 0], r: [0, 0, 0] }).pan[0] < 0);
});

test('only 3D mice of 3Dconnexion and the old ones of Logitech', () => {
  assert.ok(isSpaceMouse({ vendorId: 0x256f, productId: 1 }) && isSpaceMouse({ vendorId: 0x046d, productId: 0xc626 }));
  assert.ok(!isSpaceMouse({ vendorId: 0x046d, productId: 0xc077 }));
});
