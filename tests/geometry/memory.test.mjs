/* What the engine keeps for later: states, handles of the kernel and triangles, all of them limited. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { circle, Engine, feature, manifold, near, occ, onTop, plate, run, sketch } from './setup.mjs';

const content = depth => ({ format: 2, parts: {}, features: [...plate(), sketch('c', onTop(), [circle('c', [0, 0], 5)]), feature('b', 'extrude', { sketch: 'c', depth: String(depth), op: 'add' })] });
const held = engine => [...engine.states.values()].flatMap(s => s.state.parts.flatMap(p => p.bodies || [])).filter((b, i, all) => all.indexOf(b) === i && b.meshes.size);

test('triangles of old results go when there are too many, and come back when they are needed', () => {
  const engine = new Engine(manifold, occ);
  const step = depth => { const r = engine.regenerate(content(depth)); engine.release(r.id); return r.parts[0]; };
  for (let i = 1; i <= 20; i++) step(i);
  assert.ok(held(engine).length >= 20, 'there is room for all of them');
  engine.room = 1;
  const last = step(21);
  assert.deepEqual(held(engine), last.bodies, 'only what is shown');
  const back = step(3), fresh = run(content(3).features).result.parts[0];
  assert.equal(back.mesh.triangles, fresh.mesh.triangles);
  assert.deepEqual([...back.mesh.positions], [...fresh.mesh.positions]);
});

test('hundreds of changes do not fill the kernel', () => {
  const engine = new Engine(manifold, occ);
  let most = 0;
  for (let i = 1; i <= 400; i++) {
    const r = engine.regenerate(content(1 + i / 10));
    near(engine.exact.properties(r.parts[0].bodies[0]).volume, 16000 + Math.PI * 25 * (1 + i / 10));
    engine.release(r.id);
    if (i === 260) most = engine.exact.alive.size;
  }
  assert.ok(engine.states.size <= engine.limit);
  assert.ok(engine.exact.alive.size <= most * 1.05, `${engine.exact.alive.size} handles after ${most}`);
});
