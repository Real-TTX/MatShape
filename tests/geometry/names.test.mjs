import test from 'node:test';
import assert from 'node:assert/strict';
import { circle, feature, near, occ, onTop, plate, rect, run, sketch } from './setup.mjs';

/** The faces of the first body of a part: [{ name, at (their middle, rounded) }]. */
const faces = (r, part = 0) => { const [body] = r.result.parts[part].bodies, B = r.engine.exact; return body.names.map((n, i) => ({ name: n[0], at: B.faceCentre(body, i).map(v => Math.round(v * 1e3) / 1e3 + 0) })); };

test('faces without a history have the same names in every run', () => {
  // a hollow part with a pocket through it: the kernel makes a round face at every corner of the pocket and gives them in an order that changes from run to run
  const list = [...plate('20'), sketch('s2', onTop(20), [rect('q', [-8, -6], [8, 6])]), feature('c', 'extrude', { sketch: 's2', end: 'all', flip: true, op: 'remove' }),
    feature('h', 'shell', { faces: [{ part: 'e' }], thickness: '1.5' })];
  const table = () => JSON.stringify(faces(run(list)).filter(f => /:x\d+$/.test(f.name)).sort((a, b) => (a.name < b.name ? -1 : 1)));
  const first = table();
  assert.ok(JSON.parse(first).length >= 4);
  for (let i = 0; i < 6; i++) assert.equal(table(), first);
});
