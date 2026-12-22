/* MatShape – a feature while its dialog is open (the form itself: dialogs.js): made or taken out of the history, previewed with every change, accepted or cancelled. The feature is found by
   its id, never by a number, and what stands around it is what stands there when it is accepted. state.dialog = { feature (a copy that is worked on), isNew, before (the ids of the features
   in front of it), input (the parts, sketches and planes it may use), start (the feature as it was, as text) }; a sketch uses the same. While a form is open, state.picker is asked what the
   pointer means (dialogpick.js), and the handles in the view write into its fields (dialoghandles.js). */

import { buildDialog, startParams, startSizes } from './dialogs.js';
import { DialogHandles } from './dialoghandles.js';
import { DialogPick } from './dialogpick.js';
import { FEATURES } from './model.js';
import { copy, normalize, placeAfter } from './content.js';
import { namesFeature, placesIn, startWith } from './hits.js';
import { check } from './fields.js';
import { cut, debounce, el, icon, readLocal, t, toast, uid, writeLocal } from './util.js';
import { nameProblem } from './variables.js';

/** Features that add, take away or keep a body of their own: it is shown while the dialog is open. */
const TOOLS = ['extrude', 'revolve', 'sweep', 'loft', 'thicken'];
const COARSE = window.matchMedia('(pointer: coarse)');

export function createDialogHost(app) {
  const { root, ui, state, viewport, canEdit } = app;
  let open = null;                    // what belongs to the open form: { ctx, fields, handles }
  let final = readLocal('dialog.final') === true;

  function nextName(type) {
    const base = t('Feature.' + type);
    let n = state.content.features.filter(f => f.type === type).length + 1;
    while (state.content.features.some(f => f.name === `${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  /** A new feature at the rollback bar, with its dialog open; what is selected goes into it (unless preset, values for its parameters, says what it works on). */
  async function create(type, preset) {
    if (!canEdit() || !await app.leave()) return;
    const inView = app.selected.hits(), chosen = inView.length ? inView : app.tree.hits?.() || [];
    if (type === 'sketch') { app.sketch.pickPlane(chosen); return; }
    const { parts, sketches } = state.result;
    if (['fillet', 'chamfer', 'shell', 'draft', 'thread', 'moveface', 'deleteface', 'boolean', 'transform', 'mirror', 'lpattern', 'cpattern', 'split', 'deletepart', 'thicken', 'replaceface', 'curvepattern'].includes(type) && !parts.length) { toast(t('Studio.NeedPart'), 'warning'); return; }
    if (['rib', 'hole'].includes(type) && !sketches.length) { toast(t('Studio.NeedSketchAny'), 'warning'); return; }
    // an extrusion or a revolve can start from a flat face as well
    if (['extrude', 'revolve', 'sweep', 'loft'].includes(type) && !sketches.some(s => s.loops.length || s.entities.length) && (type === 'loft' || !parts.length)) { toast(t('Studio.NeedSketch'), 'warning'); return; }
    openForm({ id: uid('f'), type, name: nextName(type), params: { ...startSizes(FEATURES[type].params(), app.unit()), ...(preset || {}) } }, true, { chosen: Object.values(preset || {}).some(v => v && typeof v === 'object') ? [] : chosen });
  }

  async function edit(id) {
    if (state.dialog?.feature.id === id) return;
    if (!canEdit()) { toast(t('Studio.ReadOnlyHint'), 'info'); return; }
    if (!await app.leave()) return;
    const feature = state.content.features.find(f => f.id === id);
    if (feature) (feature.type === 'sketch' ? app.sketch.open : openForm)(copy(feature), false);
  }

  /** Goes on with a feature that was open when the page was closed. */
  function reopen({ feature, isNew, before }) {
    const there = state.content.features.some(f => f.id === feature.id);
    return (feature.type === 'sketch' ? app.sketch.open : openForm)(feature, isNew && !there, { before, start: '' });
  }

  let opening = 0;

  /** The place of a feature and what it can use: the parts, sketches and planes made by everything in front of it (null: something else was opened meanwhile). */
  async function inputBefore(feature, isNew, before = null) {
    const number = ++opening, { store } = app.saving;
    for (;;) {
      const version = store.content(state.studio.id), content = state.content, there = content.features.findIndex(f => f.id === feature.id);
      const index = there >= 0 ? there : before ? placeAfter(content.features, before) : content.rollback ?? content.features.length;
      if (!isNew && there < 0 && !before) return null;
      const input = await state.kernel.regenerate({ ...content, features: content.features.slice(0, index), rollback: null }, state.model.units);
      if (number === opening && state.mode === 'idle') {
        if (store.content(state.studio.id) === version) return { input, before: content.features.slice(0, index).map(f => f.id) };
        // the list changed while the kernel was at it (somebody else, or a name): ask again
        state.kernel.release(input);
        continue;
      }
      state.kernel.release(input);
      return null;
    }
  }

  async function openForm(feature, isNew, { before, start, chosen = [] } = {}) {
    const found = await inputBefore(feature, isNew, before);
    if (!found) return;
    const { input } = found, features = state.content.features.filter(f => found.before.includes(f.id));
    // one that was open when the page was closed stays as the person had it
    const fresh = isNew && start === undefined;
    let given = chosen;
    if (fresh) {
      const { params, rest } = startWith(feature.type, feature.params, chosen, input);
      given = rest;
      Object.assign(feature.params, params);
      startParams(feature, input, features);
    }
    state.dialog = { feature, isNew, before: found.before, input, start: start ?? '' };
    app.setMode('dialog');
    app.selected.clear();
    ui.dialog.hidden = false;
    ui.empty.hidden = true;
    ui.dialogIcon.replaceChildren(icon(FEATURES[feature.type].icon));
    ui.dialogTitle.replaceChildren(nameField(feature));
    ui.dialogError.hidden = true;
    // features after this one: the view shows the model without them, or with them
    finalSwitch.hidden = isNew || state.content.features.findIndex(f => f.id === feature.id) >= (state.content.rollback ?? state.content.features.length) - 1;
    root.classList.add('is-dialog');
    const picker = state.picker = new DialogPick(viewport, {
      input, params: () => feature.params, say: app.setStatus, planesShown: () => state.planes, places: () => state.result?.places?.[feature.id] || [],
      sketches: () => state.result.sketches.filter(s => app.sketchVisible(s, state.content)).map(s => s.fid),
    });
    const ctx = {
      feature, isNew, input,
      turned: !fresh,   // the direction was the choice of the person, not that of the dialog
      before: features,
      units: state.model.units,
      unit: app.unit(),
      format: state.content.format || 1,
      changed: () => { keepDraft(); open?.handles.update(); schedulePreview(); },
      rebuild: () => { build(); ctx.changed(); },
      pick: field => picker.use(field),
      marked: () => picker.mark(),
      point: refs => picker.point(refs),
      featureName: app.featureName,
      partName: part => app.parts.name(part),
    };
    const build = () => {
      const at = focusPlace();
      const fields = buildDialog(ui.dialogForm, ctx);
      if (open) open.fields = fields;
      picker.begin(fields.first);
      backTo(at);
      return fields;
    };
    open = { ctx, fields: null, handles: new DialogHandles(viewport, ctx, placesIn(input), live) };
    open.fields = build();
    give(given);
    state.dialog.start = start ?? JSON.stringify(feature);
    open.handles.update();
    live();
    focusValue();
  }

  /** What was selected before the tool was chosen goes into the form: to its main field, else to another one that can use it (the path of a sweep, the plane of a mirror), each thing once. */
  function give(hits) {
    const full = new Set(), whole = hits.some(h => h.kind === 'part'), line = h => h.kind === 'edge' || h.kind === 'curve';
    // where the form starts with a single thing (an axis, a point), a flat face is what the next field asks for
    const list = open.fields.first?.once ? [...hits].sort((a, b) => line(b) - line(a) || (b.kind === 'vertex') - (a.kind === 'vertex')) : hits;
    for (const hit of list) {
      // asked for each of them: a form is built again by some of what it takes
      const { first } = open.fields, free = [first, ...open.ctx.fields.filter(f => f !== first)].filter(f => f?.wants(hit) && !f.aside && !full.has(f.key) && !f.node.closest('[hidden]'));
      // beside a whole part a face stands for itself, not for its part
      const field = (whole && hit.kind !== 'part' && free.find(f => !f.byPart)) || free[0];
      if (!field || field.has?.(hit)) continue;
      if (field.once) full.add(field.key);
      field.take(hit);
    }
  }

  /** The name of the feature, in the head of the dialog: a click changes it. */
  function nameField(feature) {
    const input = el('input', { class: 'ms-dialog__name', 'aria-label': t('Dialog.Name'), maxlength: '120', autocomplete: 'off', spellcheck: 'false' });
    input.value = feature.name;
    input.addEventListener('input', () => { feature.name = cut(input.value.trim(), 120) || feature.name; keepDraft(); });
    input.addEventListener('blur', () => { input.value = feature.name; });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); focusValue(); } });
    return input;
  }

  // ---- the keyboard stays where it was when the form is built again --------------------------------------------------------

  const controls = () => [...ui.dialogForm.querySelectorAll('input, select, textarea, button')];
  const focusPlace = () => { const list = controls(), i = list.indexOf(document.activeElement); return i < 0 ? null : { i, key: keyOf(list[i]) }; };
  const keyOf = c => `${c.tagName}/${c.type}/${c.getAttribute('aria-label') || c.closest('.mat-field')?.querySelector('.mat-label')?.textContent || c.textContent}`;
  function backTo(at) {
    if (!at) return;
    const list = controls(), near = [...list].sort((a, b) => Math.abs(list.indexOf(a) - at.i) - Math.abs(list.indexOf(b) - at.i));
    near.find(c => keyOf(c) === at.key && !c.disabled)?.focus({ preventScroll: true });
  }

  /** The number that matters (depth, radius, angle ...) is ready to be typed over: Shift+E, 25, Enter. With a finger nothing gets the focus: the keyboard would cover the view. */
  function focusValue() {
    if (COARSE.matches) { ui.dialog.focus({ preventScroll: true }); return; }
    const { main } = open.fields, field = main?.offsetParent ? main : [...ui.dialogForm.querySelectorAll('input:not([type=checkbox]):not([type=radio])')].find(f => !f.disabled && f.offsetParent);
    (field || ui.dialog).focus({ preventScroll: true });
    field?.select?.();
  }

  // ---- what is shown -------------------------------------------------------------------------------------------------------

  /** The content with the open feature or sketch in its place. */
  function content() {
    const d = state.dialog, c = { ...state.content, features: [...state.content.features] }, feature = copy(d.feature);
    const at = c.features.findIndex(f => f.id === feature.id);
    if (at >= 0) { c.features[at] = feature; return c; }
    const place = placeAfter(c.features, d.before);
    c.features.splice(place, 0, feature);
    if (c.rollback !== null && place <= c.rollback) c.rollback++;
    return c;
  }

  /** Was something done in what is open? */
  function changed() {
    if (!state.dialog) return false;
    if (state.mode === 'sketch') return app.sketch.changed();
    return JSON.stringify(state.dialog.feature) !== state.dialog.start;
  }

  function keepDraft() { const { feature, isNew, before } = state.dialog; app.saving.draft({ feature, isNew, before }); }

  let busy = null, again = false;

  /** Shows the model as the feature makes it now, again as soon as the one before is there (a handle that is pulled). */
  function live() {
    again = true;
    return busy ||= (async () => { while (again && state.mode === 'dialog') { again = false; await preview(); } })().finally(() => { busy = null; });
  }
  const schedulePreview = debounce(live, 120);

  /** A variable gets another name that cannot be (or another one has it): what uses it, and what the configurations say, could not follow. The text key with its arguments, or null. */
  const refused = ({ feature, isNew, start }) => (feature.type === 'variable' && !isNew && feature.params.name !== JSON.parse(start).params.name ? nameProblem(state.content, feature.params.name, feature.id) : null);

  /** Like the model at the feature that is open (what comes after it is not made), or as the whole list makes it (final). True when the feature could be made (also with a warning). */
  async function preview() {
    if (state.mode !== 'dialog') return false;
    const dialog = state.dialog, now = content(), index = now.features.findIndex(f => f.id === dialog.feature.id);
    showTool(now, index);
    if (!await app.regen(now, { keepTree: false, upTo: final ? null : index + 1 }) || state.dialog !== dialog) return false;
    const no = refused(dialog), s = no ? { state: 'error', key: no[0], args: no.slice(1) } : state.result.status[dialog.feature.id], failed = s?.state === 'error';
    ui.dialogError.hidden = !failed && s?.state !== 'warn';
    // a new feature nothing was given to yet has no error: the text says what it needs
    ui.dialogError.classList.toggle('is-warn', s?.state === 'warn' || (dialog.isNew && !changed()));
    if (!ui.dialogError.hidden) ui.dialogError.textContent = t(s.key, ...(s.args || []));
    ui.empty.hidden = true;
    state.picker?.mark();
    return !failed;
  }

  /** The body a feature adds or takes away, over the parts: it is made once more as a part of its own. A cut that goes on for ever is shown where it meets the parts. */
  async function showTool(now, index) {
    const { feature } = state.dialog, op = feature.params.op, { kernel } = state;
    if (!TOOLS.includes(feature.type) || !op || op === 'new') { viewport.setPreview(null); return; }
    const own = { ...now, features: now.features.slice(0, index + 1), rollback: null };
    const endless = op === 'remove' && [feature.params.end, feature.params.second && feature.params.end2].some(e => e === 'all' || e === 'through');
    own.features[index] = { ...feature, params: { ...feature.params, op: endless ? 'intersect' : 'new' } };
    const result = await kernel.regenerate(own, state.model.units, 'tool').catch(() => null);
    if (!result) return;
    if (state.mode === 'dialog' && state.dialog.feature === feature && feature.params.op === op) {
      const before = new Set(state.dialog.input.parts.map(p => p.meshId)), bodies = result.parts.filter(p => (endless ? !before.has(p.meshId) : p.id === feature.id || p.id.startsWith(feature.id + '.')));
      viewport.setPreview(bodies.length ? { meshes: bodies.map(p => p.mesh), kind: op === 'add' ? 'add' : op === 'remove' ? 'remove' : 'new' } : null);
    }
    kernel.release(result);
  }

  /** Shows what the whole list makes while a feature in the middle is open, or the model at this feature. */
  function setFinal(on) {
    final = on;
    writeLocal('dialog.final', on);
    if (state.mode === 'dialog') live();
  }

  // ---- the end -------------------------------------------------------------------------------------------------------------

  function accept() {
    if (state.mode !== 'dialog') return;
    if (!state.dialog.isNew && !changed()) { cancel(); return; }
    if (refused(state.dialog)) { live(); return; }
    state.content = normalize(content());
    close();
    app.closed(true);
  }

  function cancel() {
    if (state.mode !== 'dialog') return;
    close();
    app.closed(true);
  }

  /** Something else is about to begin (app.leave). */
  async function leave() {
    const dialog = state.dialog;
    // an existing feature nothing was changed in
    if (!dialog.isNew && !changed()) { cancel(); return true; }
    schedulePreview.cancel();
    if (await preview()) { accept(); return true; }
    if (state.dialog !== dialog) return state.mode === 'idle';
    // a new one that was only opened and cannot be made yet
    if (!changed()) { cancel(); return true; }
    const drop = await window.MatUi.confirm(t('Dialog.Leave.Text', dialog.feature.name, ui.dialogError.textContent), { title: t('Dialog.Leave.Title'), ok: t('Dialog.Leave.Drop'), cancel: t('Dialog.Leave.Stay'), danger: true });
    if (!drop) return false;
    cancel();
    return true;
  }

  function close() {
    schedulePreview.cancel();
    open.handles.close();
    open = null;
    state.picker.close();
    state.picker = null;
    viewport.setPreview(null);
    state.kernel.release(state.dialog.input);
    state.dialog = null;
    app.setMode('idle');
    app.saving.draft(null);
    // the keys go on to the view, not to nowhere
    if (ui.dialog.contains(document.activeElement)) viewport.canvas.focus({ preventScroll: true });
    ui.dialog.hidden = true;
    ui.dialogForm.replaceChildren();
    root.classList.remove('is-dialog');
    app.setStatus('');
  }

  ui.dialog.tabIndex = -1;
  ui.dialog.querySelector('[data-dialog-ok]').addEventListener('click', accept);
  ui.dialog.querySelector('[data-dialog-cancel]').addEventListener('click', cancel);
  const finalSwitch = check(t('Dialog.Final'), final, setFinal);
  finalSwitch.classList.add('ms-dialog__final');
  ui.dialog.querySelector('.ms-dialog__foot').append(finalSwitch);
  ui.dialog.querySelector('[data-dialog-help]').addEventListener('click', () => {
    if (state.dialog) window.MatUi.alert(t('Help.' + state.dialog.feature.type), { title: t('Feature.' + state.dialog.feature.type), icon: 'help-circle' });
  });
  ui.dialogForm.addEventListener('submit', e => { e.preventDefault(); accept(); });
  // Enter accepts from everywhere but a button that was reached with Tab (it is pressed) and an open list (its entry is taken); a button that was clicked has done its work
  let clicked = null;
  ui.dialogForm.addEventListener('click', e => { clicked = e.detail > 0 && e.target.closest('button') ? document.activeElement : null; });
  ui.dialog.addEventListener('focusout', () => { clicked = null; });
  const isOpen = list => { try { return list.matches(':open'); } catch { return false; } };
  ui.dialog.addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    const { target } = e, enters = target.tagName === 'INPUT' || (target.tagName === 'SELECT' && !isOpen(target)) || target === clicked;
    if (e.key === 'Enter' && enters) { e.preventDefault(); e.stopPropagation(); accept(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
  });

  /** After a click in the view was taken: the number can be typed at once. */
  function picked() { if (state.mode === 'dialog' && open?.fields.main?.offsetParent) focusValue(); }

  /** Does the open feature work with this sketch? It is shown while the dialog is open, although it is used. */
  const uses = fid => { const p = state.mode === 'dialog' && state.dialog.feature.params; return !!p && namesFeature(p, fid); };

  return { create, edit, reopen, inputBefore, content, changed, preview, accept, cancel, leave, nextName, picked, uses };
}
