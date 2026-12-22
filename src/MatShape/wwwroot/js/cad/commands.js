/* MatShape – everything that can be done right now, as one list: the search (palette.js), the tools at the pointer (quickbar.js), the tips of the toolbars (tips.js) and the keys (keys.js)
   work with it. The tools are read from the toolbars and menus of the page, so a new one is there by itself; what has no button (the views, hiding, the features and parts of the model) is
   listed here. A command is
     { id, name, icon, group, key?, help?, on? (switched on now), run(), more?: { icon, name, run } (the other thing that can be done with it), words?, minor? }
   Its id says where it is from: 'feature:hole' is the button with data-feature="hole", 'view:top' one of the list below, 'open:<id>' a feature of the model. */

import { remember } from './commandsearch.js';
import { kindOf } from './content.js';
import { FEATURES } from './model.js';
import { KEYS } from './keys.js';
import { TOOLS as SKETCH_TOOLS, CONSTRAINT_KEYS } from './sketch-toolbar.js';
import { readLocal, t, writeLocal } from './util.js';

/** What names a button: data-feature="hole" is the command feature:hole. */
const NAMES = ['feature', 'action', 'sketchTool', 'sketchConstraint', 'sketchAction', 'asmMate', 'asmAction', 'drawTool', 'drawAction', 'export', 'viewTheme', 'panel'];
/** The same tool set for one purpose: [id, tool it is, what is preset, icon]. */
const MADE = [
  ['make:cut', 'extrude', { op: 'remove' }, 'extrude'], ['make:turn', 'revolve', { op: 'remove' }, 'revolve'], ['make:tapped', 'hole', { thread: true }, 'hole'], ['make:counterbore', 'hole', { kind: 'cbore' }, 'hole-cbore'],
  ['make:countersink', 'hole', { kind: 'csink' }, 'hole-csink'], ['make:union', 'boolean', { op: 'union' }, 'union'], ['make:subtract', 'boolean', { op: 'subtract' }, 'subtract'],
];
/** The first sentence the drawing says when a tool is taken tells what it does. */
const DRAW_HINTS = { chain: 'row', base: 'row', ord: 'row', rad: 'circle', hole: 'lead', leader: 'lead', finish: 'lead', gtol: 'lead', datum: 'lead', balloon: 'lead' };
const VIEWS = { front: 'look-front', back: 'look-back', left: 'look-left', right: 'look-right', top: 'look-top', bottom: 'look-bottom', iso: 'view-iso' };

const known = key => { const text = t(key); return text === key ? '' : text; };
const keyOfText = tip => /\(([^()]+)\)\s*$/.exec(tip || '')?.[1] || '';

/** The id of a button ('' when it is none of a command). */
export function idOf(button) {
  const { dataset } = button;
  for (const name of NAMES) if (dataset[name]) return name + ':' + dataset[name];
  if (dataset.themeToggle !== undefined) return 'page:theme';
  if (button.tagName === 'A' && button.pathname) return 'page:' + button.pathname.split('/').pop().toLowerCase();
  return '';
}

/** What a command is for, in a sentence or two; '' when nobody wrote one. */
function helpOf(id, tip, name) {
  const [kind, what] = id.split(/:(.*)/s);
  if (kind === 'feature') return known('Help.' + what);
  if (kind === 'sketchTool') return known('Sketch.Hint.' + what);
  if (kind === 'drawTool') return known('Drawing.Hint.' + (DRAW_HINTS[what] || what));
  // the buttons of an assembly carry their sentence as the tip
  return known(`Command.Help.${kind}.${what}`) || (tip && !tip.startsWith(name) ? tip : '');
}

export function createCommands(app) {
  const { root, $, state, viewport, canEdit } = app;
  let recent = readLocal('commands.recent') || [];

  const text = b => b.querySelector(':scope > span:not(.mat-sr-only)')?.textContent.trim() || b.getAttribute('aria-label') || b.dataset.tip || '';

  /** The key that does it here: M is the fastened mate in an assembly. */
  const keyFor = id => (id === 'action:measure' && state.kind === 'assembly' ? '' : KEYS[id] || '');

  /** A button of the page as a command: its name, its key and what it is for. */
  function about(b) {
    const id = idOf(b), name = text(b), [kind, what] = id.split(':');
    const key = keyFor(id) || (kind === 'sketchTool' ? SKETCH_TOOLS[what]?.key : kind === 'sketchConstraint' ? CONSTRAINT_KEYS[what] : '') || b.querySelector('kbd')?.textContent || keyOfText(b.dataset.tip);
    return { id, name, icon: b.querySelector('use')?.getAttribute('href')?.replace('#mat-i-', '') || 'dot', key: key.replace(/^shift\+(.)$/, (_, k) => 'Shift+' + k.toUpperCase()).replace(/^⇧ (.)$/, 'Shift+$1').replace(/^[a-z]$/, k => k.toUpperCase()), help: helpOf(id, b.dataset.tip, name) };
  }

  const ofButton = (b, group, more = {}) => ({ ...about(b), group, on: b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true', run: () => b.click(), ...more });
  const usable = b => !b.hidden && !b.disabled && idOf(b);

  /** The tools of the toolbar that is open, also those that share a button (sketch-toolbar.js: they are in a menu beside the bar). */
  function tools() {
    const list = [];
    for (const bar of root.querySelectorAll('.ms-tools[data-toolbar]')) {
      if (bar.hidden) continue;
      const group = t('Command.Group.' + bar.dataset.toolbar), menus = [...bar.querySelectorAll('.ms-tool-group [data-menu-toggle]')].flatMap(b => [...document.getElementById(b.dataset.menuToggle)?.querySelectorAll('button') || []]);
      for (const b of [...bar.querySelectorAll('button:not([data-menu-toggle])'), ...menus]) if (usable(b) && !list.some(c => c.id === idOf(b))) list.push(ofButton(b, group));
    }
    return list;
  }

  /** The buttons of the bar at the top, and the menus: files, how the view looks, new tabs. */
  function page() {
    const drawing = state.kind === 'drawing', list = [...root.querySelectorAll('.ms-bar__actions button, .ms-bar__actions a[href]')].filter(b => !b.dataset.menuToggle && usable(b)).map(b => ofButton(b, t('Command.Group.model')));
    const items = (menu, one) => list.push(...[...document.querySelectorAll(`#${menu} button`)].filter(b => !b.hidden && !b.disabled).map(one));
    items('ms-export-menu', b => ofButton(b, t('Command.Group.export')));
    if (!drawing) {
      list.push(...[...root.querySelectorAll('.ms-viewtools [data-action], .ms-viewtools [data-panel], [data-action="side"]')].filter(b => !b.dataset.menuToggle && usable(b)).map(b => ofButton(b, t('Command.Group.view'))));
      items('ms-display-menu', b => ({ ...ofButton(b, t('Command.Group.view')), id: 'display:' + b.dataset.item, key: '' }));
      items('ms-theme-menu', b => ofButton(b, t('Command.Group.colours')));
    }
    if (canEdit()) items('ms-add-menu', b => ({ ...ofButton(b, t('Command.Group.tabs')), id: 'item:' + b.dataset.item, name: t('Command.NewTab', text(b)) }));
    return list;
  }

  const own = (id, ic, name, run, more) => ({ id, name, icon: ic, group: t('Command.Group.view'), key: keyFor(id), help: helpOf(id), run, ...more });

  /** What has no button of its own: tools set for one purpose, looking from somewhere, hiding and showing. */
  function views() {
    if (state.kind === 'drawing' || !state.kind) return [];
    const list = [], sketch = state.mode === 'sketch', { viewing } = app, chosen = viewing.chosen();
    if (state.kind === 'studio' && canEdit() && !sketch) for (const [id, type, preset, ic] of MADE) if ($(`[data-toolbar="features"] [data-feature="${type}"]`)) list.push({ ...own(id, ic, t('Command.' + id.replace(':', '.')), () => app.dialog.create(type, preset)), group: t('Command.Group.features'), help: helpOf('feature:' + type), minor: 2 });
    for (const [name, ic] of Object.entries(VIEWS)) list.push(own('view:' + name, ic, name === 'iso' ? t('Context.Iso') : t('Command.ViewFrom', t('View.Cube.' + name)), () => viewport.setView(name)));
    if (app.views.list().some(v => v.home)) list.push(own('view:home', 'home', t('Command.view.home'), () => app.views.home()));
    if (viewing.straight()) list.push(own('view:face', 'normal-to', t('Context.LookAt'), () => viewing.straightAt()), own('view:behind', 'flip', t('Command.view.behind'), () => viewing.straightAt(true)));
    if (chosen.length) list.push(own('view:chosen', 'zoom-chosen', t('Command.view.chosen'), () => viewing.fitChosen()));
    list.push(own('view:window', 'zoom-window', t('Command.view.window'), () => viewport.zoomWindow()));
    if (viewing.history.canBack()) list.push(own('view:before', 'view-previous', t('Command.view.before'), () => viewing.history.back()));
    if (viewing.history.canForward()) list.push(own('view:after', 'view-next', t('Command.view.after'), () => viewing.history.forward()));
    list.push(own('view:rollleft', 'rotate-ccw', t('Command.view.rollleft'), () => viewport.roll(90)), own('view:rollright', 'rotate-cw', t('Command.view.rollright'), () => viewport.roll(-90)));
    if (canEdit()) list.push(own('view:save', 'view-save', t('Views.Save'), () => app.views.add()));
    if (!sketch) {
      const parts = viewing.parts().length > 0;
      if (parts) list.push(own('view:hide', 'eye-off', t('Command.view.hide'), () => viewing.hide()));
      if (parts || viewing.alone()) list.push(own('view:isolate', 'isolate', t('Command.view.isolate'), () => viewing.isolate()));
      if (viewing.anyHidden()) list.push(own('view:showall', 'eye', t('Context.ShowAll'), () => viewing.showAll()));
    }
    // the things in an open dialog are taken out one by one
    if (chosen.length && state.mode !== 'dialog') list.push(own('view:clear', 'x', t('Command.view.clear'), () => viewing.clear()));
    if (state.kind === 'assembly') list.push(own('action:measure', 'ruler', t('Command.measure'), () => app.measure.toggle()));
    list.push(own('action:quick', 'quick', t('Command.quick'), () => app.quick.open()));
    return list;
  }

  /** What is in the model: the features (to be edited), the parts, the instances, the views with a name, the other tabs. */
  function model() {
    const list = [], drawing = state.kind === 'drawing';
    if (state.kind === 'studio') {
      for (const f of state.content.features) {
        const go = () => app.palette.reveal(f.id), edit = canEdit() && f.type !== 'import';
        list.push({ id: 'open:' + f.id, name: f.name, icon: FEATURES[f.type]?.icon || 'cube', group: known('Feature.' + f.type) || f.type, minor: 4, help: edit ? t('Command.Help.open') : '', run: edit ? () => app.dialog.edit(f.id) : go, ...(edit ? { more: { icon: 'target', name: t('Command.Reveal'), run: go } } : {}) });
      }
      for (const p of state.result?.parts || []) list.push({ id: 'part:' + p.id, name: app.parts.name(p), icon: 'part', group: t('Command.Group.part'), minor: 4, help: t('Command.Help.part'), run: () => { if (state.mode === 'dialog') app.parts.select(p.id); else { app.parts.selectAll([p.id]); viewport.fit([p.id]); } } });
    }
    if (state.kind === 'assembly') for (const i of state.content.assembly?.instances || []) list.push({ id: 'part:' + i.id, name: i.name, icon: 'part', group: t('Command.Group.part'), minor: 4, help: t('Command.Help.part'), run: () => { app.assembly.select([i.id]); app.viewing.fitChosen(); } });
    if (!drawing) for (const v of app.views.list()) list.push({ id: 'named:' + v.id, name: v.name, icon: v.home ? 'home' : 'views', group: t('Command.Group.named'), help: t('Command.Help.named'), run: () => app.views.go(v.id) });
    for (const s of app.saving.store.tabs()) if (s.id !== state.studio?.id) list.push({ id: 'tab:' + s.id, name: s.name, icon: { drawing: 'drawing', assembly: 'assembly', studio: 'studio' }[kindOf(s.content)], group: t('Command.Group.tabs'), minor: 4, help: t('Command.Help.tab'), run: () => app.openStudio(s.id) });
    return list;
  }

  /** Everything that can be done now. */
  function list() {
    if (!state.studio || !state.content) return [];
    const seen = new Set();
    return [...tools(), ...views(), ...page(), ...model()].filter(c => c.name && !seen.has(c.id) && seen.add(c.id));
  }

  const find = id => list().find(c => c.id === id) || null;

  /** Does it, and remembers it as used. False when it cannot be done now. */
  function run(command, how = 'run') {
    const c = typeof command === 'string' ? find(command) : command;
    if (!c) return false;
    used(c.id);
    if (how === 'more' && c.more) c.more.run(); else c.run();
    return true;
  }

  function used(id) {
    // a step back is no tool one comes back to
    if (!id || /^(action:(undo|redo|keys|quick)|sketchAction:finish)$/.test(id)) return;
    recent = remember(recent, id, 30);
    writeLocal('commands.recent', recent);
  }

  // a tool that is clicked anywhere (a bar, a menu, the tools at the pointer) counts as used
  document.addEventListener('click', e => { const b = e.target.closest?.('.ms-tool, .ms-menu--tools button'); if (b && idOf(b)) used(idOf(b)); }, true);

  return { list, find, run, about, used, get recent() { return recent; } };
}
