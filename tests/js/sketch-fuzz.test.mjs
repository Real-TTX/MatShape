/* Random sketches: constraints read off a drawing hold in it, so with the drawing shaken a little they must all be solvable again; dragging and other values must never leave a
   constraint broken that is called ok. The random numbers are the same in every run. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fits, isMet, measure, pointKeys, solveSketch } from '../../src/MatShape/wwwroot/js/cad/sketchsolve.js';
import { sweepOf } from '../../src/MatShape/wwwroot/js/cad/sketchcurves.js';
import { chamferCorner, filletCorner } from '../../src/MatShape/wwwroot/js/cad/sketchtools.js';

const KINDS = ['coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'equal', 'tangent', 'normal', 'concentric', 'midpoint', 'onCurve', 'symmetric', 'distance', 'hdistance', 'vdistance', 'length', 'radius', 'diameter', 'angle'];
const value = c => Number(c.value), say = c => `${c.type}(${c.refs.map(r => r.e + (r.k ? '.' + r.k : ''))})${c.value ? '=' + c.value : ''}`;

function random(seed) {
  const next = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const between = (a, b) => a + (b - a) * next(), pick = list => list[Math.floor(next() * list.length)], grid = () => [Math.round(between(-5, 5)) * 10, Math.round(between(-5, 5)) * 10];
  return { next, between, pick, grid };
}

/** A drawing on a grid (so that much is level, equal, tangent by itself) and constraints that hold in it. */
function drawing({ next, between, pick, grid }, kinds) {
  const entities = [];
  let last = null;
  for (let i = 0, n = 3 + Math.floor(next() * 6); i < n; i++) {
    const t = pick(kinds), id = 'e' + i, a = last && next() < 0.6 ? last : grid();
    let b = grid();
    while (Math.hypot(a[0] - b[0], a[1] - b[1]) < 5) b = grid();
    if (t === 'line') { entities.push({ id, t, a, b }); last = b; }
    if (t === 'circle') entities.push({ id, t, c: a, r: 5 * (1 + Math.floor(next() * 4)) });
    if (t === 'arc') { const a0 = Math.floor(next() * 4) * Math.PI / 2; entities.push({ id, t, c: a, r: 10 * (1 + Math.floor(next() * 3)), a0, a1: a0 + (1 + Math.floor(next() * 3)) * Math.PI / 2 }); }
    if (t === 'point') entities.push({ id, t, p: a });
    if (t === 'spline') entities.push({ id, t, pts: [a, [(a[0] + b[0]) / 2 + 7, (a[1] + b[1]) / 2 + 4], b, [b[0] + 12, b[1] + 9]] });
    if (t === 'ellipse') entities.push({ id, t, c: a, rx: 20, ry: 10, rot: Math.floor(next() * 4) * Math.PI / 4 });
  }
  const points = [{ e: 'origin', k: 'p' }, ...entities.flatMap(e => pointKeys(e).map(k => ({ e: e.id, k })))], cons = [], want = 2 + Math.floor(next() * 10);
  const E = () => ({ e: pick(entities).id }), Q = () => pick(points);
  for (let i = 0; i < 200 && cons.length < want; i++) {
    const type = pick(KINDS), n = ['length', 'radius', 'diameter'].includes(type) ? 1 : type === 'symmetric' ? 3 : ['horizontal', 'vertical'].includes(type) && next() < 0.6 ? 1 : 2;
    const refs = Array.from({ length: n }, (_, j) => (['hdistance', 'vdistance'].includes(type) || (n > 1 && ['horizontal', 'vertical'].includes(type)) || (['coincident', 'midpoint', 'onCurve', 'distance'].includes(type) && (!j || next() < 0.7)) || (type === 'symmetric' && j < 2) ? Q() : E()));
    if (new Set(refs.map(r => r.e + '.' + r.k)).size < n || (type === 'symmetric' && refs[0].e === refs[2].e) || (type === 'symmetric' && refs[1].e === refs[2].e)) continue;
    const c = { id: 'k' + cons.length, type, refs };
    if (!fits(entities, c) || cons.some(o => say({ ...o, value: 0 }) === say(c))) continue;
    const now = measure(entities, c);
    if (now !== null) { if (!(now > 1)) continue; c.value = String(now); if (type === 'distance' && n === 2 && !refs[0].k && !refs[1].k && !isMet(entities, { ...c, type: 'parallel' })) continue; }
    if (isMet(entities, c, now || 0, 1e-9)) cons.push(c);
  }
  return { entities, cons };
}

/** Every number of the drawing changed a little. */
const shaken = ({ between }, entities, by) => entities.map(e => {
  const w = () => between(-by, by), p = q => [q[0] + w(), q[1] + w()], out = { ...e };
  for (const k of ['a', 'b', 'c', 'p']) if (e[k]) out[k] = p(e[k]);
  if (e.pts) out.pts = e.pts.map(p);
  for (const k of ['r', 'rx', 'ry']) if (e[k]) out[k] = e[k] + w();
  if (e.t === 'arc') { out.a0 = e.a0 + w() / 30; out.a1 = e.a1 + w() / 30; }
  if (e.t === 'ellipse') out.rot = e.rot + w() / 40;
  return out;
});
const broken = (entities, cons, analysis) => cons.filter(c => analysis.constraint.get(c.id) === 'ok' && !isMet(entities, c, value(c) || 0)).map(say);

for (const [what, kinds] of [['lines, circles and arcs', ['line', 'line', 'line', 'circle', 'arc', 'point']], ['splines and ellipses too', ['line', 'circle', 'arc', 'spline', 'ellipse', 'point']]]) {
  test(`what holds in a drawing can be solved again: ${what}`, () => {
    const r = random(7);
    for (let n = 0; n < 600; n++) {
      const { entities, cons } = drawing(r, kinds), res = solveSketch(shaken(r, entities, n % 2 ? 2 : 4), cons, value), name = `case ${n}: ${entities.map(e => e.id + ' ' + e.t)}; ${cons.map(say).join(' ')}`;
      assert.deepEqual(res.analysis.conflicts.map(i => say(cons.find(c => c.id === i))), [], name);
      assert.deepEqual(broken(res.entities, cons, res.analysis), [], name);
    }
  });

  test(`dragging and other values leave nothing broken: ${what}`, () => {
    const r = random(11);
    for (let n = 0; n < 400; n++) {
      const { entities, cons } = drawing(r, kinds), points = entities.flatMap(e => pointKeys(e).map(k => ({ e: e.id, k }))), name = `case ${n}: ${JSON.stringify(entities)}; ${cons.map(say).join(' ')}`;
      let now = entities;
      const ref = r.pick(points);
      for (let i = 0; i < 4; i++) now = solveSketch(now, cons, value, { drag: [{ ref, to: r.grid() }], analyse: false }).entities;
      const all = { constraint: new Map(cons.map(c => [c.id, 'ok'])) };
      assert.deepEqual(broken(now, cons, all), [], 'dragged ' + name);
      const dims = cons.filter(c => c.value);
      if (!dims.length) continue;
      const c = r.pick(dims), other = cons.map(k => (k === c ? { ...c, value: String(value(c) * r.between(0.5, 1.8)) } : k)), res = solveSketch(entities, other, value);
      assert.deepEqual(broken(res.entities, other, res.analysis), [], `${say(c)} changed, ${name}`);
      assert.ok(res.entities.every(e => JSON.stringify(e).indexOf('null') < 0), 'numbers stay numbers');
    }
  });
}

test('a stepped outline with rounded and cut corners keeps its shape when its sizes go far', () => {
  const r = random(2), whole = (a, b) => Math.round(r.between(a, b)), corners = (w, h) => { let x = w.reduce((a, b) => a + b, 0), y = 0; const out = [[0, 0], [x, 0]]; w.forEach((v, i) => { y += h[i]; out.push([x, y]); x -= v; out.push([x, y]); }); return out; };
  for (let n = 0; n < 150; n++) {
    let made = 0;
    const id = (p = 'n') => p + (++made), w = Array.from({ length: whole(1, 4) }, () => whole(10, 60)), h = w.map(() => whole(10, 60)), pts = corners(w, h), N = pts.length, L = i => 'l' + (i + N) % N, k = (type, refs, more) => ({ id: id('k'), type, refs, ...more });
    const size = (v, i) => k('length', [{ e: L(i) }], { value: String(v) }), high = h.map((v, i) => size(v, 1 + 2 * i)), wide = w.map((v, i) => size(v, 2 + 2 * i));
    let entities = pts.map((a, i) => ({ id: L(i), t: 'line', a, b: pts[(i + 1) % N] }));
    let cons = [...pts.flatMap((_, i) => [k('coincident', [{ e: L(i), k: 'b' }, { e: L(i + 1), k: 'a' }]), k(i % 2 ? 'vertical' : 'horizontal', [{ e: L(i) }])]), k('coincident', [{ e: L(0), k: 'a' }, { e: 'origin', k: 'p' }]), ...high, ...wide];
    const cut = pts.map((_, i) => { const by = whole(1, 4), res = (r.next() < 0.6 ? filletCorner : chamferCorner)(entities, cons, { e: L(i), k: 'a' }, by, id); ({ entities, cons } = res); return by; });
    entities = solveSketch(entities, cons, value).entities;
    const far = r.pick([0.3, 3, 10]), other = v => Math.max(9, Math.round(v * r.between(Math.min(1, far), Math.max(1, far)))), w2 = w.map(other), h2 = h.map(other), now = new Map([...high.map((c, i) => [c.id, h2[i]]), ...wide.map((c, i) => [c.id, w2[i]])]);
    const changed = cons.map(c => (now.has(c.id) ? { ...c, value: String(now.get(c.id)) } : c)), res = solveSketch(entities, changed, value), goal = corners(w2, h2), name = `case ${n}: ${w} x ${h} -> ${w2} x ${h2}`;
    assert.deepEqual(res.analysis.conflicts, [], name);
    goal.forEach((a, i) => {
      const b = goal[(i + 1) % N], l = Math.hypot(b[0] - a[0], b[1] - a[1]), along = p => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l, e = res.entities.find(x => x.id === L(i));
      assert.ok(Math.abs(along(e.a) - cut[i]) < 1e-4 && Math.abs(along(e.b) - l + cut[(i + 1) % N]) < 1e-4, `${name}, side ${i}`);
    });
    for (const a of res.entities.filter(e => e.t === 'arc')) assert.ok(Math.abs(sweepOf(a) - Math.PI / 2) < 1e-6, `${name}, ${a.id}`);
  }
});
