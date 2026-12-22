/* Meshes for the tests of the 3D view: made here from numbers, so that every answer can be worked out by hand. */

/** A box from lo to hi with 6 faces (numbers from `first` on: x-, x+, y-, y+, z-, z+), 12 edges and 8 corners, as the kernel gives meshes. */
export function boxMesh(lo, hi, first = 1) {
  const c = Array.from({ length: 8 }, (_, i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
  const sides = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]], positions = [], faceIds = [], met = new Map();
  sides.forEach((q, f) => {
    for (const [a, b, d] of [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]) { positions.push(...c[a], ...c[b], ...c[d]); faceIds.push(first + f); }
    q.forEach((a, i) => { const b = q[(i + 1) % 4], key = Math.min(a, b) + '/' + Math.max(a, b); if (!met.has(key)) met.set(key, { a, b, faces: [] }); met.get(key).faces.push(first + f); });
  });
  const e = [...met.values()];
  return {
    positions: new Float32Array(positions), faceIds: new Uint32Array(faceIds), triangles: 12,
    edges: { count: 12, pos: new Float32Array(e.flatMap(x => [...c[x.a], ...c[x.b]])), faces: new Uint32Array(e.flatMap(x => x.faces)), verts: new Uint32Array(e.flatMap(x => [x.a, x.b])), angle: new Float32Array(12).fill(Math.PI / 2) },
  };
}

/** A closed ball with one face, n × 2n quads (halved). */
export function ballMesh(n, r = 10, middle = [0, 0, 0]) {
  const m = n * 2, p = [], at = (i, j) => { const a = i / n * Math.PI, b = (j % m) / m * 2 * Math.PI; return [middle[0] + r * Math.sin(a) * Math.cos(b), middle[1] + r * Math.sin(a) * Math.sin(b), middle[2] + (i === n ? -r : r * Math.cos(a))]; };
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    if (i < n - 1) p.push(...a, ...b, ...c);
    if (i > 0) p.push(...a, ...c, ...d);
  }
  return { positions: new Float32Array(p), faceIds: new Uint32Array(p.length / 9).fill(1), triangles: p.length / 9, edges: { count: 0, pos: new Float32Array(0), faces: new Uint32Array(0), verts: new Uint32Array(0), angle: new Float32Array(0) } };
}

/** The same numbers in every run. */
export function dice(seed = 1) { return () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 13) >>> 0) / 4294967296; }; }
