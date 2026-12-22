/* MatShape – hollow bodies with details that are smaller than the wall: a round edge of 2 mm in a wall of 2 mm, a thin post, a small bevel, a rib. Inside the wall nothing of them is
   left, and the kernel gives up where a face shrinks to nothing. So they are taken away first, that plain body is made hollow, and its cavity is cut out of the real one.
   The tip of a cone is another thing it cannot move, and every drilled hole ends in one. */

import { v3 } from '../geom.js';
import { A, V } from './bodies.js';

/** Is nothing left of a face when all faces move by a distance (positive: out of the body)? */
function vanishes(B, body, i, distance) {
  const { k } = B, t = B.topo(body), face = t.faces[i];
  if (!B.bendsFor(face, distance)) return true;
  // where two faces meet, their edge moves along both of them: by this much into the face
  const rim = [], grown = [];
  t.edges.forEach((edge, e) => {
    if (!t.sides[e].includes(i) || t.sides[e].length < 2) return;
    const way = Math.abs(distance) * Math.tan(Math.min(B.angle(body, e), 3) / 2), d = B.edgeData(body, e);
    if (!(way > 1e-6)) return;
    if (B.concave(body, e) === distance > 0) rim.push(p => (d.kind === 'line' ? v3.len(v3.cross(v3.sub(p, d.p), v3.norm(v3.sub(d.q, d.p)))) : k.distanceBetween(k.makeVertex(...p), edge)) > way + 1e-6);
    else if (k.surfaceType(face) === 'plane') {
      // and here out of it: what is left can lie where the face was not before
      const p = B.middle(body, e), n = B.normal(body, i), m = B.normalAt(body, t.sides[e].find(f => f !== i), p), out = v3.norm(v3.sub(v3.scale(n, v3.dot(m, n)), m));
      grown.push({ p: v3.add(p, v3.scale(out, way * 0.95)) });
    }
  });
  return rim.length > 0 && ![...B.samples(face), ...grown].some(({ p }) => rim.every(stays => stays(p)));
}

/** The whole posts and ribs (outwards: the holes and slots) that faces belong to: { all: their faces up to the next inner (outer) corner, with its rounding; own: without it }. */
function wholes(B, body, faces, distance) {
  const t = B.topo(body), found = new Set(faces), own = [...faces], out = distance < 0;
  for (const i of own) t.sides.forEach((s, e) => {
    if (s.length < 2 || !s.includes(i)) return;
    const next = s.find(f => f !== i);
    if (next === undefined || found.has(next) || (B.angle(body, e) > 0.05 && B.concave(body, e) === out)) return;
    found.add(next);
    // a rounded corner ends it: no parallel face on the other side of its bend
    if (B.bendsFor(t.faces[next], -distance * 1e6)) own.push(next);
  });
  return { all: [...found], own };
}

/** The tips of cones (every drilled hole that does not go through ends in one): { i, at, way: from the tip into the cone, half: its angle, rim: its radius, hole: is there material around it? }. */
function tips(B, body) {
  const { k } = B;
  return B.topo(body).faces.flatMap((face, i) => {
    if (k.surfaceType(face) !== 'cone') return [];
    const s = k.surfaceData(face), { uMin, uMax, vMin, vMax } = k.uvBounds(face), v0 = -s.refRadius / Math.sin(s.semiAngle), end = [vMin, vMax].find(v => Math.abs(v - v0) < 1e-6);
    if (end === undefined || uMax - uMin < 2 * Math.PI - 1e-6) return [];
    const far = end === vMin ? vMax : vMin, on = v => A(k.pointOnSurface(face, uMin, v)), at = on(v0), a = on(far), b = A(k.pointOnSurface(face, uMin + Math.PI, far)), way = v3.norm(v3.sub(v3.scale(v3.add(a, b), 0.5), at));
    return [{ i, at, way, half: Math.abs(s.semiAngle), rim: v3.dist(a, b) / 2, hole: k.containsPoint(body.shape, V(v3.sub(at, v3.scale(way, 1e-3)))) }];
  });
}

/** A little cone that fills or takes off a tip up to a radius. */
function cone(B, at, way, half, r, side, disc) {
  const x = B.perpendicular(way), h = r / Math.tan(half), p = [[0, 0], [r, h], [0, h]], frame = { o: at, x, y: way, n: v3.cross(x, way) };
  return B.revolve(B.face({ outer: p.map((a, j) => ({ t: 'line', a, b: p[(j + 1) % 3], name: j })), holes: [] }, frame), at, way, 360, { side: j => [side, disc, disc][j], start: disc, end: disc, other: () => disc });
}

/** A shell of a body with tips. The kernel cannot move a tip, a small flat end it can: so they are blunt while the shell is made, and get their tips again afterwards, outside and inside. */
function sharpened(B, body, open, thickness, inner, other, depth) {
  const { k } = B, list = tips(B, body).filter(t => !open.includes(t.i)), changes = [];
  if (!list.length) return null;
  let blunt = body;
  for (const [n, t] of list.entries()) {
    // the flat end becomes larger or smaller with the wall, by this much
    const way = Math.abs(thickness) * Math.tan(Math.PI / 4 - t.half / 2), grows = t.hole === thickness > 0, r = grows ? t.rim / 4 : (way + t.rim) / 2, name = `tip${n}`;
    if (!grows && way > t.rim * 0.9) return null;
    const mine = cone(B, t.at, t.way, t.half, r, body.names[t.i], name), next = B.boolean(t.hole ? 0 : 1, [blunt], mine, other);
    if (next.length !== 1) return null;
    [blunt] = next;
    changes.push({ ...t, name, mine, flat: r, grows, r: grows ? r + way : r - way });
  }
  const at = open.map(i => { const p = B.pointOn(B.topo(body).faces[i]); return blunt.names.findIndex((n, j) => n.includes(body.names[i][0]) && B.distanceToFace(blunt, j, p) < 1e-6); });
  if (at.includes(-1)) return null;
  const sum = list => list.reduce((s, b) => s + B.properties(b).volume, 0);
  let out = hollow(B, blunt, at, thickness, inner, other, depth + 1), volume = sum(out), rounded = false;
  const put = (solid, tip) => { out = B.boolean(solid ? 0 : 1, out, tip, other); volume += (solid ? 1 : -1) * sum(tip); };
  for (const t of changes) {
    const ends = out.flatMap(b => b.names.flatMap((n, i) => (n.includes(inner(t.name)) ? [k.getSurfaceArea(B.topo(b).faces[i]) / Math.PI] : []))), is = r => Math.abs(ends[0] / r ** 2 - 1) < 1e-6;
    put(!t.hole, t.mine);
    if (!ends.length && t.hole) continue;                              // it ends inside another wall
    // the kernel may have rounded the rim of the flat end: the tip begins where the rounding does
    const round = t.grows && is(t.flat);
    if (ends.length !== 1 || !(round || is(t.r))) return null;
    rounded ||= round;
    put(t.hole, cone(B, v3.add(t.at, v3.scale(t.way, (t.grows ? -1 : 1) * Math.abs(thickness) / Math.sin(t.half))), t.way, t.half, round ? t.flat + Math.abs(thickness) * Math.cos(t.half) : t.r, body.names[t.i].map(inner), inner(t.name)));
  }
  const moved = new Map(changes.flatMap(t => body.names[t.i].map(n => [inner(n), [B.topo(body).faces[t.i]]])));
  return B.sound(out) && (rounded || Math.abs(sum(out) / volume - 1) < 1e-6) && B.farEnough(out, thickness, n => moved.get(n)) && !out.some(b => b.names.some(n => changes.some(t => n.includes(t.name) || n.includes(inner(t.name))))) ? out : null;
}

/** A body without an opening whose round corners do not come out: hollowed with an opening at one end (there the corners stay sharp), which gets a lid again. */
function closed(B, body, open, thickness, inner, other, depth) {
  if (open.length || thickness < 0) return null;
  const { k } = B, box = B.box(body), s = v3.dist(box.min, box.max), corners = [0, 1, 2, 3, 4, 5, 6, 7].map(c => [0, 1, 2].map(a => (c >> a & 1 ? box.max : box.min)[a]));
  // the end: a flat face with nothing of the body above it
  const end = B.topo(body).faces.findIndex((face, i) => {
    if (k.surfaceType(face) !== 'plane') return false;
    const n = B.normal(body, i), p = B.faceCentre(body, i);
    return corners.every(c => v3.dot(v3.sub(c, p), n) < 1e-5);
  });
  if (end < 0) return null;
  const n = B.normal(body, end), x = B.perpendicular(n), sq = [[-s, -s], [s, -s], [s, s], [-s, s]], lid = `${other}:lid`, name = body.names[end].map(inner);
  const slab = B.extrude(B.face({ outer: sq.map((a, j) => ({ t: 'line', a, b: sq[(j + 1) % 4], name: 'lid' })), holes: [] }, { o: v3.sub(B.faceCentre(body, end), v3.scale(n, thickness)), x, y: v3.cross(n, x), n }), v3.scale(n, 2 * thickness), { side: () => lid, start: lid, end: lid, other: () => lid });
  const out = B.boolean(0, hollow(B, body, [end], thickness, inner, other, depth + 1), B.boolean(2, [body], slab, other), other).map(b => B.body(b.shape, b.names.map(m => (m.includes(lid) ? name : m))));
  return B.sound(out) ? out : null;
}

/** Faces in groups that hang together over the edges that count: joins(edge). */
function clusters(t, faces, joins) {
  const left = new Set(faces), found = [], links = t.sides.filter((s, e) => s.length === 2 && joins(e));
  while (left.size) { const [first] = left, group = [first]; left.delete(first); for (const i of group) for (const s of links) if (s.includes(i)) for (const f of s) if (left.delete(f)) group.push(f); found.push(group); }
  return found;
}

/**
 * Is there wall where faces stay, and none far from them? Asked at places beside every face and inside every edge of the body
 * (the kernel leaves bars along edges between two open faces). An open face goes on in its plane, a wall that ends at
 * one in an inner corner ends there: beside such an edge no wall is asked for.
 */
function walled(B, body, open, thickness, bodies) {
  const { k } = B, t = B.topo(body), shut = i => !open.includes(i), compound = list => (list.length ? k.makeCompound(list) : null), kept = compound(t.faces.filter((_, i) => shut(i))), wall = Math.abs(thickness), few = t.faces.length > 60 ? 2 : 9;
  const corner = t.sides.map((s, e) => s.length === 2 && B.concave(body, e) === thickness > 0 && B.angle(body, e) > 0.05), rims = compound(t.edges.filter((_, e) => corner[e] && t.sides[e].some(shut) && !t.sides[e].every(shut))), turns = compound(t.edges.filter((_, e) => corner[e] && t.sides[e].every(shut)));
  const has = (list, q) => list.some(b => k.containsPoint(b.shape, V(q))), right = q => {
    const v = k.makeVertex(...q), d = k.distanceBetween(v, kept);
    // a sharp corner between two walls reaches farther than they are thick, but not very far
    if ((d > 0.98 * wall && (d < 1.02 * wall || (d < 1.75 * wall && turns && k.distanceBetween(v, turns) < 1.8 * wall))) || (d < wall && rims && k.distanceBetween(v, rims) < d + 1e-6) || has([body], q) !== thickness > 0) return true;
    return has(bodies, q) === d < wall;
  };
  const beside = t.faces.every((face, i) => {
    const all = B.samples(face), step = Math.max(1, Math.floor(all.length / few));
    return all.filter((_, n) => n % step === step >> 1 || all.length < 4).every(({ p }) => { const n = B.normalAt(body, i, p); return [0.5, 2.5].every(f => right(p.map((x, c) => x - n[c] * thickness * f))); });
  });
  return beside && t.sides.every((s, e) => {
    if (s.length !== 2 || !(B.angle(body, e) > 0.05)) return true;
    const { first, last } = k.curveParameters(t.edges[e]);
    return (few > 4 ? [0.2, 0.5, 0.8] : [0.5]).every(at => {
      const p = A(k.curvePointAtParam(t.edges[e], first + (last - first) * at)), [a, b] = s.map(i => B.normalAt(body, i, p)), turn = v3.dot(a, b);
      if (!right(p.map((x, c) => x - (a[c] + b[c]) * thickness * 0.5 / Math.max(0.3, 1 + turn)))) return false;
      if (corner[e] || shut(s[0]) === shut(s[1]) || Math.abs(turn) > 0.9) return true;
      // the wall goes up to the open face, also where that one leans: half a wall in, close under it
      const [n, m] = shut(s[0]) ? [a, b] : [b, a], up = (0.03 - 0.5 * turn) / (1 - turn * turn), side = 0.5 - up * turn;
      return right(p.map((x, c) => x - (n[c] * side + m[c] * up) * thickness));
    });
  });
}

/** The wall of faces that hang together, made as a sheet that gets thick, and only what of it is inside (outside) the body. */
function plated(B, body, group, thickness, inner, other) {
  const { k } = B, t = B.topo(body), shape = k.thicken(group.length > 1 ? k.sew(group.map(i => t.faces[i]), 1e-6) : t.faces[group[0]], -thickness, 1e-6), wall = Math.abs(thickness);
  const names = solid => k.getSubShapes(solid, 'face').map(f => {
    const v = k.makeVertex(...B.pointOn(f)), [d, i] = group.map(i => [k.distanceBetween(v, t.faces[i]), i]).reduce((a, b) => (b[0] < a[0] - 1e-7 ? b : a));
    return d < 1e-5 ? [...body.names[i]] : d > wall - 1e-5 ? body.names[i].map(inner) : [];
  });
  const plates = (k.isSolid(shape) ? [shape] : k.getSubShapes(shape, 'solid')).map(x => (k.getVolume(x) < 0 ? k.reverseShape(x) : x)).map(x => B.body(x, names(x)));
  if (!plates.length || !B.sound(plates)) throw new Error('plate');
  return B.boolean(thickness > 0 ? 2 : 1, plates, [body], other);
}

/**
 * Walls with nothing between them (a box open at all four sides), openings in an inner corner (the floor of a pocket whose walls stay), openings side by side and walls to the outside: of those the kernel makes
 * wrong bodies and says they are fine. So its body is looked at (grouped).
 */
function doubtful(B, body, open, thickness) {
  const t = B.topo(body), shut = t.faces.map((_, i) => i).filter(i => !open.includes(i)), bent = inwards(B, body, thickness);
  if (!shut.length) throw new Error('no wall is left');
  const apart = clusters(t, t.faces.keys(), () => true).some(shell => clusters(t, shell.filter(i => shut.includes(i)), () => true).length > 1);
  return apart || thickness < 0 || t.sides.some((s, e) => s.length === 2 && s.some(i => open.includes(i)) && B.angle(body, e) > 0.05 && (bent(e) || s.every(i => open.includes(i))));
}

/** Is an edge an inner corner of the wall, or smooth? */
const inwards = (B, body, thickness) => e => B.concave(body, e) === thickness > 0 || !(B.angle(body, e) > 0.05);

/**
 * The first body whose walls are right: the one of the kernel, or the walls made in groups, by the kernel or as thick sheets, and put together. Between groups there are outer corners
 * only, where walls overlap; that way walls may also be nearer to each other than they are thick. null: none is right.
 */
function grouped(B, body, open, thickness, inner, other, whole) {
  const t = B.topo(body), shut = t.faces.map((_, i) => i).filter(i => !open.includes(i)), bent = inwards(B, body, thickness);
  const hollowed = group => hollow(B, body, t.faces.map((_, i) => i).filter(i => !group.includes(i)), thickness, inner, other, 1), plate = group => plated(B, body, group, thickness, inner, other);
  for (const [made, joins] of [...(whole ? [[hollowed, null]] : []), [plate, () => true], [hollowed, () => true], [plate, bent], [hollowed, bent]]) {
    const groups = joins ? clusters(t, shut, joins) : [shut];
    if ((made === hollowed && joins && groups.length < 2) || groups.length > 40) continue;
    try {
      const [first, ...rest] = groups.map(made), next = rest.length ? B.boolean(0, first, rest.flat(), other) : first;
      if (B.sound(next) && walled(B, body, open, thickness, next)) return next;
    } catch { /* the next way */ }
  }
  return null;
}

/** Like Bodies.shell. */
export function hollow(B, body, open, thickness, inner, other, depth = 0) {
  if (!depth) {
    const doubt = open.length > 0 && doubtful(B, body, open, thickness);
    if (!doubt) { try { return hollow(B, body, open, thickness, inner, other, 1); } catch { /* the walls one by one */ } }
    const next = grouped(B, body, open, thickness, inner, other, doubt);
    if (!next) throw new Error('the walls are not right');
    return next;
  }
  try { return B.shell(body, open, thickness, inner, other); } catch (e) {
    for (const way of depth < 4 ? [sharpened, closed] : []) { try { const next = way(B, body, open, thickness, inner, other, depth); if (next) return next; } catch { /* the next way */ } }
    const { k } = B, t = B.topo(body), walls = t.faces.map((_, i) => i).filter(i => !open.includes(i)), small = walls.filter(i => vanishes(B, body, i, -thickness));
    if (depth > 3 || !small.length) throw e;
    const old = k.makeCompound(walls.map(i => t.faces[i])), least = Math.abs(thickness) * 0.999 - 1e-5, clear = p => k.distanceBetween(k.makeVertex(...p), old) >= least;
    const without = faces => {
      if (faces.length === walls.length || faces.some(i => open.includes(i))) return null;
      const plain = B.removeFaces(body, faces, other), [p] = plain;
      if (plain.length !== 1 || p.names.length >= body.names.length || !B.sound(plain)) return null;
      const lids = p.names.flatMap((n, i) => (open.some(o => n.includes(body.names[o][0]) && k.distanceBetween(k.makeVertex(...B.pointOn(t.faces[o])), B.topo(p).faces[i]) < 1e-6) ? [i] : []));
      if (open.length && !lids.length) return null;
      const shell = hollow(B, p, lids, thickness, inner, other, depth + 1);
      const next = thickness > 0 ? B.boolean(1, [body], B.boolean(1, plain, shell, other), other) : B.boolean(1, B.boolean(0, plain, shell, other), [body], other);
      // the wall has to be thick enough everywhere, also between a face and what was taken away
      const made = new Set(walls.flatMap(i => body.names[i].map(inner)));
      return B.sound(next) && next.every(b => B.topo(b).faces.every((f, i) => !b.names[i].some(n => made.has(n)) || B.samples(f).every(s => clear(s.p)))) ? next : null;
    };
    const attempt = faces => { try { return without(faces); } catch { return null; } };
    let next = attempt(small);
    if (!next) {
      // a post that has room for a cavity of its own does not go as a whole
      const { all, own } = wholes(B, body, small, -thickness), room = i => B.samples(t.faces[i]).some(({ p, u }) => u !== undefined && clear(p.map((x, c) => x - B.normalAt(body, i, p)[c] * thickness)));
      if (all.length > small.length && !own.some(room)) next = attempt(all);
    }
    if (!next) throw e;
    return next;
  }
}
