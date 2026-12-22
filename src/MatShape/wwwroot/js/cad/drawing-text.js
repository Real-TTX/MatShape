/* MatShape – the lettering of a drawing: how wide a text is (Helvetica), numbers with sensible places for their unit, and the signs of drawings that no standard font has
   (counterbore, countersink, depth, the signs of the geometric tolerances): those are drawn as lines, so they look the same on the screen, in a PDF and in a DXF. No DOM. */

// the widths of Helvetica (1/1000 em, characters 32 … 126)
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...Array(10).fill(556), 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WIDTH = new Map(HELV.map((w, i) => [String.fromCharCode(32 + i), w]));
for (const [ch, w] of Object.entries({ 'Ø': 778, 'ø': 611, '°': 400, '±': 584, '×': 584, '–': 556, '—': 1000, '·': 278, 'µ': 556, 'ß': 611, '…': 1000, '²': 333, '³': 333, '•': 350 })) WIDTH.set(ch, w);
const widthOfChar = ch => WIDTH.get(ch) ?? WIDTH.get(ch.normalize('NFD')[0]) ?? 556;

/**
 * The signs, in units of the size of the text, y up from the base line: w (how far the text goes on), l: strokes [x0, y0, x1, y1 …], c: circles [x, y, r], a: arcs [x, y, r, from, to] in degrees,
 * f: filled triangles.
 */
const SIGNS = {
  '⌴': { w: 0.9, l: [[0.08, 0.62, 0.08, 0.08, 0.78, 0.08, 0.78, 0.62]] },
  '⌵': { w: 0.9, l: [[0.08, 0.66, 0.43, 0.08, 0.78, 0.66]] },
  '↧': { w: 0.8, l: [[0.08, 0.68, 0.68, 0.68], [0.38, 0.68, 0.38, 0.2]], f: [[0.22, 0.34, 0.54, 0.34, 0.38, 0.02]] },
  '⏤': { w: 1, l: [[0.1, 0.36, 0.9, 0.36]] },
  '⏥': { w: 1, l: [[0.05, 0.12, 0.65, 0.12, 0.95, 0.6, 0.35, 0.6, 0.05, 0.12]] },
  '○': { w: 0.9, c: [[0.45, 0.36, 0.32]] },
  '⌭': { w: 1, c: [[0.5, 0.36, 0.22]], l: [[0.08, 0.04, 0.42, 0.68], [0.58, 0.04, 0.92, 0.68]] },
  '⌒': { w: 1, a: [[0.5, 0.12, 0.42, 0, 180]] },
  '⌓': { w: 1, a: [[0.5, 0.12, 0.42, 0, 180]], l: [[0.08, 0.12, 0.92, 0.12]] },
  '⫽': { w: 0.9, l: [[0.08, 0.04, 0.48, 0.68], [0.42, 0.04, 0.82, 0.68]] },
  '⟂': { w: 1, l: [[0.08, 0.06, 0.92, 0.06], [0.5, 0.06, 0.5, 0.7]] },
  '∠': { w: 1, l: [[0.92, 0.06, 0.08, 0.06, 0.8, 0.66]] },
  '⌖': { w: 1, c: [[0.5, 0.36, 0.24]], l: [[0.5, -0.02, 0.5, 0.74], [0.12, 0.36, 0.88, 0.36]] },
  '◎': { w: 0.9, c: [[0.45, 0.36, 0.34], [0.45, 0.36, 0.18]] },
  '⌯': { w: 1, l: [[0.1, 0.36, 0.9, 0.36], [0.26, 0.56, 0.74, 0.56], [0.26, 0.16, 0.74, 0.16]] },
  '↗': { w: 0.9, l: [[0.12, 0.06, 0.6, 0.54]], f: [[0.76, 0.7, 0.46, 0.58, 0.64, 0.4]] },
  '⌰': { w: 1.3, l: [[0.12, 0.06, 0.52, 0.46], [0.56, 0.06, 0.96, 0.46], [0.12, 0.06, 0.56, 0.06]], f: [[0.68, 0.62, 0.38, 0.5, 0.56, 0.32], [1.12, 0.62, 0.82, 0.5, 1, 0.32]] },
  'Ⓜ': { w: 1, c: [[0.5, 0.36, 0.42]], t: 'M' },
  'Ⓛ': { w: 1, c: [[0.5, 0.36, 0.42]], t: 'L' },
  'Ⓟ': { w: 1, c: [[0.5, 0.36, 0.42]], t: 'P' },
};

/** How wide a text is, in the unit of its size. */
export const widthOf = (s, size, bold = false) => [...String(s)].reduce((w, ch) => w + (SIGNS[ch] ? SIGNS[ch].w * 1000 : widthOfChar(ch) * (bold ? 1.06 : 1)), 0) / 1000 * size;

/**
 * Writes a text at p on the sheet. put(prim) takes what it is made of: { k: 'text', … } and { k: 'curve', c, style: 'sign' }, { k: 'tri', pts }. anchor: start | middle | end;
 * rot: degrees, counter-clockwise.
 */
export function write(put, p, s, size, { anchor = 'start', rot = 0, bold = false, muted = false } = {}) {
  const runs = [];
  for (const ch of String(s)) { if (SIGNS[ch]) runs.push({ sign: SIGNS[ch], ch }); else if (runs.length && runs[runs.length - 1].text !== undefined) runs[runs.length - 1].text += ch; else runs.push({ text: ch }); }
  const words = (at, text, a) => put({ k: 'text', p: at, text, size, anchor: a, ...(rot ? { rot } : {}), ...(bold ? { bold } : {}), ...(muted ? { muted } : {}) });
  if (runs.every(r => r.text !== undefined)) { if (runs.length) words(p, runs[0].text, anchor); return; }
  const turn = rot * Math.PI / 180, u = [Math.cos(turn), -Math.sin(turn)], v = [-Math.sin(turn), -Math.cos(turn)], whole = widthOf(s, size, bold);
  let x = anchor === 'middle' ? -whole / 2 : anchor === 'end' ? -whole : 0;
  const at = (a, b) => [p[0] + u[0] * (x + a * size) + v[0] * b * size, p[1] + u[1] * (x + a * size) + v[1] * b * size];
  for (const r of runs) {
    if (r.text !== undefined) {
      // blanks at the start of a text get lost in an SVG: the text starts after them
      const word = r.text.trimStart(), blank = widthOf(r.text.slice(0, r.text.length - word.length), size, bold);
      if (word) words(at(blank / size, 0), word, 'start');
      x += widthOf(r.text, size, bold);
      continue;
    }
    const { sign } = r, curve = c => put({ k: 'curve', c, style: 'sign' });
    for (const l of sign.l || []) for (let i = 0; i + 3 < l.length; i += 2) curve({ t: 'line', a: at(l[i], l[i + 1]), b: at(l[i + 2], l[i + 3]) });
    for (const [cx, cy, rad] of sign.c || []) curve({ t: 'arc', c: at(cx, cy), r: rad * size, a0: 0, a1: Math.PI * 2 });
    for (const [cx, cy, rad, a, b] of sign.a || []) curve({ t: 'arc', c: at(cx, cy), r: rad * size, a0: -(b + rot) * Math.PI / 180, a1: -(a + rot) * Math.PI / 180 });
    for (const f of sign.f || []) put({ k: 'tri', pts: [at(f[0], f[1]), at(f[2], f[3]), at(f[4], f[5])] });
    if (sign.t) put({ k: 'text', p: at(0.5, 0.15), text: sign.t, size: size * 0.6, anchor: 'middle', ...(rot ? { rot } : {}) });
    x += sign.w * size;
  }
}

/** The box of a text on the sheet, for finding it with the pointer: its middle, half width, half height, turn. */
export function textBox(p) {
  const w = widthOf(p.text, p.size, p.bold), a = (p.rot || 0) * Math.PI / 180, x = p.anchor === 'middle' ? 0 : p.anchor === 'end' ? -w / 2 : w / 2, y = p.size * 0.36;
  return { c: [p.p[0] + Math.cos(a) * x - Math.sin(a) * y, p.p[1] - Math.sin(a) * x - Math.cos(a) * y], w: w / 2, h: p.size * 0.5, rot: a };
}

/** A text made to fit into a width: { text, size } – smaller first, then cut off. */
export function fitted(s, size, width, bold = false) {
  let text = String(s ?? ''), w = widthOf(text, size, bold);
  if (w <= width) return { text, size };
  const small = Math.max(size * 0.62, size * width / w);
  while (text.length > 1 && widthOf(text + '…', small, bold) > width) text = text.slice(0, -1);
  return { text: text === String(s) || widthOf(String(s), small, bold) <= width + 1e-9 ? String(s) : text.trimEnd() + '…', size: small };
}

/** A text in lines that are no wider than width. */
export function wrapped(s, size, width) {
  const out = [];
  for (const part of String(s ?? '').split(/\r?\n/)) {
    let line = '';
    for (const word of part.split(' ')) { const next = line ? `${line} ${word}` : word; if (line && widthOf(next, size) > width) { out.push(line); line = word; } else line = next; }
    out.push(line);
  }
  return out;
}

// ---- numbers -------------------------------------------------------------------------------------------------------------------------------------------------

const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 };
/** So many places say about the same in every unit: a hundredth of a millimetre. */
export const PLACES = { mm: 2, cm: 3, in: 3, m: 5 };
export const DIMENSION_UNITS = Object.keys(UNITS);
/** What a new tolerance starts with: about a tenth of a millimetre. */
export const USUAL = { mm: 0.1, cm: 0.01, in: 0.005, m: 0.0001 };

/** The unit of the dimensions: the one of the model, but millimetres where a model is made in metres (a drawing with 0.0127 in it is read wrong). */
export const dimensionUnit = (chosen, model) => (UNITS[chosen] ? chosen : model === 'm' || !UNITS[model] ? 'mm' : model);

/** How numbers are written on a sheet: { unit, places, length(mm, places?), angle(degrees), raw(value, places), typed(value, unit) = a tolerance that was typed in that unit }. */
export function numbers({ unit = 'mm', places = null, lang = 'en' } = {}) {
  const most = Number.isInteger(places) ? places : PLACES[unit];
  const raw = (v, p = most) => (Number.isFinite(v) ? (Math.abs(v) < 0.5 * 10 ** -p ? 0 : v).toLocaleString(lang, { maximumFractionDigits: p, useGrouping: false }) : '–');
  // one place more than the dimensions have, and never less than two digits: a small tolerance must not become none
  const typed = (v, from) => { if (!v || !UNITS[from] || from === unit) return v; const w = v * UNITS[from] / UNITS[unit], short = Number(w.toFixed(PLACES[unit] + 1)); return Math.abs(short) >= 10 ** -PLACES[unit] ? short : Number(w.toPrecision(2)); };
  return { unit, places: most, raw, typed, length: (mm, p = most) => raw(mm / UNITS[unit], Number.isInteger(p) ? p : most), toMm: v => v * UNITS[unit], angle: (deg, p = 2) => raw(deg, Number.isInteger(p) ? p : 2) + '°' };
}
