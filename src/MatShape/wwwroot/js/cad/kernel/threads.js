/* MatShape – modelled threads on exact bodies. Cutting a groove of twenty turns out of a solid takes the kernel seconds, although every face of the result is known beforehand. So where the
   round face is whole and nothing else is in the way, the new body is put together from its faces: the walls of the groove (threadGroove of the kernel), what is left of the round face
   between its turns (the cover of a second groove that fills the gaps), the flat faces without the ends of the groove. Only the last turns at a chamfer are cut, out of the body as it was.
   The numbers of the new body (volume, surface, centre) are known as well and need not be measured. */

import { v3 } from '../geom.js';
import { A, V } from './bodies.js';

const SLOPE = Math.tan(Math.PI / 6);

/**
 * Cuts 60° threads into round faces of a body. faces: positions; spec: { pitch, depth (null: the usual one), length (null: all of it), flip (from the other end), left, name,
 * over: it runs over the end of the face by a pitch even into the bottom of a hole or a shoulder (models of format 1) }.
 * Gives the new bodies; throws { key } when a face cannot carry the thread.
 */
export function cutThreads(B, body, faces, spec) {
  const jobs = faces.map(i => plan(B, body, i, spec)), quick = jobs.filter(j => j.quick), made = quick.length ? assemble(B, body, quick, spec) : null, rest = made ? jobs.filter(j => !j.quick) : jobs;
  if (!rest.length) return [made];
  const out = B.boolean(1, [made || body], rest.map(j => groove(B, j, spec, j.from, j.to)), () => spec.name);
  // slivers between the turns are no parts
  const most = Math.max(...out.map(b => B.properties(b).volume));
  return out.filter(b => B.properties(b).volume > most * 1e-3);
}

/** A thread that is only drawn, on a face: { o (where it starts, on the axis), a (its way), x, r (of the face), out, pitch, depth, length, left }; the crest or the root it does not show is r plus or minus depth. */
export function threadMark(B, body, face, spec) {
  const c = B.faceData(body, face), uv = B.k.uvBounds(B.topo(body).faces[face]), full = uv.vMax - uv.vMin, length = spec.length ? Math.min(spec.length, full) : full;
  const from = spec.flip ? uv.vMax : uv.vMin;
  return { o: up(c, from), a: v3.scale(c.a, spec.flip ? -1 : 1), x: c.x, r: c.r, out: c.out, pitch: spec.pitch, depth: spec.depth ?? (c.out ? 0.6134 : 0.5413) * spec.pitch, length, left: !!spec.left };
}

/**
 * Where the thread runs on a face: from … to along its axis (with a run-out of a pitch over an open end), the shape of its groove, and quick: the stretch that can be put together
 * A groove leaves an eighth of the pitch between two turns, like the standard; pointed (models of format 1): it runs to a point, so more is left.
 * { from, to, ends: what is at either end { kind: 'open' (a flat face the groove runs out of) | 'lid' (it stops there) | 'cut' (the turns beyond are cut), face } }, null: it has to be cut.
 */
function plan(B, body, face, spec) {
  const c = B.faceData(body, face), t = B.topo(body), uv = B.k.uvBounds(t.faces[face]), { pitch } = spec, depth = spec.depth ?? (c.out ? 0.6134 : 0.5413) * pitch;
  if (!(depth > 0) || (c.out && depth >= c.r)) throw { key: 'Feature.ThreadDepth' };
  const z = [uv.vMin, uv.vMax], full = z[1] - z[0], reach = spec.length ? Math.min(spec.length, full) : full, tip = pitch * (spec.pointed ? 0.005 : 0.03), half = spec.pointed ? depth * SLOPE + tip : 0.4375 * pitch;
  const from = spec.flip ? z[1] - reach : z[0] - pitch, to = spec.flip || reach > full - 1e-9 ? z[1] + pitch : z[0] + reach;
  const job = { c, face, depth, z, from, to, phase: from, half, root: Math.max(tip, half - depth * SLOPE), bottom: c.out ? c.r - depth : c.r + depth, quick: null };
  if (uv.uMax - uv.uMin < 2 * Math.PI - 1e-9) return job;
  // the round face has to be whole: a circle at either end and nothing else
  const rims = t.sides.map((f, e) => ({ f, e })).filter(x => x.f.includes(face) && x.f.length === 2 && x.f[0] !== x.f[1]);
  if (rims.length !== 2) return job;
  const ends = z.map(at => {
    const rim = rims.find(({ e }) => { const d = B.edgeData(body, e); return d.kind === 'circle' && Math.abs(d.r - c.r) < 1e-7 && Math.abs(height(c, d.c) - at) < 1e-7; });
    if (!rim) return null;
    const next = rim.f.find(i => i !== face), p = B.faceData(body, next), flat = p.kind === 'plane' && Math.abs(v3.dot(p.n, c.a)) > 1 - 1e-12;
    // the thread runs out of an open end (a flat end or a chamfer); a shoulder and the bottom of a hole stop it
    const open = flat ? (v3.dot(p.n, c.a) > 0) === (at === z[1]) : (off(c, B.pointOn(t.faces[next])) < c.r) === c.out;
    return { face: next, flat, open };
  });
  if (ends.includes(null)) return job;
  const runs = [from < z[0], to > z[1]], stopped = ends.map((e, i) => runs[i] && !e.open);
  if (stopped.includes(true) && spec.over) return job;
  if (stopped[0]) [job.from] = z;
  if (stopped[1]) [, job.to] = z;
  const kinds = ends.map((e, i) => ({ kind: !runs[i] || !e.open ? 'lid' : e.flat ? 'open' : 'cut', face: e.face }));
  const quick = { from: Math.max(from, z[0]) + (kinds[0].kind === 'cut' ? pitch : 0), to: Math.min(to, z[1]) - (kinds[1].kind === 'cut' ? pitch : 0), ends: kinds };
  if (quick.to - quick.from >= 2 * pitch) job.quick = quick;
  return job;
}

/** How far up the axis of a round face a point is, and how far from it. */
const height = (c, p) => v3.dot(v3.sub(p, c.o), c.a);
const off = (c, p) => { const d = v3.sub(p, c.o); return v3.len(v3.sub(d, v3.scale(c.a, v3.dot(d, c.a)))); };
const up = (c, z) => v3.add(c.o, v3.scale(c.a, z));

/** The solid of a groove from … to along the axis of a face; it reaches a little over the round face (flush: not at all), so that the cut finds its way. */
function groove(B, job, spec, from, to, flush = false) {
  const { c } = job, eps = flush ? 0 : job.depth * 0.03;
  const shape = turn(B, B.k.threadGroove(V(up(c, from)), V(c.a), { pitch: spec.pitch, length: to - from, coverRadius: c.out ? c.r + eps : c.r - eps, rootRadius: job.bottom, coverHalfWidth: Math.min(job.half + eps * SLOPE, spec.pitch * 0.49), rootHalfWidth: job.root, phase: phaseOf(job, spec, from) }), from, c, spec);
  return B.body(shape, Array.from({ length: B.k.subShapeCount(shape, 'face') }, () => [spec.name]));
}

/** Where a groove that starts at a height has its middle at angle 0: all pieces of one thread belong together. */
const phaseOf = (job, spec, from) => { const p = (job.phase - from) % spec.pitch; return p < 0 ? p + spec.pitch : p; };
const turn = (B, shape, z, c, spec) => (spec.left ? B.k.mirror(shape, V(up(c, z)), V(c.x)) : shape);

/** The body with its threads, put together from faces; null: it does not come out right, and the threads have to be cut. */
function assemble(B, whole, jobs, spec) {
  const { k } = B, faces = [], names = [], open = new Map();
  if (!room(B, whole, jobs)) return null;
  const put = (list, name) => list.forEach(f => { faces.push(f); names.push(name); });

  // the turns at a chamfer are cut out of the body as it is; every face keeps the number it had there (null: one of the groove)
  const tools = jobs.flatMap(j => [[j.from, j.quick.from], [j.quick.to, j.to]].filter((_, i) => j.quick.ends[i].kind === 'cut').map(([a, b]) => B.body(groove(B, j, spec, a, b, true).shape, null)));
  let body = whole, was = whole.names.map((_, i) => i);
  if (tools.length) {
    for (const x of tools) x.names = Array.from({ length: k.subShapeCount(x.shape, 'face') }, () => ['cut']);
    const cut = B.boolean(1, [B.body(whole.shape, was.map(i => [String(i)]))], tools, () => 'cut');
    if (cut.length !== 1) return null;
    [body] = cut;
    was = body.names.map(n => (n[0] === 'cut' ? null : Number(n[0])));
  }
  const t = B.topo(body), before = B.properties(body), sum = { volume: before.volume, area: before.area, moment: v3.scale(before.centre, before.volume) };

  const threads = jobs.map(job => {
    const { c, quick: q } = job, phase = phaseOf(job, spec, q.from), at = { pitch: spec.pitch, length: q.to - q.from, coverRadius: c.r }, gap = spec.pitch / 2 - job.half;
    const make = x => k.getSubShapes(turn(B, k.threadGroove(V(up(c, q.from)), V(c.a), { ...at, ...x }), q.from, c, spec), 'face');
    const walls = make({ rootRadius: job.bottom, coverHalfWidth: job.half, rootHalfWidth: job.root, phase }), land = make({ rootRadius: c.out ? c.r - gap : c.r + gap, coverHalfWidth: gap, rootHalfWidth: gap / 2, phase: (phase + spec.pitch / 2) % spec.pitch });
    // the faces of a groove: its cover, one flank, its bottom, the other flank (as many of each as it has turns), its two ends
    const tips = walls.splice(-2);
    q.ends.forEach((e, i) => { if (e.kind === 'open') open.set(e.face, [...(open.get(e.face) || []), tips[i]]); });
    count(sum, job, spec);
    return { job, land: land.slice(0, (land.length - 2) / 4), walls: walls.slice(walls.length / 4), lids: tips.filter((_, i) => q.ends[i].kind === 'lid') };
  });

  // where the turns that were cut go on, the flat ends of their grooves are gone
  const joints = jobs.flatMap(({ c, quick: q }) => [q.from, q.to].filter((_, i) => q.ends[i].kind === 'cut').map(z => ({ c, z })));
  const joint = i => { const d = B.faceData(body, i); return d.kind === 'plane' && joints.some(({ c, z }) => Math.abs(v3.dot(d.n, c.a)) > 1 - 1e-9 && Math.abs(height(c, d.o) - z) < 1e-6 && off(c, B.pointOn(t.faces[i])) < c.r * 2); };
  for (const [i, f] of t.faces.entries()) {
    if (was[i] === null) { if (!joint(i)) put([f], [spec.name]); continue; }
    if (jobs.some(j => j.face === was[i])) continue;
    if (!open.has(was[i])) { put([f], whole.names[was[i]]); continue; }
    const cap = k.getSubShapes(k.booleanOp(1, [f], open.get(was[i])).result, 'face');
    if (cap.length !== 1) return null;
    put(cap, whole.names[was[i]]);
  }
  for (const { job, land, walls, lids } of threads) {
    const { c, z, quick: q } = job, name = whole.names[job.face];
    // the round face beyond the ends of the stretch: whole, or with the turns that were cut
    [[z[0], q.from, -1], [q.to, z[1], 1]].forEach(([a, b, side], i) => {
      if (b - a < 1e-9) return;
      if (q.ends[i].kind !== 'cut') { put([ring(k, c, a, b)], name); return; }
      const there = side > 0 ? tube(k, c, c.r / 2, c.r * 2, a, b + 1) : tube(k, c, c.r / 2, c.r * 2, a - 1, b);
      put(k.getSubShapes(k.booleanOp(2, t.faces.filter((_, n) => was[n] === job.face), [there]).result, 'face'), name);
    });
    put(land, name);
    put([...walls, ...lids], [spec.name]);
  }

  let shape;
  try { shape = k.sewAndSolidify(faces, 1e-5); } catch { return null; }
  if (!k.isSolid(shape) || k.subShapeCount(shape, 'face') !== faces.length || !k.isValid(shape)) return null;
  const order = sameFaces(k, faces, k.getSubShapes(shape, 'face'));
  if (!order) return null;
  const out = B.body(shape, order.map(j => [...names[j]]));
  out.known = { volume: sum.volume, area: sum.area, centre: v3.scale(sum.moment, 1 / sum.volume) };
  return out;
}

/** A sewn body has the faces it was sewn of, most of them in their order: which is which, by the middle and the size of their part of the surface. null: they are not the same. */
export function sameFaces(k, before, after) {
  const about = f => { const b = k.uvBounds(f), u = b.uMax - b.uMin, v = b.vMax - b.vMin; return { kind: k.surfaceType(f), u, v, m: A(k.pointOnSurface(f, b.uMin + u / 2, b.vMin + v / 2)) }; };
  const was = before.map(about), left = new Set(before.keys()), order = [], centre = f => A(k.getSurfaceCenterOfMass(f));
  for (const [i, f] of after.entries()) {
    const is = about(f), alike = [...left].filter(j => was[j].kind === is.kind && Math.abs(was[j].u - is.u) + Math.abs(was[j].v - is.v) < 1e-3 && v3.dist(was[j].m, is.m) < 1e-3);
    if (!alike.length) return null;
    if (alike.length > 1) { const m = centre(f), far = new Map(alike.map(j => [j, v3.dist(centre(before[j]), m)])); alike.sort((a, b) => far.get(a) - far.get(b) || Math.abs(a - i) - Math.abs(b - i)); }
    left.delete(alike[0]);
    order.push(alike[0]);
  }
  return order;
}

/** The round face of a cylinder between two heights. */
function ring(k, c, a, b) {
  const p = v3.add(up(c, a), v3.scale(c.x, c.r)), line = k.makeLineEdge(V(p), V(v3.add(p, v3.scale(c.a, b - a))));
  return k.getSubShapes(k.revolve(line, { point: V(up(c, a)), direction: V(c.a) }, 2 * Math.PI), 'face')[0];
}

/** The solid between two radii and two heights about the axis of a round face. */
function tube(k, c, r0, r1, a, b) {
  const at = (r, z) => V(v3.add(up(c, z), v3.scale(c.x, r))), pts = [at(r0, a), at(r1, a), at(r1, b), at(r0, b)], face = k.makeFace(k.makeWire(pts.map((p, i) => k.makeLineEdge(p, pts[(i + 1) % 4]))));
  return k.revolve(face, { point: V(c.o), direction: V(c.a) }, 2 * Math.PI);
}

/** Is there material everywhere the grooves go (no other hole, no wall that is too thin)? */
function room(B, body, jobs) {
  const { k } = B, rings = jobs.map(({ c, bottom, quick: q }) => tube(k, c, Math.min(c.r, bottom), Math.max(c.r, bottom), q.from, q.to));
  const all = jobs.reduce((v, { c, bottom, quick: q }) => v + Math.PI * Math.abs(c.r ** 2 - bottom ** 2) * (q.to - q.from), 0);
  return Math.abs(k.getVolume(k.booleanOp(1, rings, [body.shape]).result)) < 1e-7 * all;
}

/** Takes a groove off the numbers of a body: its volume, its centre and the surface it changes, by formula. */
function count(sum, job, spec) {
  const { c, quick: q, half, root, bottom } = job, L = q.to - q.from, lead = spec.pitch / (2 * Math.PI), way = L / lead, depth = Math.abs(bottom - c.r), lean = (half - root) / depth, n = 64;
  let flat = 0, lever = 0, flank = 0;
  for (let i = 0; i <= n; i++) {
    const x = c.r + (bottom - c.r) * i / n, f = (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * depth / n / 3, a = (half + (root - half) * i / n) / lead;
    flat += f * 2 * a * x;                                   // the end of the groove: arcs
    lever += f * 2 * x * x * Math.sin(a);                    // times how far they are off the axis
    flank += f * Math.sqrt(lead * lead + (1 + lean * lean) * x * x);
  }
  const lids = q.ends.reduce((s, e) => s + (e.kind === 'open' ? -1 : 1) - (e.kind === 'cut' ? 2 : 0), 0);
  sum.volume -= flat * L;
  sum.area += 2 * flank * way + 2 * root * bottom * way - 2 * half * c.r * way + flat * lids;
  // the end of the groove turns with the height, from the direction on that the kernel measures angles from (gp_Ax2 with a direction only)
  const [x0, y0, z0] = c.a, [ax, ay, az] = c.a.map(Math.abs);
  const u = v3.norm(ay <= ax && ay <= az ? (ax > az ? [-z0, 0, x0] : [z0, 0, -x0]) : ax <= ay && ax <= az ? (ay > az ? [0, -z0, y0] : [0, z0, -y0]) : (ax > ay ? [-y0, x0, 0] : [y0, -x0, 0]));
  const flip = d => (spec.left ? v3.sub(d, v3.scale(c.x, 2 * v3.dot(d, c.x))) : d), x = flip(u), y = flip(v3.cross(c.a, u)), a0 = -phaseOf(job, spec, q.from) / lead;
  const cos = lead * (Math.sin(a0 + way) - Math.sin(a0)), sin = -lead * (Math.cos(a0 + way) - Math.cos(a0));
  sum.moment = v3.sub(sum.moment, v3.add(v3.scale(up(c, (q.from + q.to) / 2), flat * L), v3.add(v3.scale(x, lever * cos), v3.scale(y, lever * sin))));
}
