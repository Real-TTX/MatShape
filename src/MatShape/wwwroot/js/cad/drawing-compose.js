/* MatShape – a finished sheet: the views laid out (drawing-sheet.js), their curves with hatching, centre marks, cosmetic threads, overall dimensions, the lines of the sections, details, the
   notes (drawing-notes.js) and the title block. What comes out is { width, height, scale, fits, best, placed, prims, states } with prims the files and the screen are made from:
     { k: 'curve', c (drawing-geom.js), style }   { k: 'tri', pts }   { k: 'text', p, text, size, anchor, rot, bold, muted }   and id (of its note), col ('broken').
   No DOM. */

import { TAU, boxOf, clipToCircle, dist2, hatch, toSheet, unit2 } from './drawing-geom.js';
import { dot } from './topo.js';
import { viewsFrom } from './drawing-setup.js';
import { breakLines, drawFrame, layoutSheet } from './drawing-sheet.js';
import { centreLine, centreMark, drawNote, labelWidth, linear, pen } from './drawing-notes.js';
import { numbers, textBox, widthOf, write } from './drawing-text.js';

const STYLE = { v: 'visible', t: 'thin', h: 'hidden' };
/** Hatching of the cut parts, each different from the one beside it: [spacing on the paper, angle]. */
const HATCH = [[2.5, 45], [2.5, 135], [4, 45], [4, 135], [1.8, 45], [1.8, 135], [3.2, 30], [3.2, 120]];
const BROKEN = 'broken';

/**
 * d: a sheet (drawing-setup.js complete()); book: { views: [ViewModel], sections: [{ key, letter, host, pts, look, gone }], threads, items, list, … } (drawing-source.js);
 * info: { lang, unit (of the dimensions), title, labels, values, page, label(key) -> what stands below a view }.
 */
export function compose(d, book, info) {
  const views = book.views.filter(v => v.box), of = key => views.find(v => v.key === key), hosts = new Map();
  for (const s of book.sections) if (of(s.key)) { if (!hosts.has(s.host)) hosts.set(s.host, []); hosts.get(s.host).push(s); }
  const overall = key => (d.dims ? { front: ['x', 'y'], top: ['y'] }[key] || [] : []);
  const directions = viewsFrom(d.base);
  const layout = layoutSheet({
    sheet: d.sheet, orient: d.orient, scale: d.scale === 'auto' ? 'auto' : String(d.scale).split(':').map(Number), angle: d.angle, moved: d.moved, list: d.list ? book.list : null,
    views: views.map(v => ({ key: v.key, label: info.label(v.key), box: v.box, pad: overall(v.key).length || hosts.has(v.key) ? 13 : 5, breaks: breaksFor(d, v, views) })),
  });
  if (!layout) return null;
  const prims = [], g = pen(prims), num = numbers({ unit: info.unit, places: d.places, lang: info.lang }), states = new Map(), scale = layout.scale;
  const out = { ...layout, prims, states, num };
  drawFrame(layout, p => prims.push(p), { ...info, angle: d.angle, zones: d.zones, sheet: d.sheet });

  // the details are views too: a piece of one of them, larger
  for (const n of d.notes) if (n.kind === 'detail') { const p = detailOf(n, layout, of, states); if (p) out.placed.push(p); }

  for (const p of out.placed) {
    const v = of(p.of);
    for (const c of v.curves) for (const x of p.pieces(c)) prims.push({ k: 'curve', c: x, style: STYLE[c.s] });
    // the hatching goes on in one line through all pieces of a part
    for (const area of v.areas || []) { const [gap, angle] = HATCH[area.n % HATCH.length]; for (const [a, b] of hatch(area.lines, gap / layout.k, angle)) for (const x of p.pieces({ t: 'line', a, b })) prims.push({ k: 'curve', c: x, style: 'thin' }); }
    const own = pen(prims);
    if (d.centres && !v.iso) {
      for (const c of v.circles) if (p.shows(c.c)) centreMark(own, p.P(c.c), c.r * p.k);
      for (const a of v.axes) for (const x of p.pieces({ t: 'line', a: a.a, b: a.b })) centreLine(own, x.a, x.b);
    }
    const half = halfLine(book.sections.find(s => s.key === p.key), directions, v, 3 / p.k);
    if (half) for (const x of p.pieces(half)) own.curve(x, 'center');
    if (d.threads && !v.iso) for (const t of book.threads) thread(own, t, v, p);
    for (const { c, id } of breakLines(p)) pen(prims, id).curve(c);
    if (p.detail) {
      own.curve({ t: 'arc', c: [p.cx, p.cy], r: p.w / 2, a0: 0, a1: TAU });
      const [a, b] = scale, f = p.detail.factor || 2, common = gcd(a * f, b);
      own.text([p.cx, p.cy + p.h / 2 + 6], `${p.detail.letter || 'Z'} (${num.raw(a * f / common, 3)} : ${num.raw(b / common, 3)})`, 3.5, { anchor: 'middle', bold: true });
      continue;
    }
    // the lines of the sections end beyond the overall dimensions, whose numbers make way for them
    p.cut = overall(p.key).length ? 13 : 7;
    const ends = (hosts.get(p.key) || []).flatMap(s => { const e = cutEnds(s, v.box, p).map(p.P); return [e[0], e[e.length - 1]]; });
    for (const axis of overall(p.key)) {
      const { minX, maxX, minY, maxY } = v.box, x = axis === 'x', a = [minX, minY], b = x ? [maxX, minY] : [minX, maxY], l = { main: num.length(x ? maxX - minX : maxY - minY) };
      linear(own, p.P(a), p.P(b), x ? [1, 0] : [0, 1], 8, l, { t: aside(ends.filter(e => (x ? e[1] > p.y1 : e[0] < p.x0)).map(e => (x ? e[0] - p.cx : p.cy - e[1])), labelWidth(l) / 2 + 2, (x ? p.w : p.h) / 2) });
    }
    for (const s of hosts.get(p.key) || []) cutLine(prims, s, v, p);
  }

  const place = key => { const p = out.placed.find(x => x.key === key), v = p && of(p.of); return v ? { v, p } : null; };
  const ctx = { prims, num, view: place, threads: book.every, items: book.items, colour: BROKEN };
  // a detail that lost its place is marked where it was; the circle in its view always
  for (const n of d.notes) {
    if (n.kind === 'detail') { detailMark(prims, n, place, out.placed, states.get(n.id)); continue; }
    states.set(n.id, drawNote(n, ctx));
  }
  // what a view is called stands below everything that is noted on it
  for (const p of out.placed) if (!p.detail) {
    const cut = book.sections.find(s => s.key === p.key), text = cut?.gone ? `${p.label} ?` : p.label;
    pen(prims, null, cut?.gone ? BROKEN : null).text([p.cx, below(prims, p, widthOf(text, 3.5) / 2, [...d.notes.filter(n => n.view === p.key && n.kind !== 'detail').map(n => n.id), ...(hosts.get(p.key) || []).map(s => s.key)])], text, 3.5, { anchor: 'middle', bold: !!cut });
  }
  out.draw = (note, list) => drawNote(note, { ...ctx, prims: list });
  out.view = place;
  out.broken = [...states].filter(([, s]) => s === 'broken').map(([id]) => id);
  return out;
}

/** The base line for the name of a view: under it, further down where something with one of the ids (its notes, its cut lines) is in the way. */
function below(prims, p, half, ids) {
  const mine = new Set(ids), start = p.cy + p.h / 2 + p.pad + 2;
  const boxes = prims.filter(x => mine.has(x.id)).map(x => { if (x.k === 'text') { const b = textBox(x), c = Math.abs(Math.cos(b.rot)), s = Math.abs(Math.sin(b.rot)), w = b.w * c + b.h * s, h = b.w * s + b.h * c; return [b.c[0] - w, b.c[1] - h, b.c[0] + w, b.c[1] + h]; } const b = x.k === 'tri' ? boxOf(x.pts.map(q => ({ t: 'line', a: q, b: q }))) : boxOf([x.c]); return [b.minX, b.minY, b.maxX, b.maxY]; });
  let y = start;
  for (let i = 0; i < 12; i++) { const hit = boxes.filter(b => b[0] < p.cx + half + 1 && b[2] > p.cx - half - 1 && b[1] < y + 1.5 && b[3] > y - 3.5); if (!hit.length) return y; y = Math.max(...hit.map(b => b[3])) + 5; }
  return start;
}

/** The breaks of a view: its own and those of the views that share the direction with it (what is shorter in the front view is shorter below it too). */
function breaksFor(d, v, views) {
  if (v.iso) return [];
  return d.breaks.filter(b => { const o = views.find(x => x.key === b.view); return o && !o.iso && (b.axis === 'x' ? dot(o.view.r, v.view.r) : dot(o.view.u, v.view.u)) > 0.9999; });
}

function gcd(a, b) { a = Math.round(a * 1000); b = Math.round(b * 1000); while (b) [a, b] = [b, a % b]; return a / 1000 || 1; }

/** Where a detail is now: its centre keeps its distance to what it was put on. */
export function centreOf(n, v) {
  if (!n.ref) return { c: n.c, ok: true };
  const p = v.point(n.ref);
  return p ? { c: [p.p[0] + (n.by?.[0] || 0), p.p[1] + (n.by?.[1] || 0)], ok: true } : { c: n.c, ok: false };
}

function detailOf(n, layout, of, states) {
  const host = layout.placed.find(p => p.key === n.view), v = host && of(n.view);
  states.set(n.id, 'off');
  if (!v) return null;
  const { c, ok } = centreOf(n, v), C = host.P(c), K = host.k * (n.factor || 2), at = n.at || [C[0] + n.r * K * 2 + 10, C[1]], m = { k: K, x: at[0] - c[0] * K, y: at[1] + c[1] * K };
  states.set(n.id, ok ? 'ok' : 'broken');
  if (!ok) return null;
  return {
    key: n.id, of: n.view, detail: n, cx: at[0], cy: at[1], k: K, w: 2 * n.r * K, h: 2 * n.r * K, x0: at[0] - n.r * K, x1: at[0] + n.r * K, y0: at[1] - n.r * K, y1: at[1] + n.r * K, pad: 0, breaks: [],
    P: p => [m.x + K * p[0], m.y - K * p[1]], back: q => [(q[0] - m.x) / K, (m.y - q[1]) / K], pieces: x => clipToCircle(x, c, n.r).map(y => toSheet(y, m)), shows: p => dist2(p, c) < n.r,
  };
}

function detailMark(prims, n, place, placed, state) {
  const host = place(n.view);
  if (!host) return;
  const g = pen(prims, n.id, state === 'broken' ? BROKEN : null), C = host.p.P(centreOf(n, host.v).c), R = n.r * host.p.k;
  g.curve({ t: 'arc', c: C, r: R, a0: 0, a1: TAU });
  g.text([C[0] + R * 0.75 + 1.5, C[1] - R * 0.75 - 1], `${n.letter || 'Z'}${state === 'broken' ? ' ?' : ''}`, 3.5, { bold: true });
  // the ring of the enlarged view belongs to the note, so that it can be dragged there
  const big = placed.find(p => p.key === n.id);
  if (big) g.curve({ t: 'arc', c: [big.cx, big.cy], r: big.w / 2, a0: 0, a1: TAU });
}

/** Where a half section ends there is an axis between what is cut and what is seen from outside. */
function halfLine(s, directions, v, over) {
  if (!s) return null;
  const n = s.pts.length, i = [[1, 0], [n - 2, n - 1]].find(([a, b]) => { const u = unit2([s.pts[b][0] - s.pts[a][0], s.pts[b][1] - s.pts[a][1]]); return Math.abs(u[0] * s.look[0] + u[1] * s.look[1]) > 0.7; })?.[0];
  if (i === undefined) return null;
  const { view, box } = v, host = directions[s.host], at = [0, 1, 2].map(k => host.r[k] * s.pts[i][0] + host.u[k] * s.pts[i][1]), x = dot(at, view.r), y = dot(at, view.u);
  const line = Math.abs(dot(host.d, view.u)) > 0.5 ? { t: 'line', a: [x, box.minY - over], b: [x, box.maxY + over] } : { t: 'line', a: [box.minX - over, y], b: [box.maxX + over, y] };
  // the axis of a hole or shaft there says the same
  const k = line.a[0] === line.b[0] ? 0 : 1;
  return v.axes.some(a => Math.abs(a.a[k] - line.a[k]) < 1e-6 && Math.abs(a.b[k] - line.a[k]) < 1e-6 && Math.abs(a.b[1 - k] - a.a[1 - k]) > (line.b[1 - k] - line.a[1 - k] - 2 * over) * 0.999) ? null : line;
}

/** How far a number moves along its dimension line so that nothing crosses it: the least of what is free. crossings from the middle, room: half the number, half: of the line. */
function aside(crossings, room, half) {
  const free = t => crossings.every(c => Math.abs(c - t) >= room - 1e-6);
  return free(0) ? 0 : crossings.flatMap(c => [c + room, c - room]).filter(t => Math.abs(t) + room <= half && free(t)).sort((a, b) => Math.abs(a) - Math.abs(b))[0] || 0;
}

/** The points of the line of a section up to its ends beyond the view. p: { cut (so far, on the paper), k }. */
export function cutEnds(s, box, p) {
  const corners = [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]], m = p.cut / p.k, n = s.pts.length;
  const out = s.pts.map(p => [...p]);
  for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
    const u = unit2([s.pts[i][0] - s.pts[j][0], s.pts[i][1] - s.pts[j][1]]), from = s.pts[j], reach = Math.max(...corners.map(c => (c[0] - from[0]) * u[0] + (c[1] - from[1]) * u[1])) + m;
    out[i] = [from[0] + u[0] * reach, from[1] + u[1] * reach];
  }
  return out;
}

/** Where a section is cut: a dash-dot line, thick at its ends and bends, with arrows in the direction one looks and its letters. */
function cutLine(prims, s, v, p) {
  const g = pen(prims, s.key, s.gone ? BROKEN : null), pts = cutEnds(s, v.box, p).map(p.P), n = pts.length, dir = [s.look[0], -s.look[1]], toward = (a, b, l) => { const u = unit2([b[0] - a[0], b[1] - a[1]]); return [a[0] + u[0] * l, a[1] + u[1] * l]; };
  for (let i = 1; i < n; i++) g.line(pts[i - 1], pts[i], 'center');
  for (let i = 1; i < n - 1; i++) for (const j of [i - 1, i + 1]) g.line(pts[i], toward(pts[i], pts[j], 3), 'visible');
  for (const [a, b] of [[pts[0], pts[1]], [pts[n - 1], pts[n - 2]]]) {
    g.line(a, toward(a, b, 5), 'visible');
    const u = unit2([b[0] - a[0], b[1] - a[1]]);
    // the leg of a half section runs along the look: there only the letter
    if (Math.abs(u[0] * dir[0] + u[1] * dir[1]) > 0.7) { g.text([a[0] - u[0] * 3, a[1] - u[1] * 3 + 1.3], s.letter, 3.5, { anchor: 'middle', bold: true }); continue; }
    const tip = [a[0] + dir[0] * 7, a[1] + dir[1] * 7];
    g.line(a, tip);
    g.arrow(tip, [-dir[0], -dir[1]]);
    g.text([tip[0] + dir[0] * 3, tip[1] + dir[1] * 3 + 1.3], s.letter, 3.5, { anchor: 'middle', bold: true });
  }
}

/** A thread that is not modelled, the way it is drawn (ISO 6410): a thin line at its other diameter, from the end three quarters of a circle. t: { n, face, r2, depth, from } */
function thread(g, t, v, p) {
  const { faces, edges } = v.geometry, { d, r, u } = v.view;
  faces.forEach((f, i) => {
    if (f.n !== t.n || f.k !== 'cylinder' || !f.names.includes(t.face)) return;
    const mine = v.curves.filter(c => c.f === i || (c.e !== undefined && edges[c.e].s.includes(i)));
    if (!mine.length) return;
    const along = dot(f.a, d), seen = mine.some(c => c.s === 'v');
    if (Math.abs(along) > 0.9999) {
      const c = [dot(f.o, r), dot(f.o, u)];
      if (p.shows(c) && mine.some(x => x.t === 'arc')) g.curve({ t: 'arc', c: p.P(c), r: t.r2 * p.k, a0: Math.PI * 0.55, a1: Math.PI * 2.05 }, seen ? 'thin' : 'hidden');
      return;
    }
    if (Math.abs(along) > 1e-4) return;
    const at = s => f.o.map((x, k) => x + f.a[k] * s), lo = f.lo, hi = f.hi, [from, to] = !t.depth || t.depth >= hi - lo ? [lo, hi] : t.end === 'lo' ? [lo, lo + t.depth] : [hi - t.depth, hi], A = at(from), B = at(to), a = [dot(A, r), dot(A, u)], b = [dot(B, r), dot(B, u)];
    const m = unit2([a[1] - b[1], b[0] - a[0]]), off = (q, s) => [q[0] + m[0] * t.r2 * s, q[1] + m[1] * t.r2 * s];
    for (const s of [1, -1]) for (const x of p.pieces({ t: 'line', a: off(a, s), b: off(b, s) })) g.curve(x, seen ? 'thin' : 'hidden');
    // where the thread ends within the wall
    for (const [q, end] of [[a, from], [b, to]]) if (end !== lo && end !== hi) for (const x of p.pieces({ t: 'line', a: off(q, 1), b: off(q, -1) })) g.curve(x, seen ? 'visible' : 'hidden');
  });
}

/** A sheet with nothing but its frame and a sentence: for a drawing without parts. */
export function emptySheet(d, info, text) {
  const layout = layoutSheet({ sheet: d.sheet, orient: d.orient, scale: [1, 1], angle: d.angle, views: [], moved: {}, list: null }), prims = [];
  drawFrame(layout, p => prims.push(p), { ...info, angle: d.angle, zones: d.zones, sheet: d.sheet });
  write(p => prims.push(p), [layout.width / 2, layout.height / 2], text, 5, { anchor: 'middle', muted: true });
  return { ...layout, prims, states: new Map(), broken: [], num: numbers({ unit: info.unit, places: d.places, lang: info.lang }), draw: () => 'off', view: () => null };
}
