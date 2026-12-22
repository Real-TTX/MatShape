/* MatShape – files: CAD files in (STEP, IGES, BREP through OpenCascade; STL) as a feature "import" with their bodies, a tab that was downloaded as JSON as a new tab; the model out (STEP, STL,
   OBJ, 3MF, PNG, JSON), and versions. */

import { moveMesh } from './assembly.js';
import { configured } from './configure.js';
import { readTabFile, tabFile } from './content.js';
import { toObj, toStl, toThreeMf, weld, zip } from './export.js';
import { deflate } from './kernel/client.js';
import { packArray, readCad } from './step.js';
import { cut, download, el, fileName, t, toast, uid } from './util.js';

const KINDS = { stp: 'step', step: 'step', igs: 'iges', iges: 'iges', brep: 'brep', brp: 'brep', json: 'json' };
/** Round faces in files are finer than in the view: 0.01 mm, 5°. */
const FINE = { chord: 0.01, angle: Math.PI / 36 };

/** A mesh as it is kept in the content (model.js, import). */
const packMesh = b => ({ name: b.name, p: packArray(b.positions), i: packArray(b.indices), f: packArray(b.faces) });

/** The one of an STL file: it has no faces, and three corners of its own for every triangle – with shared corners it takes a third of the room in the tab. */
function packStl({ name, positions }) {
  const { points, index } = weld(positions);
  return { name, p: packArray(points), i: packArray(index) };
}

export function createFiles(app) {
  const { root, state, viewport, canEdit } = app;
  const { store, net } = app.saving;

  // ---- in ------------------------------------------------------------------------------------------------------------------

  const input = el('input', { type: 'file', accept: '.step,.stp,.iges,.igs,.brep,.brp,.stl,.json', class: 'mat-sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  root.append(input);
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || !canEdit() || state.kind !== 'studio' || !await app.leave()) return;
    const kind = KINDS[file.name.toLowerCase().split('.').pop()] || 'stl', tab = state.studio.id;
    toast(t('Import.Reading', file.name), 'info');
    try {
      if (kind === 'json') { await reopen(await file.text(), file.name.replace(/(\.matshape)?\.json$/i, '')); return; }
      const { bodies, packed } = await read(new Uint8Array(await file.arrayBuffer()), kind);
      // reading takes a while: the person may have gone to another tab or opened something
      if (state.studio.id !== tab && !await app.openStudio(tab)) return;
      if (!await app.leave()) return;
      const id = uid('f'), parts = {};
      bodies.forEach((b, k) => { if (b.color || bodies.length > 1) parts[bodies.length > 1 ? `${id}.${k}` : id] = { name: b.name, ...(b.color ? { color: b.color } : {}) }; });
      const feature = { id, type: 'import', name: cut(file.name.replace(/\.[^.]+$/, ''), 120), params: { file: file.name, bodies: packed } };
      const made = app.insertFeatures([feature], parts);
      if (!made) return;
      await made;
      // a file can be read and still have no closed body in it
      const { state: how, key, args = [] } = state.result?.status[id] || {};
      if (how === 'error' || how === 'warn') toast(t(key, ...args), how === 'error' ? 'danger' : 'warning'); else toast(t('Import.Done', bodies.length), 'success');
    } catch (e) { console.warn('MatShape: import failed', e); toast(t('Import.Failed'), 'danger'); }
  });

  /** A tab that was downloaded comes back as a new tab. Its numbers without a unit count in the unit of the model it was made in: in a model with another one they would be other lengths. */
  async function reopen(text, name) {
    const { units, content } = readTabFile(text);
    if (units && units !== state.model.units) { window.MatUi.alert(t('Import.Units', units, state.model.units), { title: t('Import.Failed'), icon: 'alert' }); return; }
    if (await app.openStudio(await store.fork({ content }, cut(name, 80)))) toast(t('Import.Tab'), 'success');
  }

  /** The bodies of a file and how they are kept in the content. */
  async function read(bytes, kind) {
    // STEP and BREP come in as exact bodies (their faces, edges and holes can be worked on like own ones); without the exact kernel, and for IGES and STL, as triangles
    let bodies = [];
    if (state.kernel.exact && (kind === 'step' || kind === 'brep')) {
      try { bodies = await state.kernel.read(bytes, kind); } catch (e) { console.warn('MatShape: exact import failed', e); }
    }
    const packed = [];
    for (const b of bodies) packed.push({ name: b.name, x: packArray(await deflate(b.brep)) });
    if (!bodies.length) {
      bodies = (await readCad(bytes, kind)).filter(b => b.indices.length);
      if (!bodies.length) throw new Error('nothing in it');
      packed.push(...bodies.map(kind === 'stl' ? packStl : packMesh));
    }
    return { bodies, packed };
  }

  // ---- out -----------------------------------------------------------------------------------------------------------------

  /** What can be seen, that is what a file gets: the parts of the Part Studio, or those of the assembly at their places. */
  function visible() {
    if (state.kind === 'assembly') { const { items, hidden } = app.assembly; return app.assembly.parts().filter((_, i) => !hidden.has(items[i].unit)); }
    return (state.result?.parts || []).filter(p => !state.hidden.has(p.id)).map(p => ({ id: p.id, name: app.parts.name(p), color: p.color, source: p }));
  }

  /** The parts with fine meshes. Instances of an assembly come from the results of several Part Studios. */
  async function refine(items) {
    const results = new Map();
    for (const x of items) { const list = results.get(x.source.result) || new Map(); list.set(x.source.id, x.source); results.set(x.source.result, list); }
    const meshes = new Map();
    for (const list of results.values()) { const sources = [...list.values()], made = await state.kernel.fine(sources, FINE); sources.forEach((p, i) => meshes.set(p, made[i])); }
    return items.map(({ id, name, color, source, matrix }) => { const mesh = meshes.get(results.get(source.result).get(source.id)); return { id, name, color, mesh: matrix ? moveMesh(mesh, matrix) : mesh }; });
  }

  async function exportAs(kind) {
    if (kind === 'drawing') { app.helpers.openDrawing(); return; }
    // while a feature or sketch is open, the view shows the model without what comes after it: it is accepted first, so that the file has the whole model
    if (kind !== 'png' && (state.mode === 'dialog' || state.mode === 'sketch') && !await app.leave()) return;
    const name = state.model.name + (store.tabs().length > 1 ? ' - ' + state.studio.name : '');
    if (kind === 'json') { download(fileName(name, 'matshape.json'), tabFile(state.model.units, store.content(state.studio.id)), 'application/json'); return; }
    if (kind === 'png') { const png = await viewport.image(); if (png) download(fileName(name, 'png'), png); return; }
    // a change that is still being computed belongs into the file too (once more: another one may have come in between)
    if (state.kind === 'studio' && !(await app.redraw() || await app.redraw())) { toast(t('Export.Failed'), 'danger'); return; }
    const parts = visible(), open = [];
    if (!parts.length) { toast(t('Export.Empty'), 'warning'); return; }
    app.setStatus(t('Export.Making'));
    try {
      if (kind === 'step') download(fileName(name, 'step'), await state.kernel.step(parts.map(({ source, ...p }) => ({ ...p, part: source })), name, open), 'application/step');
      else {
        const all = await refine(parts), names = all.map(p => p.name);
        download(fileName(name, kind), kind === 'stl' ? toStl(all, name) : kind === 'obj' ? toObj(all, names) : toThreeMf(all, names, name));
      }
      if (open.length) toast(t('Export.Open', open.join(', ')), 'warning');
    } catch (e) { console.warn('MatShape: export failed', e); toast(t('Export.Failed'), 'danger'); }
    app.setStatus('');
  }

  /** Every configuration of the open Part Studio and the Part Studio itself, each as a file of its own (step, stl, 3mf), in one ZIP. Parts that are hidden are left out. */
  async function exportConfigurations(kind) {
    if (!await app.leave()) return;
    const content = store.content(state.studio.id), rows = [{ id: null, name: t('Config.Default') }, ...(content.configurations || [])], title = state.model.name + (store.tabs().length > 1 ? ' ' + state.studio.name : ''), files = [], empty = [], open = [];
    app.setStatus(t('Config.Exporting'));
    try {
      for (const { id, name } of rows) {
        const result = await state.kernel.regenerate(configured(content, id), state.model.units), parts = result.parts.filter(p => !state.hidden.has(p.id)), file = fileName(`${title} ${name}`, kind);
        try {
          if (!parts.length) empty.push(name);
          else if (kind === 'step') files.push([file, await state.kernel.step(parts.map(p => ({ part: p, name: app.parts.name(p), color: p.color })), `${title} ${name}`, open)]);
          else {
            const meshes = await state.kernel.fine(parts, FINE), list = parts.map((p, i) => ({ ...p, mesh: meshes[i] }));
            files.push([file, new Uint8Array(await new Blob([kind === 'stl' ? toStl(list, name) : toThreeMf(list, list.map(app.parts.name), name)]).arrayBuffer())]);
          }
        } finally { state.kernel.release(result); }
      }
      if (files.length) download(fileName(`${title} ${t('Config.Title')} ${kind.toUpperCase()}`, 'zip'), new Blob([zip(files)], { type: 'application/zip' }));
      if (empty.length) toast(t('Config.ExportEmpty', empty.join(', ')), 'warning');
      if (open.length) toast(t('Export.Open', [...new Set(open)].join(', ')), 'warning');
    } catch (e) { console.warn('MatShape: export failed', e); toast(t('Export.Failed'), 'danger'); }
    app.setStatus('');
  }

  // ---- versions ------------------------------------------------------------------------------------------------------------

  async function createVersion() {
    if (!await app.leave()) return;
    const name = await window.MatUi.prompt(t('Version.NameLabel'), { title: t('Version.Create'), value: t('Version.DefaultName', new Date().toLocaleString(document.documentElement.lang)) });
    if (!name?.trim()) return;
    try {
      // a version is made from what the server has: everything has to be there first
      await store.flush();
      if (store.overall().waiting) { toast(t('Version.NotSavedYet'), 'warning'); return; }
      await net.ask('POST', `/live/models/${app.modelId}/versions`, { name: name.trim() });
      toast(t('Version.Created', name.trim()), 'success');
    } catch { toast(t('Version.Failed'), 'danger'); }
  }

  return { import: () => input.click(), exportAs, exportConfigurations, createVersion };
}
