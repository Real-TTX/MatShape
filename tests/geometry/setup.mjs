/* The two kernels in Node and short words for features, for the tests of the geometry (node --test tests/geometry/*.test.mjs). */
import assert from 'node:assert/strict';

const ROOT = new URL('../../src/MatShape/wwwroot/', import.meta.url);
const { default: loadManifold } = await import(new URL('lib/manifold/manifold.js', ROOT));
const { OcctKernel } = await import(new URL('lib/occt-wasm/index.js', ROOT));
export const model = await import(new URL('js/cad/model.js', ROOT));
export const { Engine } = await import(new URL('js/cad/kernel/engine.js', ROOT));

export const manifold = await loadManifold();
manifold.setup();
export const occ = await OcctKernel.init();

/** Runs features and gives what came of them in plain numbers: { parts: { id: volume }, status: { feature: key or state }, … }. exact: with OpenCascade, else meshes only. */
export function run(features, { format = 2, exact = true, units = 'mm', parts = {} } = {}) {
  const content = { format, features, parts }, engine = exact ? new Engine(manifold, occ) : null;
  const result = engine ? engine.regenerate(content, units) : model.regenerate(manifold, content, units);
  const volumes = Object.fromEntries(result.parts.map(p => [p.id, model.properties(p, engine?.exact).volume]));
  const status = Object.fromEntries(Object.entries(result.status).filter(([, s]) => s.state !== 'ok').map(([id, s]) => [id, `${s.state}:${s.key}`]));
  return { result, engine, volumes, status, ids: result.parts.map(p => p.id) };
}

/** The same in both kernels: check(outcome, name, tolerance) is called for each. Meshes are a little smaller where they are round. */
export function both(features, options, check) {
  for (const exact of [true, false]) check(run(features, { ...options, exact }), exact ? 'exact' : 'mesh', exact ? 1e-6 : 5e-3);
}

export function near(actual, expected, tolerance = 1e-6, what = '') {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * tolerance + 1e-6, `${what} ${actual} is not ${expected}`);
}

/** Both kernels make these parts with these volumes and nothing to complain about but the given states. */
export function gives(features, volumes, status = {}, options = {}) {
  both(features, options, (r, name, tolerance) => {
    assert.deepEqual(r.status, status, `${name}: states`);
    assert.deepEqual(r.ids.sort(), Object.keys(volumes).sort(), `${name}: parts`);
    for (const [id, v] of Object.entries(volumes)) near(r.volumes[id], v, tolerance, `${name}: ${id}`);
  });
}

export const std = name => ({ kind: 'std', name });
export const sketch = (id, plane, entities, extra = {}) => ({ id, type: 'sketch', name: id, params: { plane: typeof plane === 'string' ? std(plane) : plane, entities, ...extra } });
export const feature = (id, type, params) => ({ id, type, name: id, params: { ...model.FEATURES[type].params(), ...params } });
export const rect = (id, a, b) => ({ id, t: 'rect', a, b });
export const circle = (id, c, r, extra = {}) => ({ id, t: 'circle', c, r, ...extra });
export const line = (id, a, b) => ({ id, t: 'line', a, b });
export const point = (id, p) => ({ id, t: 'point', p });
/** A plate 40 x 40 x depth in the middle of the Top plane: part "e". */
export const plate = (depth = '10') => [sketch('s', 'top', [rect('r', [-20, -20], [20, 20])]), feature('e', 'extrude', { sketch: 's', depth })];
/** The plane on the top face of plate(). */
export const onTop = (z = 10) => ({ kind: 'face', part: 'e', face: 'e:end', at: [0, 0, z], frame: { o: [0, 0, z], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] } });
