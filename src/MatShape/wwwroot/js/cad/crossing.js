/* MatShape – does a body run through itself? A coil whose turns are too close, a bend tighter than the profile, a loft through profiles in a wrong order: neither kernel notices, and the
   volume counts what is there twice (or takes it away). The triangles tell: seen along a ray, a place just inside a wall lies in the body once and a place just outside not at all. */

/** Two directions that lie across to everything people draw: a ray never runs along an edge. */
const RAYS = [[0.5377, 0.2741, 0.7973], [-0.3119, 0.8263, 0.4691]];

/** On how many places of its walls a body is looked at. */
const PLACES = 4000;

/** Counts the walls above places, seen along a ray: up(q) = how many times q is inside. The triangles are kept in a grid across to the ray. */
function counter(p, w) {
  const l = Math.hypot(...w), z = w.map(x => x / l), k = Math.hypot(z[0], z[1]), x = [-z[1] / k, z[0] / k, 0], y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const n = p.length / 9, q = new Float64Array(p.length), low = [Infinity, Infinity], high = [-Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    q[i] = p[i] * x[0] + p[i + 1] * x[1] + p[i + 2] * x[2]; q[i + 1] = p[i] * y[0] + p[i + 1] * y[1] + p[i + 2] * y[2]; q[i + 2] = p[i] * z[0] + p[i + 1] * z[1] + p[i + 2] * z[2];
    for (const c of [0, 1]) { low[c] = Math.min(low[c], q[i + c]); high[c] = Math.max(high[c], q[i + c]); }
  }
  const side = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(n)))), size = [0, 1].map(c => (high[c] - low[c]) / side || 1), cell = (v, c) => Math.max(0, Math.min(side - 1, Math.floor((v - low[c]) / size[c]))), grid = new Map();
  for (let t = 0; t < n; t++) {
    const o = t * 9, span = c => [cell(Math.min(q[o + c], q[o + c + 3], q[o + c + 6]), c), cell(Math.max(q[o + c], q[o + c + 3], q[o + c + 6]), c)], [a0, a1] = span(0), [b0, b1] = span(1);
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { const key = a * side + b, list = grid.get(key); if (list) list.push(o); else grid.set(key, [o]); }
  }
  return (px, py, pz) => {
    const u = px * x[0] + py * x[1] + pz * x[2], v = px * y[0] + py * y[1] + pz * y[2], h = px * z[0] + py * z[1] + pz * z[2];
    if (u < low[0] || u > high[0] || v < low[1] || v > high[1]) return 0;
    let count = 0;
    for (const o of grid.get(cell(u, 0) * side + cell(v, 1)) || []) {
      const ax = q[o] - u, ay = q[o + 1] - v, bx = q[o + 3] - u, by = q[o + 4] - v, cx = q[o + 6] - u, cy = q[o + 7] - v, wa = bx * cy - by * cx, wb = cx * ay - cy * ax, wc = ax * by - ay * bx;
      if (!((wa > 0 && wb > 0 && wc > 0) || (wa < 0 && wb < 0 && wc < 0))) continue;
      if ((wa * q[o + 2] + wb * q[o + 5] + wc * q[o + 8]) / (wa + wb + wc) > h) count += wa > 0 ? 1 : -1;
    }
    return count;
  };
}

/** Does a closed body run through itself? positions: its triangles, three corners each, seen from outside against the clock; corners: which positions they are, where they are shared.
    What only touches, and thin walls, do not count. */
export function crosses(positions, corners = null) {
  const p = corners ? Float32Array.from({ length: corners.length * 3 }, (_, i) => positions[corners[Math.floor(i / 3)] * 3 + i % 3]) : positions, n = p.length / 9, low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) { low[i % 3] = Math.min(low[i % 3], p[i]); high[i % 3] = Math.max(high[i % 3], p[i]); }
  const d = 1.5e-3 * Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]), rays = RAYS.map(w => counter(p, w)), size = new Float64Array(n);
  let all = 0;
  for (let t = 0; t < n; t++) { const o = t * 9, a = [0, 1, 2].map(c => p[o + 3 + c] - p[o + c]), b = [0, 1, 2].map(c => p[o + 6 + c] - p[o + c]); all += size[t] = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]); }
  // places spread evenly over all walls, some on every long triangle
  let bad = 0, count = 0;
  for (let t = 0, sum = 0; t < n; t++) {
    if (!size[t]) continue;
    const o = t * 9, ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2], vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (sum += size[t] * PLACES / all; count < sum; count++) {
      // (evenly spread pairs of numbers, folded into the triangle)
      let a = (count * 0.7548776662) % 1, b = (count * 0.5698402910) % 1;
      if (a + b > 1) { a = 1 - a; b = 1 - b; }
      const mx = p[o] + a * ux + b * vx, my = p[o + 1] + a * uy + b * vy, mz = p[o + 2] + a * uz + b * vz, s = d / size[t];
      if (rays.every(up => up(mx - s * x, my - s * y, mz - s * z) > 1) || rays.every(up => up(mx + s * x, my + s * y, mz + s * z) < 0)) bad++;
    }
  }
  return bad > 2;
}
