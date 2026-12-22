/* MatShape – the pointer in the 3D view. While a dialog is open (or a plane for a sketch is wanted) its fields say what they take (state.picker, dialogpick.js); else everything can be
   chosen: a click adds it to the selection (selection.js), a double click opens the feature that made it, the right button offers what can be done with it. */

import { DialogPick } from './dialogpick.js';
import { menu } from './menu.js';
import { faceDxf } from './drawing-page.js';
import { nameHit } from './hits.js';
import { download, el, fileName, icon, t, toast } from './util.js';

export function createPointer(app) {
  const { root, state, viewport, canEdit } = app;

  // everything that can be seen can be chosen; measuring takes two things, with Shift more
  let more = false;
  const any = { wants: h => h.kind !== 'part', regions: true, marks: () => [], activate() {}, take: h => app.selected.toggle(h, state.mode === 'measure' && !more ? 2 : Infinity) };
  const idle = new DialogPick(viewport, {
    get input() { return state.result; }, params: () => ({}), say() {}, planesShown: () => state.planes, free: true,
    sketches: () => state.result.sketches.filter(s => app.sketchVisible(s, state.content)).map(s => s.fid),
  });
  idle.field = any;

  /** Who gets the pointer now: the open dialog, the selection, or nobody (a sketch and an assembly have their own ways). */
  const picker = () => (!state.result || state.mode === 'sketch' || state.kind !== 'studio' ? null : state.picker || (['idle', 'measure'].includes(state.mode) ? idle : null));

  viewport.on('hover', e => {
    if (state.mode === 'sketch') return;
    const p = picker();
    if (p) { p.hover(e); return; }
    const pick = viewport.pick(e.ndc);
    viewport.hover(pick);
    viewport.canvas.style.cursor = pick ? 'pointer' : '';
  });
  viewport.on('leave', () => { if (state.mode !== 'sketch') { picker()?.hover(null); viewport.setHover(null); } });

  viewport.on('click', e => {
    if (state.mode === 'sketch') return;
    if (state.kind === 'assembly' && state.mode === 'idle') { app.assembly.click(viewport.pick(e.ndc)); return; }
    const p = picker(), dialog = state.dialog;
    if (!p) return;
    more = e.shift;
    if (p.click(e)) { if (dialog && state.dialog === dialog) app.dialog.picked(); } else if (p === idle && !e.shift && !e.ctrl) app.selected.clear();
  });

  // ---- a box around parts (Ctrl and drag; to the right: what lies wholly inside, to the left: what it touches) ---------

  viewport.boxSelect = 'ctrl';
  viewport.on('box', ({ a, b, crossing, shift }) => {
    if (state.kind !== 'studio' || !['idle', 'dialog'].includes(state.mode)) return;
    const parts = viewport.pickBox(a, b, { crossing }).map(r => r.part);
    if (state.mode === 'dialog') {
      // a box only adds: a click on what is chosen already would give it back
      const field = state.picker?.field, had = new Set((field?.marks() || []).map(m => m.part));
      for (const part of parts.filter(id => !had.has(id))) if (field?.wants({ kind: 'part', part, ref: { part } })) field.take({ kind: 'part', part, ref: { part } });
      app.dialog.picked();
      return;
    }
    if (!shift) app.selected.clear();
    parts.forEach(p => state.selection.add(p));
    app.selected.draw();
    app.parts.render();
  });

  // ---- a double click opens the feature that made what lies there --------------------------------------------------------

  /** The feature a hit comes from: the one that made the face (its name begins with it), the sketch of a curve, the feature of a plane. */
  function makerOf(hit) {
    const id = hit.sketch || hit.ref?.sketch || hit.ref?.id || [hit.ref?.face, ...(hit.ref?.faces || [])].filter(Boolean).map(n => n.split(/[:/]/)[0]).find(x => state.content.features.some(f => f.id === x)) || hit.ref?.part;
    return state.content.features.find(f => f.id === id) || null;
  }

  viewport.canvas.addEventListener('dblclick', e => {
    if (state.mode !== 'idle' || state.kind !== 'studio' || !canEdit()) return;
    const box = viewport.canvas.getBoundingClientRect(), found = idle.at({ ndc: viewport.ndc(e.clientX, e.clientY), x: e.clientX - box.left, y: e.clientY - box.top, ray: viewport.view.ray(viewport.ndc(e.clientX, e.clientY)) });
    const feature = found && makerOf(found.hit);
    if (feature) app.dialog.edit(feature.id);
  });

  // ---- the menu of the right button --------------------------------------------------------------------------------------

  // the toolkit opens menus beside a button: this one stands where the pointer is, and nobody sees it
  const anchor = el('button', { type: 'button', class: 'ms-menuanchor', 'data-menu-toggle': 'ms-context-menu', tabindex: '-1', 'aria-hidden': 'true' }), box = menu('ms-context-menu', [], () => {});
  document.body.append(anchor);
  // after the menu the focus goes back to the button; it belongs to the view
  anchor.addEventListener('focus', () => viewport.canvas.focus({ preventScroll: true }));

  /** Opens a menu at a place of the window: [icon, text, act, danger] or null for a line. */
  function openMenu(x, y, items) {
    const list = items.filter((item, i) => item || (items[i - 1] && i < items.length - 1));
    if (!list.length) return;
    box.replaceChildren(...list.map(item => {
      if (!item) return el('div', { class: 'mat-menu__sep', role: 'separator' });
      const [ic, text, act, danger] = item, b = el('button', { type: 'button', class: 'mat-menu__item' + (danger ? ' mat-menu__item--danger' : ''), role: 'menuitem' }, icon(ic), el('span', null, text));
      b.addEventListener('click', () => { box.hidden = true; act(); });
      return b;
    }));
    anchor.style.left = x + 'px';
    anchor.style.top = y + 'px';
    anchor.click();
  }

  const NAMES = { face: 'Select.face', edge: 'Select.edge', vertex: 'Select.vertex', curve: 'Select.curve', point: 'Select.point', region: 'Select.region', plane: 'Select.plane' };
  /** An axis, a point or a curve in space: what a feature made. */
  const inSpace = hit => ['axis', 'point', 'curve'].includes(hit.ref?.kind);
  const ICONS = { face: 'face', edge: 'edge', vertex: 'point', point: 'point', curve: 'line', plane: 'plane', region: 'sketch' }, iconOf = hit => (inSpace(hit) ? { axis: 'axis', point: 'datum-point', curve: 'curve' }[hit.ref.kind] : ICONS[hit.kind]);
  const titleOf = hit => {
    const part = hit.part && (state.dialog?.input || state.result).parts.find(p => p.id === hit.part), maker = makerOf(hit);
    if (inSpace(hit) && maker) return [t('Feature.' + maker.type), maker.name].join(' · ');
    return [hit.kind === 'plane' && !hit.ref.id ? t('Plane.' + hit.ref.name) : t(NAMES[hit.kind]), part ? app.parts.name(part) : null, maker?.name].filter(Boolean).join(' · ');
  };

  /** Everything that lies under the pointer, one below the other: what is hidden behind a face can be chosen there. In a dialog: what its field takes, of the parts before the feature. */
  function under(e) {
    const seen = new Set(), list = [], input = state.dialog?.input || state.result, wanted = h => !state.dialog || state.picker.field?.wants(h);
    for (const raw of viewport.hitsAt(e.ndc, { touch: e.touch, hidden: true })) {
      const hit = nameHit(raw, input), key = hit && JSON.stringify([hit.kind, hit.ref?.face, hit.ref?.faces, hit.ref?.vertex && hit.ref.at, hit.sketch, hit.entity, hit.ref?.id || hit.ref?.name, hit.part]);
      if (hit && !seen.has(key) && wanted(hit)) { seen.add(key); list.push({ hit, raw }); }
    }
    return list.slice(0, 14);
  }

  function selectOther(e, list) {
    const choose = hit => { if (state.mode === 'dialog') { if (state.picker.offer(hit)) app.dialog.picked(); } else app.selected.toggle(hit); };
    openMenu(e.clientX, e.clientY, list.map(({ hit }) => [iconOf(hit), titleOf(hit), () => choose(hit)]));
    [...box.children].forEach((b, i) => {
      b.addEventListener('pointerenter', () => viewport.setHover(list[i].raw));
      b.addEventListener('pointerleave', () => viewport.setHover(null));
    });
  }

  /** The outline of a flat face at 1:1 for a laser or a water jet. */
  async function saveFace(part, hit, face) {
    const dxf = await faceDxf(state.kernel, part, face, hit.ref.at).catch(e => { console.warn('MatShape: DXF failed', e); return null; });
    if (dxf) download(fileName(`${state.model.name} - ${app.parts.name(part)}`, 'dxf'), dxf, 'application/dxf');
    else toast(t('Export.Failed'), 'danger');
  }

  viewport.on('context', e => {
    if (state.mode === 'pickplane') { app.sketch.stopPicking(); return; }
    if (state.kind !== 'studio' || state.mode === 'sketch' || !state.result) return;
    const found = idle.at(e), hit = found?.hit, list = under(e), other = list.length > 0 && ['layers', t('Context.Other'), () => setTimeout(() => selectOther(e, list), 30)];       // the toolkit closes this menu first
    if (state.mode === 'dialog') { openMenu(e.clientX, e.clientY, [other, ['zoom-fit', t('Context.Fit'), () => viewport.fit()]].filter(Boolean)); return; }
    if (!hit) {
      openMenu(e.clientX, e.clientY, [['zoom-fit', t('Context.Fit'), () => viewport.fit()], ['home', t('Context.Iso'), () => viewport.setView('iso')], ['plane', t('Context.Planes'), () => app.view.togglePlanes()],
        ...(state.hidden.size ? [null, ['eye', t('Context.ShowAll'), () => app.parts.showAll()]] : [])]);
      return;
    }
    // the menu is about what was clicked; when that is one of several chosen things, about all of them
    if (!app.selected.hits().some(h => JSON.stringify(h.ref) === JSON.stringify(hit.ref) && h.kind === hit.kind)) app.selected.set([hit]);
    const part = hit.part && state.result.parts.find(p => p.id === hit.part), maker = makerOf(hit), edit = canEdit(), make = type => () => app.dialog.create(type);
    const partsMeant = () => [...new Set(app.selected.hits().map(h => h.part).filter(Boolean))], others = part && state.result.parts.length > 1;
    const frame = hit.frame || (hit.kind === 'plane' && (state.result.planes.find(p => p.fid === hit.ref.id)?.frame || app.standard(hit.ref.name))) || (hit.sketch && state.result.sketches.find(s => s.fid === hit.sketch)?.frame);
    openMenu(e.clientX, e.clientY, [
      maker && edit && ['edit', t('Context.Edit', maker.name), () => app.dialog.edit(maker.id)],
      edit && frame && !hit.sketch && ['sketch', t('Context.Sketch'), () => { app.selected.set([hit]); app.dialog.create('sketch'); }],
      edit && (hit.flat || hit.kind === 'region') && ['extrude', t('Feature.extrude'), make('extrude')],
      edit && ['edge', 'face'].includes(hit.kind) && ['fillet', t('Feature.fillet'), make('fillet')],
      edit && ['edge', 'face'].includes(hit.kind) && ['chamfer', t('Feature.chamfer'), make('chamfer')],
      edit && hit.kind === 'face' && ['shell', t('Feature.shell'), make('shell')],
      edit && hit.kind === 'face' && ['move-face', t('Feature.moveface'), make('moveface')],
      edit && hit.kind === 'face' && ['delete-face', t('Feature.deleteface'), make('deleteface')],
      null,
      other,
      frame && ['normal-to', t('Context.LookAt'), () => viewport.lookAt(frame)],
      ['zoom-fit', t('Context.FitThis'), () => viewport.fit(found.view ? [found.view.ref || found.view] : undefined)],
      hit.flat && ['download', t('Context.FaceDxf'), () => saveFace(part, hit, found.view.faceId)],
      part && ['part', t('Context.SelectPart'), () => { app.selected.clear(); app.parts.select(part.id); }],
      null,
      part && ['eye-off', t('Context.HidePart'), () => { app.selected.clear(); app.parts.toggleHidden(part.id); }],
      others && ['isolate', t('Part.Isolate'), () => app.parts.isolate(partsMeant())],
      others && ['eye-off', t('Part.HideOthers'), () => app.parts.hideOthers(partsMeant())],
      state.hidden.size > 0 && ['eye', t('Context.ShowAll'), () => app.parts.showAll()],
      null,
      edit && hit.kind === 'face' && ['palette', t('Props.Face.Color'), () => app.parts.properties()],
      part && ['info', t('Props.Open'), () => app.parts.properties(partsMeant())],
    ].filter(x => x !== false && x !== undefined && x !== 0));
  });

  return { openMenu, idle };
}
