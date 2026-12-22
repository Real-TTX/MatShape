/* MatShape – how parts look, in the panel of the properties: the colour (a palette and any other), see-through, metal and roughness, and the colour of single faces that are chosen in the
   view. A slider shows what it does while it is dragged and becomes one step when it is let go. While the pointer is here the marks of the selection are taken off the model: they would cover
   the very colours that are chosen. */

import { PART_COLORS, SURFACE } from './part-look.js';
import { PLAIN } from './view-materials.js';
import { el, icon, t, uid } from './util.js';

const PALETTE = [...PART_COLORS, '#f1f3f5', '#8b9096', '#2f3338', '#d9443f', '#ec8a35', '#f0c330', '#3cb764', '#3b78d8'];
/** The sliders: what they are called and which way they go (a part is as opaque as its slider, as rough as its slider). */
const SLIDERS = [['opacity', 5], ['metalness', 0], ['roughness', 0]];

export function createPaint(app) {
  const { state, viewport, canEdit } = app, { parts } = app;
  let onFaces = true;                 // with chosen faces: their colour, or the look of the whole part
  let bare = false, mouse = null;     // bare: the marks are off; mouse: where the pointer was seen last (the section is built anew under it, :hover does not know that yet)

  // ---- seeing the colours as they are ----------------------------------------------------------------------------------------

  function unmark() { bare = true; viewport.setSelection([]); viewport.setSelected([]); }
  function remark() { if (!bare) return; bare = false; if (state.kind === 'studio' && state.mode !== 'sketch') app.selected.draw(); }

  /** The pointer over the colours: the marks are off as long as it is there (a finger: until it touches something else). */
  function watch(box) {
    box.addEventListener('pointerenter', () => { if (app.selected.count) unmark(); });
    box.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !e.buttons) remark(); });
  }
  document.addEventListener('pointermove', e => { mouse = [e.clientX, e.clientY]; }, { capture: true, passive: true });
  document.addEventListener('pointerdown', e => { if (bare && !e.target.closest?.('.ms-look, .ms-colorinput')) remark(); }, true);

  // ---- the colours -----------------------------------------------------------------------------------------------------------

  const picker = el('input', { type: 'color', class: 'ms-colorinput', tabindex: '-1', 'aria-hidden': 'true' });
  document.body.append(picker);

  /** The palette. now: the colours there are (one of them: it is marked), apply(colour), attempt(colour): shown only. */
  function colours(now, caption, apply, attempt) {
    const one = now.length === 1 ? now[0].toLowerCase() : null, listed = PALETTE.includes(one), group = el('div', { class: 'ms-palette', role: 'group', 'aria-label': caption });
    for (const c of PALETTE) {
      const b = el('button', { type: 'button', class: 'ms-palette__color', 'aria-label': `${caption} ${c}`, 'aria-pressed': String(c === one), 'data-key': 'color-' + c });
      b.style.setProperty('--ms-color', c);
      b.addEventListener('click', () => apply(c));
      group.append(b);
    }
    const other = el('button', { type: 'button', class: 'ms-palette__other mat-btn mat-btn--secondary mat-btn--sm', 'aria-pressed': String(!!one && !listed), 'data-key': 'color-other' }, icon('palette'), el('span', null, t('Props.Color.Other')));
    if (one && !listed) { const dot = el('span', { class: 'ms-swatch', 'aria-hidden': 'true' }); dot.style.backgroundColor = one; other.firstChild.replaceWith(dot); }
    other.addEventListener('click', () => {
      const tab = state.studio.id;
      picker.value = one || now[0] || PALETTE[0];
      picker.oninput = () => state.studio.id === tab && attempt(picker.value);
      picker.onchange = () => state.studio.id === tab && apply(picker.value);
      picker.click();
    });
    return [group, other];
  }

  /** A value between 0 and 1. values: those of the parts. */
  function slider(key, least, ids, values) {
    const id = uid('l'), mixed = values.some(v => v !== values[0]), now = Math.round(values.reduce((s, v) => s + v, 0) / values.length * 100);
    const out = el('output', { class: 'ms-look__value mat-mono', for: id }, mixed ? t('Props.Different') : `${now} %`);
    const input = el('input', { type: 'range', class: 'mat-range', id, min: least, max: 100, step: 1, value: now, disabled: !canEdit(), 'data-key': key });
    const fill = () => input.style.setProperty('--mat-range', `${(input.value - least) / (100 - least) * 100}%`);
    fill();
    input.addEventListener('input', () => { fill(); out.textContent = `${input.value} %`; parts.tryOn(ids, { [key]: input.value / 100 }); });
    input.addEventListener('change', () => parts.dressed(ids, { [key]: input.value / 100 }));
    return el('div', { class: 'ms-look__slider' }, el('label', { class: 'mat-label', for: id }, t('Props.' + key)), out, input);
  }

  const small = (text, sign, act) => { const b = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm ms-look__back' }, icon(sign), el('span', null, text)); b.addEventListener('click', act); return b; };

  /** The section. about: { parts, faces: Map part -> names of the chosen faces }. */
  function render(about) {
    const list = about.parts, ids = list.map(p => p.id), box = el('div', { class: 'ms-look' }), edit = canEdit(), count = [...about.faces.values()].reduce((n, names) => n + names.length, 0);
    watch(box);
    if (count && edit) {
      const seg = el('div', { class: 'mat-seg ms-seg', role: 'group', 'aria-label': t('Props.Look') });
      for (const [on, text] of [[true, t(count === 1 ? 'Props.Face' : 'Props.Faces', count)], [false, t(ids.length === 1 ? 'Props.WholePart' : 'Props.WholeParts', ids.length)]]) {
        const b = el('button', { type: 'button', class: 'mat-seg__btn', 'aria-pressed': String(on === onFaces) }, text);
        b.addEventListener('click', () => { onFaces = on; app.side.update(); });
        seg.append(b);
      }
      box.append(seg);
      if (onFaces) { box.append(...faceColours(about)); return box; }
    }
    if (edit) box.append(...colours([...new Set(list.map(p => p.color))], t('Part.Color'), c => parts.dressed(ids, { color: c }), c => parts.tryOn(ids, { color: c })));
    const surface = p => ({ ...PLAIN, ...p.appearance });
    box.append(...SLIDERS.map(([key, least]) => slider(key, least, ids, list.map(p => surface(p)[key]))));
    if (!edit) return box;
    const said = p => state.content.parts[p.id], own = list.some(p => ['color', ...SURFACE].some(key => said(p)?.[key] !== undefined)), painted = list.filter(p => p.faceColors);
    if (own) box.append(small(t('Props.Reset'), 'undo', () => parts.dressed(ids, Object.fromEntries(['color', ...SURFACE].map(key => [key, undefined])))));
    if (painted.length) box.append(small(t('Props.Face.ResetAll'), 'face', () => parts.painted(new Map(painted.map(p => [p.id, null])), null)));
    return box;
  }

  /** The colour of the chosen faces, stored by their names, so that it goes with them when the model changes. */
  function faceColours({ parts: list, faces }) {
    const now = [], painted = [];
    for (const p of list) for (const name of faces.get(p.id) || []) { const c = p.faceColors?.[name]; now.push(c || p.color); if (c) painted.push(name); }
    const out = colours([...new Set(now)], t('Props.Face.Color'), c => parts.painted(faces, c), c => parts.tryOn(null, c, faces));
    if (painted.length) out.push(small(t('Props.Face.Reset'), 'undo', () => parts.painted(faces, null)));
    return out;
  }

  return { render, /** After the panel was filled again: the marks stay off while the pointer is still here. */ settle() { if (bare && mouse && document.elementFromPoint(...mouse)?.closest('.ms-look')) unmark(); else remark(); }, closed: remark };
}
