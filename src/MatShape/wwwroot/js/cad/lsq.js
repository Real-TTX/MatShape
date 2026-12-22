/* MatShape – the numeric core of the geometric solvers: sparse least squares and the rank of equations. It knows nothing about sketches (sketchsolve.js uses it; the
   mates of an assembly can), has no DOM and is tested in Node (tests/js/sketch-lsq.test.mjs).

   The unknowns are the numbers of an array x. An equation is { vars, f, grad?, w? }: vars = the places in x it depends on, f(x) = its residual (0 when it holds, best in
   millimetres, so that one tolerance fits all), grad(x, g) writes the derivatives to g[0 … vars.length - 1] in the order of vars (without it they are measured by small
   differences), w = its weight. Every equation touches only a few unknowns, so all matrices here are sparse: the unknowns are eliminated in the order that keeps them so
   (minimum degree), and a drawing of 1000 numbers costs about a millisecond per step instead of a second.

     groups(rows, n)            the parts of a problem that have nothing to do with each other: solve each on its own
     minimize(rows, x, opts)    Levenberg-Marquardt: moves x as little as possible until every row is 0 (or as small as it gets)
     follow(rows, pulls, x, …)  dragging: x goes towards the pulls while the rows keep holding, also when the way is long and bent
     RowSpace                   which rows are independent, which unknowns are determined by them */

/** The gradient of an equation at x, written into g (one number per entry of row.vars). */
export function gradient(row, x, g = new Float64Array(row.vars.length + 1)) {
  if (row.grad) { row.grad(x, g); return g; }
  for (let i = 0; i < row.vars.length; i++) {
    const v = row.vars[i], keep = x[v], h = 1e-6 * Math.max(1, Math.abs(keep));
    x[v] = keep + h; const fp = row.f(x);
    x[v] = keep - h; const fm = row.f(x);
    x[v] = keep;
    g[i] = (fp - fm) / (2 * h);
  }
  return g;
}

/** The largest residual of the rows. */
export function worst(rows, x) {
  let m = 0;
  for (const r of rows) m = Math.max(m, Math.abs(r.f(x)));
  return m;
}

/** The rows sorted into independent groups (they share no unknown, not even through others): [{ rows, vars }], in the order of their first rows. Rows without unknowns come as groups of their own. */
export function groups(rows, n) {
  const parent = new Int32Array(n).map((_, i) => i);
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const r of rows) for (let i = 1; i < r.vars.length; i++) { const a = find(r.vars[0]), b = find(r.vars[i]); if (a !== b) parent[b] = a; }
  const byRoot = new Map(), out = [];
  for (const r of rows) {
    if (!r.vars.length) { out.push({ rows: [r], vars: [] }); continue; }
    const root = find(r.vars[0]);
    if (!byRoot.has(root)) { const g = { rows: [], vars: [] }; byRoot.set(root, g); out.push(g); }
    byRoot.get(root).rows.push(r);
  }
  for (let i = 0; i < n; i++) byRoot.get(find(i))?.vars.push(i);
  return out;
}

// ---- the normal equations ----------------------------------------------------------------------------------------------------------

/**
 * The shape of the normal equations of some rows (J the matrix of their gradients: JᵀJ) and of their Cholesky factor. It depends only on which unknowns the rows use, so
 * it is made once and used while the numbers change. The unknowns are eliminated by minimum degree: a row is an element (a clique of its unknowns); eliminating an unknown
 * joins the elements it lies in to one – and that one is just the column of the factor.
 * size: how many millimetres things move when an unknown changes by 1 (the radius for an angle); so "as little as possible" is meant in millimetres for all of them.
 */
export class Structure {
  constructor(rows, size = null) {
    const local = new Map();
    this.at = rows.map(r => Int32Array.from(r.vars, v => { let i = local.get(v); if (i === undefined) { i = local.size; local.set(v, i); } return i; }));
    const n = this.n = local.size;
    this.vars = Int32Array.from(local.keys());
    const elements = this.at.map(a => a), alive = elements.map(() => true), of = Array.from({ length: n }, () => []);
    this.at.forEach((a, r) => a.forEach(i => of[i].push(r)));
    const degree = new Int32Array(n), done = new Uint8Array(n), mark = new Int32Array(n).fill(-1);
    const heap = [];                                     // stacks by degree; an entry counts while the degree still is that
    const enter = i => { let d = 0; for (const e of of[i]) d += elements[e].length - 1; degree[i] = d; (heap[d] ||= []).push(i); };
    for (let i = 0; i < n; i++) enter(i);
    const order = new Int32Array(n), columns = new Array(n);
    let low = 0;
    for (let k = 0; k < n; k++) {
      let v = -1;
      while (v < 0) {
        const stack = heap[low];
        if (!stack?.length) { low++; continue; }
        const i = stack.pop();
        if (!done[i] && degree[i] === low) v = i;
      }
      done[v] = 1;
      order[k] = v;
      const joined = [];
      for (const e of of[v]) {
        for (const u of elements[e]) if (u !== v && mark[u] !== k) { mark[u] = k; joined.push(u); }
        alive[e] = false;
      }
      columns[k] = joined;
      const id = elements.push(joined) - 1;
      alive.push(true);
      for (const u of joined) { of[u] = of[u].filter(e => alive[e]); of[u].push(id); enter(u); if (degree[u] < low) low = degree[u]; }
    }
    // the factor by columns, the diagonal first; cols[k]: the columns to the left that reach into row k
    const place = new Int32Array(n);
    order.forEach((v, k) => { place[v] = k; });
    this.place = place;
    this.start = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) this.start[k + 1] = this.start[k] + columns[k].length + 1;
    this.row = new Int32Array(this.start[n]);
    const cols = Array.from({ length: n }, () => []);
    for (let k = 0; k < n; k++) {
      const list = columns[k].map(u => place[u]).sort((a, b) => a - b);
      this.row[this.start[k]] = k;
      list.forEach((i, j) => { this.row[this.start[k] + 1 + j] = i; cols[i].push(k); });
    }
    this.cols = cols;
    // where the products of the gradients of a row go: for every pair (i ≥ j) of its unknowns the place in the factor
    const whereIs = new Int32Array(n), rowsOf = Array.from({ length: n }, () => []);
    this.at.forEach((a, r) => a.forEach((i, j) => rowsOf[place[i]].push([r, j])));
    this.pairs = this.at.map(a => new Int32Array(a.length * a.length).fill(-1));
    for (let k = 0; k < n; k++) {
      for (let p = this.start[k]; p < this.start[k + 1]; p++) whereIs[this.row[p]] = p;
      for (const [r, j] of rowsOf[k]) { const a = this.at[r]; for (let i = 0; i < a.length; i++) if (place[a[i]] >= k) this.pairs[r][j * a.length + i] = whereIs[place[a[i]]]; }
    }
    this.weight = Float64Array.from(order, i => (size ? size[this.vars[i]] ** 2 : 1));
    this.A = new Float64Array(this.start[n]);
    this.L = new Float64Array(this.start[n]);
    this.g = new Float64Array(n);
    this.next = new Int32Array(n);
    this.work = new Float64Array(n);
    this.J = this.at.map(a => new Float64Array(a.length + 1));
  }

  /** The matrix JᵀW²J and the vector JᵀW²r at x. weights: instead of the ones of the rows. */
  assemble(rows, x, weights = null) {
    this.A.fill(0);
    this.g.fill(0);
    for (let r = 0; r < rows.length; r++) {
      const w = weights ? weights[r] : rows[r].w ?? 1, d = this.J[r];
      if (!w) continue;
      const w2 = w * w, residual = rows[r].f(x) * w2, at = this.at[r], pairs = this.pairs[r], m = at.length;
      gradient(rows[r], x, d);
      for (let j = 0; j < m; j++) {
        if (!d[j]) continue;
        this.g[this.place[at[j]]] += d[j] * residual;
        const dj = d[j] * w2;
        for (let i = 0; i < m; i++) { const p = pairs[j * m + i]; if (p >= 0) this.A[p] += dj * d[i]; }
      }
    }
  }

  /** Only the vector JᵀW²r with the new residuals, J as it was assembled: after a small move the matrix of the place before leads back onto the rows too. */
  slope(rows, x, weights = null) {
    this.g.fill(0);
    for (let r = 0; r < rows.length; r++) {
      const w = weights ? weights[r] : rows[r].w ?? 1;
      const residual = w && rows[r].f(x) * w * w;
      if (!residual) continue;
      const at = this.at[r], d = this.J[r];
      for (let j = 0; j < at.length; j++) this.g[this.place[at[j]]] += d[j] * residual;
    }
  }

  /** The Cholesky factor of the matrix with damp(a, size²) added to every entry a of its diagonal; false when that is not positive. */
  factor(damp) {
    const { n, start, row, A, L, next, work, cols } = this;
    for (let k = 0; k < n; k++) {
      const from = start[k], to = start[k + 1];
      for (let p = from; p < to; p++) work[row[p]] = A[p];
      work[k] += damp(A[from], this.weight[k]);
      for (const j of cols[k]) {
        const p0 = next[j]++, l = L[p0];
        if (l) for (let p = p0; p < start[j + 1]; p++) work[row[p]] -= L[p] * l;
      }
      const d = work[k];
      if (!(d > 0)) { for (let p = from; p < to; p++) work[row[p]] = 0; return false; }
      const s = Math.sqrt(d);
      L[from] = s;
      work[k] = 0;
      for (let p = from + 1; p < to; p++) { L[p] = work[row[p]] / s; work[row[p]] = 0; }
      next[k] = from + 1;
    }
    return true;
  }

  /** The step -(matrix)⁻¹ g, one number per unknown in the order of this.vars. */
  step() {
    const { n, start, row, L, place } = this, y = new Float64Array(n), out = new Float64Array(n);
    for (let k = 0; k < n; k++) y[k] = -this.g[k];
    for (let k = 0; k < n; k++) {
      const v = y[k] /= L[start[k]];
      if (v) for (let p = start[k] + 1; p < start[k + 1]; p++) y[row[p]] -= L[p] * v;
    }
    for (let k = n - 1; k >= 0; k--) {
      let v = y[k];
      for (let p = start[k] + 1; p < start[k + 1]; p++) v -= L[p] * y[row[p]];
      y[k] = v / L[start[k]];
    }
    for (let i = 0; i < n; i++) out[i] = y[place[i]];
    return out;
  }

  /** x moved by k steps. */
  move(x, step, k = 1) { for (let i = 0; i < this.n; i++) x[this.vars[i]] += step[i] * k; }

  read(x) { return Float64Array.from(this.vars, v => x[v]); }

  write(x, values) { this.vars.forEach((v, i) => { x[v] = values[i]; }); }
}

// ---- solving -------------------------------------------------------------------------------------------------------------------------

const costOf = (rows, x) => { let s = 0; for (const r of rows) { const v = r.f(x) * (r.w ?? 1); s += v * v; } return s; };

/**
 * Levenberg-Marquardt on weighted rows; changes x in place and returns { cost, iterations }. Rows that say the same twice do no harm. With contradicting rows it ends in
 * the best compromise, where only the rows that fight each other keep a residual.
 * size: what an unknown moves (see Structure). limit(x, vars, step) -> 0 … 1 (it may cut single numbers of the step too): how much of a step may be taken at once (angles turn a little at a time, a radius stays positive …).
 */
export function minimize(rows, x, { iterations = 80, limit = null, size = null, structure = new Structure(rows, size) } = {}) {
  let cost = costOf(rows, x), lambda = 1e-3, it = 0, flat = 0;
  if (!structure.n) return { cost, iterations: 0 };
  for (; it < iterations && cost > 1e-24; it++) {
    structure.assemble(rows, x);
    const old = structure.read(x);
    let better = false;
    for (let tries = 0; tries < 8 && !better; tries++) {
      if (!structure.factor((a, s) => lambda * (s + 1e-3 * a))) { lambda *= 10; continue; }
      const step = structure.step();
      structure.move(x, step, limit ? limit(x, structure.vars, step) : 1);
      const next = costOf(rows, x);
      if (next < cost) {
        better = true;
        flat = cost - next < 1e-7 * cost ? flat + 1 : 0;   // rows that cannot be met: the compromise does not get better
        cost = next;
        lambda = Math.max(1e-9, lambda / 3);
      } else { structure.write(x, old); lambda *= 4; }
    }
    if (!better || flat > 2) break;
  }
  return { cost, iterations: it };
}

/**
 * Dragging: x moves so that the pulls (rows too) come as near to 0 as the rows allow, while the rows hold all the time. Every step goes along the rows (their tangent)
 * as far as the pull wants, then comes back onto them; so a far pull is reached on the bent way too, where a compromise between rows and pulls gets stuck.
 * Returns how far the pulls are still away (the root of their squares).
 */
export function follow(rows, pulls, x, { limit = null, size = null, steps = 24, tolerance = 1e-9, structure = new Structure([...rows, ...pulls], size) } = {}) {
  const all = [...rows, ...pulls];
  if (!structure.n) return 0;
  const HOLD = 1e3, SOFT = 1e-4;
  const weights = Float64Array.from(all, (_, i) => (i < rows.length ? HOLD : 1)), held = Float64Array.from(all, (_, i) => (i < rows.length ? HOLD : 0));
  let far = Math.sqrt(costOf(pulls, x));
  // back onto the rows: the matrix of the place where the step began does for the first corrections, then it is made anew
  const settle = () => {
    let before = worst(rows, x);
    for (let i = 0; i < 8 && before > tolerance; i++) {
      if (i > 2) structure.assemble(all, x, held); else structure.slope(all, x, held);
      if (i > 2 && !structure.factor((a, s) => SOFT * (s + 1e-6 * a))) return false;
      const step = structure.step();
      structure.move(x, step, limit ? limit(x, structure.vars, step) : 1);
      const now = worst(rows, x);
      if (now > before * 4) return false;
      before = now;
    }
    return before <= Math.max(tolerance, 1e-7);
  };
  for (let n = 0; n < steps && far > tolerance; n++) {
    structure.assemble(all, x, weights);
    if (!structure.factor((a, s) => SOFT * (s + 1e-6 * a))) break;
    const step = structure.step(), old = structure.read(x), factor = structure.L.slice(), gradients = structure.J.map(g => g.slice());
    const most = 1.5 * (limit ? limit(x, structure.vars, step) : 1);
    let k = most / 1.5, now = far, place = old;
    // how fast the square of the distance falls at the start; with one place on the way that gives a parabola, and its lowest point is where to stop (the way is bent:
    // a pull from far outside of a circle would swing past it)
    let fall = 0;
    for (let i = 0; i < step.length; i++) fall -= 2 * structure.g[structure.place[i]] * step[i];
    for (let tries = 0; tries < 7; tries++) {
      structure.move(x, step, k);
      const there = settle() ? Math.sqrt(costOf(pulls, x)) : Infinity, better = there < now;
      if (better) { now = there; place = structure.read(x); }
      const bend = there * there - far * far + fall * k, best = there < Infinity && bend > 0 ? fall * k * k / (2 * bend) : there < Infinity ? k : k / 2;
      if (now < far && (!better || Math.abs(best - k) < 0.05 * k || tries > 2)) break;
      k = Math.max(0.05 * k, Math.min(best, now < far ? most : 0.5 * k));
      structure.write(x, old);
      structure.L.set(factor);
      gradients.forEach((g, i) => structure.J[i].set(g));
    }
    structure.write(x, place);
    if (place === old) break;
    const gain = far - now;
    far = now;
    if (gain < 1e-6 * far || gain < tolerance) break;
  }
  return far;
}

// ---- rank ------------------------------------------------------------------------------------------------------------------------------

/**
 * The space the gradients of equations span, kept as reduced rows: every independent row has a leading unknown that no other row contains. So an unknown is determined by
 * the equations exactly when it leads a row that has nothing else in it. size[v]: how many millimetres things move when unknown v changes by 1 (the radius for an angle).
 */
export class RowSpace {
  constructor(n, size = null) {
    this.n = n;
    this.size = size;
    this.lead = new Int32Array(n).fill(-1);          // unknown -> the row it leads
    this.rows = [];                                  // { lead, idx, val } without the leading 1
    this.uses = new Map();                           // unknown -> the rows that contain it (besides their leading one)
    this.work = new Float64Array(n);
    this.seen = new Uint8Array(n);
  }

  get rank() { return this.rows.length; }

  /** The rest of a gradient that the rows do not explain, in the work space: { idx, norm (of the gradient), rest (the largest left) }. */
  load(vars, g) {
    const { work, seen, size, lead, rows } = this, idx = [];
    const touch = v => { if (!seen[v]) { seen[v] = 1; idx.push(v); } };
    let norm = 0;
    for (let i = 0; i < vars.length; i++) { const v = vars[i], value = g[i] / (size ? size[v] : 1); if (!value) continue; norm += value * value; touch(v); work[v] += value; }
    norm = Math.sqrt(norm);
    for (let i = 0; i < vars.length; i++) {
      const v = vars[i], r = lead[v] >= 0 ? rows[lead[v]] : null, k = work[v];
      if (!r || !k) continue;
      work[v] = 0;
      for (let j = 0; j < r.idx.length; j++) { touch(r.idx[j]); work[r.idx[j]] -= k * r.val[j]; }
    }
    let rest = 0, best = -1;
    for (const v of idx) if (Math.abs(work[v]) > rest) { rest = Math.abs(work[v]); best = v; }
    return { idx, norm, rest, best };
  }

  clear(idx) { for (const v of idx) { this.work[v] = 0; this.seen[v] = 0; } }

  /** Does the space contain this gradient already? */
  contains(vars, g, tolerance = 1e-6) {
    const { idx, norm, rest } = this.load(vars, g);
    this.clear(idx);
    return rest <= tolerance * norm || norm < 1e-12;
  }

  /** Adds the gradient of a row; true when it says something new. */
  add(vars, g, tolerance = 1e-7) {
    const { work } = this, { idx, norm, rest, best } = this.load(vars, g);
    if (norm < 1e-12 || rest <= tolerance * norm) { this.clear(idx); return false; }
    const lead = work[best], row = { lead: best, idx: [], val: [] };
    for (const v of idx) if (v !== best && Math.abs(work[v]) > 1e-13 * norm) { row.idx.push(v); row.val.push(work[v] / lead); }
    this.clear(idx);
    const id = this.rows.length;
    // the new leading unknown goes out of the rows before
    for (const r of this.uses.get(best) || []) this.replace(r, row);
    this.uses.delete(best);
    this.rows.push(row);
    this.lead[best] = id;
    for (const v of row.idx) this.use(v, id);
    return true;
  }

  use(v, id) { let s = this.uses.get(v); if (!s) this.uses.set(v, s = new Set()); s.add(id); }

  replace(id, row) {
    const { work, seen } = this, r = this.rows[id], idx = [];
    let k = 0;
    for (let i = 0; i < r.idx.length; i++) { const v = r.idx[i]; if (v === row.lead) { k = r.val[i]; continue; } seen[v] = 1; idx.push(v); work[v] = r.val[i]; }
    for (let i = 0; i < row.idx.length; i++) { const v = row.idx[i]; if (!seen[v]) { seen[v] = 1; idx.push(v); this.use(v, id); } work[v] -= k * row.val[i]; }
    r.idx = []; r.val = [];
    for (const v of idx) { if (Math.abs(work[v]) > 1e-13) { r.idx.push(v); r.val.push(work[v]); } else this.uses.get(v)?.delete(id); }
    this.clear(idx);
  }

  /** Is this unknown determined (nothing free moves it)? */
  fixes(v, tolerance = 1e-6) {
    const r = this.lead[v] >= 0 ? this.rows[this.lead[v]] : null;
    return !!r && r.val.every(k => Math.abs(k) <= tolerance);
  }
}

/** The space of rows at x, added in their order; dependent[i] = row i says nothing that the rows before it do not say. */
export function spaceOf(rows, x, n, size = null) {
  const space = new RowSpace(n, size);
  let g = new Float64Array(16);
  const dependent = rows.map(r => {
    if (g.length <= r.vars.length) g = new Float64Array(r.vars.length + 16);
    return !space.add(r.vars, gradient(r, x, g));
  });
  return { space, dependent };
}
