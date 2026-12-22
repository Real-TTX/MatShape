/* MatShape – a sketch while it is open (the drawing itself: sketcher.js): choosing its plane, the view and the tools around it, finishing and cancelling, and the parts that follow every
   change of it live. state.dialog holds it like an open feature (dialoghost.js). */

import { Sketcher } from './sketcher.js';
import { renameIn, renaming } from './renames.js';
import { STANDARD_PLANES } from './geom.js';
import { curvesAlong } from './sketchtools.js';
import { DialogPick } from './dialogpick.js';
import { intoPlane } from './planes.js';
import { normalize } from './content.js';
import { el, t, toast, uid } from './util.js';

export function createSketchHost(app) {
  const { root, $, ui, state, viewport } = app;

  const sketcher = new Sketcher(viewport, { root: ui.sketchPanel, title: $('[data-sketch-title]'), summary: $('[data-sketch-summary]'), body: $('[data-sketch-body]') }, ui.sketchTools, {
    status: app.setStatus,
    hud: app.showHud,
    toast,
    // like OnShape: every change of the sketch (a value, a constraint, a drag) rebuilds the parts at once, not only when the sketch is accepted
    changed: () => live(),
    take: kind => modelCurves(kind),
  });

  // ---- the plane -----------------------------------------------------------------------------------------------------------

  /** Asks for the plane of a new sketch; one that is already chosen is taken at once. */
  function pickPlane(chosen = []) {
    const field = {
      hint: t('Sketch.PickPlane'), marks: () => [], activate() {},
      wants: h => h.kind === 'plane' || (h.kind === 'face' && h.flat),
      take: h => startOn(h.kind === 'plane' ? h.ref : { kind: 'face', ...h.ref, frame: h.frame }),
    };
    if (chosen.length === 1 && field.wants(chosen[0])) { app.selected.clear(); field.take(chosen[0]); return; }
    app.selected.clear();
    app.setMode('pickplane');
    state.picker = new DialogPick(viewport, { input: state.result, params: () => ({}), sketches: () => [], say() {}, planesShown: () => state.planes, hidden: state.hidden });
    state.picker.begin(field);
    root.classList.add('is-picking');
    ui.empty.hidden = true;
    app.showHud(t('Sketch.PickPlane'));
    app.setStatus(t('Sketch.PickPlane'));
  }

  function stopPicking() {
    if (state.mode !== 'pickplane') return;
    state.picker.close();
    state.picker = null;
    app.setMode('idle');
    root.classList.remove('is-picking');
    app.showHud('');
    app.setStatus('');
    viewport.setPlanes(state.result?.planes, state.planes);
  }

  function startOn(planeRef) {
    stopPicking();
    open({ id: uid('f'), type: 'sketch', name: app.dialog.nextName('sketch'), params: { plane: planeRef, entities: [] } }, true);
  }

  /** The plane of a sketch as the kernel sees it: on a face it goes with the face (kernel/features.js, follow). */
  async function frameOf(ref, result) {
    if (ref.kind === 'std') return STANDARD_PLANES[ref.name];
    if (ref.kind === 'plane') return result.planes.find(p => p.fid === ref.id)?.frame;
    const [at] = ref.face ? await state.kernel.resolve([ref], result) : [];
    return at?.kind === 'plane' ? intoPlane(ref.frame, at.o, at.n) : ref.frame;
  }

  // ---- open and close ------------------------------------------------------------------------------------------------------

  async function open(feature, isNew, resumed = {}) {
    const found = await app.dialog.inputBefore(feature, isNew, resumed.before);
    if (!found) return;
    const { input } = found, frame = await frameOf(feature.params.plane, input);
    if (state.mode !== 'idle') { state.kernel.release(input); return; }
    if (!frame) { state.kernel.release(input); toast(t('Feature.MissingPlane'), 'danger'); return; }
    state.dialog = { feature, isNew, before: found.before, input, view: viewport.saveView(), start: null };
    app.setMode('sketch');
    root.classList.add('is-sketching');
    ui.tools.hidden = true;
    ui.sketchTools.hidden = false;
    ui.sketchPanel.hidden = false;
    ui.empty.hidden = true;
    app.showHud('');
    app.regen(app.dialog.content());
    // "Use" takes edges of the parts before the sketch (the view shows the whole model, which follows the sketch live)
    viewport.setPickParts(input.parts.filter(p => !state.hidden.has(p.id)));
    sketcher.start({ name: feature.name, frame, entities: feature.params.entities, cons: feature.params.cons, dims: feature.params.dims, units: state.model.units, variables: input.variables, image: feature.params.image,
      // the names of the edges for "Use", and the curves taken from the model where they are by now
      input, now: state.result?.sketches.find(s => s.fid === feature.id)?.entities, format: state.content.format || 1 });
    state.dialog.names = renaming(feature.params.entities, sketcher.entities, sketcher.replaced);
    // opening a sketch brings it up to date by itself (an old one gets its constraints): that is no work of the person
    state.dialog.start = resumed.start ?? drawn();
    state.dialog.image = sketcher.image?.src;
    app.updateUndo();
    app.toolbars.fit();
  }

  /** What is drawn now, as text (without the data of the picture behind it: that is compared as it is). */
  const drawn = () => JSON.stringify([sketcher.entities, sketcher.cons, sketcher.image ? { ...sketcher.image, src: undefined } : null]);

  const changed = () => sketcher.image?.src !== state.dialog.image || drawn() !== state.dialog.start;

  /** Puts what is drawn into the feature. */
  function collect() {
    const { params } = state.dialog.feature;
    params.entities = sketcher.entities;
    // always a list (also empty): a sketch with a list is not given the obvious constraints again when it is opened
    params.cons = sketcher.cons;
    delete params.dims;
    if (sketcher.image) params.image = sketcher.image; else delete params.image;
  }

  let liveTimer = 0;
  function live() {
    app.updateUndo();
    if (liveTimer) return;
    liveTimer = setTimeout(() => {
      liveTimer = 0;
      if (state.mode !== 'sketch') return;
      collect();
      const { feature, isNew, before } = state.dialog;
      app.saving.draft(changed() ? { feature, isNew, before } : null);
      app.regen(app.dialog.content(), { keepTree: true, live: true });
    }, 30);
  }

  function finish() {
    if (state.mode !== 'sketch') return;
    const d = state.dialog;
    // looked at and left, or a new one nothing was drawn in: there is no step
    if (d.isNew ? !sketcher.entities.length && !sketcher.image : !changed()) { cancel(); return; }
    collect();
    const content = normalize(app.dialog.content());
    // rectangles and polygons became lines when the sketch was opened: what refers to them learns the new names
    renameIn(content, d.feature.id, d.names);
    close();
    state.content = content;
    app.closed(true);
  }

  function cancel() {
    if (state.mode !== 'sketch') return;
    close();
    app.closed(true);
  }

  /** The cross of the panel: everything drawn since the sketch was opened goes, so it is asked when there is something. */
  async function askCancel() {
    const dialog = state.dialog;
    if (changed() && !await window.MatUi.confirm(t('Sketch.Discard.Text', dialog.feature.name), { title: t('Sketch.Discard.Title'), danger: true, ok: t('Sketch.Discard.Drop') })) return;
    if (state.dialog === dialog) cancel();
  }

  function close() {
    sketcher.stop();
    viewport.setPickParts(null);
    viewport.restoreView(state.dialog.view);
    state.kernel.release(state.dialog.input);
    state.dialog = null;
    app.setMode('idle');
    app.saving.draft(null);
    root.classList.remove('is-sketching');
    ui.tools.hidden = false;
    ui.sketchTools.hidden = true;
    ui.sketchPanel.hidden = true;
    app.showHud('');
    app.setStatus('');
    app.toolbars.fit();
  }

  // ---- the tools -----------------------------------------------------------------------------------------------------------

  ui.sketchTools.addEventListener('click', e => {
    const tool = e.target.closest('[data-sketch-tool]');
    if (tool) { sketcher.setTool(tool.dataset.sketchTool); return; }
    const constraint = e.target.closest('[data-sketch-constraint]');
    if (constraint) sketcher.constrain(constraint.dataset.sketchConstraint);
  });
  const actions = {
    finish,
    cancel: askCancel,
    delete: () => sketcher.deleteSelected(),
    construction: () => sketcher.toggleConstruction(),
    normal: () => viewport.normalTo(sketcher.frame),
    slice: () => sketcher.useCut('slice'),
    outline: () => sketcher.useCut('outline'),
    image: () => imageInput.click(),
  };
  root.addEventListener('click', e => {
    const action = e.target.closest('[data-sketch-action]');
    if (action && state.mode === 'sketch') actions[action.dataset.sketchAction]?.();
  });

  // a picture behind the sketch, to trace it
  const imageInput = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml', class: 'mat-sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  root.append(imageInput);
  imageInput.addEventListener('change', async () => {
    const file = imageInput.files[0];
    imageInput.value = '';
    if (file && state.mode === 'sketch') { try { await sketcher.setImage(file); } catch (e) { console.warn('MatShape: picture failed', e); toast(t('Sketch.Image.Failed'), 'danger'); } }
  });

  /** The curves of the cut of the parts (before the sketch) by the plane of the sketch, or of their outline seen along its normal. */
  async function modelCurves(kind) {
    const { dialog } = state, parts = dialog.input.parts.filter(p => !state.hidden.has(p.id));
    const frame = sketcher.frame, { kernel } = state;
    // the cut of exact parts gives its curves as they are; everything else comes as polylines, in which lines and arcs are found again
    const exact = kind === 'slice' ? parts.filter(p => p.exact) : [], rest = parts.filter(p => !exact.includes(p));
    const [curves, loops] = await Promise.all([kernel.curves(exact, frame), kind === 'slice' ? kernel.section(rest, frame) : kernel.outline(rest, frame)]);
    return state.dialog === dialog ? [...curves, ...loops.flatMap(x => x.polygons).flatMap(loop => curvesAlong(loop, true))] : null;
  }

  return {
    sketcher, pickPlane, stopPicking, startOn, open, finish, cancel, changed,
    undo() { sketcher.undo(); app.updateUndo(); },
    redo() { sketcher.redo(); app.updateUndo(); },
    history: () => ({ undo: sketcher.canUndo, redo: sketcher.canRedo }),
  };
}
