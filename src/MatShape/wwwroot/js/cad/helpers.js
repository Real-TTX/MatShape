/* MatShape – the helpers that build or show something in dialogs of their own: the AI assistant, a picture as a 3D model, 3D generation, the technical drawing. Here is what each of them
   may do in the editor; what they add is one step of the history. */

import { Assistant } from './assistant.js';
import { DrawingDialog } from './drawingdialog.js';
import { ImageDialog } from './imagedialog.js';
import { MeshDialog } from './meshdialog.js';
import { copy, normalize } from './content.js';
import { merge } from './merge.js';
import { loadKernel } from './model.js';
import { t, toast } from './util.js';

export function createHelpers(app) {
  const { root, $, state, viewport, canEdit } = app;
  const { store } = app.saving;

  // ---- the AI assistant (only when the page offers it) ---------------------------------------------------------------------

  let asked = null;

  /** What the AI does not get to see: pictures behind sketches and imported bodies (they are big and say nothing about the model). */
  const slim = f => (f.params?.image ? { ...f, params: { ...f.params, image: undefined } } : f.type === 'import' ? { ...f, params: { file: f.params?.file, bodies: [] } } : f);

  /** … and what comes back into its answer from the content it was asked about. */
  function whole(content, from) {
    const old = new Map(from.features.map(f => [f.id, f]));
    for (const f of content.features || []) {
      const { params: was, folder } = old.get(f.id) || {};
      if (folder && !('folder' in f)) f.folder = folder;
      if (was?.image && f.params && !f.params.image) f.params.image = was.image;
      if (f.type === 'import' && was?.bodies && !f.params?.bodies?.length) f.params = { ...f.params, bodies: was.bodies };
    }
    if (from.folders && !content.folders) content.folders = from.folders;
    return normalize(content);
  }

  const aiPanel = $('[data-ai-panel]');
  const assistant = aiPanel ? new Assistant(aiPanel, {
    studioId: () => state.studio.id,
    leave: () => app.leave(),
    content: () => { asked = { id: state.studio.id, content: store.content(state.studio.id) }; return { ...asked.content, features: asked.content.features.map(slim) }; },
    // the answer is a change of the content that was asked about; what the person (or somebody else) did meanwhile stays, also where both changed the same feature
    apply: async content => {
      const { id } = asked;
      if (!store.has(id) || !await app.openStudio(id) || !await app.leave()) return null;
      const before = store.content(id), kept = [];
      const { content: next } = merge(asked.content, whole(copy(content), asked.content), before, key => { kept.push(key); return 'theirs'; });
      state.content = copy(next);
      await app.commit();
      if (kept.length) toast(t('Ai.KeptYours'), 'info');
      return { id, before, after: store.content(id) };
    },
    statusOf: ids => ids
      .map(id => ({ id, f: state.content.features.find(x => x.id === id), s: state.result?.status[id] }))
      .filter(x => x.f && x.s?.state === 'error')
      .map(x => ({ id: x.id, name: x.f.name || x.f.type, message: t(x.s.key, ...(x.s.args || [])) })),
    // only the work of the AI goes, not what came after it
    undo: async steps => {
      const { id } = steps[0];
      if (!canEdit() || !store.has(id) || !await app.openStudio(id) || !await app.leave()) return false;
      for (const { before, after } of [...steps].reverse()) store.revert(id, before, after, () => 'mine');
      app.takeContent();
      return true;
    },
    // separate parts that interpenetrate (one part is one solid; separate parts may only touch): sent back to the AI for a repair
    overlaps: async () => {
      const parts = state.result?.parts || [];
      const named = id => { const p = parts.find(x => x.id === id); return p ? app.parts.name(p) : id; };
      try { return (await state.kernel.overlaps(state.result)).map(o => ({ ...o, aName: named(o.a), bName: named(o.b) })); } catch { return []; }
    },
    fit: () => viewport.fit(true),
    busy: on => root.classList.toggle('is-ai-busy', on),
  }) : null;

  // ---- picture -> 3D model, 3D generation ----------------------------------------------------------------------------------

  const imageElement = document.getElementById('ms-image');
  const imageDialog = imageElement ? new ImageDialog(imageElement, {
    apply: (features, parts) => { if (canEdit() && app.insertFeatures(features, parts)) toast(t('Studio.Image.Added', features.length)); },
    toAi: assistant ? file => { assistant.open(true); assistant.attach([file]); if (!assistant.input.value.trim()) assistant.input.value = t('Studio.Image.AiPrompt'); } : null,
    toMesh: file => openMesh(file),
  }) : null;

  // the 3D generation (like Meshy): a picture, up to four views or a text become a mesh at Meshy, then a solid part of the open Part Studio
  const meshElement = document.getElementById('ms-mesh');
  const meshDialog = meshElement ? new MeshDialog(meshElement, {
    modelId: app.modelId,
    studioId: () => state.studio.id,
    kernel: () => loadKernel(),
    units: () => state.model?.units || 'mm',
    unit: () => app.unit(),
    occupied: () => {
      const parts = state.kind === 'studio' ? state.result?.parts || [] : [];
      if (!parts.length) return null;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const p of parts) {
        const b = p.box;
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
      }
      return { min, max };
    },
    apply: ({ feature, name, color }) => {
      if (!canEdit() || state.kind !== 'studio') { toast(t('Studio.Mesh.NeedStudio'), 'warning'); return false; }
      return app.insertFeatures([feature], { [feature.id]: { name, color } });
    },
    // the way of the AI blocks: the request goes to the assistant (which builds a figure feature, changeable in the chat)
    toAssistant: assistant ? async ({ prompt, files }) => {
      assistant.open(true);
      if (files.length) await assistant.attach(files);
      assistant.input.value = prompt;
      await assistant.submit();
    } : null,
    // a result that came while the dialog was closed: the tool shows it
    ready: on => $('[data-action="mesh"]')?.classList.toggle('is-ready', on),
  }) : null;

  // ---- the technical drawing of the visible parts (also for people who may only look) --------------------------------------

  const drawingElement = document.getElementById('ms-drawing');
  const drawingDialog = drawingElement ? new DrawingDialog(drawingElement, {
    kernel: () => state.kernel,
    parts: () => (state.result?.parts || []).filter(p => !state.hidden.has(p.id)),
    name: () => (store.tabs().length > 1 ? state.studio.name : state.model.name),
    modelName: () => state.model.name,
    units: () => state.model.units,
    unit: () => app.unit(),
    person: app.person,
    content: () => state.content,
    variables: () => state.result?.variables,
    all: () => state.result?.parts || [],
    partName: part => app.parts.name(part),
    asTab: drawing => app.tabs.add('drawing', { ...drawing, source: state.studio.id }),
  }) : null;

  // what is open in the editor is ended before one of these dialogs opens: they add to the finished model
  const openImage = async file => { if (canEdit() && imageDialog && await app.leave()) imageDialog.open(file); };
  const openMesh = async file => { if (canEdit() && meshDialog && await app.leave()) meshDialog.open(file); };
  const openDrawing = async () => { if (drawingDialog && state.result && await app.leave()) drawingDialog.open(); };

  // ---- a picture dropped on the view or pasted (outside of fields) ---------------------------------------------------------

  const takesPicture = () => canEdit() && imageDialog && state.mode !== 'sketch';
  const pictureIn = files => [...(files || [])].find(f => /^image\//.test(f.type));
  root.addEventListener('dragover', e => { if (takesPicture() && e.dataTransfer?.types?.includes('Files') && !e.target.closest('[data-ai-panel]')) e.preventDefault(); });
  root.addEventListener('drop', e => {
    if (e.target.closest('[data-ai-panel]')) return;
    const file = pictureIn(e.dataTransfer?.files);
    if (file && takesPicture()) { e.preventDefault(); openImage(file); }
  });
  document.addEventListener('paste', e => {
    if (e.target.closest?.('input, textarea, [contenteditable], dialog')) return;
    const file = pictureIn(e.clipboardData?.files);
    if (file && takesPicture()) { e.preventDefault(); openImage(file); }
  });

  return {
    openImage: () => openImage(), openMesh: () => openMesh(), openDrawing,
    openAssistant: () => { if (assistant?.panel.hidden) app.side.show(null); assistant?.open(); },
    closeAssistant: () => { if (assistant && !assistant.panel.hidden) assistant.open(false); },
    /** A generation of the 3D AI that was running when the page was left goes on. */
    resume: () => { if (canEdit()) meshDialog?.resume(); },
  };
}
