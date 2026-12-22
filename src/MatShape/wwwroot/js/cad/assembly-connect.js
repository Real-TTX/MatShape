/* MatShape – mate connectors: the places of a part a mate can take hold of, and how they are found again after the part was changed. Like in OnShape nobody has to make them: every
   flat face offers its middle, its corners, the middles of its straight edges and the centres of its round ones, a round face its axis and the centres at its ends.
   A connector: { inst, path?, ref, dir?, inv?, frame, spot, kind, r?, out? }
     ref    what gives the origin, by the names of the faces (kernel/refs.js): { part, face, at } | { part, faces: [a, b], at } | { part, vertex: true, faces, at }
     dir    the face that gives the direction, where the origin is a corner or an edge: { part, face, at }; without it ref gives the direction too
     inv    the axis is taken the other way round than the kernel gives it (the axis of a hole has no "out")
     frame  where that was the last time, in the coordinates of the part { o, x, y, n }: it stays in use when the reference is gone
     spot   what it is for the person: face | axis | edge | centre | corner;  kind, r, out: the surface (tangent mates)
   Connectors of older assemblies have only a frame. No DOM (tested in Node): works on the meshes the view shows; the exact place comes from the kernel (KernelClient.resolve). */

import { meshIndex } from './picking.js';
import { axisOfFace } from './solids.js';
import { add, cross, dot, frame, len, norm, scale, sub } from './assembly-math.js';

const round = (v, places = 6) => v.map(x => Number(x.toFixed(places)) + 0);
const roundFrame = f => ({ o: round(f.o), x: round(f.x, 9), y: round(f.y, 9), n: round(f.n, 9) });

/** The circle through the points of an edge (a whole one or a piece): { c, n, r } or null. */
function circleOf(points) {
  if (points.length < 3) return null;
  const a = points[0], far = p => points.reduce((best, q) => (len(sub(q, p)) > len(sub(best, p)) ? q : best), p), b = far(a), ab = norm(sub(b, a));
  const off = q => len(cross(sub(q, a), ab)), c = points.reduce((best, q) => (off(q) > off(best) ? q : best), a), size = len(sub(b, a));
  if (off(c) < 1e-3 * size) return null;
  const u = sub(b, a), v = sub(c, a), w = cross(u, v), l2 = dot(w, w);
  const o = add(a, scale(add(scale(cross(v, w), dot(u, u)), scale(cross(w, u), dot(v, v))), 1 / (2 * l2))), r = len(sub(a, o)), n = norm(w);
  const slack = 2e-4 * r + 1e-4;
  return points.every(p => Math.abs(len(sub(p, o)) - r) < slack && Math.abs(dot(sub(p, o), n)) < slack) ? { c: o, n, r } : null;
}

/** What an edge is: { type: 'line', p, q, mid } | { type: 'circle', c, n, r, point } | { type: 'free', point }. segments: positions in mesh.edges. */
function edgeShape(mesh, segments) {
  const { pos, verts } = mesh.edges, times = new Map(), points = [], ends = [];
  for (const s of segments) for (let k = 0; k < 2; k++) {
    const v = verts[s * 2 + k], i = s * 6 + k * 3, known = times.get(v);
    if (known) { known.n++; continue; }
    const p = [pos[i], pos[i + 1], pos[i + 2]];
    times.set(v, { n: 1, p });
    points.push(p);
  }
  for (const { n, p } of times.values()) if (n === 1) ends.push(p);
  if (ends.length === 2) {
    const [p, q] = ends, d = norm(sub(q, p)), slack = 1e-4 * len(sub(q, p)) + 1e-5;
    if (points.every(x => len(cross(sub(x, p), d)) < slack)) return { type: 'line', p, q, mid: scale(add(p, q), 0.5) };
  }
  const circle = circleOf(points);
  return circle ? { type: 'circle', ...circle, point: points[0] } : { type: 'free', point: points[0] };
}

/** The middle of a face by area. */
function middle(index, face) {
  let area = 0, o = [0, 0, 0];
  for (const t of index.faces.get(face)) {
    const [a, b, c] = index.triangle(t), s = len(cross(sub(b, a), sub(c, a))) / 2;
    area += s;
    o = add(o, scale(add(add(a, b), c), s / 3));
  }
  return area > 0 ? scale(o, 1 / area) : null;
}

/** The axis of a round face, from its round edges or (a piece without any) from its triangles: { o (the middle within the face), n, r (null: not a cylinder), out }. */
function axisOf(index, face, circles) {
  const { mesh } = index, points = [];
  for (const t of index.faces.get(face)) points.push(...index.triangle(t));
  let axis = null;
  for (const c of circles) if (points.length) {
    const reach = points.map(p => dot(sub(p, c.c), c.n)), off = p => { const d = sub(p, c.c); return len(sub(d, scale(c.n, dot(d, c.n)))); }, slack = 2e-3 * c.r + 1e-3;
    const cylinder = points.every(p => Math.abs(off(p) - c.r) < slack);
    if (!cylinder && circles.length > 1 && circles.some(k => len(cross(k.n, c.n)) > 1e-3)) continue;      // a torus: its edges have axes of their own
    axis = { c: c.c, n: c.n, lo: Math.min(...reach), hi: Math.max(...reach), r: cylinder ? c.r : null };
    if (cylinder) break;
  }
  if (!axis) {
    const list = index.faces.get(face), topo = { numTri: list.length, fid: new Uint32Array(list.length).fill(face), tv: Uint32Array.from({ length: list.length * 3 }, (_, i) => list[i / 3 | 0] * 3 + i % 3), P: i => { const p = mesh.positions; return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]; }, normal: t => index.normal(list[t]) };
    const a = axisOfFace(topo, face);
    if (!a || !(a.r < 1e6) || !points.every(p => { const d = sub(p, a.o); return Math.abs(len(sub(d, scale(a.a, dot(d, a.a)))) - a.r) < 2e-3 * a.r + 1e-3; })) return null;
    axis = { c: a.o, n: a.a, lo: a.z0, hi: a.z1, r: a.r };
  }
  // an axis has no "out": it looks to the positive side, whichever way round the points of its edge come
  const o = add(axis.c, scale(axis.n, (axis.lo + axis.hi) / 2)), n = scale(axis.n, axis.n[[0, 1, 2].reduce((a, b) => (Math.abs(axis.n[b]) > Math.abs(axis.n[a]) + 1e-6 ? b : a), 0)] < 0 ? -1 : 1), t = index.faces.get(face)[0], d = sub(index.triangle(t)[0], o);
  return { o, n, r: axis.r, out: dot(index.normal(t), sub(d, scale(axis.n, dot(d, axis.n)))) > 0 };
}

const made = new WeakMap();

/** The connectors a face offers: [{ spot, frame, ref, dir?, kind, r?, out?, edge? }] – the first one is the face itself (null when a round face has no axis: ask the kernel). */
export function connectorsOn(part, face, nameOf) {
  let known = made.get(part.mesh);
  if (!known) made.set(part.mesh, known = new Map());
  if (!known.has(face)) known.set(face, find(part.mesh, face));
  // the names and the id of the part are put in here: parts of different Part Studios never share a mesh, but the names of the numbers come with the result
  const ref = r => ({ part: part.id, ...(r.face !== undefined ? { face: nameOf(r.face) } : { faces: r.faces.map(nameOf).sort() }), ...(r.vertex ? { vertex: true } : {}), at: round(r.at, 4) });
  return known.get(face).map(c => (c ? { ...c, ref: ref(c.ref), ...(c.dir ? { dir: ref(c.dir) } : {}) } : null));
}

function find(mesh, face) {
  const index = meshIndex(mesh), list = [], flat = index.flat(face), e = mesh.edges, mid = middle(index, face), circles = [], lines = [];
  if (!mid) return [null];
  for (const [edge, segments] of index.edges.list) {
    const s = segments[0], a = e.faces[s * 2], b = e.faces[s * 2 + 1];
    if (a !== face && b !== face) continue;
    const shape = edgeShape(mesh, segments), it = { edge, shape, other: a === face ? b : a };
    if (shape.type === 'circle') circles.push(it); else if (shape.type === 'line') lines.push(it);
  }
  const onFace = { face, at: index.triangle(index.faces.get(face)[0]).reduce((s, p) => add(s, scale(p, 1 / 3)), [0, 0, 0]) };
  const straight = lines.map(l => sub(l.shape.q, l.shape.p)).sort((a, b) => len(b) - len(a))[0];
  if (flat) {
    const on = o => frame(o, flat, straight);
    list.push({ spot: 'face', kind: 'plane', frame: on(mid), ref: onFace });
    for (const c of circles) list.push({ spot: 'centre', kind: 'point', frame: on(c.shape.c), ref: { faces: [face, c.other], at: c.shape.point }, dir: onFace, edge: c.edge });
    for (const l of lines) list.push({ spot: 'edge', kind: 'point', frame: on(l.shape.mid), ref: { faces: [face, l.other], at: l.shape.mid }, dir: onFace, edge: l.edge });
    for (const c of index.corners.list) if (c.faces.includes(face) && c.faces.length > 2) list.push({ spot: 'corner', kind: 'point', frame: on(c.point), ref: { vertex: true, faces: c.faces, at: c.point }, dir: onFace });
    return list;
  }
  const axis = axisOf(index, face, circles.map(c => c.shape));
  if (!axis) list.push(null);
  else list.push({ spot: 'axis', kind: axis.r ? 'cylinder' : 'cone', frame: frame(axis.o, axis.n), ref: onFace, ...(axis.r ? { r: axis.r, out: axis.out } : {}) });
  for (const c of circles) {
    // the end of a bore or a shaft: the direction out of the flat face it ends in, else away from the middle of the round one
    const way = index.flat(c.other), away = axis && dot(sub(c.shape.c, axis.o), c.shape.n) < 0 ? scale(c.shape.n, -1) : c.shape.n;
    const ends = way && Math.abs(dot(way, c.shape.n)) > 0.999;
    list.push({ spot: 'centre', kind: 'point', frame: frame(c.shape.c, ends ? way : away), ref: { faces: [face, c.other], at: c.shape.point }, edge: c.edge, ...(ends ? { dir: { face: c.other, at: index.triangle(index.faces.get(c.other)[0])[0] } } : {}) });
  }
  return list;
}

/**
 * The connector the pointer means: on an edge its centre or middle (or the corner that is near), on a face the place nearest to the pointer, else the face itself.
 * hit: { edge (number or null) }, away(point) -> pixels between a point of the part and the pointer.
 */
export function meant(connectors, edge, away) {
  const [own, ...rest] = connectors, close = rest.filter(Boolean).map(c => ({ c, d: away(c.frame.o) }));
  const corner = close.filter(x => x.c.spot === 'corner' && x.d < 12).sort((a, b) => a.d - b.d)[0];
  if (corner) return corner.c;
  if (edge !== null && edge !== undefined) { const on = close.find(x => x.c.edge === edge); if (on) return on.c; }
  const best = close.filter(x => x.d < 16).sort((a, b) => a.d - b.d)[0];
  return best ? best.c : own;
}

/** The edge that carries one of the connectors and lies under the pointer (its number, null: none). at: the place on the part; away(point): pixels to it on the screen. */
export function edgeNear(mesh, connectors, at, away, reach = 8) {
  const { of } = meshIndex(mesh).edges, { pos, count } = mesh.edges, offered = new Set(connectors.map(c => c.edge).filter(e => e !== undefined));
  let best = null, least = reach;
  for (let i = 0; i < count; i++) {
    if (!offered.has(of[i])) continue;
    const a = [pos[i * 6], pos[i * 6 + 1], pos[i * 6 + 2]], d = sub([pos[i * 6 + 3], pos[i * 6 + 4], pos[i * 6 + 5]], a), l2 = dot(d, d), px = away(add(a, scale(d, l2 ? Math.min(1, Math.max(0, dot(sub(at, a), d) / l2)) : 0)));
    if (px < least) { least = px; best = of[i]; }
  }
  return best;
}

/** A connector with the exact places the kernel gave for its references. null: its reference is gone (or never was). */
export function placed(connector, place, dir) {
  if (!place || (connector.dir && !dir)) return null;
  const from = dir || place, n = connector.inv ? scale(from.n, -1) : from.n;
  // a corner and a straight edge are remembered where they are now: of several alike the next one is found from there
  const ref = connector.ref.vertex || place.kind === 'line' ? { ...connector.ref, at: round(place.o, 4) } : connector.ref;
  const surface = connector.dir || connector.ref.faces ? {} : { kind: place.kind, r: place.r, out: place.out };
  return { ...connector, ...surface, ref: place.part && place.part !== ref.part ? { ...ref, part: place.part } : ref, frame: roundFrame(frame(place.o, n, from.x)) };
}

/** Does a connector look the other way than the kernel's frame says? (Decided once, when it is picked: the direction the person saw stays.) */
export function facing(connector, place, dir) {
  const from = dir || place;
  return from && dot(from.n, connector.frame.n) < -0.5 ? { ...connector, inv: true } : connector;
}

/** An edge or a corner of a part that is only a mesh (the exact kernel does not know those): what kernel.resolve would answer. */
export function placeOnMesh(part, ref, nameOf) {
  const index = meshIndex(part.mesh), { mesh } = part, near = (list, of) => list.map(x => ({ x, d: ref.at ? len(sub(of(x), ref.at)) : 0 })).sort((a, b) => a.d - b.d)[0]?.x;
  if (ref.vertex) {
    const c = near(index.corners.list.filter(k => (ref.faces || []).every(n => k.faces.some(f => nameOf(f) === n))), k => k.point);
    return c ? { type: 'vertex', kind: 'point', part: part.id, o: c.point, n: [0, 0, 1], x: [1, 0, 0] } : null;
  }
  if (!ref.faces) return null;
  const pair = [...ref.faces].sort().join('\n'), e = mesh.edges;
  const list = [...index.edges.list.values()].filter(s => [nameOf(e.faces[s[0] * 2]), nameOf(e.faces[s[0] * 2 + 1])].sort().join('\n') === pair).map(s => edgeShape(mesh, s));
  const s = near(list, x => x.mid || x.point);
  if (!s) return null;
  if (s.type === 'line') { const n = norm(sub(s.q, s.p)); return { type: 'edge', kind: 'line', part: part.id, o: s.mid, n, x: frame(s.mid, n).x, p: s.p, q: s.q }; }
  return s.type === 'circle' ? { type: 'edge', kind: 'circle', part: part.id, o: s.c, n: s.n, x: frame(s.c, s.n).x, r: s.r } : null;
}

// ---- which part an instance means -----------------------------------------------------------------------------------------------------------------------

const named = new WeakMap();

/** The names of the faces of a part (kept with the mesh, which never changes). */
function namesOf(part, nameOf) {
  let names = named.get(part.mesh);
  if (!names) named.set(part.mesh, names = new Set([...new Set(part.mesh.faceIds)].map(nameOf)));
  return names;
}

/** What an instance remembers of its part: names of its faces, at most sixteen. The sides carry the names of the sketch lines they came from, so they tell one body of a feature from another. */
export const signatureOf = (part, nameOf) => [...namesOf(part, nameOf)].sort().slice(0, 16);

/**
 * The part an instance stands for: { part, moved (found under another id) } or null. The number of a body changes when its sketch gets another profile ("e" becomes "e.0" and
 * "e.1"), so the faces decide when another body has clearly more of them; without remembered faces the id, the bodies of the same feature, or the name.
 */
export function partOf(inst, parts, nameOf, displayName) {
  const same = parts.find(p => p.id === inst.part) || null, sig = inst.sig || [];
  if (sig.length) {
    const score = p => { const own = namesOf(p, nameOf); return sig.filter(n => own.has(n)).length / sig.length; };
    if (same && score(same) > 0.99) return { part: same, moved: false };
    const best = parts.map(p => ({ p, s: score(p) })).sort((a, b) => b.s - a.s)[0];
    if (best && best.s >= 0.3 && (!same || best.s > score(same) + 0.2)) return { part: best.p, moved: best.p !== same };
  }
  if (same) return { part: same, moved: false };
  const kin = parts.find(p => String(p.id).startsWith(inst.part + '.')) || parts.find(p => String(inst.part).startsWith(p.id + '.')) || parts.find(p => inst.of && displayName(p) === inst.of);
  return kin ? { part: kin, moved: true } : null;
}

/** The connector an older assembly remembers only as a frame: the face it was made on, when it still lies exactly there. */
export function adopted(connector, part, nameOf) {
  const { o, n } = connector.frame;
  for (const face of meshIndex(part.mesh).faces.keys()) {
    const own = connectorsOn(part, face, nameOf)[0];
    if (!own || len(sub(own.frame.o, o)) > 2e-3) continue;
    const c = dot(own.frame.n, n);
    if (own.spot === 'face' ? c < 0.99999 : Math.abs(c) < 0.99999) continue;
    const { edge, ...rest } = own;
    return { ...connector, ...rest, frame: connector.frame };
  }
  return null;
}
