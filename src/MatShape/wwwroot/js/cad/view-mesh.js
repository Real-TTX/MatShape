/* MatShape – what the 3D view needs of a mesh besides its triangles: smooth normals for meshes that come without exact ones, the edges sorted into sharp ones and those where a face
   only runs on smoothly, the box. Plain arrays, no WebGL (tested in Node); written for meshes of half a million triangles. */

/** Edges flatter than this (radians between the normals) are drawn faintly: a rounding that runs into a face is no edge one sees. */
export const FLAT_EDGE = 0.05;

/** The smallest and largest coordinates: [x0, y0, z0, x1, y1, z1]; null of nothing. */
export function boxOf(positions) {
  if (!positions.length) return null;
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < b[0]) b[0] = x; if (x > b[3]) b[3] = x;
    if (y < b[1]) b[1] = y; if (y > b[4]) b[4] = y;
    if (z < b[2]) b[2] = z; if (z > b[5]) b[5] = z;
  }
  return b;
}

/** The lines of a mesh: { sharp, smooth } (six numbers per segment; the array of the mesh itself where every edge is sharp). */
export function linesOf(mesh) {
  const e = mesh.edges, none = new Float32Array(0);
  if (!e?.count) return { sharp: none, smooth: none };
  let flat = 0;
  for (let i = 0; i < e.count; i++) if (e.angle[i] <= FLAT_EDGE) flat++;
  if (!flat) return { sharp: e.pos, smooth: none };
  const sharp = new Float32Array((e.count - flat) * 6), smooth = new Float32Array(flat * 6);
  for (let i = 0, s = 0, f = 0; i < e.count; i++) {
    const soft = e.angle[i] <= FLAT_EDGE, out = soft ? smooth : sharp;
    for (let k = 0, at = (soft ? f++ : s++) * 6; k < 6; k++) out[at + k] = e.pos[i * 6 + k];
  }
  return { sharp, smooth };
}

/**
 * Normals that are smooth over a curved surface and sharp at an edge: the normal of a corner is the mean of the triangles at the same point that bend less than 35°.
 * Points closer than 0.0001 mm are the same. They are found in a table of whole numbers: texts as keys took seconds for a big mesh.
 */
export function smoothNormals(positions, degrees = 35) {
  const corners = positions.length / 3, count = corners / 3, flat = new Float32Array(corners);
  for (let t = 0; t < count; t++) {
    const i = t * 9, ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const ux = positions[i + 3] - ax, uy = positions[i + 4] - ay, uz = positions[i + 5] - az, vx = positions[i + 6] - ax, vy = positions[i + 7] - ay, vz = positions[i + 8] - az;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.sqrt(x * x + y * y + z * z) || 1;
    flat[t * 3] = x / l; flat[t * 3 + 1] = y / l; flat[t * 3 + 2] = z / l;
  }
  // which point every corner is (open addressing: the table names the first corner at a point)
  let size = 1024;
  while (size < corners * 2) size *= 2;
  const table = new Int32Array(size).fill(-1), point = new Uint32Array(corners), grid = new Int32Array(positions.length);
  for (let i = 0; i < positions.length; i++) grid[i] = Math.round(positions[i] * 1e4);
  let points = 0;
  for (let c = 0; c < corners; c++) {
    const x = grid[c * 3], y = grid[c * 3 + 1], z = grid[c * 3 + 2];
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d);
    let at = (h ^ h >>> 13) & size - 1;
    for (;; at = at + 1 & size - 1) {
      const f = table[at];
      if (f < 0) { table[at] = c; point[c] = points++; break; }
      if (grid[f * 3] === x && grid[f * 3 + 1] === y && grid[f * 3 + 2] === z) { point[c] = point[f]; break; }
    }
  }
  // the triangles at every point, one after the other
  const start = new Uint32Array(points + 1), list = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) start[point[c] + 1]++;
  for (let i = 0; i < points; i++) start[i + 1] += start[i];
  const next = start.slice();
  for (let c = 0; c < corners; c++) list[next[point[c]]++] = c / 3 | 0;
  const out = new Float32Array(positions.length), limit = Math.cos(degrees * Math.PI / 180);
  for (let c = 0; c < corners; c++) {
    const t = (c / 3 | 0) * 3, nx = flat[t], ny = flat[t + 1], nz = flat[t + 2];
    let x = 0, y = 0, z = 0;
    for (let i = start[point[c]], end = start[point[c] + 1]; i < end; i++) {
      const o = list[i] * 3, ox = flat[o], oy = flat[o + 1], oz = flat[o + 2];
      if (nx * ox + ny * oy + nz * oz >= limit) { x += ox; y += oy; z += oz; }
    }
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    out[c * 3] = x / l; out[c * 3 + 1] = y / l; out[c * 3 + 2] = z / l;
  }
  return out;
}
