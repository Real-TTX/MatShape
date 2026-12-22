/* MatShape – the maths under the assemblies: rigid motions as 4×4 matrices (column-major, like three.js and Manifold), the frames of mate connectors, and least squares for many
   small bodies. An assembly gives a sparse system: a mate only concerns two bodies. The bodies are eliminated one after the other with Householder reflections (a multifrontal
   QR), which costs about as much per body as a body has neighbours, stays exact where mates say the same thing twice, and tells how many directions stay free. No DOM. */

export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---- rigid motions ----------------------------------------------------------------------------------------------------------------------

export const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

/** The inverse of a rigid motion (rotation + move). */
export function invert(m) {
  const t = [m[12], m[13], m[14]];
  return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, -(m[0] * t[0] + m[1] * t[1] + m[2] * t[2]), -(m[4] * t[0] + m[5] * t[1] + m[6] * t[2]), -(m[8] * t[0] + m[9] * t[1] + m[10] * t[2]), 1];
}

export const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export const apply = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
export const applyDir = (m, d) => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
/** A direction turned back (the inverse rotation). */
export const applyDirInverse = (m, d) => [m[0] * d[0] + m[1] * d[1] + m[2] * d[2], m[4] * d[0] + m[5] * d[1] + m[6] * d[2], m[8] * d[0] + m[9] * d[1] + m[10] * d[2]];

/** A turn about an axis (radians) through a point. */
export function turn(axis, angle, at = [0, 0, 0]) {
  const [x, y, z] = norm(axis), c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  const m = [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
  const p = applyDir(m, at);
  m[12] = at[0] - p[0]; m[13] = at[1] - p[1]; m[14] = at[2] - p[2];
  return m;
}

/** A matrix is kept a clean rigid motion: many small turns, and numbers that were rounded in the content, let it drift. */
export function clean(m) {
  const x = norm([m[0], m[1], m[2]]), y0 = [m[4], m[5], m[6]], y = norm(sub(y0, scale(x, dot(x, y0)))), z = cross(x, y);
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, m[12], m[13], m[14], 1];
}

/** Do two placements differ (mm, and the turn seen at an arm of 100 mm)? */
export function differs(a, b, tolerance = 1e-6) {
  for (let i = 0; i < 12; i++) if (Math.abs(a[i] - b[i]) * 100 > tolerance) return true;
  return Math.abs(a[12] - b[12]) > tolerance || Math.abs(a[13] - b[13]) > tolerance || Math.abs(a[14] - b[14]) > tolerance;
}

// ---- frames: { o, x, y, n } ---------------------------------------------------------------------------------------------------------------

export const matrixOf = f => [f.x[0], f.x[1], f.x[2], 0, f.y[0], f.y[1], f.y[2], 0, f.n[0], f.n[1], f.n[2], 0, f.o[0], f.o[1], f.o[2], 1];
export const frameOf = m => ({ o: [m[12], m[13], m[14]], x: [m[0], m[1], m[2]], y: [m[4], m[5], m[6]], n: [m[8], m[9], m[10]] });
export const moved = (m, f) => ({ o: apply(m, f.o), x: applyDir(m, f.x), y: applyDir(m, f.y), n: applyDir(m, f.n) });

/** Any direction across another one, the same one every time. */
export const across = n => norm(Math.abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : cross([1, 0, 0], n));

/** A frame from an origin, an axis and a wish for x (made square). */
export function frame(o, n, x) {
  const nn = norm(n);
  let xx = x ? sub(x, scale(nn, dot(x, nn))) : [0, 0, 0];
  xx = len(xx) < 1e-6 ? across(nn) : norm(xx);
  return { o: [...o], x: xx, y: cross(nn, xx), n: nn };
}

/** The turn that takes one rotation into another, as a vector (axis times angle, world). */
export function turnBetween(from, to) {
  // R = to · fromᵀ
  const R = [0, 1, 2].map(r => [0, 1, 2].map(c => to[r] * from[c] + to[4 + r] * from[4 + c] + to[8 + r] * from[8 + c]));
  const v = [R[2][1] - R[1][2], R[0][2] - R[2][0], R[1][0] - R[0][1]], s = len(v) / 2, c = (R[0][0] + R[1][1] + R[2][2] - 1) / 2;
  const angle = Math.atan2(s, c);
  if (s > 1e-6) return scale(v, angle / (2 * s));
  if (c > 0) return scale(v, 0.5);
  // half a turn: the axis comes from the symmetric part
  const k = [0, 1, 2].sort((a, b) => R[b][b] - R[a][a])[0], axis = [0, 1, 2].map(i => (R[i][k] + R[k][i]) / 2 + (i === k ? 1 : 0));
  return scale(norm(axis), Math.PI);
}

// ---- sparse least squares: unknowns in blocks of six ------------------------------------------------------------------------------------------
// a row: { g: [block, …], c: [[6 numbers], …], r } means  Σ c · x[block] + r → 0

/** An order in which the blocks are eliminated: always the one with the fewest neighbours next (little fills up). pairs: lists of blocks that meet in a row. */
export function eliminationOrder(n, pairs) {
  const near = Array.from({ length: n }, () => new Set());
  for (const list of pairs) for (const a of list) for (const b of list) if (a !== b) near[a].add(b);
  const left = new Set(near.keys()), order = [];
  while (left.size) {
    let best = -1;
    for (const g of left) if (best < 0 || near[g].size < near[best].size) best = g;
    left.delete(best);
    order.push(best);
    const around = [...near[best]];
    for (const a of around) { near[a].delete(best); for (const b of around) if (a !== b) near[a].add(b); }
  }
  return order;
}

/** Householder reflections on the columns [from, to) of a row-major matrix, from row `row` on. Columns without anything left are stepped over. Returns the row after the last one. */
function reflect(a, rows, cols, from, to, row, tiny) {
  for (let k = from; k < to && row < rows; k++) {
    let s = 0;
    for (let i = row; i < rows; i++) { const v = a[i * cols + k]; s += v * v; }
    s = Math.sqrt(s);
    if (s <= tiny) { for (let i = row; i < rows; i++) a[i * cols + k] = 0; continue; }
    const head = a[row * cols + k], alpha = head > 0 ? -s : s, v0 = head - alpha, beta = 1 / (alpha * -v0);   // 2 / |v|²  =  1 / (s² + s·|head|)
    for (let j = k + 1; j < cols; j++) {
      let w = v0 * a[row * cols + j];
      for (let i = row + 1; i < rows; i++) w += a[i * cols + k] * a[i * cols + j];
      if (!w) continue;
      w *= beta;
      a[row * cols + j] -= w * v0;
      for (let i = row + 1; i < rows; i++) a[i * cols + j] -= w * a[i * cols + k];
    }
    a[row * cols + k] = alpha;
    for (let i = row + 1; i < rows; i++) a[i * cols + k] = 0;
    row++;
  }
  return row;
}

/** The rows that wait for a block: gathered into one dense matrix whose first six columns are the block's. */
function front(g, waiting, place, extraRows, withRight) {
  const others = new Set();
  for (const b of waiting) for (const h of b.g) if (h !== g) others.add(h);
  const groups = [g, ...[...others].sort((a, b) => place[a] - place[b])], at = new Map(groups.map((h, i) => [h, i * 6]));
  const cols = groups.length * 6 + (withRight ? 1 : 0), rows = waiting.reduce((s, b) => s + b.rows, 0) + extraRows, a = new Float64Array(rows * cols);
  let row = 0;
  for (const b of waiting) {
    if (b.a) {
      const width = b.g.length * 6 + (withRight ? 1 : 0);
      for (let i = 0; i < b.rows; i++, row++) {
        b.g.forEach((h, k) => { const to = at.get(h); for (let j = 0; j < 6; j++) a[row * cols + to + j] = b.a[i * width + k * 6 + j]; });
        if (withRight) a[row * cols + cols - 1] = b.a[i * width + width - 1];
      }
    } else {
      b.g.forEach((h, k) => { const to = at.get(h), c = b.c[k]; for (let j = 0; j < 6; j++) a[row * cols + to + j] = c[j]; });
      if (withRight) a[row * cols + cols - 1] = -b.r;
      row++;
    }
  }
  return { groups, cols, rows, a, row };
}

function firstOf(g, place) { let best = g[0]; for (const h of g) if (place[h] < place[best]) best = h; return best; }

/** The step x (6 numbers per block) that makes the rows smallest; damping: six weights that hold every block where it is. */
export function leastSquares(n, order, rows, damping) {
  const place = new Int32Array(n), waiting = Array.from({ length: n }, () => []), solved = [];
  order.forEach((g, i) => { place[g] = i; });
  for (const r of rows) if (r.g.length) waiting[firstOf(r.g, place)].push({ g: r.g, c: r.c, r: r.r, rows: 1 });
  for (const g of order) {
    const { groups, cols, rows: m, a, row } = front(g, waiting[g], place, 6, true);
    for (let j = 0; j < 6; j++) a[(row + j) * cols + j] = damping[j];
    const used = reflect(a, m, cols, 0, cols, 0, 0);
    solved.push({ g, groups, cols, a: a.slice(0, 6 * cols) });
    if (groups.length > 1 && used > 6) {
      const width = cols - 6, rest = new Float64Array((used - 6) * width);
      for (let i = 6; i < used; i++) for (let j = 6; j < cols; j++) rest[(i - 6) * width + j - 6] = a[i * cols + j];
      waiting[groups[1]].push({ g: groups.slice(1), a: rest, rows: used - 6 });
    }
    waiting[g] = null;
  }
  const x = new Float64Array(n * 6);
  for (let s = solved.length - 1; s >= 0; s--) {
    const { g, groups, cols, a } = solved[s];
    for (let i = 5; i >= 0; i--) {
      let v = a[i * cols + cols - 1];
      for (let j = i + 1; j < 6; j++) v -= a[i * cols + j] * x[g * 6 + j];
      for (let k = 1; k < groups.length; k++) for (let j = 0; j < 6; j++) v -= a[i * cols + k * 6 + j] * x[groups[k] * 6 + j];
      x[g * 6 + i] = v / a[i * cols + i];
    }
  }
  return x;
}

/** What the rows leave free: { total, motions } – motions[block] is a 6 × total matrix (row-major): how the block moves in each of the free motions. */
export function freeMotions(n, order, rows, tolerance = 1e-5) {
  const place = new Int32Array(n), waiting = Array.from({ length: n }, () => []), solved = [];
  order.forEach((g, i) => { place[g] = i; });
  for (const r of rows) if (r.g.length) waiting[firstOf(r.g, place)].push({ g: r.g, c: r.c, rows: 1 });
  let total = 0;
  for (const g of order) {
    const { groups, cols, rows: m, a } = front(g, waiting[g], place, 0, false);
    // the six columns of the block with pivoting: the strongest direction first; what stays tiny is free
    const perm = [0, 1, 2, 3, 4, 5];
    let rank = 0;
    while (rank < 6 && rank < m) {
      let best = -1, most = tolerance;
      for (let k = rank; k < 6; k++) { let s = 0; for (let i = rank; i < m; i++) s += a[i * cols + k] ** 2; s = Math.sqrt(s); if (s > most) { most = s; best = k; } }
      if (best < 0) break;
      if (best !== rank) { for (let i = 0; i < m; i++) { const t = a[i * cols + rank]; a[i * cols + rank] = a[i * cols + best]; a[i * cols + best] = t; } [perm[rank], perm[best]] = [perm[best], perm[rank]]; }
      reflect(a, m, cols, rank, rank + 1, rank, 0);
      rank++;
    }
    solved.push({ g, groups, cols, rank, perm, a: a.slice(0, rank * cols), first: total });
    total += 6 - rank;
    if (groups.length > 1 && m > rank) {
      const used = reflect(a, m, cols, 6, cols, rank, tolerance), width = cols - 6, rest = new Float64Array((used - rank) * width);
      for (let i = rank; i < used; i++) for (let j = 6; j < cols; j++) rest[(i - rank) * width + j - 6] = a[i * cols + j];
      if (used > rank) waiting[groups[1]].push({ g: groups.slice(1), a: rest, rows: used - rank });
    }
    waiting[g] = null;
  }
  const motions = new Array(n);
  for (let s = solved.length - 1; s >= 0; s--) {
    const { g, groups, cols, rank, perm, a, first } = solved[s], X = motions[g] = new Float64Array(6 * total);
    for (let k = rank; k < 6; k++) X[perm[k] * total + first + k - rank] = 1;
    for (let d = 0; d < total; d++) for (let i = rank - 1; i >= 0; i--) {
      let v = 0;
      for (let j = i + 1; j < 6; j++) v -= a[i * cols + j] * X[perm[j] * total + d];
      for (let k = 1; k < groups.length; k++) { const Y = motions[groups[k]]; for (let j = 0; j < 6; j++) v -= a[i * cols + k * 6 + j] * Y[j * total + d]; }
      X[perm[i] * total + d] = v / a[i * cols + i];
    }
  }
  return { total, motions };
}

/** The rank of a small matrix (rows × cols, row-major). */
export function rankOf(m, rows, cols, tolerance = 1e-5) {
  const a = m.slice();
  let most = 0, rank = 0;
  for (const v of a) most = Math.max(most, Math.abs(v));
  if (most < 1e-12) return 0;
  const used = new Set();
  while (rank < Math.min(rows, cols)) {
    let pr = -1, pc = -1, best = tolerance * most;
    for (let i = 0; i < rows; i++) if (!used.has(i)) for (let j = 0; j < cols; j++) if (Math.abs(a[i * cols + j]) > best) { best = Math.abs(a[i * cols + j]); pr = i; pc = j; }
    if (pr < 0) break;
    used.add(pr);
    for (let i = 0; i < rows; i++) if (!used.has(i)) { const f = a[i * cols + pc] / a[pr * cols + pc]; if (f) for (let j = 0; j < cols; j++) a[i * cols + j] -= f * a[pr * cols + j]; }
    rank++;
  }
  return rank;
}
