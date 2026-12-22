/* MatShape – the sheet of a drawing: the views in first- or third-angle projection, lined up with each other, sections, isometric and exploded views where there is room, at the largest
   standard scale that fits or at one chosen by hand (then the arrangement stays and the sheet says that it does not fit); the frame with its zones, the title block and the parts list.
   Millimetres of the paper, y down. No DOM. */

import { clipCurve, toSheet } from './drawing-geom.js';
import { fitted, write } from './drawing-text.js';

export const SHEETS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
export const SCALES = [[50, 1], [20, 1], [10, 1], [5, 1], [2, 1], [1, 1], [1, 2], [1, 5], [1, 10], [1, 20], [1, 50], [1, 100], [1, 200], [1, 500], [1, 1000]];
/** The sections find their place before these. */
const SLANTED = new Set(['iso', 'explode']);
const LABEL = 7, GAP = 6, BLOCK = { w: 180, h: 32 }, ROW = 6;
/** What is left of the paper where a long view is broken (mm). */
const BREAK = 5;

/** The size of a sheet: [width, height]. */
export function sizeOf(sheet, orient) { const [w, h] = SHEETS[sheet] || SHEETS.A4; return orient === 'portrait' ? [h, w] : [w, h]; }

// ---- broken views ----------------------------------------------------------------------------------------------------------------------------------------------

/** A view that is broken at some places: map (points of the view, closer together there), back, pieces (of a curve). breaks: [{ axis: 'x' | 'y', from, to }], gap: what is left. */
function brokenBy(breaks, gap) {
  const list = (breaks || []).filter(b => b.to - b.from > gap * 1.2).sort((a, b) => a.from - b.from);
  const cut = (axis, v) => list.filter(b => b.axis === axis).reduce((s, b) => s - Math.min(b.to - b.from, Math.max(0, v - b.from)) * (1 - gap / (b.to - b.from)), v);
  const undo = (axis, v) => {
    let out = v;
    for (const b of list.filter(x => x.axis === axis)) { const l = b.to - b.from; if (out > b.from) out = out < b.from + gap ? b.from + (out - b.from) * l / gap : out + l - gap; }
    return out;
  };
  return {
    list,
    map: p => (list.length ? [cut('x', p[0]), cut('y', p[1])] : p),
    back: p => (list.length ? [undo('x', p[0]), undo('y', p[1])] : p),
    pieces(curve) {
      let out = [curve];
      // from the far end on, so that the places of the breaks before it still hold
      for (const b of [...list].reverse()) {
        const i = b.axis === 'x' ? 0 : 1, by = b.to - b.from - gap, move = c => toSheet(c, { k: 1, x: i ? 0 : -by, y: 0 });
        out = out.flatMap(c => [...clipCurve(c, p => p[i] - b.from), ...clipCurve(c, p => b.to - p[i]).map(x => (i ? shiftDown(x, by) : flipped(move(x))))]);
      }
      return out;
    },
  };
}
// toSheet turns y over; twice is the same curve again
const flipped = c => toSheet(c, { k: 1, x: 0, y: 0 });
const shiftDown = (c, by) => toSheet(toSheet(c, { k: 1, x: 0, y: 0 }), { k: 1, x: 0, y: -by });

// ---- where the views go -----------------------------------------------------------------------------------------------------------------------------------------

/** The places of the views in the grid of the projection: [column, row], the front view is [0, 0]. */
const GRID = {
  1: { right: [-1, 0], front: [0, 0], left: [1, 0], back: [2, 0], bottom: [0, -1], top: [0, 1] },
  3: { left: [-1, 0], front: [0, 0], right: [1, 0], back: [2, 0], top: [0, -1], bottom: [0, 1] },
};

/**
 * spec: { sheet, orient, scale: 'auto' | [a, b], angle: 1 | 3, views: [{ key, label, box, pad (mm around it), breaks }], moved: { key: [dx, dy] }, list (rows of the parts list or null) }.
 * Returns { width, height, scale, k, fits, best (the largest scale that fits), inner, block, tables, placed: [{ key, label, cx, cy, k, w, h, x0 … y1, P(point of the view) -> paper,
 * back(paper) -> point of the view, pieces(curve) -> curves on the paper }] }, or null when nothing fits at the smallest scale.
 */
export function layoutSheet(spec) {
  const [width, height] = sizeOf(spec.sheet, spec.orient), inner = { x0: 20, y0: 10, x1: width - 10, y1: height - 10 };
  const block = { x0: inner.x1 - Math.min(BLOCK.w, inner.x1 - inner.x0), y0: inner.y1 - BLOCK.h, x1: inner.x1, y1: inner.y1 }, tables = tablesOf(spec.list, block, inner), taken = [block, ...tables.map(t => t.rect)];
  const views = spec.views.filter(v => v.box), at = key => views.find(v => v.key === key), grid = GRID[spec.angle === 3 ? 3 : 1], low = Math.min(...taken.map(r => r.y0));

  const trial = (s, force) => {
    const k = s[0] / s[1], cells = [], broken = new Map(views.map(v => [v, brokenBy(v.breaks, BREAK / k)]));
    const extent = v => { const { map } = broken.get(v), a = map([v.box.minX, v.box.minY]), b = map([v.box.maxX, v.box.maxY]); return { a, b, w: (b[0] - a[0]) * k, h: (b[1] - a[1]) * k }; };
    const W = v => extent(v).w + 2 * v.pad, H = v => extent(v).h + 2 * v.pad + LABEL;
    const cell = (v, x, y, w, h) => cells.push({ v, x0: x, y0: y, x1: x + w, y1: y + h, cx: x + w / 2, cy: y + (h - LABEL) / 2 });
    // the grid: every column as wide as its widest view, every row as high as its highest
    const main = views.filter(v => grid[v.key]), cols = new Map(), rows = new Map();
    for (const v of main) { const [c, r] = grid[v.key]; cols.set(c, Math.max(cols.get(c) || 0, W(v))); rows.set(r, Math.max(rows.get(r) || 0, H(v))); }
    const starts = sizes => { let p = GAP; const out = new Map(); for (const i of [...sizes.keys()].sort((a, b) => a - b)) { out.set(i, p); p += sizes.get(i) + GAP; } return { out, end: p }; };
    const xs = starts(cols), ys = starts(rows), X = c => inner.x0 + xs.out.get(c), Y = r => inner.y0 + ys.out.get(r);
    for (const v of main) { const [c, r] = grid[v.key]; cell(v, X(c), Y(r), cols.get(c), rows.get(r)); }
    // what is left: right of the grid (above the title block), the corners beside the front view that no view needs, below everything
    const right = inner.x0 + xs.end, bottom = inner.y0 + ys.end, holes = [{ x0: right, y0: inner.y0 + GAP, x1: inner.x1 - GAP, y1: low - GAP }], more = c => [...cols.keys()].filter(x => x > c).sort((a, b) => a - b)[0];
    const beside = more(0), left = beside === undefined ? (cols.has(0) ? right : inner.x0 + GAP) : X(beside);
    if (rows.has(1) || !rows.has(-1)) holes.push({ x0: left, y0: inner.y0 + GAP + (rows.has(-1) ? rows.get(-1) + GAP : 0) + (rows.has(0) ? rows.get(0) + GAP : 0), x1: block.x0 - GAP, y1: inner.y1 - GAP });
    if (rows.has(-1)) holes.push({ x0: left, y0: inner.y0 + GAP, x1: inner.x1 - GAP, y1: rows.has(0) ? Y(0) - GAP : low - GAP });
    holes.push({ x0: inner.x0 + GAP, y0: bottom, x1: block.x0 - GAP, y1: inner.y1 - GAP });
    let room = true;
    for (const v of [...views.filter(x => !grid[x.key] && !SLANTED.has(x.key)), ...views.filter(x => SLANTED.has(x.key))]) {
      const w = W(v), h = H(v);
      let r = holes.find(g => g.x1 - g.x0 >= w && g.y1 - g.y0 >= h);
      if (!r) { if (!force) return null; room = false; r = holes[0]; }
      cell(v, Math.max(r.x0, r.x0 + (r.x1 - r.x0 - w) / 2), r.y0, w, h);
      r.y0 += h + GAP;
    }
    if (force) for (const c of cells) { const m = spec.moved?.[c.v.key]; if (m) for (const [i, a, b, q] of [[0, 'x0', 'x1', 'cx'], [1, 'y0', 'y1', 'cy']]) { c[a] += m[i]; c[b] += m[i]; c[q] += m[i]; } }
    // everything inside the frame, nothing on the title block (what the person moved there is his affair: only the views themselves count)
    const slack = force ? 1 : 0, body = c => { if (!force) return c; const e = extent(c.v); return { x0: c.cx - e.w / 2, x1: c.cx + e.w / 2, y0: c.cy - e.h / 2, y1: c.cy + e.h / 2 }; };
    const fits = cells.every(c => { const b = body(c); return b.x0 >= inner.x0 - slack && b.y0 >= inner.y0 - slack && b.x1 <= inner.x1 + slack && b.y1 <= inner.y1 + slack && !taken.some(t => b.x1 > t.x0 && b.x0 < t.x1 && b.y1 > t.y0 && b.y0 < t.y1); });
    if (!fits && !force) return null;
    return { k, cells, broken, extent, fits: fits && (room || Object.keys(spec.moved || {}).length > 0) };
  };

  let best = null;
  for (const s of SCALES) if (trial(s, false)) { best = s; break; }
  const scale = Array.isArray(spec.scale) && spec.scale.every(x => x > 0) ? spec.scale : best;
  if (!scale) return null;
  const { k, cells, broken, extent, fits } = trial(scale, true);
  const placed = cells.map(({ v, cx, cy }) => {
    const { a, b, w, h } = extent(v), bx = (a[0] + b[0]) / 2, by = (a[1] + b[1]) / 2, m = { k, x: cx - bx * k, y: cy + by * k }, { map, back, pieces, list } = broken.get(v);
    return {
      key: v.key, of: v.key, label: v.label, cx, cy, k, w, h, x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2, pad: v.pad, breaks: list,
      P: p => { const q = map(p); return [m.x + k * q[0], m.y - k * q[1]]; },
      back: q => back([(q[0] - m.x) / k, (m.y - q[1]) / k]),
      pieces: c => pieces(c).map(x => toSheet(x, m)), shows: () => true,
    };
  });
  return { width, height, scale, k, fits: fits || (scale === best && !Object.keys(spec.moved || {}).length), best, inner, block, tables, placed };
}

/** The parts list stands on the title block and grows upwards; what does not fit goes on to the left of it. rows: [[item, count, name, material, mass]]. */
function tablesOf(list, block, inner) {
  if (!list?.rows.length) return [];
  const most = Math.max(4, Math.floor((block.y0 - inner.y0 - 20) / ROW) - 1), out = [];
  for (let i = 0, x1 = block.x1; i < list.rows.length; i += most) {
    const rows = list.rows.slice(i, i + most), h = (rows.length + 1) * ROW, y1 = out.length ? inner.y1 : block.y0;
    out.push({ rect: { x0: x1 - BLOCK.w, x1, y0: y1 - h, y1 }, rows, head: list.head });
    x1 -= BLOCK.w;
    if (x1 - BLOCK.w < inner.x0) break;
  }
  return out;
}

// ---- frame, title block, parts list ------------------------------------------------------------------------------------------------------------------------------

/** draws on put(prim); d: a layout; info: { zones, title, labels, values, angle, page: [n, of], sheet } */
export function drawFrame(d, put, info) {
  const line = (a, b, style) => put({ k: 'curve', c: { t: 'line', a, b }, style }), box = (r, style) => { const p = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]; p.forEach((a, i) => line(a, p[(i + 1) % 4], style)); };
  const text = (p, s, size, o) => write(put, p, s, size, o), { inner } = d;
  box(inner, 'frame');
  if (info.zones) {
    // fields of 50 mm counted from the middle of the sheet; the strip lies outside the frame
    const o = { x0: inner.x0 - 5, y0: inner.y0 - 5, x1: inner.x1 + 5, y1: inner.y1 + 5 };
    box(o, 'thin');
    for (const [lo, hi, middle, across] of [[inner.x0, inner.x1, d.width / 2, true], [inner.y0, inner.y1, d.height / 2, false]]) {
      const cuts = [];
      for (let p = middle; p < hi - 1; p += 50) if (p > lo + 1) cuts.push(p);
      for (let p = middle - 50; p > lo + 1; p -= 50) cuts.unshift(p);
      const ends = [lo, ...cuts, hi];
      cuts.forEach(p => { for (const [a, b] of across ? [[o.y0, inner.y0], [inner.y1, o.y1]] : [[o.x0, inner.x0], [inner.x1, o.x1]]) line(across ? [p, a] : [a, p], across ? [p, b] : [b, p], 'thin'); });
      for (let i = 0; i + 1 < ends.length; i++) {
        const m = (ends[i] + ends[i + 1]) / 2, name = across ? String(i + 1) : 'ABCDEFGHJKLMNPQRSTUVWXYZ'[i];
        if (ends[i + 1] - ends[i] < 6) continue;
        for (const q of across ? [(o.y0 + inner.y0) / 2, (inner.y1 + o.y1) / 2] : [(o.x0 + inner.x0) / 2, (inner.x1 + o.x1) / 2]) text(across ? [m, q + 0.9] : [q, m + 0.9], name, 2.5, { anchor: 'middle' });
      }
    }
  }
  const r = d.block, { values: v, labels: L } = info, w = r.x1 - r.x0, X = x => r.x0 + x * w / BLOCK.w, y1 = r.y0 + 14, y2 = r.y0 + 23;
  box(r, 'frame');
  line([r.x0, y1], [r.x1, y1], 'thin');
  line([r.x0, y2], [r.x1, y2], 'thin');
  const field = (x0, x1, y0, h, label, value, size = 3.2) => {
    if (x0 > 0) line([X(x0), y0], [X(x0), y0 + h], 'thin');
    const small = fitted(label, 2, X(x1) - X(x0) - 2.4);
    text([X(x0) + 1.5, y0 + 3], small.text, small.size, { muted: true });
    const big = size > 4, t = fitted(value, size, X(x1) - X(x0) - 3, big);
    if (t.text) text([X(x0) + 1.5, y0 + h - (big ? 3 : 1.5)], t.text, t.size, { bold: big });
  };
  field(0, 95, r.y0, 14, L.title, v.title, 6);
  field(95, 158, r.y0, 14, L.number, v.number, 4.5);
  field(158, 180, r.y0, 14, L.revision, v.revision, 4.5);
  field(0, 52, y1, 9, L.material, v.material);
  field(52, 80, y1, 9, L.mass, v.mass);
  field(80, 104, y1, 9, L.scale, `${d.scale[0]} : ${d.scale[1]}`);
  field(104, 142, y1, 9, L.units, v.units);
  field(142, 180, y1, 9, L.sheet, `${info.sheet} · ${info.page[0]}/${info.page[1]}`);
  field(0, 45, y2, 9, L.by, v.by);
  field(45, 70, y2, 9, L.date, v.date);
  field(70, 112, y2, 9, L.model, v.model);
  field(112, 150, y2, 9, L.tolerance, v.tolerance);
  field(150, 180, y2, 9, L.projection, '');
  // the sign of the projection: a cone from the side and from its small end; what stands where says first or third angle
  const cy = y2 + 6, cone = X(info.angle === 3 ? 172 : 161), rings = X(info.angle === 3 ? 160 : 172), s = info.angle === 3 ? -1 : 1;
  const trapeze = [[cone - 4 * s, cy - 2.2], [cone + 4 * s, cy - 1.1], [cone + 4 * s, cy + 1.1], [cone - 4 * s, cy + 2.2]];
  trapeze.forEach((a, i) => line(a, trapeze[(i + 1) % 4], 'thin'));
  for (const rad of [2.2, 1.1]) put({ k: 'curve', c: { t: 'arc', c: [rings, cy], r: rad, a0: 0, a1: Math.PI * 2 }, style: 'thin' });
  for (const t of d.tables) table(t, line, box, text);
}

const COLUMNS = [[0, 14], [14, 30], [30, 108], [108, 152], [152, 180]];

function table({ rect: r, rows, head }, line, box, text) {
  box(r, 'thin');
  COLUMNS.slice(1).forEach(([x]) => line([r.x0 + x, r.y0], [r.x0 + x, r.y1], 'thin'));
  // the head is at the bottom, the first part right above it
  [head, ...rows].forEach((row, i) => {
    const y = r.y1 - i * ROW;
    if (i) line([r.x0, y], [r.x1, y], i === 1 ? 'visible' : 'thin');
    row.forEach((s, c) => { const [a, b] = COLUMNS[c], right = c === 4 || c < 2, t = fitted(s, i ? 3 : 2.2, b - a - 2.4); text([right ? r.x0 + b - 1.2 : r.x0 + a + 1.2, y - 1.8], t.text, t.size, { anchor: right ? 'end' : 'start', muted: !i }); });
  });
}

/** The lines where a view is broken, two waves across it: [{ c (curve), id (of the break) }]. */
export function breakLines(p) {
  const out = [];
  for (const b of p.breaks) for (const v of [b.from, b.to]) {
    const across = b.axis === 'x', at = across ? p.P([v, 0])[0] : p.P([0, v])[1], lo = (across ? p.y0 : p.x0) - 2, hi = (across ? p.y1 : p.x1) + 2, n = Math.max(2, 2 * Math.round((hi - lo) / 16)), step = (hi - lo) / n, pts = [];
    for (let i = 0; i < n; i++) {
      const y = lo + i * step, s = (i % 2 ? -1 : 1) * 1.1, q = [[at, y], [at + s, y + step / 3], [at + s, y + step * 2 / 3], [at, y + step]].map(([x, z]) => (across ? [x, z] : [z, x]));
      pts.push(...(i ? q.slice(1) : q));
    }
    out.push({ c: { t: 'bez', p: pts }, id: b.id });
  }
  return out;
}
