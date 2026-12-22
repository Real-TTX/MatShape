/* MatShape – references: how a feature, a mate or a dimension names a place of a part, and how that place is found again after the part was made anew.
     { part, face, at }            a face by its name (at: the point where it was picked, for faces of one name and for faces whose name is gone)
     { part, faces: [a, b], at }   an edge by the names of the two faces that meet there
     { part, vertex: true, at }    a corner (the one nearest to the point)
     { part }                      the whole part
   The part may have been united or split since: the names are looked for in the other parts too. */

import { v3 } from '../geom.js';

/** Edges flatter than this (radians) run on smoothly: nothing to round there. */
export const SMOOTH = 0.05;

/** parts(): the parts to look in; format: of the content (from 2 on a face's own name wins over names it took over). */
export function references(B, { parts, format }) {
  const k = B.k;

  /** The faces a reference means: [{ part, body, face }]. */
  const facesOf = ref => {
    const inPart = p => first((p?.bodies || []).flatMap(body => body.names.map((n, face) => ({ part: p, body, face, n })).filter(x => x.n.includes(ref.face))), x => x.n[0] === ref.face);
    const all = parts(), own = all.find(p => p.id === ref.part);
    let hits = inPart(own);
    if (!hits.length) for (const p of all) { hits = inPart(p); if (hits.length) break; }
    if (hits.length || !ref.at) return hits;
    for (const p of own ? [own, ...all.filter(x => x !== own)] : all) {
      for (const body of p.bodies || []) {
        const face = body.names.findIndex((_, i) => B.distanceToFace(body, i, ref.at) < 1e-3);
        if (face >= 0) return [{ part: p, body, face, near: true }];
      }
    }
    return [];
  };

  /** A face has a first name and names it took over from others. Where a face has the wanted name as its first one, only those count (models of format 1 meant all of them). */
  const first = (list, own) => { const best = format >= 2 ? list.filter(own) : []; return best.length ? best : list; };

  /** Of several faces of one name the one at the place it was picked. */
  const faceOf = ref => {
    const hits = facesOf(ref);
    if (hits.length < 2 || !ref.at) return hits[0] || null;
    return hits.map(x => ({ x, d: B.distanceToFace(x.body, x.face, ref.at) })).sort((a, b) => a.d - b.d)[0].x;
  };

  /** The edges of a body a reference means: { faces: [name, name], at }, { face } (all around it) or { } (all); smooth: also edges nothing can be rounded at. */
  const edgesIn = (body, ref, smooth = false) => {
    const t = B.topo(body), all = t.edges.map((_, i) => i), sharp = i => t.sides[i].length === 2 && (smooth || B.angle(body, i) > SMOOTH);
    if (Array.isArray(ref.faces)) {
      const [a, b] = ref.faces, between = has => all.filter(i => { const [f, g] = t.sides[i]; return g !== undefined && ((has(f, a) && has(g, b)) || (has(f, b) && has(g, a))) && sharp(i); });
      const own = between((f, n) => body.names[f][0] === n);
      return group(body, own.length ? own : between((f, n) => body.names[f].includes(n)), ref.at);
    }
    if (typeof ref.face === 'string') return all.filter(i => t.sides[i].some(f => body.names[f].includes(ref.face)) && sharp(i));
    return all.filter(sharp);
  };

  /** Of edges that lie apart (two faces that meet twice, copies) the ones that hang together at the place that was picked. */
  const group = (body, edges, at) => {
    if (edges.length < 2 || !at) return edges;
    const t = B.topo(body);
    let best = null, dist = Infinity;
    for (const e of edges) { const d = B.distanceToEdge(body, e, at); if (d < dist) { dist = d; best = e; } }
    const ends = e => { const c = t.edges[e], p = k.curveParameters(c); return [k.curvePointAtParam(c, p.first), k.curvePointAtParam(c, p.last)]; };
    const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-5;
    const found = new Set([best]), queue = [best];
    while (queue.length) {
      const e = ends(queue.pop());
      for (const o of edges) if (!found.has(o) && ends(o).some(p => e.some(q => same(p, q)))) { found.add(o); queue.push(o); }
    }
    return [...found];
  };

  const nearestEdge = (body, at, smooth = false) => {
    const box = B.box(body), tol = Math.max(0.5, 0.02 * v3.dist(box.min, box.max)), t = B.topo(body);
    let best = -1, dist = tol;
    t.edges.forEach((_, i) => { if (t.sides[i].length < 2) return; const d = B.distanceToEdge(body, i, at); if (d < dist && (smooth || B.angle(body, i) > SMOOTH)) { dist = d; best = i; } });
    return best < 0 ? [] : [best];
  };

  /** The edges of references per body: { groups: Map(body -> { part, edges: Map(edge -> number of the reference) }), missing }. */
  const chosenEdges = (refs, smooth = false) => {
    const groups = new Map(), all = parts();
    let missing = 0;
    refs.forEach((ref, n) => {
      const own = all.find(p => p.id === ref.part), order = own ? [own, ...all.filter(p => p !== own)] : all;
      let found = null;
      const look = find => {
        for (const p of ref.faces || ref.face ? order : own ? [own] : []) {
          const hits = (p.bodies || []).map(body => ({ body, edges: find(body) })).filter(x => x.edges.length);
          if (!hits.length) continue;
          // two bodies of a part may have an edge of the same two faces: the nearer one
          found = { p, hits: ref.faces && ref.at && hits.length > 1 ? [hits.map(x => ({ x, d: Math.min(...x.edges.map(e => B.distanceToEdge(x.body, e, ref.at))) })).sort((a, b) => a.d - b.d)[0].x] : hits };
          return;
        }
      };
      look(body => edgesIn(body, ref, smooth));
      if (!found && ref.at && ref.faces) look(body => nearestEdge(body, ref.at, smooth));
      if (!found) { missing++; return; }
      for (const x of found.hits) {
        if (!groups.has(x.body)) groups.set(x.body, { part: found.p, edges: new Map() });
        const m = groups.get(x.body).edges;
        for (const e of x.edges) if (!m.has(e)) m.set(e, n);
      }
    });
    return { groups, missing };
  };

  /** One edge: { part, body, edge } (of several the one nearest to the point). */
  const edgeOf = ref => {
    const { groups } = chosenEdges([ref], true);
    const list = [...groups].flatMap(([body, g]) => [...g.edges.keys()].map(edge => ({ part: g.part, body, edge })));
    if (list.length < 2 || !ref.at) return list[0] || null;
    return list.map(x => ({ x, d: B.distanceToEdge(x.body, x.edge, ref.at) })).sort((a, b) => a.d - b.d)[0].x;
  };

  /** The corner of a part nearest to a point: { part, body, o }. With faces (names) the corner where these meet, as long as they still do. */
  const vertexOf = ref => {
    const all = parts(), own = all.find(p => p.id === ref.part);
    let best = null, dist = Infinity;
    for (const p of own ? [own] : all) for (const body of p.bodies || []) {
      const corners = B.corners(body), named = ref.faces?.length ? corners.filter(c => ref.faces.every(n => c.faces.some(f => body.names[f].includes(n)))) : [];
      for (const c of named.length ? named : corners) { const d = v3.dist(c.p, ref.at || c.p); if (d < dist) { dist = d; best = { part: p, body, o: c.p }; } }
    }
    return best;
  };

  /**
   * Where a reference is, as a frame { o, n, x } with what lies there (plain data; mates, measuring, dimensions):
   * a face:   { type: 'face', kind: plane | cylinder | cone | sphere | torus | …, o, n, x, r, out, area, perimeter } – flat: the middle of the face and its normal out of the
   *           material; round: the middle of its axis and the axis;
   * an edge:  { type: 'edge', kind: line | circle | …, o, n, x, r, closed, p, q, length } – straight: the middle and the direction; round: centre and axis;
   * a corner: { type: 'vertex', kind: 'point', o }.  null: gone. near: found by the place, its name is gone.
   */
  const placeOf = ref => {
    if (ref.vertex) { const v = vertexOf(ref); return v && { type: 'vertex', kind: 'point', part: v.part.id, o: v.o, n: [0, 0, 1], x: [1, 0, 0] }; }
    if (ref.faces) {
      const hit = edgeOf(ref);
      if (!hit) return null;
      const d = B.edgeData(hit.body, hit.edge), out = { type: 'edge', kind: d.kind, part: hit.part.id, length: d.length };
      if (d.kind === 'circle') return { ...out, o: d.c, n: d.a, x: B.perpendicular(d.a), r: d.r, closed: d.closed };
      const { first: s, last: e } = k.curveParameters(B.topo(hit.body).edges[hit.edge]), at = u => { const p = k.curvePointAtParam(B.topo(hit.body).edges[hit.edge], u); return [p.x, p.y, p.z]; };
      const p = at(s), q = at(e), n = v3.dist(p, q) > 1e-9 ? v3.norm(v3.sub(q, p)) : [0, 0, 1];
      return { ...out, o: d.kind === 'line' ? v3.scale(v3.add(p, q), 0.5) : at((s + e) / 2), n, x: B.perpendicular(n), p, q };
    }
    const hit = ref.face ? faceOf(ref) : null;
    if (!hit) return null;
    const d = B.faceData(hit.body, hit.face), out = { type: 'face', kind: d.kind, part: hit.part.id, area: d.area, perimeter: B.perimeter(hit.body, hit.face), ...(hit.near ? { near: true } : {}) };
    if (d.kind === 'plane') { const c = B.faceCentre(hit.body, hit.face); return { ...out, o: v3.sub(c, v3.scale(d.n, v3.dot(v3.sub(c, d.o), d.n))), n: d.n, x: d.x }; }
    if (d.kind === 'sphere') return { ...out, o: d.o, n: d.a, x: d.x, r: d.r };
    if (d.a) {
      // the middle of the axis within the face
      const [lo, hi] = B.along(hit.body, hit.face, d.o, d.a);
      return { ...out, o: v3.add(d.o, v3.scale(d.a, (lo + hi) / 2)), n: d.a, x: d.x, r: d.r, ...(d.R ? { R: d.R } : {}), ...(d.half ? { half: d.half } : {}), out: d.out, length: hi - lo };
    }
    const o = B.pointOn(B.topo(hit.body).faces[hit.face]), n = B.normalAt(hit.body, hit.face, o);
    return { ...out, o, n, x: B.perpendicular(n) };
  };

  return { facesOf, faceOf, edgesIn, chosenEdges, edgeOf, vertexOf, placeOf };
}
