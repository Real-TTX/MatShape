/* MatShape – the parts of the open Part Studio: names, numbers and looks as the content has them (part-look.js), which of them are chosen, and which are shown. The list at the left is
   part-list.js, the panel with material, mass and appearance part-props.js. A change of the looks never needs the kernel: what a part falls back to when it has no name or colour of its own
   is learned from its results, and only a part whose fallback was not seen yet makes it run again. */

import { colourOf, dress, featureOf, keepNumbers, lookOf, paint } from './part-look.js';
import { createPartList } from './part-list.js';
import { cut, el, icon, t } from './util.js';

export function createParts(app) {
  const { $, state, viewport, canEdit } = app;

  const partsNow = () => state.result?.parts || [];
  const find = id => partsNow().find(p => p.id === id) || null;
  const name = part => part.name || t('Part.Default', part.number);
  const all = () => partsNow().map(p => p.id);

  // ---- how a part looks ----------------------------------------------------------------------------------------------------

  /** Of every part what the kernel alone knows: the name and the colour its feature gave it (null: none, undefined: not seen, because the part has its own). */
  let made = new Map();
  /** The numbers of the parts in the last model that was made of what is stored (not of a feature that is just open). */
  let numbers = new Map();

  /** A body can be called after its feature ("Bracket 2"). */
  const baseName = (content, id) => (featureOf(id) === id ? null : content.parts?.[featureOf(id)]?.name || null);

  /** What the content says about the looks of a part; what its feature brought along (the material of a derived part) counts where it says nothing. */
  const looks = (content, p) => { const own = lookOf(content, p.id); return { ...own, material: own.material ?? p.given?.material ?? null, density: own.density ?? p.given?.density ?? null }; };

  /** Takes in a result of the kernel: what its parts fall back to, and everything the content says about their looks. */
  function learn(result, content) {
    made = new Map(result.parts.map(p => {
      const own = content.parts?.[p.id] || {};
      return [p.id, { base: baseName(content, p.id), name: own.name ? undefined : p.name || null, color: own.color ? undefined : p.color === colourOf(content, p.id, p.number) ? null : p.color }];
    }));
    for (const p of result.parts) Object.assign(p, looks(content, p));
    if (content === state.content) numbers = new Map(result.parts.map(p => [p.id, p.number]));
  }

  /** Gives the parts of a result the names and looks of a content. False when only the kernel can say them. */
  function relook(result, content) {
    const next = result.parts.map(p => {
      const own = content.parts?.[p.id] || {}, seen = made.get(p.id);
      const called = own.name || (seen?.base === baseName(content, p.id) ? seen.name : undefined), color = own.color || (seen?.color === undefined ? undefined : colourOf(content, p.id, p.number, seen.color));
      return called === undefined || color === undefined || (own.n ?? p.number) !== p.number ? null : { name: called, color, ...looks(content, p) };
    });
    if (next.includes(null)) return false;
    result.parts.forEach((p, i) => Object.assign(p, next[i]));
    return true;
  }

  /** Changes the looks of some parts (patch: see part-look.js) or of faces (Map part -> names of faces, null: all of the part), as one step. */
  const dressed = (ids, patch) => app.change(c => dress(c, ids, patch, all()));
  const painted = (faces, colour) => app.change(c => paint(c, faces, colour, all()));

  /** Shows such a change without keeping it, while a slider is dragged or the colour picker is open; without one: how it is. */
  function tryOn(ids = null, patch = null, faces = null) {
    const content = app.shown(), draft = { ...content, parts: structuredClone(content.parts) };
    if (faces) paint(draft, faces, patch, all()); else if (ids) dress(draft, ids, patch, all());
    if (state.result && state.kind === 'studio' && relook(state.result, draft)) viewport.setParts(state.result.parts, state.hidden);
  }

  /** Another name; an empty one: the number again. */
  function rename(id, text) {
    const next = cut(text.trim(), 120);
    return app.change(c => {
      const own = { ...c.parts[id] };
      if (next) own.name = next; else delete own.name;
      if (Object.keys(own).length) c.parts[id] = own; else delete c.parts[id];
    });
  }

  // ---- choosing ------------------------------------------------------------------------------------------------------------

  /** Chooses parts, and nothing else. */
  function selectAll(ids) {
    app.selected.clear();
    state.selection = new Set(ids);
    app.selected.draw();
    list.render();
  }

  /** A click on a part of the list; add: to the ones that are chosen (or away from them). An open dialog takes it into its field. */
  function select(id, add) {
    if (state.mode === 'dialog') { state.picker.offer({ kind: 'part', part: id, ref: { part: id } }); return; }
    if (!add) { selectAll(state.selection.has(id) && app.selected.count === 1 ? [] : [id]); return; }
    if (!state.selection.delete(id)) state.selection.add(id);
    app.selected.draw();
    list.render();
  }

  // ---- showing and hiding --------------------------------------------------------------------------------------------------

  /** While some parts are looked at alone: what was hidden before. It comes back when that ends, so nothing of it is kept on the device. */
  let before = null;
  const pill = el('div', { class: 'ms-alone', role: 'status', hidden: true }), said = el('span', { class: 'ms-alone__text' });
  const back = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm' }, t('Part.Alone.End'));
  pill.append(icon('eye'), said, back);
  back.addEventListener('click', () => endAlone());
  $('.ms-view').append(pill);

  function hide(ids) {
    state.hidden = ids;
    if (!before) app.saving.keepHidden();
    viewport.setHidden(state.hidden);
    list.render();
    if (state.section) app.section.update();
  }

  function toggleHidden(id) {
    const next = new Set(state.hidden);
    if (!next.delete(id)) next.add(id);
    hide(next);
  }

  const others = ids => { const kept = new Set([ids].flat()); return new Set(all().filter(id => !kept.has(id))); };

  /** Only these parts (an id or several) are shown until the person is done with them; then everything is as it was. */
  function isolate(ids) {
    const kept = [ids].flat();
    before ||= state.hidden;
    said.textContent = kept.length === 1 ? t('Part.Alone', name(find(kept[0]))) : t('Part.Alone.Count', kept.length);
    pill.hidden = false;
    hide(others(kept));
  }

  function endAlone() {
    if (!before) return;
    const was = before;
    before = null;
    pill.hidden = true;
    hide(was);
  }

  /** The others are hidden, and stay hidden. */
  function hideOthers(ids) { endAlone(); hide(others(ids)); }
  /** Exactly these are hidden (a view that is kept with a name). */
  function setHidden(ids) { before = null; pill.hidden = true; hide(new Set(ids)); }
  function showAll() { setHidden([]); }

  /** The chosen parts, and those of chosen faces and edges, are hidden. */
  function hideSelected() {
    const ids = new Set(app.selected.hits().map(h => h.part).filter(Boolean));
    if (!ids.size) return;
    app.selected.clear();
    hide(new Set([...state.hidden, ...ids]));
  }

  /** Another tab is opened: nothing of the one before counts any more. */
  function forget() { made = new Map(); numbers = new Map(); before = null; pill.hidden = true; list.forget(); }

  /** Opens the panel with material, mass and appearance (for these parts). */
  function properties(ids = null) { if (ids) selectAll([ids].flat()); app.side.show('props'); }

  const list = createPartList(app, { find, name, select, selectAll, toggleHidden, isolate, hideOthers, showAll, rename, dressed, tryOn, properties });

  return {
    render: list.render, name, find, select, selectAll, toggleHidden, isolate, endAlone, isAlone: () => !!before, hideOthers, setHidden, showAll, hideSelected, learn, relook, forget, rename, dressed, painted, tryOn, properties,
    /** Renames a part in the list, in its place. */
    edit: list.edit,
    /** The content is about to change: parts without a name keep the numbers they are shown with (part-look.js). */
    keepNumbers: content => canEdit() && keepNumbers(content, numbers),
    /** The same for a content that is only looked at: a copy with the numbers in it. */
    numbered(content) { const out = { ...content, parts: { ...content.parts } }; keepNumbers(out, numbers); return out; },
  };
}
