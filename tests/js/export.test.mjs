// The files made from the meshes of a model (js/cad/export.js), read back: node --test tests/js/export.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { toObj, toStl, toThreeMf, weld, zip } from '../../src/MatShape/wwwroot/js/cad/export.js';

/** A box as the kernel gives it: triangles with corners of their own. */
function box([x, y, z], [a, b, c]) {
  const p = [[x, y, z], [a, y, z], [a, b, z], [x, b, z], [x, y, c], [a, y, c], [a, b, c], [x, b, c]], t = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return { triangles: t.length, positions: Float32Array.from(t.flat().flatMap(i => p[i])) };
}
const part = (id, color, mesh) => ({ id, color, mesh });

/** The volume of a surface of points and triangles, and how many of its edges are not shared by exactly two triangles in opposite directions. */
function measure(points, triangles) {
  const edges = new Map();
  let volume = 0;
  for (const t of triangles) {
    const [a, b, c] = t.map(i => points[i]);
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (let k = 0; k < 3; k++) { const i = t[k], j = t[(k + 1) % 3], key = i < j ? `${i} ${j}` : `${j} ${i}`; edges.set(key, (edges.get(key) || 0) + (i < j ? 1 : -1)); }
  }
  return { volume: Math.round(volume * 1000) / 1000, open: [...edges.values()].filter(n => n).length, points: points.length };
}

/** The files of a ZIP that is not compressed. */
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), found = {};
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const size = view.getUint32(at + 18, true), name = view.getUint16(at + 26, true), from = at + 30 + name + view.getUint16(at + 28, true);
    found[new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + name))] = new TextDecoder().decode(bytes.subarray(from, from + size));
    at = from + size;
  }
  return found;
}

const parts = [part('a', '#cc3311', box([0, 0, 0], [80, 50, 20])), part('b', null, box([-5, 10, 20], [5, 20, 30]))], names = ['Gehäuse "A" <1>', 'Rohr & Größe'];

test('corners at the same place are one point, and -0 is 0', () => {
  const { points, index } = weld(parts[0].mesh.positions);
  assert.deepEqual([points.length, index.length], [24, 36]);
  assert.equal(weld(Float32Array.from([0, 0, 0, -0, 1, 0, 1, 0, -0, 0, 1, -0, 0, 0, 0, 1, 0, 0])).points.length, 9);
});

test('OBJ: one closed object per part', async () => {
  const lines = (await toObj(parts, names).text()).split('\n'), points = lines.filter(l => l.startsWith('v ')).map(l => l.slice(2).split(' ').map(Number)), objects = [];
  for (const l of lines) if (l.startsWith('o ')) objects.push({ name: l.slice(2), t: [] }); else if (l.startsWith('f ')) objects.at(-1).t.push(l.slice(2).split(' ').map(n => n - 1));
  assert.deepEqual(objects.map(o => [o.name, measure(points, o.t).volume, measure(points, o.t).open]), [['Gehäuse_"A"_<1>', 80000, 0], ['Rohr_&_Größe', 1000, 0]]);
});

test('3MF: closed parts with their names and colours', async () => {
  const files = unzip(new Uint8Array(await toThreeMf(parts, names, 'Titel').arrayBuffer())), xml = files['3D/3dmodel.model'];
  assert.deepEqual([...xml.matchAll(/<base name="([^"]*)" displaycolor="([^"]*)"/g)].map(m => [m[1], m[2]]), [['Gehäuse &quot;A&quot; &lt;1&gt;', '#CC3311FF'], ['Rohr &amp; Größe', '#9FB3C8FF']]);
  const objects = [...xml.matchAll(/<object id="(\d+)"[^>]*pindex="(\d+)">([\s\S]*?)<\/object>/g)].map(m => {
    const points = [...m[3].matchAll(/<vertex x="([^"]*)" y="([^"]*)" z="([^"]*)"/g)].map(v => v.slice(1).map(Number)), t = [...m[3].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].map(v => v.slice(1).map(Number));
    return [m[1], m[2], measure(points, t)];
  });
  assert.deepEqual(objects, [['2', '0', { volume: 80000, open: 0, points: 8 }], ['3', '1', { volume: 1000, open: 0, points: 8 }]]);
});

test('a mesh with very many triangles (an imported scan) can be written in every format', async () => {
  const n = 400, positions = new Float32Array(n * n * 2 * 9);
  let at = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (const [x, y] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]]) { positions[at++] = x; positions[at++] = y; positions[at++] = Math.sin(x / 9) * Math.cos(y / 7); }
  const big = [part('a', '#123456', { positions, triangles: n * n * 2 })];
  assert.equal(weld(positions).points.length, (n + 1) ** 2 * 3);
  assert.equal((await toStl(big, 'x').arrayBuffer()).byteLength, 84 + n * n * 2 * 50);
  assert.equal(((await toObj(big, ['x']).text()).match(/^f /gm) || []).length, n * n * 2);
  assert.equal((unzip(new Uint8Array(await toThreeMf(big, ['x']).arrayBuffer()))['3D/3dmodel.model'].match(/<triangle /g) || []).length, n * n * 2);
});

test('a ZIP: every file comes out as it went in', async () => {
  const files = [['Platte Größe.txt', new TextEncoder().encode('äöü')], ['b.txt', new Uint8Array(0)]];
  assert.deepEqual(unzip(new Uint8Array(await new Blob([zip(files)]).arrayBuffer())), { 'Platte Größe.txt': 'äöü', 'b.txt': '' });
});
