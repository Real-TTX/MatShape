/* MatShape – a text in a sketch: an anchor (a construction point at the left end of its baseline that carries the words, their height, their font and how they are turned) and the outlines of
   its letters as fixed curves (of: the anchor). The anchor can be dragged and dimensioned like any point, and the outlines go with it; the words can be changed later. The outlines are traced
   from the fonts of the browser and kept with the sketch, so a model looks the same on every computer. */

import { curvesAlong, moved } from './sketchtools.js';
import { simplify, traceMask } from './imagetrace.js';

export const FONTS = { sans: '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'Consolas, "Roboto Mono", Menlo, monospace' };

/** The outlines of every text at the place of its anchor: an anchor that was moved (dragged, by a dimension) takes them along. No DOM; for the kernel too. */
export function settleTexts(entities) {
  const ways = new Map();
  for (const e of entities) if (e.text && e.text.at && (e.text.at[0] !== e.p[0] || e.text.at[1] !== e.p[1])) ways.set(e.id, [e.p[0] - e.text.at[0], e.p[1] - e.text.at[1]]);
  if (!ways.size) return entities;
  return entities.map(e => (ways.has(e.id) ? { ...e, text: { ...e.text, at: [...e.p] } } : ways.has(e.of) ? { ...moved(e, { move: ways.get(e.of) }), id: e.id } : e));
}

/** The outlines of a text (curves without ids) with its baseline from the origin to the right; the capitals are as high as asked. */
function textCurves({ value, height, font = 'sans' }) {
  const px = 360, pad = 30, face = `600 ${px}px ${FONTS[font] || FONTS.sans}`, canvas = document.createElement('canvas');
  const pen = () => { const g = canvas.getContext('2d', { willReadFrequently: true }); g.font = face; return g; };
  const w = Math.min(16000, Math.ceil(pen().measureText(value).width) + 2 * pad), h = Math.ceil(px * 1.45), base = Math.round(px * 1.1);
  canvas.width = w;
  canvas.height = h;
  const g = pen();
  g.fillText(value, pad, base);
  const data = g.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 127 ? 1 : 0;
  const k = height / (px * 0.71), to = q => [(q[0] - pad) * k, (base - q[1]) * k];
  return traceMask(mask, w, h).map(l => simplify(l, 1.4)).filter(l => l.length >= 3).flatMap(l => curvesAlong(l.map(to), true));
}

/** A text as entities: the anchor first. id: of an anchor that is there already. */
export function textEntities(text, at, newId, id = newId()) {
  const how = { turn: (text.turn || 0) * Math.PI / 180, move: at };
  return [{ id, t: 'point', p: [...at], cons: true, text: { ...text, at: [...at] } }, ...textCurves(text).map(c => ({ ...moved({ ...c, id }, how), id: newId(), use: true, of: id }))];
}

/** Copies and moved things: where the texts in them belong now. names: old id -> new id, how: { turn, scale } of what was done. */
export function followTexts(entities, names, { turn = 0, scale = 1 } = {}) {
  const made = new Set(names.values());
  return entities.map(e => {
    if (!made.has(e.id)) return e;
    if (e.text) return { ...e, text: { ...e.text, height: e.text.height * scale, turn: (e.text.turn || 0) + turn * 180 / Math.PI, at: [...e.p] } };
    return e.of ? { ...e, of: names.get(e.of) ?? e.of } : e;
  });
}
