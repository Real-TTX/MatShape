/* MatShape – the solver of assemblies, without DOM (tested in Node). Bodies are rigid; mates join a connector (a frame) of one body to a connector of another and say which of the six
   relative movements stay. Bodies that cannot move against each other (fastened mates, groups) become one before anything is computed. The rest is a least-squares problem with a small
   move and a small turn per rigid group, always starting from where the bodies are now: nothing jumps, closed loops work like open chains, and mates that say the same thing twice do
   no harm. A mate that cannot be met together with the ones made before it is named and left out.

   Where the connector of b sits, seen from the connector of a:  move (dx, dy, offset) · flip (faces against each other) · turn about the axis (angle).
   Lengths are millimetres, the angles of the values are degrees (the solver counts in radians). A turn is counted on: after 370° comes 371°. */

import { I4, across, add, apply, applyDir, applyDirInverse, clean, cross, dot, eliminationOrder, frame, freeMotions, invert, leastSquares, len, matrixOf, moved, mul, norm, rankOf, scale, sub, turn, turnBetween } from './assembly-math.js';

const DEG = Math.PI / 180;
/** What counts as met: 0.005 mm, and 0.003° (connectors of older models are rounded). */
const MET = 5e-3, MET_TURN = 5e-5;

/**
 * The kinds of mates. hold: the moves that are fixed (in the axes of connector a); turn: 'full' (nothing turns), 'axis' (the axes stay parallel) or null;
 * free: the values that may change (they are what a slider moves), set: the fixed values a person can give.
 */
export const MATES = {
  fastened: { hold: ['dx', 'dy', 'offset'], turn: 'full', free: [], set: ['offset', 'dx', 'dy', 'angle'] },
  revolute: { hold: ['dx', 'dy', 'offset'], turn: 'axis', free: ['angle'], set: ['offset'] },
  slider: { hold: ['dx', 'dy'], turn: 'full', free: ['offset'], set: ['angle'] },
  cylindrical: { hold: ['dx', 'dy'], turn: 'axis', free: ['offset', 'angle'], set: [] },
  planar: { hold: ['offset'], turn: 'axis', free: ['dx', 'dy', 'angle'], set: ['offset'] },
  ball: { hold: ['dx', 'dy', 'offset'], turn: null, free: [], set: [] },
  pinslot: { hold: ['dy', 'offset'], turn: 'axis', free: ['dx', 'angle'], set: ['offset'] },
  parallel: { hold: [], turn: 'axis', free: ['offset', 'dx', 'dy', 'angle'], set: [] },
  tangent: { hold: [], turn: null, free: [], set: [] },
};

/** Relations tie the free value of one mate to that of another: value of b = ratio · value of a + phase. */
export const RELATIONS = {
  gear: { a: 'angle', b: 'angle' },
  rack: { a: 'angle', b: 'offset' },
  screw: { a: 'angle', b: 'offset', one: true },
  linear: { a: 'offset', b: 'offset' },
};

const AXIS = { dx: 0, dy: 1, offset: 2 };
const FLIP = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
export const VALUES = ['dx', 'dy', 'offset', 'angle'];

/** Where the connector of b sits in the coordinates of the connector of a. */
export function mateMatrix({ flip, dx = 0, dy = 0, offset = 0, angle = 0 }) {
  const m = mul(flip === false ? I4() : FLIP, turn([0, 0, 1], angle * DEG));
  m[12] = dx; m[13] = dy; m[14] = offset;
  return m;
}

/** Can two connectors be tangent? A flat face with a rod or a ball, or two of these. */
export function canTouch(a, b) {
  const round = c => c?.kind === 'cylinder' || c?.kind === 'sphere';
  return (round(a) && (round(b) || b?.kind === 'plane')) || (round(b) && a?.kind === 'plane');
}

export class AsmSystem {
  /**
   * bodies: [{ id, matrix, fixed, centre (own coordinates) }]; a fixed body never moves (without one the first body stays);
   * mates: [{ id, type, a: { body, frame, kind, r, out }, b, flip, dx, dy, offset, angle (the values now, degrees), limits: { angle: [min, max], offset: … } }];
   * relations: [{ id, type, a: mate id, b: mate id, ratio (deg per deg, mm per deg, mm per mm), phase }]; groups: [[body id, …]] (rigid as they stand);
   * copies: [{ id, of: body id, about: body id or null (the world), motion: matrix in the coordinates of about }]: bodies that always follow others (patterns).
   */
  constructor({ bodies, mates = [], relations = [], groups = [], copies = [] }) {
    this.bodies = bodies.map(b => ({ id: b.id, matrix: clean(b.matrix || I4()), fixed: !!b.fixed, centre: b.centre || [0, 0, 0] }));
    if (this.bodies.length && !this.bodies.some(b => b.fixed)) this.bodies[0].fixed = true;
    this.index = new Map(this.bodies.map((b, i) => [b.id, i]));
    for (const c of copies) {
      const of = this.index.get(c.of), about = c.about === null || c.about === undefined ? null : this.index.get(c.about);
      if (of === undefined || about === undefined) continue;
      this.index.set(c.id, this.bodies.length);
      this.bodies.push({ id: c.id, centre: this.bodies[of].centre, copy: { of, about, motion: clean(c.motion) } });
    }
    this.mates = mates.filter(m => MATES[m.type] && this.index.has(m.a?.body) && this.index.has(m.b?.body)).map(m => ({
      ...m, flip: m.flip !== false, kind: MATES[m.type], A: this.index.get(m.a.body), B: this.index.get(m.b.body),
      fa: frame(m.a.frame.o, m.a.frame.n, m.a.frame.x), fb: frame(m.b.frame.o, m.b.frame.n, m.b.frame.x),
      values: Object.fromEntries(VALUES.map(k => [k, m[k] || 0])), turned: (m.angle || 0) * DEG, touch: m.type !== 'tangent' || canTouch(m.a, m.b),
    }));
    this.byId = new Map(this.mates.map(m => [m.id, m]));
    this.relations = relations.filter(r => RELATIONS[r.type] && this.byId.has(r.a) && this.byId.has(RELATIONS[r.type].one ? r.a : r.b))
      .map(r => ({ ...r, ma: this.byId.get(r.a), mb: this.byId.get(RELATIONS[r.type].one ? r.a : r.b), ka: RELATIONS[r.type].a, kb: RELATIONS[r.type].b, ratio: r.ratio ?? 1, phase: r.phase || 0 }));
    this.groups = groups.map(g => g.map(id => this.index.get(id)).filter(i => i !== undefined));
    this.failed = new Map();        // id of a mate or a relation -> 'conflict'
    this.assemble();
  }

  // ---- rigid groups ------------------------------------------------------------------------------------------------------------------------

  /** Joins what cannot move against each other. Cluster 0 is the ground (its matrix is the world's); every body has a place in its cluster. */
  assemble(without = this.failed) {
    const { bodies } = this;
    this.clusters = [{ matrix: I4(), members: [], ground: true }];
    this.at = new Array(bodies.length).fill(null);       // body -> { cluster, local }
    bodies.forEach((b, i) => {
      if (b.copy) return;
      if (b.fixed) { this.at[i] = { c: 0, local: b.matrix }; this.clusters[0].members.push(i); return; }
      this.at[i] = { c: this.clusters.length, local: I4() };
      this.clusters.push({ matrix: b.matrix, members: [i], ground: false });
    });
    for (const g of this.groups) for (const i of g.slice(1)) if (this.at[g[0]] && this.at[i]) this.join(g[0], i, mul(invert(bodies[g[0]].matrix), bodies[i].matrix));
    const twice = new Set();                              // fastened mates between bodies that are one already: only checked
    const open = new Set(this.mates.filter(m => m.type === 'fastened' && !without.has(m.id)));
    for (let again = true; again;) {
      again = false;
      for (const m of open) {
        if (!this.at[m.A] || !this.at[m.B]) continue;
        const rel = mul(mul(matrixOf(m.fa), mateMatrix({ ...m.values, flip: m.flip })), invert(matrixOf(m.fb)));
        open.delete(m);
        if (!this.join(m.A, m.B, rel)) twice.add(m);
        again = true;
      }
      // a copy whose original and axis hang together is a rigid part of them
      bodies.forEach((b, i) => {
        if (!b.copy || this.at[i]) return;
        const s = this.at[b.copy.of], h = b.copy.about === null ? { c: 0, local: I4() } : this.at[b.copy.about];
        if (!s || !h || s.c !== h.c) return;
        this.at[i] = { c: s.c, local: mul(mul(mul(h.local, b.copy.motion), invert(h.local)), s.local) };
        this.clusters[s.c].members.push(i);
        again = true;
      });
    }
    // the unknowns: the clusters that move; the turns are counted about their middle, in millimetres at the arm `size`
    this.unknown = new Int32Array(this.clusters.length).fill(-1);
    this.n = 0;
    this.clusters.forEach((c, i) => {
      if (c.ground || !c.members.length) return;
      this.unknown[i] = this.n++;
      const sum = c.members.reduce((s, b) => add(s, apply(this.at[b].local, bodies[b].centre)), [0, 0, 0]);
      c.centre = scale(sum, 1 / c.members.length);
    });
    this.active = this.mates.filter(m => !without.has(m.id) && (m.type !== 'fastened' || open.has(m) || twice.has(m)) && m.touch);
    this.tied = this.relations.filter(r => !without.has(r.id) && !without.has(r.ma.id) && !without.has(r.mb.id));
    let size = 1;
    for (const m of this.active) for (const [b, f] of [[m.A, m.fa], [m.B, m.fb]]) { const w = this.at[b]; if (w && !this.clusters[w.c].ground) size = Math.max(size, len(sub(apply(w.local, f.o), this.clusters[w.c].centre))); }
    this.size = size;
    this.order = null;
  }

  /** Puts body b at rel of body a: their clusters become one (the one with the ground, else a's, stays where it is). False when they are one already. */
  join(a, b, rel) {
    const A = this.at[a], B = this.at[b];
    if (A.c === B.c) return false;
    let [stay, go] = [A, B], shift = mul(mul(A.local, rel), invert(B.local));       // place of B's cluster in A's
    if (this.clusters[B.c].ground) { [stay, go] = [B, A]; shift = invert(shift); }
    const from = this.clusters[go.c], to = stay.c;
    for (const i of from.members) { this.at[i] = { c: to, local: mul(shift, this.at[i].local) }; this.clusters[to].members.push(i); }
    from.members = [];
    return true;
  }

  // ---- where things are ----------------------------------------------------------------------------------------------------------------------

  /** The matrix of a body (by its number) for the matrices of the clusters. */
  place(i, T = this.now()) {
    const w = this.at[i];
    if (w) return mul(T[w.c], w.local);
    const { of, about, motion } = this.bodies[i].copy, S = this.place(of, T);
    if (about === null) return mul(motion, S);
    const H = this.place(about, T);
    return mul(mul(mul(H, motion), invert(H)), S);
  }

  now() { return this.clusters.map(c => c.matrix); }

  /** The matrix of a body or a copy by its id. */
  matrix(id) { return clean(this.place(this.index.get(id))); }

  /** What a mate measures now: { dx, dy, offset, angle (degrees, counted on) }. */
  measure(id) {
    const m = this.byId.get(id);
    return m ? this.valuesOf(m, this.now()) : null;
  }

  valuesOf(m, T) {
    const A = moved(this.place(m.A, T), m.fa), B = moved(this.place(m.B, T), m.fb), d = sub(B.o, A.o);
    return { dx: dot(d, A.x), dy: dot(d, A.y), offset: dot(d, A.n), angle: this.angleOf(m, A, B) / DEG };
  }

  /** The turn of b against a about the axis, counted on from the last one. */
  angleOf(m, A, B) {
    const raw = Math.atan2((m.flip ? -1 : 1) * dot(B.x, A.y), dot(B.x, A.x));
    return raw + Math.round((m.turned - raw) / (2 * Math.PI)) * 2 * Math.PI;
  }

  // ---- the equations ---------------------------------------------------------------------------------------------------------------------------

  /** Adds how a point of a body moves along a direction to a row (a copy moves with its original and its axis). */
  addMove(row, body, at, d, f, T) {
    const w = this.at[body];
    if (!w) return this.addCopy(row, body, d, f, T, (b, y, dir, g) => this.addMove(row, b, y, dir, g, T), at);
    const g = this.unknown[w.c];
    if (g < 0) return;
    const t = cross(sub(at, apply(T[w.c], this.clusters[w.c].centre)), d), k = f / this.size;
    this.addTo(row, g, f * d[0], f * d[1], f * d[2], k * t[0], k * t[1], k * t[2]);
  }

  /** … and how it turns about a direction (radians). */
  addTurn(row, body, d, f, T) {
    const w = this.at[body];
    if (!w) return this.addCopy(row, body, d, f, T, (b, _, dir, g) => this.addTurn(row, b, dir, g, T));
    const g = this.unknown[w.c], k = f / this.size;
    if (g >= 0) this.addTo(row, g, 0, 0, 0, k * d[0], k * d[1], k * d[2]);
  }

  addCopy(row, body, d, f, T, put, at = null) {
    const { of, about, motion } = this.bodies[body].copy;
    if (about === null) { put(of, at && apply(invert(motion), at), applyDirInverse(motion, d), f); return; }
    const H = this.place(about, T), Q = mul(mul(H, motion), invert(H)), y = at && apply(invert(Q), at), e = applyDirInverse(Q, d);
    put(about, at, d, f); put(about, y, e, -f); put(of, y, e, f);
  }

  addTo(row, g, ...c) {
    const i = row.g.indexOf(g);
    if (i < 0) { row.g.push(g); row.c.push(c); } else for (let k = 0; k < 6; k++) row.c[i][k] += c[k];
  }

  /** All equations at a state: rows { g, c, r (scaled), id, gap (mm or radians), turn }. */
  rows(T, withLimits = true) {
    const list = [], W = new Map(), at = i => { let m = W.get(i); if (!m) W.set(i, m = this.place(i, T)); return m; };
    const push = (id, gap, isTurn, fill) => { const row = { g: [], c: [], r: isTurn ? gap * this.size : gap, id, gap: Math.abs(gap), turn: isTurn }; fill(row); list.push(row); };
    const slide = (id, m, point, d, gap) => push(id, gap, false, row => { this.addMove(row, m.B, point, d, 1, T); this.addMove(row, m.A, point, d, -1, T); });
    const twist = (id, m, d, gap) => push(id, gap, true, row => { this.addTurn(row, m.B, d, this.size, T); this.addTurn(row, m.A, d, -this.size, T); });
    const frames = new Map(), framesOf = m => { let f = frames.get(m); if (!f) frames.set(m, f = [moved(at(m.A), m.fa), moved(at(m.B), m.fb)]); return f; };
    /** Two directions made parallel: only the two turns across them count. */
    const align = (id, m, A, from, to) => {
      const c = cross(from, to), s = len(c), angle = Math.atan2(s, dot(from, to)), v = s > 1e-9 ? scale(c, angle / s) : angle > 1 ? scale(A.x, Math.PI) : [0, 0, 0];
      twist(id, m, A.x, -dot(v, A.x)); twist(id, m, A.y, -dot(v, A.y));
    };
    for (const m of this.active) {
      const [A, B] = framesOf(m), d = sub(B.o, A.o), { kind } = m;
      if (m.type === 'tangent') { this.touching(m, A, B, d, slide, twist, align); continue; }
      const axes = [A.x, A.y, A.n];
      for (const key of kind.hold) slide(m.id, m, B.o, axes[AXIS[key]], dot(d, axes[AXIS[key]]) - m.values[key]);
      if (kind.turn === 'axis') align(m.id, m, A, m.flip ? scale(B.n, -1) : B.n, A.n);
      else if (kind.turn === 'full') {
        const v = turnBetween(matrixOf(B), mul(matrixOf({ ...A, o: [0, 0, 0] }), mateMatrix({ flip: m.flip, angle: m.values.angle })));
        for (const e of axes) twist(m.id, m, e, -dot(v, e));
      }
      // limits: only where one is passed
      for (const key of kind.free) {
        const limit = withLimits && m.limits?.[key];
        if (!limit) continue;
        const unit = key === 'angle' ? DEG : 1, value = key === 'angle' ? this.angleOf(m, A, B) : dot(d, axes[AXIS[key]]);
        const lo = Number.isFinite(limit[0]) ? limit[0] * unit : -Infinity, hi = Number.isFinite(limit[1]) ? limit[1] * unit : Infinity;
        const over = value > hi ? value - hi : value < lo ? value - lo : 0;
        if (over) push(m.id, over, key === 'angle', row => this.addValue(row, m, key, key === 'angle' ? unit * this.size : 1, framesOf, T));
      }
    }
    for (const r of this.tied) {
      const [A, B] = framesOf(r.ma), [C, D] = framesOf(r.mb), read = (m, key, P, Q) => (key === 'angle' ? this.angleOf(m, P, Q) / DEG : dot(sub(Q.o, P.o), [P.x, P.y, P.n][AXIS[key]]));
      const gap = read(r.mb, r.kb, C, D) - r.ratio * read(r.ma, r.ka, A, B) - r.phase, isTurn = r.kb === 'angle', unit = isTurn ? DEG : 1;
      push(r.id, gap * unit, isTurn, row => { this.addValue(row, r.mb, r.kb, unit * (isTurn ? this.size : 1), framesOf, T); this.addValue(row, r.ma, r.ka, -r.ratio * unit * (isTurn ? this.size : 1), framesOf, T); });
    }
    return list;
  }

  /** Adds how a value of a mate changes (degrees or mm) to a row. */
  addValue(row, m, key, f, framesOf, T) {
    const [A, B] = framesOf(m);
    if (key === 'angle') { this.addTurn(row, m.B, B.n, f / DEG, T); this.addTurn(row, m.A, B.n, -f / DEG, T); return; }
    const d = [A.x, A.y, A.n][AXIS[key]];
    this.addMove(row, m.B, B.o, d, f, T); this.addMove(row, m.A, B.o, d, -f, T);
  }

  /** Two faces that touch: the distance of a plane, an axis or a middle is given by the radii. */
  touching(m, A, B, d, slide, twist, align) {
    const outer = c => c.out !== false, flat = m.a.kind === 'plane' ? { p: A, c: m.b, o: B, sign: 1 } : m.b.kind === 'plane' ? { p: B, c: m.a, o: A, sign: -1 } : null;
    if (flat) {
      if (flat.c.kind === 'cylinder') twist(m.id, m, cross(flat.o.n, flat.p.n), flat.sign * dot(flat.o.n, flat.p.n));
      const n = scale(flat.p.n, flat.sign);
      slide(m.id, m, flat.o.o, n, dot(d, n) - (m.flip ? 1 : -1) * (flat.c.r || 0));
      return;
    }
    // side by side, or one in the other (a pin in a hole, or turned over)
    const reach = outer(m.a) !== outer(m.b) || !m.flip ? Math.abs(m.a.r - m.b.r) : m.a.r + m.b.r, first = m.a.kind === 'cylinder', second = m.b.kind === 'cylinder';
    if (first && second) align(m.id, m, A, dot(A.n, B.n) < 0 ? scale(B.n, -1) : B.n, A.n);
    const axis = first ? A.n : second ? B.n : null, apart = axis ? sub(d, scale(axis, dot(d, axis))) : d, l = len(apart);
    slide(m.id, m, first || !second ? B.o : A.o, l > 1e-9 ? scale(apart, 1 / l) : axis ? across(axis) : A.x, l - reach);
  }

  // ---- solving ---------------------------------------------------------------------------------------------------------------------------------

  /** One step of the unknowns applied to the clusters. */
  step(T, x) {
    return T.map((m, i) => {
      const g = this.unknown[i];
      if (g < 0) return m;
      const w = [x[g * 6 + 3], x[g * 6 + 4], x[g * 6 + 5]], a = len(w) / this.size, v = [x[g * 6], x[g * 6 + 1], x[g * 6 + 2]];
      const o = a > 1e-14 ? mul(turn(w, a, apply(m, this.clusters[i].centre)), m) : [...m];
      o[12] += v[0]; o[13] += v[1]; o[14] += v[2];
      return clean(o);
    });
  }

  /** The numbers of the unknowns a body depends on (a copy: those of its original and its axis). */
  unknownsOf(i) {
    const w = this.at[i];
    if (w) return this.unknown[w.c] < 0 ? [] : [this.unknown[w.c]];
    const { of, about } = this.bodies[i].copy;
    return [...this.unknownsOf(of), ...(about === null ? [] : this.unknownsOf(about))];
  }

  ensureOrder() {
    if (this.order) return;
    const meet = [...this.active.map(m => [m.A, m.B]), ...this.tied.map(r => [r.ma.A, r.ma.B, r.mb.A, r.mb.B])].map(list => [...new Set(list.flatMap(i => this.unknownsOf(i)))]);
    this.order = eliminationOrder(this.n, meet);
    this.joined = new Set(meet.flat());                   // the unknowns a mate or a relation concerns
  }

  /** Remembers the turns, so that a value goes on counting past half a turn. */
  count(T) { for (const m of this.mates) if (m.kind.free.includes('angle')) { const A = moved(this.place(m.A, T), m.fa), B = moved(this.place(m.B, T), m.fb); m.turned = this.angleOf(m, A, B); } }

  /**
   * Levenberg-Marquardt from where the clusters are. soft(T, frames) may add rows that pull (dragging, driving a value). hold: how firmly every body stays where it is
   * when the mates leave it free: [per mm, per turn].
   */
  minimise({ soft = null, rounds = 40, hold = [1e-5, 1e-5] } = {}) {
    this.ensureOrder();
    let T = this.now(), rows = this.rows(T);
    if (soft) rows.push(...soft(T));
    let cost = rows.reduce((s, r) => s + r.r * r.r, 0), firm = 1, last = 0;
    for (let k = 0; k < rounds; k++) {
      if (rows.every(r => Math.abs(r.r) < 1e-11)) break;
      const x = leastSquares(this.n, this.order, rows, [hold[0] * firm, hold[0] * firm, hold[0] * firm, hold[1] * firm, hold[1] * firm, hold[1] * firm]);
      // no body turns by more than half a radian at once: a longer way is gone in steps, so the solution next to the start is found
      let most = 0, far = 0;
      for (let g = 0; g < this.n; g++) { most = Math.max(most, Math.hypot(x[g * 6 + 3], x[g * 6 + 4], x[g * 6 + 5]) / this.size); far = Math.max(far, Math.hypot(x[g * 6], x[g * 6 + 1], x[g * 6 + 2])); }
      if (!Number.isFinite(most + far)) break;
      const f = most > 0.5 ? 0.5 / most : 1;
      if (f < 1) for (let i = 0; i < x.length; i++) x[i] *= f;
      const N = this.step(T, x), next = this.rows(N);
      if (soft) next.push(...soft(N));
      const now = next.reduce((s, r) => s + r.r * r.r, 0);
      if (now < cost || now < 1e-20) {
        const small = cost - now <= cost * 1e-9 && Math.max(most * this.size, far) < 1e-9 * this.size + 1e-10;
        T = N; rows = next; firm = Math.max(1, firm / 30);
        const slow = cost - now < cost * 1e-3;
        cost = now;
        this.count(T);
        // conflicting mates settle at a compromise: no use in polishing it
        last = slow ? last + 1 : 0;
        if (small || last > 5) break;
      } else {
        firm = firm === 1 ? 1e2 : firm * 30;
        if (firm > 1e7) break;
      }
    }
    this.clusters.forEach((c, i) => { c.matrix = T[i]; });
    this.count(T);
    return rows;
  }

  met(row) { return row.gap <= (row.turn ? MET_TURN : MET); }

  /** Places the bodies: all mates are met, or the ones that cannot be are named (this.failed) and left out. `known`: ids that failed before (a drag does not look again). */
  solve({ known = null, patience = 700 } = {}) {
    if (known?.size) { this.failed = new Map(known); this.assemble(); }
    let rows = this.minimise();
    if (!rows.every(r => this.met(r))) {
      this.explain(rows, patience);
      rows = this.minimise();
    }
    return !this.failed.size;
  }

  /** Finds the mates that cannot be met. Taken in the order they were made, the first one that spoils the assembly is the one that is wrong; without it the search goes on. */
  explain(rows, patience) {
    const until = performance.now() + patience, items = [...this.mates, ...this.relations].filter(x => !this.failed.has(x.id)), turned = this.mates.map(m => m.values.angle * DEG);
    /** Does the assembly work with the first n of them (without the ones known to be wrong)? */
    const works = n => {
      this.mates.forEach((m, i) => { m.turned = turned[i]; });
      this.assemble(new Map([...this.failed, ...items.slice(n).map(x => [x.id, 'later'])]));
      return this.minimise({ rounds: 30 }).every(r => this.met(r));
    };
    for (let lo = 0; !works(items.length);) {
      let hi = items.length;
      while (hi - lo > 1 && performance.now() < until) { const mid = (lo + hi) >> 1; if (works(mid)) lo = mid; else hi = mid; }
      if (hi - lo > 1) {
        // out of time: the ones that miss their place
        for (const r of rows) if (!this.met(r)) this.failed.set(r.id, 'conflict');
        break;
      }
      this.failed.set(items[hi - 1].id, 'conflict');
      lo = hi - 1;
    }
    this.mates.forEach((m, i) => { m.turned = turned[i]; });
    this.assemble();
  }

  /** The bodies take the places that were found (the next assemble starts from them). */
  settle() { const T = this.now(); this.bodies.forEach((b, i) => { if (!b.copy) b.matrix = clean(this.place(i, T)); }); }

  // ---- moving ------------------------------------------------------------------------------------------------------------------------------------

  /**
   * Pulls a point of a body (own coordinates) to a place in the world as far as the mates let it. sight: the direction of the look at it; then the point goes where the hand is on the
   * screen (a wheel seen at an angle would lag far behind its nearest place in space), and how deep it lies hardly counts.
   */
  pull(id, point, target, sight = null) {
    const body = this.index.get(id), w = this.at[body];
    if (body === undefined || this.held(id)) return false;
    this.ensureOrder();
    // a body nothing holds is only moved, never turned
    if (w && !this.joined.has(this.unknown[w.c])) {
      const d = sub(target, apply(this.place(body), point)), m = this.clusters[w.c].matrix;
      this.clusters[w.c].matrix = [...m.slice(0, 12), m[12] + d[0], m[13] + d[1], m[14] + d[2], 1];
      return true;
    }
    const z = sight && norm(sight), x = z && across(z), ways = z ? [[x, 0.1], [cross(z, x), 0.1], [z, 5e-3]] : [[[1, 0, 0], 0.1], [[0, 1, 0], 0.1], [[0, 0, 1], 0.1]];
    const soft = T => {
      const at = apply(this.place(body, T), point), d = sub(at, target);
      return ways.map(([way, f]) => { const row = { g: [], c: [], r: f * dot(way, d), id: null, gap: 0, turn: false }; this.addMove(row, body, at, way, f, T); return row; });
    };
    this.minimise({ soft, rounds: 14, hold: [1e-4, 3e-2] });
    this.minimise({ rounds: 12 });
    return true;
  }

  /**
   * Moves the assembly until a free value of a mate is reached (mm or degrees), in steps so that a mechanism runs through its way. What hangs on the mate goes along in one piece
   * (an arm turns at its shoulder, the elbow stays as it is). Returns the value it got to.
   */
  drive(id, key, value) {
    const m = this.byId.get(id), [lo, hi] = m?.limits?.[key] || [];
    if (!m || this.failed.has(id) || !m.kind.free.includes(key)) return null;
    const goal = Math.min(Number.isFinite(hi) ? hi : Infinity, Math.max(Number.isFinite(lo) ? lo : -Infinity, value)), isTurn = key === 'angle', unit = isTurn ? DEG * this.size : 1;
    const start = this.measure(id)[key], most = isTurn ? 12 : Math.max(this.size / 6, 1), steps = Math.min(400, Math.max(1, Math.ceil(Math.abs(goal - start) / most)));
    const branch = this.branch(m), others = this.active.flatMap(o => o.kind.free.filter(k => o !== m || k !== key).map(k => [o, k, this.valuesOf(o, this.now())[k]]));
    const spring = (o, k, to, weight, T) => {
      const f = weight * (k === 'angle' ? DEG * this.size : 1), row = { g: [], c: [], r: f * (this.valuesOf(o, T)[k] - to), id: null, gap: 0, turn: false }, frames = [moved(this.place(o.A, T), o.fa), moved(this.place(o.B, T), o.fb)];
      this.addValue(row, o, k, f, () => frames, T);
      return row;
    };
    for (let k = 1; k <= steps; k++) {
      const next = start + (goal - start) * k / steps, there = T => spring(m, key, next, 0.2, T);
      if (branch) this.carry(m, key, next - this.measure(id)[key], branch);
      this.minimise({ soft: T => [there(T), ...others.map(([o, q, v]) => spring(o, q, v, 1e-3, T))], rounds: 14 });
      this.minimise({ soft: T => [there(T)], rounds: 6 });
      this.minimise({ rounds: 12 });
      // the way ends before (another limit, a dead centre)
      if (Math.abs(this.measure(id)[key] - next) > Math.abs(goal - start) / steps / 2) break;
    }
    return this.measure(id)[key];
  }

  /** The clusters one side of a mate carries: { all, b: is it the side of its second connector }; null when the mate is part of a loop. */
  branch(m) {
    const a = this.at[m.A], b = this.at[m.B];
    if (!a || !b || a.c === b.c) return null;
    const gb = this.connected(b.c, m);
    if (!gb.all.has(a.c) && !gb.held) return { all: gb.all, b: true };
    const ga = this.connected(a.c, m);
    return ga.all.has(b.c) || ga.held ? null : { all: ga.all, b: false };
  }

  /** Changes a value of a mate by moving what hangs on it. */
  carry(m, key, by, { all, b }) {
    const A = moved(this.place(m.A), m.fa), B = moved(this.place(m.B), m.fb), way = b ? by : -by;
    const motion = key === 'angle' ? turn(B.n, way * DEG, B.o) : [...I4().slice(0, 12), ...scale([A.x, A.y, A.n][AXIS[key]], way), 1];
    for (const c of all) this.clusters[c].matrix = clean(mul(motion, this.clusters[c].matrix));
    this.count(this.now());
  }

  /** What hangs together with a cluster through mates (without one of them): { all: Set of clusters, held: is the ground among them }. */
  connected(c, without = null) {
    const all = new Set([c]), queue = [c], clusters = i => { const w = this.at[i]; return w ? [w.c] : [...clusters(this.bodies[i].copy.of), ...(this.bodies[i].copy.about === null ? [0] : clusters(this.bodies[i].copy.about))]; };
    let held = this.clusters[c].ground;
    const links = this.active.filter(m => m !== without).map(m => [...clusters(m.A), ...clusters(m.B)]);
    while (queue.length) {
      const now = queue.pop();
      for (const l of links) if (l.includes(now)) for (const o of l) { if (this.clusters[o].ground) held = true; else if (!all.has(o)) { all.add(o); queue.push(o); } }
    }
    return { all, held };
  }

  /**
   * Before a new mate (not one of this system yet) is solved: what hangs on its second connector – or on the first, when the second is held in place – is carried there in one
   * piece. Nothing to do when both are held or hang together already: then the solver closes the loop from where things are.
   */
  bring(mate) {
    const a = this.at[this.index.get(mate.a.body)], b = this.at[this.index.get(mate.b.body)], kind = MATES[mate.type];
    if (!a || !b || a.c === b.c || mate.type === 'tangent') return false;
    const ga = this.connected(a.c), gb = this.connected(b.c);
    if (ga.all.has(b.c) || (ga.held && gb.held)) return false;
    const A = matrixOf(moved(this.place(this.index.get(mate.a.body)), frame(mate.a.frame.o, mate.a.frame.n, mate.a.frame.x)));
    const B = matrixOf(moved(this.place(this.index.get(mate.b.body)), frame(mate.b.frame.o, mate.b.frame.n, mate.b.frame.x)));
    let shift;                                            // takes B to where it belongs at A
    if (kind.turn === null) shift = [...I4().slice(0, 12), A[12] - B[12], A[13] - B[13], A[14] - B[14], 1];
    else {
      const d = [B[12] - A[12], B[13] - A[13], B[14] - A[14]], want = { flip: mate.flip, angle: mate.angle || 0 };
      for (const key of ['dx', 'dy', 'offset']) want[key] = kind.hold.includes(key) ? mate[key] || 0 : dot(d, [A[AXIS[key] * 4], A[AXIS[key] * 4 + 1], A[AXIS[key] * 4 + 2]]);
      shift = mul(mul(A, mateMatrix(want)), invert(B));
    }
    const go = gb.held ? ga : gb;
    if (gb.held) shift = invert(shift);
    for (const c of go.all) this.clusters[c].matrix = clean(mul(shift, this.clusters[c].matrix));
    return true;
  }

  // ---- what can still move -------------------------------------------------------------------------------------------------------------------------

  /** Degrees of freedom: { total, of: Map(body id -> number) }. */
  freedom() {
    this.ensureOrder();
    // limits are not counted: a hinge at its stop is still a hinge
    const T = this.now(), { total, motions } = freeMotions(this.n, this.order, this.rows(T, false)), of = new Map();
    this.clusters.forEach((c, i) => {
      if (!c.members.length) return;
      const g = this.unknown[i], k = g < 0 ? 0 : rankOf(motions[g], 6, total);
      for (const b of c.members) of.set(this.bodies[b].id, k);
    });
    this.bodies.forEach((b, i) => {
      if (this.at[i]) return;
      // a copy that moves by itself: the motions of its middle
      const at = apply(this.place(i, T), b.centre), M = new Float64Array(6 * total);
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((e, r) => {
        for (const [k, fill] of [[r, row => this.addMove(row, i, at, e, 1, T)], [r + 3, row => this.addTurn(row, i, e, this.size, T)]]) {
          const row = { g: [], c: [] };
          fill(row);
          row.g.forEach((g, j) => { for (let q = 0; q < 6; q++) for (let d = 0; d < total; d++) M[k * total + d] += row.c[j][q] * motions[g][q * total + d]; });
        }
      });
      of.set(b.id, rankOf(M, 6, total));
    });
    return { total, of };
  }

  /** Is this body held in place for good (grounded or fastened to something grounded)? */
  held(id) { const w = this.at[this.index.get(id)]; return !!w && !!this.clusters[w.c].ground; }
}

// ---- a new mate: as little turning as possible ----------------------------------------------------------------------------------------------------

/**
 * How a new mate joins two connectors (world frames) without turning a part around: { flip, angle }. The faces are put against each other when they roughly look at each other
 * already, else the axes keep their direction; where the turn is fixed it becomes the quarter turn nearest to now.
 */
export function nearest(A, B, type) {
  const flip = dot(A.n, B.n) < 0.05, raw = Math.atan2((flip ? -1 : 1) * dot(B.x, A.y), dot(B.x, A.x)) / DEG;
  const quarter = Math.round(raw / 90) * 90, whole = q => (q <= -180 ? q + 360 : q);
  return { flip, angle: MATES[type].turn === 'full' ? whole(quarter) : raw };
}

/**
 * The start of assemblies that were made before the solver, whose instances do not know their places yet: a tree from the grounded instance on, each mate places the next
 * instance (what closes a loop is left to the solver). instances: [{ id, fixed, transform }], mates with today's values. Returns Map(id -> matrix).
 */
export function placeAsTree(instances, mates) {
  const T = new Map(), done = new Set(), known = new Set(instances.map(i => i.id)), grounded = instances.filter(i => i.fixed);
  const usable = mates.filter(m => known.has(m.a?.inst) && known.has(m.b?.inst) && m.a.frame && m.b.frame);
  for (const i of grounded.length ? grounded : instances.slice(0, 1)) T.set(i.id, i.transform || I4());
  for (let progress = true; progress;) {
    progress = false;
    for (const m of usable) {
      if (done.has(m) || T.has(m.a.inst) === T.has(m.b.inst)) continue;
      const Fa = matrixOf(m.a.frame), Fb = matrixOf(m.b.frame), M = mateMatrix(m);
      if (T.has(m.a.inst)) T.set(m.b.inst, mul(mul(mul(T.get(m.a.inst), Fa), M), invert(Fb)));
      else T.set(m.a.inst, mul(mul(mul(T.get(m.b.inst), Fb), invert(M)), invert(Fa)));
      done.add(m);
      progress = true;
    }
    if (progress) continue;
    // an instance no mate reaches keeps its own place and may bring others in
    const loose = instances.find(i => !T.has(i.id) && usable.some(m => !done.has(m) && (m.a.inst === i.id || m.b.inst === i.id)));
    if (loose) { T.set(loose.id, loose.transform || I4()); progress = true; }
  }
  for (const i of instances) if (!T.has(i.id)) T.set(i.id, i.transform || I4());
  return T;
}

/** The values of an old mate (moves after the turn, in the axes of b) in today's terms (in the axes of a). */
export function todaysValues(m) {
  const p = applyDir(mul(m.flip === false ? I4() : FLIP, turn([0, 0, 1], (m.angle || 0) * DEG)), [m.dx || 0, m.dy || 0, m.offset || 0]).map(v => Math.round(v * 1e9) / 1e9 + 0);
  return { dx: p[0], dy: p[1], offset: p[2], angle: m.angle || 0 };
}
