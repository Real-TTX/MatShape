/* MatShape – the editor of a model. This module holds it together: it loads the model, runs the features of the open tab (in the worker: kernel/client.js), shows the result (viewport.js)
   and takes every change into the history. The rest is in modules of their own, which share one object, `app` (made in start(), below):
     saving.js      what is on the server, on this device, in the history (store.js), and what is said about it
     tree.js, parts.js, tabs.js       the lists of the features, the parts and the tabs; part-props.js material, mass and appearance of parts (what the content says about them: part-look.js)
     dialoghost.js, sketchhost.js     a feature or a sketch while it is open
     pointer.js, measure.js, section.js, view.js      the 3D view: clicks, measuring, the cut, how it looks; viewing.js zooming, hiding, the views before; views.js views with a name
     commands.js    everything that can be done now: palette.js searches it, quickbar.js shows what fits at the pointer, tips.js explains the tools
     files.js       import, export, versions; helpers.js the assistant, the picture, 3D generation and drawing dialogs
     sidepanel.js   the panel at the right (properties, variables …); variables-panel.js, config-panel.js the variables and the configurations in it
     keys.js, toolbar.js              the shortcuts, tools that do not fit
   A module is a function create…(app) that returns what the others may call; it reads `app` only when something happens, so the order does not matter. */

import { Viewport } from './viewport.js';
import { ViewCube } from './viewcube.js';
import { DrawingEditor } from './drawingeditor.js';
import { AssemblyEditor } from './assembly.js';
import { KernelClient } from './kernel/client.js';
import { faceKey } from './model.js';
import { changeKind, copy, kindOf } from './content.js';
import { STANDARD_PLANES } from './geom.js';
import { settled, worn } from './configure.js';
import { fmt, t, toast, UNITS } from './util.js';
import { spaceThings } from './feature-view.js';
import { connectStudios } from './feature-derived.js';
import { createUpdate } from './feature-update.js';
import { createCommands } from './commands.js';
import { createConfigurations } from './config-panel.js';
import { createDialogHost } from './dialoghost.js';
import { createFiles } from './files.js';
import { createHelpers } from './helpers.js';
import { createKeys } from './keys.js';
import { createMeasure } from './measure.js';
import { createPalette } from './palette.js';
import { createParts } from './parts.js';
import { createPointer } from './pointer.js';
import { createProps } from './part-props.js';
import { createQuickbar } from './quickbar.js';
import { createSaving } from './saving.js';
import { createSection } from './section.js';
import { createSelection } from './selection.js';
import { createSidePanel } from './sidepanel.js';
import { createSketchHost } from './sketchhost.js';
import { createTabs } from './tabs.js';
import { createTips } from './tips.js';
import { createToolbars } from './toolbar.js';
import { createTree } from './tree.js';
import { createCompletion } from './variables-complete.js';
import { createVariables } from './variables-panel.js';
import { createView } from './view.js';
import { createViewing } from './viewing.js';
import { createViews } from './views.js';

const root = document.getElementById('ms-studio');
if (root) start();

function start() {
  const $ = sel => root.querySelector(sel);
  const ui = {
    tools: $('[data-toolbar="features"]'),
    sketchTools: $('[data-toolbar="sketch"]'),
    tree: $('[data-feature-list]'),
    featureCount: $('[data-feature-count]'),
    parts: $('[data-part-list]'),
    partCount: $('[data-part-count]'),
    tabs: $('[data-studio-tabs]'),
    status: $('[data-status]'),
    save: $('[data-save-state]'),
    dialog: $('[data-dialog]'),
    dialogTitle: $('[data-dialog-title]'),
    dialogIcon: $('[data-dialog-icon]'),
    dialogForm: $('[data-dialog-form]'),
    dialogError: $('[data-dialog-error]'),
    sketchPanel: $('[data-sketch-panel]'),
    hud: $('[data-hud]'),
    measure: $('[data-measure-out]'),
    empty: $('[data-empty]'),
    loading: $('[data-loading]'),
    failure: $('[data-failure]'),
    offline: $('[data-offline]'),
    versionName: $('[data-version-name]'),
  };

  const state = {
    model: null,                 // { id, name, units, canEdit, ... } as it was loaded; the tabs and their contents are in the store
    studio: null,                // the open tab: { id, name }
    kind: null,                  // what it is: 'studio', 'drawing', 'assembly'
    content: null,               // its content as it is worked on: change it in place and call commit(), or use change(fn)
    result: null,                // what the kernel made of it
    kernel: null,
    hidden: new Set(),           // parts that are not shown (this device)
    selection: new Set(),
    mode: 'idle',                // 'idle', 'dialog', 'sketch', 'pickplane', 'measure'
    dialog: null,                // the open feature or sketch (dialoghost.js)
    picker: null,                // who takes the clicks in the view while a dialog is open or a plane is wanted (dialogpick.js)
    display: 'shaded',
    planes: true,
    section: null,
  };

  const app = {
    root, $, ui, state,
    modelId: root.dataset.model,
    linkToken: root.dataset.token || '',
    versionId: root.dataset.version || '',
    person: () => root.dataset.person || '',
    canEdit: () => !!state.model?.canEdit,
    units: () => state.model.units,
    unit: () => UNITS[state.model?.units] || 1,
    viewport: new Viewport($('[data-canvas]'), $('[data-triad]')),
    setStatus: text => { ui.status.textContent = text || ''; },
    showHud: text => { ui.hud.textContent = text || ''; ui.hud.hidden = !text; },
    load, openStudio, takeContent, regen, redraw, shown, commit, closed, change, insertFeatures, undo, redo, updateUndo, leave, setMode, sketchVisible, featureName,
    standard: name => STANDARD_PLANES[name],
  };
  const { viewport, canEdit } = app;
  viewport.setFaceNames(n => (state.result ? faceKey(state.result, n) : null));
  app.viewCube = new ViewCube($('[data-viewcube]'), viewport);

  app.saving = createSaving(app);
  app.selected = createSelection(app);
  app.tree = createTree(app);
  app.parts = createParts(app);
  app.tabs = createTabs(app);
  app.dialog = createDialogHost(app);
  app.sketch = createSketchHost(app);
  app.measure = createMeasure(app);
  app.section = createSection(app);
  app.view = createView(app);
  app.viewing = createViewing(app);
  app.commands = createCommands(app);
  app.files = createFiles(app);
  app.helpers = createHelpers(app);
  app.toolbars = createToolbars(app);
  app.side = createSidePanel(app);
  createProps(app);
  app.variables = createVariables(app);
  app.configs = createConfigurations(app);
  const update = createUpdate(app);
  app.tree.addToMenu({ id: 'update', icon: 'refresh', text: t('Update.Title'), when: () => canEdit() && update.needed(), run: update.open });
  createCompletion(app);
  createPointer(app);
  createKeys(app);
  app.views = createViews(app);
  app.palette = createPalette(app);
  app.quick = createQuickbar(app);
  createTips(app);

  // ---- a drawing tab (drawingeditor.js): the sheet of a Part Studio, dimensions, details ---------------------------------------
  app.drawing = new DrawingEditor({ sheet: $('[data-sheet]'), panel: $('[data-drawing-panel]'), toolbar: $('[data-toolbar="drawing"]') }, {
    kernel: () => state.kernel,
    studios: () => app.saving.store.tabs(),
    id: () => state.studio?.id,
    partName: part => app.parts.name(part),
    units: app.units,
    unit: app.unit,
    person: app.person,
    modelName: () => state.model.name,
    name: () => state.studio?.name || '',
    canEdit,
    status: app.setStatus,
    change: fn => change(c => { c.drawing ||= {}; fn(c.drawing); }),
  });

  // ---- an assembly tab (assembly.js): instances of parts, mates -------------------------------------------------------------
  app.assembly = new AssemblyEditor({ panel: $('[data-assembly-panel]'), toolbar: $('[data-toolbar="assembly"]'), insert: document.getElementById('ms-insert') }, {
    kernel: () => state.kernel,
    studios: () => app.saving.store.tabs(),
    units: app.units,
    unit: app.unit,
    viewport,
    canEdit,
    idle: () => state.mode === 'idle',
    tab: () => state.studio?.id ?? null,
    status: app.setStatus,
    partName: part => app.parts.name(part),
    change: fn => change(c => { c.assembly ||= { instances: [], mates: [] }; fn(c.assembly); }),
  });

  /** Shows the tools and panels of what the open tab holds. */
  function showKind(kind) {
    root.classList.toggle('is-drawing', kind === 'drawing');
    root.classList.toggle('is-assembly', kind === 'assembly');
    ui.tools.hidden = kind !== 'studio';
    $('[data-toolbar="drawing"]').hidden = kind !== 'drawing';
    $('[data-sheet]').hidden = kind !== 'drawing';
    $('[data-drawing-panel]').hidden = kind !== 'drawing';
    ui.tree.closest('.ms-side__part').hidden = kind !== 'studio';
    $('[data-parts-section]').hidden = kind !== 'studio';
    $('[data-toolbar="assembly"]').hidden = kind !== 'assembly';
    $('[data-assembly-panel]').hidden = kind !== 'assembly';
    if (kind !== 'drawing') app.drawing.close();
    if (kind !== 'assembly') app.assembly.close();
    app.toolbars.fit();
    app.side.fit();
  }

  // ---- loading -------------------------------------------------------------------------------------------------------------

  async function load() {
    ui.loading.hidden = false;
    ui.failure.hidden = true;
    try {
      const [kernel, model] = await Promise.all([state.kernel || KernelClient.start(), app.saving.net.load()]);
      state.kernel = kernel;
      connectStudios(app);
      state.model = model;
      document.title = `${model.name} · MatShape`;
      if (model.versionName && ui.versionName) ui.versionName.textContent = t('Studio.VersionNamed', model.versionName);
      if (!canEdit()) root.classList.add('is-readonly');
      await app.saving.open(model);
      const wanted = Number(location.hash.replace('#studio-', '')) || null, tabs = app.saving.store.tabs();
      await openStudio((tabs.find(s => s.id === wanted) || tabs[0]).id);
      ui.loading.hidden = true;
      viewport.fit(false);
      app.saving.started();
      app.helpers.resume();
    } catch (error) {
      ui.loading.hidden = true;
      ui.failure.hidden = false;
      const gone = error.status === 404 || error.status === 401;
      $('[data-failure-title]').textContent = t(gone ? 'Studio.Gone.Title' : 'Studio.Fail.Title');
      $('[data-failure-text]').textContent = t(gone ? 'Studio.Gone.Text' : 'Studio.Fail.Text');
      console.warn('MatShape: loading failed', error);
    }
  }

  let openingTab = 0;

  /** Opens a tab. What is open in the one before is accepted first; its changes are sent in the background. False when the person stays (or the tab is not there). */
  async function openStudio(id) {
    const { store } = app.saving, number = ++openingTab;
    if (state.studio && state.studio.id !== id) {
      if (!await leave()) return false;
      store.flush([state.studio.id]);
    }
    if (number !== openingTab || !store.has(id)) return false;
    state.studio = store.tab(id);
    state.content = wear(copy(store.content(id)));
    app.selected.clear();
    state.hidden = app.saving.hiddenOf(id);
    app.parts.forget();
    if (!app.versionId) history.replaceState(null, '', '#studio-' + id);
    state.kind = kindOf(state.content);
    showKind(state.kind);
    app.tabs.render();
    updateUndo();
    await regen();
    return true;
  }

  /** The content as it is worked on: its features with the values of the configuration that is shown (configure.js); commit() takes them off again. */
  function wear(content) { return worn(content, app.configs.looked(state.studio.id)); }

  /** The content of the open tab was exchanged (somebody else's change, a step of the history). */
  function takeContent() {
    const before = state.content;
    state.content = wear(copy(app.saving.store.content(state.studio.id)));
    updateUndo();
    return changeKind(before, state.content) === 'look' ? redraw() : regen();
  }

  // ---- regeneration --------------------------------------------------------------------------------------------------------

  let regenNumber = 0, running = 0;

  /** Makes the model again (in the worker) and shows it. Of several calls in a row only the newest is shown; live: the ones on the way too (a sketch that is dragged);
      upTo: only the first features are made (the model at the feature that is open), the list shows them all.
      The promise is true when this call's result is the one in the view. */
  async function regen(content = state.content, options = {}) {
    if (!state.kernel) return false;
    const number = ++regenNumber, studio = state.studio;
    const slow = setTimeout(() => { if (number === regenNumber) root.classList.add('is-computing'); }, 250);
    let next = null, failed = false;
    running++;
    // a feature that is just open does not give the parts below it other numbers
    const asked = content === state.content ? content : app.parts.numbered(content);
    try { next = await state.kernel.regenerate(options.upTo ? { ...asked, rollback: Math.min(options.upTo, content.rollback ?? Infinity) } : asked, state.model.units, 'view'); } catch (e) { console.warn('MatShape: regeneration failed', e); toast(t('Studio.KernelFailed'), 'danger'); failed = true; }
    running--;
    clearTimeout(slow);
    if (number === regenNumber) root.classList.remove('is-computing');
    // the list still shows every feature: the one that brings the kernel down can be suppressed or deleted
    if (failed && number === regenNumber) app.tree.render(content);
    if (!next) return false;
    if (studio !== state.studio || (number !== regenNumber && !(options.live && state.mode === 'sketch'))) { state.kernel.release(next); return false; }
    app.parts.learn(next, content);
    show(next, content, options);
    return number === regenNumber;
  }

  /** What the view shows: the content, with the open feature or sketch in its place. */
  function shown() { return state.mode === 'dialog' || state.mode === 'sketch' ? app.dialog.content() : state.content; }

  /** Shows names, colours and what is visible as they are now, without the kernel – as long as it is not the only one that knows them (a part that loses its own colour). */
  function redraw() {
    const content = shown();
    // a result is on its way: it was asked for with the names and colours before, so it is asked for again
    if (!state.result || running || !app.parts.relook(state.result, content)) return regen(content);
    show(state.result, content, {});
    return Promise.resolve(true);
  }

  function show(next, content, options) {
    const hadParts = state.result?.parts.length > 0;
    if (state.result !== next) state.kernel.release(state.result);
    state.result = next;
    for (const id of [...state.selection]) if (!next.parts.some(p => p.id === id)) state.selection.delete(id);
    // an assembly puts its own instances into the view (assembly.js)
    if (state.kind !== 'assembly') viewport.setParts(next.parts, state.hidden);
    viewport.setSelection(state.selection);
    const editing = state.mode === 'sketch' ? state.dialog?.feature.id : null;
    const seen = s => sketchVisible(s, content);
    viewport.setSketches([...next.sketches.filter(s => s.fid !== editing && seen(s)), ...(state.kind === 'studio' ? spaceThings(next, seen) : [])]);
    viewport.setThreads(state.kind === 'studio' ? next.threads : []);
    viewport.setPlanes(next.planes, state.planes || !!state.picker?.planes);
    if (!options.keepTree) app.tree.render(content, options.upTo);
    app.parts.render();
    const empty = !content.features.length;
    ui.empty.hidden = !empty || state.mode !== 'idle' || (state.kind && state.kind !== 'studio');
    if (empty) {
      $('[data-empty-title]').textContent = t(canEdit() ? 'Studio.Empty.Title' : 'Studio.Empty.ViewTitle');
      $('[data-empty-text]').textContent = t(canEdit() ? 'Studio.Empty.Text' : 'Studio.Empty.ViewText');
    }
    // while sketching, the line below the view keeps the hint of the tool
    if (state.mode !== 'sketch' && state.kind !== 'assembly') app.setStatus(t('Studio.Regenerated', fmt(next.ms, 0)));
    // what is chosen is found again in the new model, with its numbers
    if (state.mode === 'idle' || state.mode === 'measure') app.selected.refresh();
    // the first part of a Part Studio: show it whole (a preview that is in the view already moves nothing under the pointer)
    if (!hadParts && next.parts.length && state.mode !== 'sketch') setTimeout(() => { if (state.mode !== 'dialog' || !viewport.shows()) viewport.fit(true); }, 320);
    if (state.kind === 'drawing') app.drawing.open(content.drawing);
    if (state.kind === 'assembly') app.assembly.open(content.assembly);
    if (state.section) app.section.update();
    app.configs.update();
    app.side.update();
  }

  function sketchVisible(s, content) {
    const f = content.features.find(x => x.id === s.fid);
    if (!f) return false;
    if (app.dialog.uses(s.fid)) return true;
    if (f.view === 'hide') return false;
    if (f.view === 'show') return true;
    return !s.used;
  }

  function featureName(fid) { return state.content.features.find(f => f.id === fid)?.name || fid; }

  // ---- changes and history -------------------------------------------------------------------------------------------------

  /** Takes state.content as it is now as the next step: into the history and on its way to the server; the model is made again only when its geometry changed. */
  function commit() {
    const { store } = app.saving, id = state.studio.id, before = store.content(id);
    // the tab was taken away in this moment
    if (!before) return Promise.resolve(false);
    const work = settled(state.content, before);
    // parts without a name keep the number they are shown with, whatever is put in above them: written in the same step, taken back with it
    if (changeKind(before, work) === 'shape') app.parts.keepNumbers(work);
    if (store.commit(id, work)) {
      // a content with two features of the same id would be refused by the server for ever: back to the last good one
      state.content = wear(copy(before));
      toast(t('Save.Invalid'), 'danger');
      regen(shown());
      return Promise.resolve(false);
    }
    state.content = wear(work);
    const kind = changeKind(before, store.content(id));
    if (!kind) return Promise.resolve(false);
    updateUndo();
    return kind === 'look' ? redraw() : regen(shown());
  }

  /** A feature or sketch was closed, accepted (it is in state.content now) or cancelled: one step if there is one, the view shows the content again (differs: it showed something else),
      and what others saved meanwhile may come in. */
  function closed(differs) {
    const { store } = app.saving, id = state.studio.id, before = store.content(id);
    commit();
    if (store.content(id) === before) (differs ? regen : redraw)();
    store.settle();
  }

  function change(fn) {
    if (!canEdit()) return Promise.resolve(false);
    fn(state.content);
    return commit();
  }

  /** New features at the rollback bar as one step (a picture, an imported file, a generated mesh). False when the tab would be too big to be saved, else the promise that they are made. */
  function insertFeatures(features, parts = {}) {
    if (!app.saving.hasRoom(features)) return false;
    return change(c => {
      c.features.splice(c.rollback ?? c.features.length, 0, ...features);
      if (c.rollback !== null) c.rollback += features.length;
      Object.assign(c.parts, parts);
    }).then(() => viewport.fit());
  }

  function undo() { if (state.mode === 'sketch') app.sketch.undo(); else if (state.mode !== 'dialog') back('undo'); }
  function redo() { if (state.mode === 'sketch') app.sketch.redo(); else if (state.mode !== 'dialog') back('redo'); }

  /** One step of the history. What somebody else has changed since is asked first: taken back anyway, or left as they have it. */
  async function back(which) {
    const { store } = app.saving, id = state.studio.id;
    if (!canEdit()) return;
    // measuring and choosing a plane hold no work: a step ends them
    if (state.mode !== 'idle') await leave();
    if (state.studio.id !== id || state.mode !== 'idle') return;
    const step = store[which](id);
    if (!step.done) {
      if (!step.conflicts.length) return;
      const names = step.conflicts.map(c => app.saving.nameOf(c)).join(', ');
      const mine = await window.MatUi.confirm(t('Undo.Changed.Text', names), { title: t('Undo.Changed.Title'), ok: t('Undo.Changed.Anyway'), cancel: t('Undo.Changed.Leave') });
      if (state.studio.id !== id || state.mode !== 'idle' || !store[which](id, () => (mine ? 'mine' : 'theirs')).done) return;
    }
    takeContent();
  }

  function updateUndo() {
    const { store } = app.saving, sketch = state.mode === 'sketch' ? app.sketch.history() : null, steps = state.mode !== 'dialog' && canEdit() && state.studio;
    const set = (name, on) => { const b = $(`[data-action="${name}"]`); if (b) b.disabled = !on; };
    set('undo', sketch ? sketch.undo : steps && store.canUndo(state.studio.id));
    set('redo', sketch ? sketch.redo : steps && store.canRedo(state.studio.id));
  }

  // ---- modes ---------------------------------------------------------------------------------------------------------------

  function setMode(mode) {
    state.mode = mode;
    // on a phone the lists lie over the view
    if (['dialog', 'sketch', 'pickplane'].includes(mode) && window.matchMedia('(max-width: 720px)').matches) app.view.toggleSide(false);
    updateUndo();
  }

  let leaving = null;

  /** Ends what is open before something else begins: an open feature or sketch is accepted when it is fine, thrown away when nothing was done in it, and the person is asked when it has an
      error. Only Escape and the crosses of the panels throw work away. False when the person wants to go on with it. */
  function leave() {
    return leaving ||= (async () => {
      if (state.mode === 'measure') app.measure.toggle(false);
      if (state.mode === 'pickplane') app.sketch.stopPicking();
      if (state.mode === 'dialog') return app.dialog.leave();
      if (state.mode === 'sketch') app.sketch.finish();
      // a change whose part is still being made belongs to this tab: it is written before the tab is left
      if (state.kind === 'assembly') await app.assembly.busy;
      return true;
    })().finally(() => { leaving = null; });
  }

  // ---- buttons -------------------------------------------------------------------------------------------------------------

  const actions = {
    undo, redo,
    fit: () => viewport.fit(),
    measure: () => app.measure.toggle(),
    version: () => app.files.createVersion(),
    reload: () => load(),
    planes: () => app.view.togglePlanes(),
    section: () => app.section.toggle(),
    side: () => app.view.toggleSide(),
    ai: () => app.helpers.openAssistant(),
    image: () => app.helpers.openImage(),
    mesh: () => app.helpers.openMesh(),
    import: () => app.files.import(),
    drawing: () => app.helpers.openDrawing(),
    quick: () => app.quick.open(),
    keys: () => window.MatUi?.dialog?.open('ms-keys'),
  };
  root.addEventListener('click', e => {
    const button = e.target.closest('[data-feature], [data-roll], [data-view-set], [data-export], [data-action]');
    if (!button) return;
    const { feature, roll, viewSet, export: kind, action } = button.dataset;
    if (feature) { if (button.closest('[data-toolbar="features"]')) app.dialog.create(feature); } else if (roll) viewport.roll(Number(roll));
    else if (viewSet) viewport.setView(viewSet);
    else if (kind) app.files.exportAs(kind);
    else actions[action]?.(button);
  });
  // the export menu lives outside the root
  document.getElementById('ms-export-menu')?.addEventListener('click', e => {
    const kind = e.target.closest('[data-export]')?.dataset.export;
    if (kind) app.files.exportAs(kind);
  });

  app.side.restore();
  load();
}
