/* MatShape – the files of a drawing: SVG (with real circles, arcs and Béziers), PDF (vector, one page per sheet), DXF (AutoCAD 2000: circles, arcs, ellipses and splines on layers) and the
   DXF of single contours at 1:1 for a cutter. A sheet: see drawing-compose.js. No DOM. */

import { TAU, chainCurves, isFull, pointAt, polyline, toBeziers } from './drawing-geom.js';
import { widthOf } from './drawing-text.js';

const STYLES = {
  visible: { width: 0.5, dash: null, layer: 'VISIBLE' },
  hidden: { width: 0.25, dash: [2, 1], layer: 'HIDDEN' },
  thin: { width: 0.18, dash: null, layer: 'THIN' },
  center: { width: 0.25, dash: [6, 1, 1, 1], layer: 'CENTER' },
  sign: { width: 0.25, dash: null, layer: 'THIN' },
  frame: { width: 0.7, dash: null, layer: 'FRAME' },
};
/** What is not black: notes whose place is gone. */
const COLOURS = { broken: { css: '#d40000', rgb: '0.83 0 0', aci: 1 } };
const f3 = v => { const r = Math.round(v * 1000) / 1000; return (Object.is(r, -0) ? 0 : r).toString(); };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const deg = a => a * 180 / Math.PI;

// ---- SVG ----------------------------------------------------------------------------------------------------------------------------------------------------------

/** A curve as path data (in the file whole circles and ellipses are elements of their own). */
export function pathOf(c) {
  const P = p => `${f3(p[0])} ${f3(p[1])}`;
  if (c.t === 'line') return `M${P(c.a)}L${P(c.b)}`;
  if (c.t === 'bez') { let s = `M${P(c.p[0])}`; for (let i = 1; i + 2 < c.p.length; i += 3) s += `C${P(c.p[i])} ${P(c.p[i + 1])} ${P(c.p[i + 2])}`; return s; }
  const [rx, ry, rot] = c.t === 'arc' ? [c.r, c.r, 0] : [c.rx, c.ry, deg(c.rot)];
  if (isFull(c)) return `M${P(pointAt(c, 0))}A${f3(rx)} ${f3(ry)} ${f3(rot)} 0 1 ${P(pointAt(c, 0.5))}A${f3(rx)} ${f3(ry)} ${f3(rot)} 0 1 ${P(pointAt(c, 0))}`;
  return `M${P(pointAt(c, 0))}A${f3(rx)} ${f3(ry)} ${f3(rot)} ${c.a1 - c.a0 > Math.PI ? 1 : 0} 1 ${P(pointAt(c, 1))}`;
}

/** One sheet as SVG, in millimetres. */
export function toSvg(d) {
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${d.width}mm" height="${d.height}mm" viewBox="0 0 ${d.width} ${d.height}">`, `<rect width="${d.width}" height="${d.height}" fill="#ffffff"/>`];
  for (const col of [undefined, ...Object.keys(COLOURS)]) {
    const ink = col ? COLOURS[col].css : '#000000', mine = d.prims.filter(p => p.col === col);
    for (const [name, st] of Object.entries(STYLES)) {
      const list = mine.filter(p => p.k === 'curve' && p.style === name).map(p => p.c), whole = c => isFull(c);
      if (!list.length) continue;
      out.push(`<g fill="none" stroke="${ink}" stroke-width="${st.width}" stroke-linecap="round" stroke-linejoin="round"${st.dash ? ` stroke-dasharray="${st.dash.join(' ')}"` : ''}>`);
      const path = list.filter(c => !whole(c)).map(pathOf).join('');
      if (path) out.push(`<path d="${path}"/>`);
      for (const c of list.filter(whole)) out.push(c.t === 'arc' ? `<circle cx="${f3(c.c[0])}" cy="${f3(c.c[1])}" r="${f3(c.r)}"/>` : `<ellipse cx="${f3(c.c[0])}" cy="${f3(c.c[1])}" rx="${f3(c.rx)}" ry="${f3(c.ry)}"${c.rot ? ` transform="rotate(${f3(deg(c.rot))} ${f3(c.c[0])} ${f3(c.c[1])})"` : ''}/>`);
      out.push('</g>');
    }
    const tris = mine.filter(p => p.k === 'tri').map(p => `M${p.pts.map(q => `${f3(q[0])} ${f3(q[1])}`).join('L')}Z`).join('');
    if (tris) out.push(`<path d="${tris}" fill="${ink}"/>`);
    for (const p of mine) {
      if (p.k !== 'text') continue;
      const rot = p.rot ? ` transform="rotate(${f3(-p.rot)} ${f3(p.p[0])} ${f3(p.p[1])})"` : '';
      out.push(`<text x="${f3(p.p[0])}" y="${f3(p.p[1])}" font-family="Helvetica, Arial, sans-serif" font-size="${f3(p.size)}" text-anchor="${p.anchor}"${p.bold ? ' font-weight="bold"' : ''} fill="${p.muted ? '#555555' : ink}"${rot}>${esc(p.text)}</text>`);
    }
  }
  out.push('</svg>');
  return out.join('\n');
}

// ---- PDF ----------------------------------------------------------------------------------------------------------------------------------------------------------

const WIN = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, 'Š': 0x8a, 'š': 0x9a, 'Ž': 0x8e, 'ž': 0x9e, 'Œ': 0x8c, 'œ': 0x9c };
const PLAIN = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', '⌀': 'Ø', '∅': 'Ø', 'μ': 'µ', '−': '–', '\u00a0': ' ', '\u202f': ' ' };
/** The code of a character in the Windows alphabet the standard fonts of a PDF have; letters with marks it lacks are written without the mark. */
function winCode(ch) {
  const one = c => WIN[c] ?? (c.length === 1 && ((c.charCodeAt(0) >= 32 && c.charCodeAt(0) < 127) || (c.charCodeAt(0) > 159 && c.charCodeAt(0) < 256)) ? c.charCodeAt(0) : null);
  return one(ch) ?? one(PLAIN[ch] ?? '') ?? one(ch.normalize('NFD')[0]) ?? 63;
}
const winText = s => [...String(s)].map(ch => { const code = winCode(ch); return code > 126 ? '\\' + code.toString(8).padStart(3, '0') : '()\\'.includes(String.fromCharCode(code)) ? '\\' + String.fromCharCode(code) : String.fromCharCode(code); }).join('');

function pageOps(d) {
  const k = 72 / 25.4, n = v => v.toFixed(3).replace(/\.?0+$/, ''), X = x => n(x * k), Y = y => n((d.height - y) * k), P = p => `${X(p[0])} ${Y(p[1])}`, ops = ['1 J 1 j'];
  const draw = c => { if (c.t === 'line') return `${P(c.a)} m ${P(c.b)} l`; const b = toBeziers(c); return `${P(b[0][0])} m ${b.map(q => `${P(q[1])} ${P(q[2])} ${P(q[3])} c`).join(' ')}${isFull(c) ? ' h' : ''}`; };
  for (const col of [undefined, ...Object.keys(COLOURS)]) {
    const ink = col ? COLOURS[col].rgb : '0 0 0', mine = d.prims.filter(p => p.col === col);
    if (!mine.length) continue;
    ops.push(`${ink} RG ${ink} rg`);
    for (const [name, st] of Object.entries(STYLES)) {
      const list = mine.filter(p => p.k === 'curve' && p.style === name);
      if (!list.length) continue;
      ops.push(`${n(st.width * k)} w [${(st.dash || []).map(x => n(x * k)).join(' ')}] 0 d`);
      for (const p of list) ops.push(draw(p.c) + ' S');
    }
    ops.push('[] 0 d');
    for (const p of mine) if (p.k === 'tri') ops.push(`${P(p.pts[0])} m ${P(p.pts[1])} l ${P(p.pts[2])} l f`);
    for (const p of mine) {
      if (p.k !== 'text') continue;
      const size = p.size * k, w = widthOf(p.text, size, p.bold), shift = p.anchor === 'middle' ? -w / 2 : p.anchor === 'end' ? -w : 0, a = (p.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      ops.push(`BT ${p.muted ? '0.33 0.33 0.33' : ink} rg /${p.bold ? 'F2' : 'F1'} ${n(size)} Tf ${c.toFixed(5)} ${s.toFixed(5)} ${(-s).toFixed(5)} ${c.toFixed(5)} ${n(p.p[0] * k + c * shift)} ${n((d.height - p.p[1]) * k + s * shift)} Tm (${winText(p.text)}) Tj ET`);
    }
  }
  return ops.join('\n');
}

/** Sheets as one PDF: bytes. title: what the window of the reader shows. */
export function toPdf(sheets, title = '') {
  const pages = Array.isArray(sheets) ? sheets : [sheets], k = 72 / 25.4, first = 6, objects = [
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true /PrintScaling /None >> >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title (${winText(title)}) /Creator (MatShape) >>`,
  ];
  pages.forEach((d, i) => {
    const content = pageOps(d);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${(d.width * k).toFixed(3)} ${(d.height * k).toFixed(3)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${first + i * 2 + 1} 0 R >>`, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  let pdf = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
  const offsets = [];
  objects.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // everything above is one byte per character
  return Uint8Array.from(pdf, ch => ch.charCodeAt(0));
}

// ---- DXF ----------------------------------------------------------------------------------------------------------------------------------------------------------

/** Letters beyond ASCII as every DXF reader takes them, whatever its code page. */
const dxfText = s => [...String(s).replace(/[\r\n\t]+/g, ' ')].map(ch => { const n = ch.codePointAt(0); return ch === 'Ø' || ch === '⌀' ? '%%c' : ch === '°' ? '%%d' : ch === '±' ? '%%p' : ch === '%' ? '%%%' : n < 128 ? ch : n < 65536 ? '\\U+' + n.toString(16).toUpperCase().padStart(4, '0') : '?'; }).join('');
const LAYERS = [['0', 7, 'Continuous'], ['VISIBLE', 7, 'Continuous', 50], ['HIDDEN', 8, 'DASHED', 25], ['THIN', 3, 'Continuous', 18], ['CENTER', 1, 'CENTER', 25], ['FRAME', 7, 'Continuous', 70], ['TEXT', 7, 'Continuous', 25]];

/** A DXF of the version AC1015 (AutoCAD 2000): the smallest frame of tables, blocks and objects a strict reader asks for, and the entities. */
class Dxf {
  constructor(box) { this.o = []; this.handle = 0x100; this.box = box; }
  g(...pairs) { for (let i = 0; i < pairs.length; i += 2) this.o.push(String(pairs[i]), String(pairs[i + 1])); return this; }
  next() { return (this.handle++).toString(16).toUpperCase(); }
  entity(type, layer, marker, colour) { this.g(0, type, 5, this.next(), 330, '1F', 100, 'AcDbEntity', 8, layer); if (colour) this.g(62, colour); return this.g(100, marker); }

  point(code, p) { return this.g(code, num(p[0]), code + 10, num(p[1]), code + 20, 0); }

  /** A curve in the coordinates of the file (y up). */
  curve(c, layer, colour) {
    if (c.t === 'line') { this.entity('LINE', layer, 'AcDbLine', colour).point(10, c.a).point(11, c.b); return; }
    if (c.t === 'arc') {
      const full = isFull(c);
      this.entity(full ? 'CIRCLE' : 'ARC', layer, 'AcDbCircle', colour).point(10, c.c).g(40, num(c.r));
      if (!full) this.g(100, 'AcDbArc', 50, num(turn(deg(c.a0))), 51, num(turn(deg(c.a1))));
      return;
    }
    if (c.t === 'ell') { this.entity('ELLIPSE', layer, 'AcDbEllipse', colour).point(10, c.c).point(11, [c.rx * Math.cos(c.rot), c.rx * Math.sin(c.rot)]).g(210, 0, 220, 0, 230, 1, 40, num(c.ry / c.rx), 41, num(isFull(c) ? 0 : c.a0, 10), 42, num(isFull(c) ? TAU : c.a1, 10)); return; }
    // cubic spans that follow each other: a B-spline with every joint three times
    const n = (c.p.length - 1) / 3, knots = [0, 0, 0, 0];
    for (let i = 1; i < n; i++) knots.push(i, i, i);
    knots.push(n, n, n, n);
    this.entity('SPLINE', layer, 'AcDbSpline', colour).g(210, 0, 220, 0, 230, 1, 70, 8, 71, 3, 72, knots.length, 73, c.p.length, 74, 0, 42, 1e-7, 43, 1e-7);
    for (const k of knots) this.g(40, k);
    for (const p of c.p) this.point(10, p);
  }

  text(p, s, height, rot, anchor, layer, colour) {
    const h = anchor === 'middle' ? 1 : anchor === 'end' ? 2 : 0;
    this.entity('TEXT', layer, 'AcDbText', colour).point(10, p).g(40, num(height), 1, dxfText(s));
    if (rot) this.g(50, num(rot));
    this.g(7, 'Standard', 72, h);
    if (h) this.point(11, p);
    this.g(100, 'AcDbText');
  }

  /** layers: [name, colour, line type, line weight]. */
  file(layers) {
    const entities = this.o, { box } = this;
    this.o = [];
    const table = (name, handle, rows) => { this.g(0, 'TABLE', 2, name, 5, handle, 330, 0, 100, 'AcDbSymbolTable', 70, rows.length); for (const r of rows) r(); this.g(0, 'ENDTAB'); }, row = (type, handle, owner, marker, name) => this.g(0, type, type === 'DIMSTYLE' ? 105 : 5, handle, 330, owner, 100, 'AcDbSymbolTableRecord', 100, marker, 2, name, 70, 0);
    this.g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1015', 9, '$DWGCODEPAGE', 3, 'ANSI_1252', 9, '$INSBASE', 10, 0, 20, 0, 30, 0, 9, '$EXTMIN', 10, num(box[0]), 20, num(box[1]), 30, 0, 9, '$EXTMAX', 10, num(box[2]), 20, num(box[3]), 30, 0,
      9, '$LTSCALE', 40, 1, 9, '$INSUNITS', 70, 4, 9, '$MEASUREMENT', 70, 1, 9, '$HANDSEED', 5, (this.handle + 16).toString(16).toUpperCase(), 0, 'ENDSEC');
    this.g(0, 'SECTION', 2, 'CLASSES', 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES');
    table('VPORT', '8', [() => row('VPORT', '29', '8', 'AcDbViewportTableRecord', '*ACTIVE').g(10, 0, 20, 0, 11, 1, 21, 1, 12, num((box[0] + box[2]) / 2), 22, num((box[1] + box[3]) / 2), 13, 0, 23, 0, 14, 10, 24, 10, 15, 10, 25, 10, 16, 0, 26, 0, 36, 1, 17, 0, 27, 0, 37, 0, 40, num(Math.max(1, box[3] - box[1])), 41, 1.4, 42, 50, 43, 0, 44, 0, 50, 0, 51, 0, 71, 0, 72, 100, 73, 1, 74, 3, 75, 0, 76, 0, 77, 0, 78, 0)]);
    const types = [['ByBlock', '', []], ['ByLayer', '', []], ['Continuous', 'Solid line', []], ['DASHED', '__ __ __', [2, -1]], ['CENTER', '____ _ ____', [6, -1, 1, -1]]];
    table('LTYPE', '5', types.map(([name, text, pattern], i) => () => { row('LTYPE', (0x14 + i).toString(16).toUpperCase(), '5', 'AcDbLinetypeTableRecord', name).g(3, text, 72, 65, 73, pattern.length, 40, pattern.reduce((s, x) => s + Math.abs(x), 0)); for (const x of pattern) this.g(49, x, 74, 0); }));
    table('LAYER', '2', layers.map(([name, colour, type, weight = -3], i) => () => row('LAYER', (0x30 + i).toString(16).toUpperCase(), '2', 'AcDbLayerTableRecord', name).g(62, colour, 6, type, 370, weight, 390, 'F')));
    table('STYLE', '3', [() => row('STYLE', '11', '3', 'AcDbTextStyleTableRecord', 'Standard').g(40, 0, 41, 1, 50, 0, 71, 0, 42, 2.5, 3, 'arial.ttf', 4, '')]);
    table('VIEW', '6', []);
    table('UCS', '7', []);
    table('APPID', '9', [() => row('APPID', '12', '9', 'AcDbRegAppTableRecord', 'ACAD')]);
    this.g(0, 'TABLE', 2, 'DIMSTYLE', 5, 'A', 330, 0, 100, 'AcDbSymbolTable', 70, 1, 100, 'AcDbDimStyleTable');
    row('DIMSTYLE', '27', 'A', 'AcDbDimStyleTableRecord', 'Standard');
    this.g(0, 'ENDTAB');
    table('BLOCK_RECORD', '1', [['1F', '*Model_Space', '22'], ['1B', '*Paper_Space', '1E']].map(([h, name, layout]) => () => this.g(0, 'BLOCK_RECORD', 5, h, 330, '1', 100, 'AcDbSymbolTableRecord', 100, 'AcDbBlockTableRecord', 2, name, 340, layout)));
    this.g(0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS');
    for (const [name, record, a, b, paper] of [['*Model_Space', '1F', '20', '21'], ['*Paper_Space', '1B', '1C', '1D', 1]]) {
      this.g(0, 'BLOCK', 5, a, 330, record, 100, 'AcDbEntity'); if (paper) this.g(67, 1); this.g(8, '0', 100, 'AcDbBlockBegin', 2, name, 70, 0, 10, 0, 20, 0, 30, 0, 3, name, 1, '');
      this.g(0, 'ENDBLK', 5, b, 330, record, 100, 'AcDbEntity'); if (paper) this.g(67, 1); this.g(8, '0', 100, 'AcDbBlockEnd');
    }
    this.g(0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
    this.o.push(...entities);
    this.g(0, 'ENDSEC', 0, 'SECTION', 2, 'OBJECTS');
    this.g(0, 'DICTIONARY', 5, 'C', 330, 0, 100, 'AcDbDictionary', 281, 1, 3, 'ACAD_GROUP', 350, 'D', 3, 'ACAD_LAYOUT', 350, '1A', 3, 'ACAD_PLOTSTYLENAME', 350, 'E');
    this.g(0, 'DICTIONARY', 5, 'D', 330, 'C', 100, 'AcDbDictionary', 281, 1);
    this.g(0, 'ACDBDICTIONARYWDFLT', 5, 'E', 330, 'C', 100, 'AcDbDictionary', 281, 1, 3, 'Normal', 350, 'F', 100, 'AcDbDictionaryWithDefault', 340, 'F', 0, 'ACDBPLACEHOLDER', 5, 'F', 330, 'E');
    this.g(0, 'DICTIONARY', 5, '1A', 330, 'C', 100, 'AcDbDictionary', 281, 1, 3, 'Layout1', 350, '1E', 3, 'Model', 350, '22');
    for (const [handle, name, order, record] of [['1E', 'Layout1', 1, '1B'], ['22', 'Model', 0, '1F']]) {
      this.g(0, 'LAYOUT', 5, handle, 330, '1A', 100, 'AcDbPlotSettings', 1, '', 2, 'none_device', 4, '', 6, '', 40, 0, 41, 0, 42, 0, 43, 0, 44, 0, 45, 0, 46, 0, 47, 0, 48, 0, 49, 0, 140, 0, 141, 0, 142, 1, 143, 1, 70, order ? 688 : 1712, 72, 0, 73, 0, 74, 5, 7, '', 75, 16, 147, 1, 148, 0, 149, 0,
        100, 'AcDbLayout', 1, name, 70, 1, 71, order, 10, 0, 20, 0, 11, 420, 21, 297, 12, 0, 22, 0, 32, 0, 14, 0, 24, 0, 34, 0, 15, 0, 25, 0, 35, 0, 146, 0, 13, 0, 23, 0, 33, 0, 16, 1, 26, 0, 36, 0, 17, 0, 27, 1, 37, 0, 76, 0, 330, record);
    }
    this.g(0, 'ENDSEC', 0, 'EOF');
    return this.o.join('\r\n') + '\r\n';
  }
}
const num = (v, p = 6) => { const r = Math.round(v * 10 ** p) / 10 ** p + 0, s = String(r); return s.includes('e') ? r.toFixed(p) : s; };
const turn = a => ((a % 360) + 360) % 360;

/** The curve of a sheet (y down) in the coordinates of a DXF (y up from the lower edge). */
function upright(c, height) {
  const P = p => [p[0], height - p[1]];
  if (c.t === 'line') return { ...c, a: P(c.a), b: P(c.b) };
  if (c.t === 'arc') return { ...c, c: P(c.c), a0: -c.a1, a1: -c.a0 };
  if (c.t === 'ell') return { ...c, c: P(c.c), rot: -c.rot, a0: -c.a1, a1: -c.a0 };
  return { ...c, p: c.p.map(P) };
}

/** Sheets as DXF, in millimetres of the paper; several stand beside each other. */
export function toDxf(sheets) {
  const list = Array.isArray(sheets) ? sheets : [sheets], gap = 50, wide = list.reduce((s, d) => s + d.width + gap, -gap), x = new Dxf([0, 0, wide, Math.max(...list.map(d => d.height))]);
  let left = 0;
  for (const d of list) {
    const by = left, side = c => { const u = upright(c, d.height), P = p => [p[0] + by, p[1]]; return by ? { ...u, ...(u.a ? { a: P(u.a), b: P(u.b) } : u.p ? { p: u.p.map(P) } : { c: P(u.c) }) } : u; }, at = p => [p[0] + by, d.height - p[1]];
    for (const p of d.prims) {
      const colour = COLOURS[p.col]?.aci;
      if (p.k === 'curve') x.curve(side(p.c), STYLES[p.style].layer, colour);
      else if (p.k === 'tri') { const [a, b, c] = p.pts.map(at); x.entity('SOLID', 'THIN', 'AcDbTrace', colour).point(10, a).point(11, b).point(12, c).point(13, c); }
      else x.text(at(p.p), p.text, p.size * 0.72, p.rot || 0, p.anchor, 'TEXT', colour);
    }
    left += d.width + gap;
  }
  return x.file(LAYERS);
}

/**
 * Contours at 1:1 for a laser or water jet: a plain R12 file (every cutter reads it) with lines, arcs and circles; ellipses and free curves become short lines within tol millimetres.
 * The contours follow each other piece by piece, holes first. curves: lines, arcs, ellipses and Béziers of a plane, y up (drawing-geom.js).
 */
export function contourDxf(curves, { layer = '0', tol = 0.01 } = {}) {
  const o = [], g = (...pairs) => { for (let i = 0; i < pairs.length; i += 2) o.push(String(pairs[i]), String(pairs[i + 1])); }, size = c => { const p = c.curves.flatMap(x => polyline(x, 1)), xs = p.map(q => q[0]), ys = p.map(q => q[1]); return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); };
  const all = curves.flatMap(c => polyline(c, 0.1)), lo = [0, 1].map(i => Math.min(...all.map(p => p[i]))), hi = [0, 1].map(i => Math.max(...all.map(p => p[i])));
  g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 9, '$MEASUREMENT', 70, 1, 9, '$EXTMIN', 10, num(lo[0]), 20, num(lo[1]), 30, 0, 9, '$EXTMAX', 10, num(hi[0]), 20, num(hi[1]), 30, 0, 0, 'ENDSEC');
  g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0, 0, 'ENDTAB', 0, 'TABLE', 2, 'LAYER', 70, 1, 0, 'LAYER', 2, layer, 70, 0, 62, 7, 6, 'CONTINUOUS', 0, 'ENDTAB', 0, 'ENDSEC');
  g(0, 'SECTION', 2, 'ENTITIES');
  for (const chain of chainCurves(curves, tol).sort((a, b) => size(a) - size(b))) for (const c of chain.curves) {
    if (c.t === 'line') g(0, 'LINE', 8, layer, 10, num(c.a[0]), 20, num(c.a[1]), 30, 0, 11, num(c.b[0]), 21, num(c.b[1]), 31, 0);
    else if (c.t === 'arc') { g(0, isFull(c) ? 'CIRCLE' : 'ARC', 8, layer, 10, num(c.c[0]), 20, num(c.c[1]), 30, 0, 40, num(c.r)); if (!isFull(c)) g(50, num(turn(deg(c.a0))), 51, num(turn(deg(c.a1)))); }
    else {
      const pts = polyline(c, tol), closed = isFull(c) || Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6;
      if (c.back) pts.reverse();
      g(0, 'POLYLINE', 8, layer, 66, 1, 10, 0, 20, 0, 30, 0, 70, closed ? 1 : 0);
      for (const p of closed ? pts.slice(0, -1) : pts) g(0, 'VERTEX', 8, layer, 10, num(p[0]), 20, num(p[1]), 30, 0);
      g(0, 'SEQEND', 8, layer);
    }
  }
  g(0, 'ENDSEC', 0, 'EOF');
  return o.join('\r\n') + '\r\n';
}
