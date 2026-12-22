// What a feature is built on (tree-refs.js): for every kind of feature the formats its parameters name others in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { helixFrom } from '../../src/MatShape/wwwroot/js/cad/feature-curves.js';
import { axisFrom, pointFrom } from '../../src/MatShape/wwwroot/js/cad/feature-datum.js';
import { placesOf } from '../../src/MatShape/wwwroot/js/cad/feature-patterns.js';
import { FEATURES } from '../../src/MatShape/wwwroot/js/cad/model.js';
import { planeFrom } from '../../src/MatShape/wwwroot/js/cad/planes.js';
import { linksOf, reach, referencesOf, tooEarly } from '../../src/MatShape/wwwroot/js/cad/tree-refs.js';

const at = [1, 2, 3], frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };
const face = (part, name) => ({ part, face: name, at });
const edge = (part, a, b) => ({ part, faces: [a, b], at });
const own = plane => ({ kind: 'plane', id: plane });
const on = (part, name) => ({ kind: 'face', part, face: name, at, frame });

/** kind: [parameters beside the usual ones, features, variables] – several per kind where it has several ways. */
const CASES = {
  sketch: [
    [{ plane: { kind: 'std', name: 'front' } }, []],
    [{ plane: own('p1') }, ['p1']],
    [{ plane: on('e1~e2', 'e3:end') }, ['e1', 'e2', 'e3']],
    // the oldest form of a plane on a face: only where it is
    [{ plane: { kind: 'face', frame } }, []],
    [{
      entities: [{ id: 'e1', t: 'line', a: [0, 0], b: [1, 1] }, { id: 'e2', t: 'text', text: '#none e3' }, { id: 'c', t: 'circle', c: [0, 0], r: 1, use: true, from: edge('e4.1', 'e4:end', 'e5:side:q') }, { id: 'v', t: 'point', p: [0, 0], use: true, from: { part: 'e6', vertex: true, faces: ['e6:end', 'e7:l1', 'e6:l2'], at } }],
      cons: [{ id: 'k', type: 'distance', refs: [{ e: 'e1' }, { e: 'e2', k: 's' }], value: '#width / 2 + #gap' }, { id: 'm', type: 'parallel', refs: [{ e: 'e1' }, { e: 'e2' }] }], image: 'data:e8:#no',
    }, ['e4', 'e5', 'e6', 'e7'], ['width', 'gap']],
    [{ dims: [{ e: 'e1', value: '#old' }] }, [], ['old']],
  ],
  plane: [
    [{ base: own('p1'), offset: '#gap' }, ['p1'], ['gap']],
    [{ kind: 'mid', base: on('e1', 'e1:end'), base2: on('e2', 'e2:start') }, ['e1', 'e2']],
    [{ kind: 'angle', axis: { sketch: 's1', entity: 'l1' }, angle: '30' }, ['s1']],
    [{ kind: 'points', points: [{ origin: true }, { sketch: 's1', entity: 'l1', k: 's' }, { part: 'e1.2', vertex: true, faces: ['e1:end', 'e3:l1'], at }] }, ['s1', 'e1', 'e3']],
    [{ kind: 'normal', curve: { sketch: 's2', entity: 'l1' }, at: '#way' }, ['s2'], ['way']],
    [{ kind: 'parallel', point: { sketch: 's1', entity: 'l1', k: 'e' }, base: own('p1') }, ['s1', 'p1']],
    [{ kind: 'tangent', face: face('e1', 'e1:l1') }, ['e1']],
    [{ kind: 'offset', base: own('p1'), base2: own('p2'), axis: { sketch: 's1', entity: 'l1' }, points: [{ sketch: 's2', entity: 'l1' }], face: face('e1', 'e1:l1'), at: '#way' }, ['p1']],
  ],
  extrude: [
    [{ sketch: 's1', depth: '#h * 2' }, ['s1'], ['h']],
    [{ sketch: 's1', profiles: ['e1,e2', { key: 'e3', at: [0, 0] }], op: 'remove', scope: ['e4', 'e5.2', 'e6~e7.1'] }, ['s1', 'e4', 'e5', 'e6', 'e7']],
    [{ sketch: 's1', end: 'face', endFace: on('e1', 'e1:end'), second: true, end2: 'face', endFace2: own('p1') }, ['s1', 'e1', 'p1']],
    // what was chosen before it got a depth, an operation without targets, one direction
    [{ sketch: 's1', end: 'blind', endFace: on('e1', 'e1:end'), end2: 'face', endFace2: own('p1'), op: 'new', scope: ['e2'], thickness: '#t' }, ['s1']],
    [{ sketch: 's1', end: 'all', depth: '#h', thin: true, thickness: '#t', faces: [face('e1', 'e1:end')] }, ['s1'], ['t']],
    [{ sketch: null, faces: [face('e1', 'e2/e1:end/1')] }, ['e1', 'e2']],
  ],
  revolve: [
    // a line of the own sketch, called like another feature
    [{ sketch: 's1', axis: 'e1', angle: '360' }, ['s1']],
    [{ sketch: 's1', axis: { sketch: 's2', entity: 'l1' } }, ['s1', 's2']],
    [{ sketch: 's1', axis: edge('e1', 'e1:end', 'e1:l1'), op: 'add', scope: ['e2'] }, ['s1', 'e1', 'e2']],
  ],
  boolean: [[{ op: 'subtract', targets: ['e1'], tools: ['e2.1', 'e3~e4'] }, ['e1', 'e2', 'e3', 'e4']]],
  transform: [[{ parts: ['e1', 'e2.e5-2'], dx: '#w', axis: 'z' }, ['e1', 'e2'], ['w']], [{ parts: ['e1'], axis: face('e3', 'e3:side:l1') }, ['e1', 'e3']]],
  mirror: [[{ parts: ['e1.1'], plane: own('p1') }, ['e1', 'p1']], [{ parts: ['e1'], plane: on('e2', 'e2:end') }, ['e1', 'e2']]],
  lpattern: [[{ parts: ['e1.0.1'], dir: 'x', distance: '#d', count: '#n' }, ['e1'], ['d', 'n']], [{ parts: ['e1'], dir: { sketch: 's1', entity: 'l1' } }, ['e1', 's1']]],
  cpattern: [[{ parts: ['e1'], axis: edge('e2', 'e2:end', 'e2:l1'), angle: '#a' }, ['e1', 'e2'], ['a']]],
  split: [[{ parts: ['e1'], plane: own('p1') }, ['e1', 'p1']], [{ parts: ['e1'], by: 'sketch', sketch: 's1', plane: own('p1'), face: face('e2', 'e2:end') }, ['e1', 's1']]],
  moveface: [[{ faces: [face('e1', 'e2:end')], distance: '#d' }, ['e1', 'e2'], ['d']]],
  deleteface: [[{ faces: [face('e1', 'e1:in:p2/e2:end')] }, ['e1', 'p2', 'e2']]],
  fpattern: [[{ features: ['e1', 'e2'], dir: { part: 'e3', faces: ['e3:end', 'e3:l1'], at }, second: true, dir2: own('p1'), axis: 'z', count2: '#n' }, ['e1', 'e2', 'e3', 'p1'], ['n']], [{ features: ['e1'], kind: 'circular', axis: { sketch: 's1', entity: 'l1' }, dir: own('p1'), curves: [{ sketch: 's2' }] }, ['e1', 's1']]],
  fmirror: [[{ features: ['e1'], plane: own('p1') }, ['e1', 'p1']]],
  deletepart: [[{ parts: ['e1', 'e2~e3.1'] }, ['e1', 'e2', 'e3']]],
  variable: [[{ name: 'width', value: '#height * 2 + #gap' }, [], ['height', 'gap']], [{ name: 'e1', value: '10 mm' }, []]],
  fillet: [[{ edges: [edge('e1', 'e1:end', 'e2:l1'), { part: 'e3', face: 'e3:end' }, { part: 'e4' }], radius: '#r' }, ['e1', 'e2', 'e3', 'e4'], ['r']]],
  chamfer: [[{ edges: [edge('e1', 'e1:end\u00012', 'e1:l1/2')], distance: '#c' }, ['e1'], ['c']]],
  hole: [[{ sketch: 's1', points: ['e1', 'e2'], diameter: '#d', scope: ['e3'] }, ['s1', 'e3'], ['d']]],
  shell: [[{ faces: [face('e1', 'e1:end'), { part: 'e2' }], thickness: '#t' }, ['e1', 'e2'], ['t']]],
  rib: [[{ sketch: 's1', scope: ['e1'], thickness: '3' }, ['s1', 'e1']]],
  sweep: [[{ sketch: 's1', path: 's2' }, ['s1', 's2']], [{ sketch: 's1', path: 's2', curves: [{ curve: 'h1' }] }, ['s1', 'h1']]],
  loft: [[{ sketches: ['s1', 's2', { sketch: 's3' }] }, ['s1', 's2', 's3']]],
  draft: [[{ faces: [face('e1', 'e1:l1')], neutral: on('e1', 'e2:start'), angle: '#a' }, ['e1', 'e2'], ['a']]],
  thread: [[{ faces: [face('e1', 'h1:hole')], pitch: '#p' }, ['e1', 'h1'], ['p']]],
  import: [[{ file: 'e1 #2.step', bodies: [{ p: 'e2', i: 'e3' }] }, []]],
  figure: [[{ scale: '#s', parts: [{ name: 'e1', blocks: [{ t: 'e2' }] }] }, [], ['s']]],
};

for (const [type, kind] of Object.entries(FEATURES)) {
  test(`${type}: everything it names is found, nothing else`, () => {
    // a kind that came later has no case of its own: with its first parameters it names nothing
    for (const [params, features, variables = []] of CASES[type] || [[{}, []]]) {
      const found = referencesOf({ id: 'me', type, name: 'e9', params: { ...kind.params(), ...params } });
      const known = new Set(['h1', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap(n => ['e' + n, 's' + n, 'p' + n])]);
      assert.deepEqual([...found.features].filter(id => known.has(id)).sort(), [...features].sort(), JSON.stringify(params));
      assert.deepEqual([...found.variables].sort(), [...variables].sort(), JSON.stringify(params));
    }
  });
}

test('a kind nobody has heard of is read the same way', () => {
  const f = { id: 'me', type: 'later', params: { start: { sketch: 's1', entity: 'l1' }, body: 'e1.2', list: [{ part: 'e2', face: 'e2:end' }], turns: '#n', from: { studio: 7, part: 'e3' } } };
  assert.deepEqual([[...referencesOf(f).features].sort(), [...referencesOf(f).variables]], [['e1', 'e2', 's1'], ['n']]);
  assert.deepEqual([...referencesOf({ id: 'x', type: 'later' }).features], []);
});

const sketch = (id, plane, value) => ({ id, type: 'sketch', params: { plane: plane ? { kind: 'face', part: plane, face: plane + ':end' } : { kind: 'std', name: 'top' }, entities: [], cons: value ? [{ id: 'k', type: 'distance', value }] : [] } });
const extrude = (id, s, depth = '10') => ({ id, type: 'extrude', params: { sketch: s, depth } });
const variable = (id, name, value = '10', more = {}) => ({ id, type: 'variable', params: { name, value }, ...more });

test('planes, axes, points, helices and patterns: found is exactly what the kernel asks for', () => {
  const thing = x => ({ o: [x, x * x, 1], d: [0, 1, 0], n: [0, x, 1], x: [1, 0, 0], y: [0, 1, 0], r: 3, length: 9, half: 0 }), ref = id => ({ kind: 'plane', id }), number = v => parseFloat(v) || 1;
  const all = { base: ref('p1'), base2: ref('p2'), axis: ref('p3'), points: [ref('p4'), ref('p5'), ref('p6')], point: ref('p7'), face: ref('p8'), circle: ref('p9'), curve: ref('s1'), ref: ref('s2'), dir: ref('s3'), dir2: ref('s4'), curves: [ref('s5')] }, sizes = { count: '3', count2: '2', distance: '5', distance2: '5', pitch: '2', turns: '3', height: '6', radius: '4' };
  const has = { plane: ['base', 'base2', 'axis', 'points', 'point', 'face', 'curve'], axis: ['ref', 'points', 'base', 'base2', 'point'], point: ['point', 'ref', 'points', 'curve', 'axis', 'base'], helix: ['face', 'circle', 'axis'], fpattern: ['dir', 'dir2', 'axis', 'curves'] };
  const ways = { plane: [planeFrom, 'offset', 'mid', 'angle', 'points', 'parallel', 'tangent', 'normal'], axis: [axisFrom, 'line', 'points', 'planes', 'normal'], point: [pointFrom, 'point', 'centre', 'between', 'curve', 'cross'], helix: [helixFrom, 'face', 'circle', 'axis'], fpattern: [(p, h) => placesOf(p, p.kind, h), 'linear', 'circular', 'curve'] };
  for (const [type, [make, ...kinds]] of Object.entries(ways)) for (const kind of [undefined, ...kinds]) for (const second of [false, true]) {
    const params = { ...sizes, ...Object.fromEntries(has[type].map(key => [key, key === 'points' ? all.points.slice(0, type === 'plane' ? 3 : 2) : all[key]])), kind, second }, asked = new Set(), note = r => { asked.add(r.id); return thing(number(r.id.slice(1))); };
    const h = { plane: note, axis: note, round: note, circle: note, point: r => note(r).o, centre: r => note(r).o, curve: r => { note(r); return { p: [0, 0, 0], t: [1, 0, 0] }; }, len: number, ang: number, num: number, rotation: () => [], fail: key => new Error(key),
      path: () => { params.curves.forEach(note); return { length: 100, closed: false, frames: list => list.map(() => ({ p: [0, 0, 0], t: [1, 0, 0], u: [0, 1, 0], w: [0, 0, 1] })) }; } };
    make(params, h);
    assert.deepEqual([...referencesOf({ id: 'me', type, params }).features].sort(), [...asked].sort(), `${type} ${kind} ${second}`);
  }
});

test('links go both ways, in the order of the list', () => {
  const list = [variable('v', 'w'), sketch('s1', null, '#w'), extrude('e1', 's1', '#w'), sketch('s2', 'e1'), extrude('e2', 's2')], links = linksOf(list);
  assert.deepEqual(links.get('v'), { uses: [], usedBy: ['s1', 'e1'] });
  assert.deepEqual(links.get('e1'), { uses: ['v', 's1'], usedBy: ['s2'] });
  assert.deepEqual([...reach(links, ['e2'], 'uses')].sort(), ['e1', 's1', 's2', 'v']);
  assert.deepEqual([...reach(links, ['s1'], 'usedBy')].sort(), ['e1', 'e2', 's2']);
  assert.deepEqual([...reach(links, ['s1', 'e1'], 'usedBy')].sort(), ['e2', 's2']);
});

test('of variables with the same name the last one before the feature counts, and none that is suppressed', () => {
  const uses = list => linksOf(list).get('e').uses;
  assert.deepEqual(uses([variable('a', 'w'), variable('b', 'w'), extrude('e', 's', '#w'), variable('c', 'w')]), ['b']);
  assert.deepEqual(uses([variable('a', 'w'), variable('b', 'w', '1', { suppressed: true }), extrude('e', 's', '#w')]), ['a']);
  assert.deepEqual(uses([variable('b', 'w', '1', { suppressed: true }), extrude('e', 's', '#w')]), ['b']);
  // one that only comes later is what it means, though it stands wrong
  assert.deepEqual(uses([extrude('e', 's', '#w'), variable('c', 'w')]), ['c']);
  // a value that builds on the one before it
  assert.deepEqual(linksOf([variable('a', 'w'), variable('b', 'w', '#w + 1')]).get('b').uses, ['a']);
});

test('a configuration that switches something on uses what comes with it', () => {
  const list = [{ id: 'p', type: 'plane', params: { kind: 'offset', base: { kind: 'std', name: 'top' } } }, variable('v', 'w'), { id: 'x', type: 'fpattern', params: { features: [], kind: 'linear', dir: 'x', second: false, dir2: { kind: 'plane', id: 'p' }, count2: '2' } }];
  assert.deepEqual(linksOf(list).get('x').uses, []);
  assert.deepEqual(linksOf(list, [{ id: 'c', params: { x: { second: true, count2: '#w' } } }]).get('x').uses, ['p', 'v']);
  assert.deepEqual(linksOf(list, [{ id: 'c', params: { x: { second: null, count2: '#w' } } }]).get('x').uses, []);
});

test('what would stand before something it uses', () => {
  const links = linksOf([sketch('s1'), extrude('e1', 's1'), sketch('s2', 'e1'), extrude('e2', 's2')]);
  assert.deepEqual(tooEarly(['s1', 'e1', 's2', 'e2'], links), []);
  assert.deepEqual(tooEarly(['s1', 's2', 'e2', 'e1'], links), [{ id: 's2', uses: ['e1'] }]);
  assert.deepEqual(tooEarly(['e1', 's1', 's2', 'e2'], links), [{ id: 'e1', uses: ['s1'] }]);
});

test('things that point at each other or at nothing do not hang it up', () => {
  const links = linksOf([extrude('a', 'b'), extrude('b', 'a'), extrude('c', 'gone')]);
  assert.deepEqual([...reach(links, ['a'], 'uses')], ['b']);
  assert.deepEqual(links.get('c').uses, []);
});
