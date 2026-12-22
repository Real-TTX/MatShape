/* MatShape – a drawing as a tab of its own (like the drawings of OnShape): sheets of a Part Studio or an assembly of the model, made again whenever that changes. The settings are in the side
   bar, the choices of what is chosen in a card over the sheet (both drawing-panel.js), the tools above (drawing-tools.js). Here is the rest: what is open, the sheet as it is shown, zoom and
   pointer, dragging, and every change as one step of the history of the tab. The notes hold on to edges, corners and faces (drawing-model.js), so they are measured again with the model;
   those that lost their place are red and are asked for again. Content of the tab: { features: [], drawing: … } (drawing-setup.js). */

import { DrawingSource } from './drawing-source.js';
import { complete, dropSheet, sheetAfter, sheetIn, sheetsOf } from './drawing-setup.js';
import { SHEETS } from './drawing-sheet.js';
import { cutEnds } from './drawing-compose.js';
import { noteAt, renewed } from './drawing-notes.js';
import { TOOLS, TOOL_OF, balloonsFor, makeTool } from './drawing-tools.js';
import { cardFor, renderPanel } from './drawing-panel.js';
import { saveSheets, sheetOf, showPrims, svgOf, today } from './drawing-page.js';
import { STANDARD_PLANES } from './geom.js';
import { materialName } from './part-numbers.js';
import { dist2 } from './drawing-geom.js';
import { dot } from './topo.js';
import { clamp, clone, el, icon, t, toast, uid } from './util.js';

const SVGNS = 'http://www.w3.org/2000/svg';
/** Pixels of a millimetre of the paper at zoom 1. */
const MM = 3.78;
const CHOSEN = '#d97706', NEW = '#2563eb';
/** Views that stand under or over the front view, and those beside it: they stay in line with it. */
const UPRIGHT = new Set(['top', 'bottom']), LEVEL = new Set(['left', 'right', 'back']);
/** After these the note is open for its texts, not the next one. */
const ONCE = new Set(['text', 'leader', 'finish', 'gtol', 'datum', 'detail']);
/** What a note keeps when its places are picked again. */
const FORMAT = ['pre', 'suf', 'tol', 'places'], OWN = ['text', 'size', 'bold', 'rough', 'way', 'sign', 'zone', 'unit', 'dia', 'mod', 'datums', 'letter', 'factor', 'count'];

export class DrawingEditor {
  /** ui: { sheet (container over the view), panel (settings), toolbar }; host: { kernel(), studios(), units(), unit(), person(), modelName(), name(), change(fn(drawing)), canEdit(), status(text), id?(), partName?(part) } */
  constructor(ui, host) {
    this.ui = ui;
    this.host = { partName: part => part.name || t('Part.Default', part.number), materialName, ...host };
    this.source = new DrawingSource(this.host);
    this.d = this.sheet = this.svg = this.selected = this.active = null;
    this.zoom = 1;
    this.page = 0;
    this.reachOf = 9;
    this.books = new Map();              // sheet -> { key, book }
    this.memory = new Map();             // note -> { from (as it is stored), note (with its places of today) }
    this.fingers = new Map();
    this.card = el('section', { class: 'ms-drawcard mat-form', 'aria-label': t('Drawing.Chosen'), hidden: true });
    this.bar = el('div', { class: 'ms-drawbar', hidden: true });
    ui.sheet.parentElement.append(this.card, this.bar);
    this.fillToolbar();
    ui.toolbar.addEventListener('click', e => {
      const b = e.target.closest('[data-draw-tool], [data-draw-action]');
      if (!b) return;
      if (b.dataset.drawTool) this.setTool(b.dataset.drawTool);
      else this.action(b.dataset.drawAction);
    });
    ui.sheet.addEventListener('wheel', e => { e.preventDefault(); this.setZoom(this.zoom * Math.pow(1.0015, -e.deltaY), e); }, { passive: false });
    ui.sheet.addEventListener('pointerdown', e => this.down(e));
    ui.sheet.addEventListener('pointermove', e => this.move(e));
    ui.sheet.addEventListener('pointerup', e => this.up(e));
    ui.sheet.addEventListener('pointercancel', e => this.cancel(e));
    ui.sheet.addEventListener('pointerleave', () => { if (!this.drag) { this.pointer = null; this.overlaySoon(); } });
    ui.sheet.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('keydown', e => this.key(e));
  }

  // ---- open and close ---------------------------------------------------------------------------------------------------------------------------------------------

  /** Shows a drawing (the content of the tab); made again from its source when that or the settings changed. */
  open(drawing) {
    const id = this.host.id?.() ?? this.host.name();
    if (!this.d || id !== this.id) {
      this.close();
      this.id = id;
      this.first = true;
      this.setTool('select');
    }
    this.all = drawing || {};
    this.pick1();
    this.bar.hidden = false;
    this.compute();
  }

  /** Takes the open sheet out of the drawing. */
  pick1() {
    const sheets = sheetsOf(this.all);
    this.page = clamp(this.page, 0, sheets.length - 1);
    this.count = sheets.length;
    this.d = clone(sheets[this.page]);
    // one that is gone is said to be gone (drawing-page.js): another part in its place would look right and be wrong
    this.d.source ??= this.source.sources()[0]?.id ?? null;
  }

  close() {
    this.d = this.all = this.sheet = this.book = this.svg = this.selected = this.active = this.drag = this.id = null;
    this.page = 0;
    this.books.clear();
    this.memory.clear();
    this.source.close();
    this.ui.sheet.replaceChildren();
    this.card.hidden = this.bar.hidden = true;
  }

  showPage(n) {
    this.page = n;
    this.selected = null;
    this.setTool('select');
    this.pick1();
    this.compute();
  }

  // ---- changes ------------------------------------------------------------------------------------------------------------------------------------------------------

  /** A change of the open sheet: one step of the history of the tab (the editor gets it back through open). fn(sheet, drawing) */
  edit(fn, page = this.page) {
    if (!this.host.canEdit() || !this.d) return;
    const notes = new Map([...this.memory].map(([id, m]) => [id, m.note])), source = this.d.source;
    this.changing = this.host.change(all => {
      // what a new drawing starts with is written down with its first change, so that it stays when the defaults change one day
      Object.assign(all, clone(complete(all)));
      all.block = { ...all.block, date: all.block?.date || today(), by: all.block?.by ?? this.host.person() };
      const d = sheetIn(all, page);
      d.source ||= source;
      d.notes = d.notes.map(n => notes.get(n.id) || n);
      fn(d, all);
    });
  }
  editNote(id, more) { this.edit(d => { d.notes = d.notes.map(n => (n.id === id ? clone({ ...n, ...more }) : n)); }); }

  /** A note a tool made (or the new places of one that was asked for again). */
  add(note) {
    const old = this.replacing && this.d.notes.find(n => n.id === this.replacing), keep = {};
    if (old) for (const k of [...FORMAT, ...(old.kind === note.kind ? OWN : [])]) if (old[k] !== undefined) keep[k] = old[k];
    const made = clone({ ...note, ...keep, id: old ? old.id : uid('n') });
    // shown at once; the content comes back a moment later
    this.d.notes = old ? this.d.notes.map(n => (n.id === old.id ? made : n)) : [...this.d.notes, made];
    this.memory.delete(made.id);
    this.selected = made.id;
    this.layout();
    this.edit(d => { d.notes = old ? d.notes.map(n => (n.id === made.id ? made : n)) : [...d.notes, made]; });
    if (old || ONCE.has(made.kind)) this.setTool('select', made.id); else this.refreshCard();
    if (made.kind === 'text' || made.kind === 'leader') { const area = this.card.querySelector('textarea'); area?.focus(); area?.select(); }
  }
  addSection(s) { this.setTool('select', s.id); this.edit(d => { d.sections = [...d.sections, clone(s)]; }); }
  addBreak(b) { this.setTool('select', b.id); this.edit(d => { d.breaks = [...d.breaks, clone(b)]; }); }

  remove(id) {
    const x = this.chosen(id);
    if (!x || x.type === 'view') return;
    this.selected = null;
    this.edit(d => {
      if (id === 'section') d.section = null;
      d.sections = d.sections.filter(s => s.id !== id);
      d.breaks = d.breaks.filter(b => b.id !== id);
      // what was noted in a view that goes goes with it
      d.notes = d.notes.filter(n => n.id !== id && n.view !== id);
      if (d.moved[id]) { const { [id]: _, ...rest } = d.moved; d.moved = rest; }
    });
    this.refreshCard();
    this.drawOverlay();
  }

  /** A number at every part that has none in this view (or the best one for it). */
  balloons(key = null) {
    const view = key || ['explode', 'iso', 'front', 'top', 'left', 'right', 'back', 'bottom'].find(k => this.sheet?.view(k)), list = view ? balloonsFor(this, view) : [];
    if (!list.length) { toast(t('Drawing.BalloonsDone')); return; }
    this.edit(d => { d.notes = [...d.notes, ...clone(list)]; d.list = true; });
  }

  addPage() {
    const d = this.d;
    if (!d || !this.host.canEdit()) return;
    this.selected = null;
    // the drawing comes back with the new sheet, and that one is opened then
    this.page = this.count;
    this.edit((_, all) => { all.sheets = [...(all.sheets || []), clone(sheetAfter(d))]; }, 0);
  }
  removePage() {
    const n = this.page;
    this.books.clear();
    this.edit((_, all) => dropSheet(all, n));
    this.showPage(Math.max(0, n - 1));
  }

  // ---- making the sheet ------------------------------------------------------------------------------------------------------------------------------------------------

  compute() {
    const job = this.making = this.make().finally(() => { if (this.making === job) this.making = null; });
    return job;
  }

  async make() {
    const { d, page } = this, key = this.source.key(d);
    if (this.books.get(page)?.key !== key) {
      // the source answers one question at a time, and the file that is being written has asked first
      if (this.saving) { await this.saving; if (!this.d || this.page !== page || this.source.key(this.d) !== key) return; }
      const busy = setTimeout(() => this.ui.sheet.classList.add('is-busy'), 300);
      let book = null;
      try { book = await this.source.load(d); } catch (e) { console.warn('MatShape: drawing failed', e); toast(t('Drawing.Failed'), 'danger'); } finally { clearTimeout(busy); }
      // another drawing or sheet, or other settings, were opened meanwhile
      if (!this.d || this.page !== page || this.source.key(this.d) !== key) return;
      this.ui.sheet.classList.remove('is-busy');
      if (!book) return;
      this.books.set(page, { key, book });
    }
    this.book = this.books.get(page).book;
    this.d.notes = this.keepUp(this.d, this.book, this.memory);
    this.layout();
    this.renderPanel();
    this.refreshCard();
    this.hint();
    if (this.first) { this.first = false; requestAnimationFrame(() => this.fit()); }
  }

  /** The notes with their places of now: so they find them again after the next change of the model too, and are saved that way with the next change of the drawing. */
  keepUp(d, book, memory = new Map()) {
    const view = key => book.views.find(v => v.key === key) || book.views.find(v => v.key === d.notes.find(n => n.kind === 'detail' && n.id === key)?.view);
    return d.notes.map(n => {
      const from = JSON.stringify(n), was = memory.get(n.id), base = was?.from === from ? was.note : n, v = n.view && view(n.view), note = v?.box ? renewed(base, v) : base;
      memory.set(n.id, { from, note });
      return clone(note);
    });
  }

  layout() {
    const { sheet, empty } = sheetOf(this.d, this.book, this.host, [this.page + 1, this.count]);
    // a sheet of another size is shown whole
    if (this.sheet && (this.sheet.width !== sheet.width || this.sheet.height !== sheet.height)) requestAnimationFrame(() => this.fit());
    this.sheet = sheet;
    this.empty = empty;
    this.draw();
    this.renderBar();
  }
  /** While something is dragged: at most once per picture. */
  layoutSoon() { this.frame ||= requestAnimationFrame(() => { this.frame = 0; if (this.d) this.layout(); }); }

  draw() {
    const box = this.ui.sheet, svg = svgOf(this.sheet), old = this.svg;
    svg.classList.add('ms-sheet__svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', this.d.title || this.host.name());
    // what is chosen, and what a tool shows while it is used
    this.overlay = document.createElementNS(SVGNS, 'g');
    this.overlay.setAttribute('pointer-events', 'none');
    svg.append(this.overlay);
    this.svg = svg;
    if (old?.parentNode === box) box.replaceChild(svg, old); else box.replaceChildren(svg);
    this.applyZoom();
    this.drawOverlay();
  }

  renderPanel() { this.whenIdle(this.ui.panel, 'panelWaits', () => renderPanel(this.ui.panel, this)); }
  refreshCard() {
    this.whenIdle(this.card, 'cardWaits', () => {
      const parts = this.d && !this.empty ? cardFor(this) : null;
      this.card.replaceChildren(...(parts || []).filter(Boolean));
      this.card.hidden = !parts;
    });
  }
  /** Fields are built anew when nobody types in them: else what is being typed would be lost. */
  whenIdle(box, waits, render) {
    const field = document.activeElement;
    if (box.contains(field) && field.matches('textarea, input:not([type="checkbox"]):not([type="range"])')) {
      if (!this[waits]) { this[waits] = true; field.addEventListener('blur', () => setTimeout(() => { this[waits] = false; if (this.d) this.whenIdle(box, waits, render); }), { once: true }); }
      return;
    }
    // the keyboard stays where it was
    const list = () => [...box.querySelectorAll('button, input, select, textarea, summary')], at = box.contains(field) ? list().indexOf(field) : -1;
    render();
    if (at >= 0) list()[at]?.focus({ preventScroll: true });
  }

  /** The strip at the foot of the sheet: the sheets, and what is not right. */
  renderBar() {
    const { sheet, d, bar } = this, off = !this.host.canEdit(), lost = [...sheet.broken, ...(this.book?.sections || []).filter(s => s.gone).map(s => s.key)], words = ([a, b]) => `${a} : ${b}`, small = (text, act) => el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm', onclick: act }, text);
    const sizes = Object.keys(SHEETS), next = sizes[sizes.indexOf(d.sheet) + 1], notes = [], items = [];
    if (this.empty ? this.book?.parts && this.book.views.some(v => v.box) : !sheet.fits) {
      notes.push(el('div', { class: 'ms-drawbar__note is-warn', role: 'status' }, icon('alert'), el('span', null, this.empty ? t('Drawing.TooBig') : sheet.best ? t('Drawing.NoFit', words(sheet.scale), words(sheet.best)) : t('Drawing.TooBig')),
        !off && sheet.best && !this.empty && String(sheet.best) !== String(sheet.scale) ? small(words(sheet.best), () => this.edit(x => { x.scale = 'auto'; })) : null, !off && next ? small(next, () => this.edit(x => { x.sheet = next; })) : null));
    }
    if (this.book?.gone) notes.push(el('div', { class: 'ms-drawbar__note is-warn', role: 'status' }, icon('alert'), el('span', null, t('Asm.Config.Gone'))));
    if (lost.length) notes.push(el('div', { class: 'ms-drawbar__note is-bad', role: 'status' }, icon('alert'), el('span', null, t(lost.length === 1 ? 'Drawing.LostOne' : 'Drawing.LostMany', lost.length)), small(t('Drawing.Show'), () => { this.setTool('select', lost[(lost.indexOf(this.selected) + 1) % lost.length]); this.reveal(this.selected); })));
    if (this.count > 1 || !off) {
      for (let i = 0; i < this.count; i++) items.push(el('button', { type: 'button', class: 'ms-drawbar__page', 'aria-pressed': String(i === this.page), 'aria-label': t('Drawing.Page', i + 1), onclick: () => { if (i !== this.page) this.showPage(i); } }, String(i + 1)));
      if (!off) items.push(el('button', { type: 'button', class: 'ms-drawbar__page', 'aria-label': t('Drawing.PageAdd'), 'data-tip': t('Drawing.PageAdd'), onclick: () => this.addPage() }, icon('plus')));
      if (!off && this.count > 1) items.push(el('button', { type: 'button', class: 'ms-drawbar__page', 'aria-label': t('Drawing.PageRemove'), 'data-tip': t('Drawing.PageRemove'), onclick: () => this.removePage() }, icon('trash')));
    }
    bar.replaceChildren(...notes, items.length ? el('div', { class: 'ms-drawbar__pages', role: 'group', 'aria-label': t('Drawing.Pages') }, items) : '');
  }

  // ---- zoom --------------------------------------------------------------------------------------------------------------------------------------------------------------

  fit() {
    if (!this.sheet) return;
    const r = this.ui.sheet.getBoundingClientRect();
    this.zoom = Math.max(0.1, Math.min((r.width - 32) / this.sheet.width, (r.height - 32) / this.sheet.height) / MM);
    this.applyZoom();
  }

  /** at: { clientX, clientY }, what stays under the pointer. */
  setZoom(z, at) {
    const box = this.ui.sheet, p = at && this.paper(at);
    this.zoom = clamp(z, 0.1, 20);
    this.applyZoom();
    if (!p) return;
    const m = this.svg.getScreenCTM(), q = new DOMPoint(...p).matrixTransform(m);
    box.scrollLeft += q.x - at.clientX;
    box.scrollTop += q.y - at.clientY;
  }

  applyZoom() {
    if (!this.svg || !this.sheet) return;
    this.svg.style.width = Math.round(this.sheet.width * MM * this.zoom) + 'px';
    this.svg.style.height = Math.round(this.sheet.height * MM * this.zoom) + 'px';
  }

  /** Millimetres of the paper for so many pixels. */
  mm(px) { return px / (MM * this.zoom); }

  /** Scrolls to a note. */
  reveal(id) {
    const list = this.sheet.prims.filter(p => p.id === id), p = list[0], q = p && (p.p || p.pts?.[0] || p.c.a || p.c.c || p.c.p[0]), box = this.ui.sheet, r = box.getBoundingClientRect();
    if (!q || !this.svg) return;
    const at = new DOMPoint(...q).matrixTransform(this.svg.getScreenCTM());
    if (at.x < r.left + 20 || at.x > r.right - 20 || at.y < r.top + 20 || at.y > r.bottom - 20) { box.scrollLeft += at.x - r.left - r.width / 2; box.scrollTop += at.y - r.top - r.height / 2; }
  }

  // ---- what is under the pointer ------------------------------------------------------------------------------------------------------------------------------------

  /** Where the pointer is on the sheet (mm). */
  paper(e) {
    const m = this.svg?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  }

  /** The view at a point of the sheet: a detail first, else the one that is nearest. */
  viewAt(p) {
    let best = null, bd = 4;
    for (const q of this.sheet.placed) {
      if (q.detail) { if (dist2(p, [q.cx, q.cy]) < q.w / 2) return q; continue; }
      const d = Math.max(q.x0 - p[0], p[0] - q.x1, q.y0 - p[1], p[1] - q.y1, 0);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  /** What a tool can take at p: { key, v (ViewModel), q (the point in the view), snap, curve } or null. */
  pick(p, { points = true, curves = true, want } = {}) {
    const placed = !this.empty && this.viewAt(p), v = placed && this.sheet.view(placed.key)?.v;
    if (!v) return null;
    const q = placed.back(p), tol = this.mm(this.reachOf) / placed.k;
    return { key: placed.key, v, q, snap: points ? v.snap(q, tol) : null, curve: curves ? v.curve(q, tol, want ? c => want(c, v) : undefined) : null };
  }

  /** The cut line of a section up to its ends. */
  reach(pts, { v, p }) { return cutEnds({ pts }, v.box, p); }

  // ---- the pointer ------------------------------------------------------------------------------------------------------------------------------------------------------

  down(e) {
    if (!this.sheet) return;
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    this.reachOf = e.pointerType === 'touch' ? 18 : 9;
    this.ui.sheet.setPointerCapture(e.pointerId);
    if (this.fingers.size === 2) { this.stopDrag(); this.pan = this.press = null; this.pinch = this.spread(); return; }
    const p = this.paper(e);
    if (e.button === 1 || e.button === 2) { e.preventDefault(); this.startPan(e); return; }
    if (e.button !== 0 || !p || this.fingers.size > 2) return;
    this.press = { x: e.clientX, y: e.clientY };
    this.pointer = p;
    if (this.active) { this.overlaySoon(); return; }
    const id = noteAt(this.sheet.prims, p, this.mm(this.reachOf * 0.7)), view = id ? null : this.viewAt(p), edit = this.host.canEdit() && !this.empty, hit = id || view?.key || null;
    // a finger moves the paper; what was tapped before is what it can drag
    if (e.pointerType === 'touch' && (!hit || hit !== this.selected)) { this.startPan(e, hit); return; }
    if (id) { this.choose(id); if (edit) this.startDrag(id, p); return; }
    if (view && edit) { this.startDrag(view.key, p, true); return; }
    this.choose(null);
    this.startPan(e);
  }

  /** tap: what is chosen when the pointer goes up again where it came down (undefined: nothing changes) */
  startPan(e, tap) { this.pan = { x: e.clientX, y: e.clientY, left: this.ui.sheet.scrollLeft, top: this.ui.sheet.scrollTop, tap }; }
  spread() { const [a, b] = [...this.fingers.values()]; return { d: Math.max(20, dist2(a, b)), at: { clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 } }; }

  move(e) {
    if (this.fingers.has(e.pointerId)) this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.pinch && this.fingers.size === 2) {
      const now = this.spread(), was = this.pinch, box = this.ui.sheet;
      box.scrollLeft -= now.at.clientX - was.at.clientX;
      box.scrollTop -= now.at.clientY - was.at.clientY;
      this.setZoom(this.zoom * now.d / was.d, now.at);
      this.pinch = now;
      return;
    }
    if (this.pan) { this.ui.sheet.scrollLeft = this.pan.left - (e.clientX - this.pan.x); this.ui.sheet.scrollTop = this.pan.top - (e.clientY - this.pan.y); return; }
    const p = this.paper(e);
    if (!p) return;
    this.pointer = p;
    if (this.drag) {
      // a trembling click moves nothing
      if (!this.drag.moved && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) < 4) return;
      this.drag.moved = true;
      this.drag.apply([p[0] - this.drag.from[0], p[1] - this.drag.from[1]], p, e.shiftKey);
      this.layoutSoon();
      return;
    }
    if (this.active) this.overlaySoon();
    else if (e.pointerType === 'mouse') this.ui.sheet.classList.toggle('is-over', !!noteAt(this.sheet.prims, p, this.mm(this.reachOf * 0.7)));
  }

  up(e) {
    const pinched = !!this.pinch, press = this.press;
    this.fingers.delete(e.pointerId);
    if (pinched) { if (!this.fingers.size) this.pinch = null; return; }
    this.press = null;
    if (this.pan) {
      const { x, y, tap } = this.pan;
      this.pan = null;
      if (tap !== undefined && Math.hypot(e.clientX - x, e.clientY - y) < 8) this.choose(tap);
      return;
    }
    if (this.drag) {
      const { drag } = this;
      this.drag = null;
      if (drag.moved) { cancelAnimationFrame(this.frame); this.frame = 0; this.layout(); drag.save(); } else if (drag.view) this.choose(drag.id);
      return;
    }
    const p = this.paper(e);
    if (!press || !p || e.button !== 0 || !this.active || this.empty) return;
    this.pointer = p;
    this.active.click(p);
    this.hint();
    if (this.active?.options) this.refreshCard();
    this.drawOverlay();
  }

  cancel(e) { this.fingers.delete(e.pointerId); this.pan = this.press = this.pinch = null; this.stopDrag(); }

  key(e) {
    if (!this.d || this.ui.sheet.hidden || e.target.closest?.('dialog, [role="menu"]')) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) { if (e.key === 'Escape' && this.card.contains(e.target)) { e.stopPropagation(); e.target.blur(); this.choose(null); } return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) { e.preventDefault(); this.remove(this.selected); }
    if (e.key === 'Enter' && this.active?.options?.done) { e.preventDefault(); this.active.options.done(); }
    if (e.key === 'Escape') { if (this.drag) this.stopDrag(); else if (this.active) this.setTool('select'); else this.choose(null); }
  }

  // ---- dragging ----------------------------------------------------------------------------------------------------------------------------------------------------------

  /** What moves with the pointer: the sheet is drawn from this.d while it lasts, the content is changed once at the end. */
  startDrag(id, p, view = false) {
    const { d } = this, before = clone(d), x = this.chosen(id), done = (apply, save) => { this.drag = { id, view, from: p, before, apply, save }; };
    if (view) { done((by, _, free) => { d.moved = this.movedView(before.moved, id, by, free); }, () => { const { moved } = d; this.edit(s => { s.moved = moved; }); }); return; }
    if (!x) return;
    if (x.type === 'note') {
      const move = mover(this, clone(x.thing), p);
      if (move) done((by, q) => { d.notes = d.notes.map(n => (n.id === id ? { ...n, ...move(by, q) } : n)); }, () => { const { id: _, ...now } = d.notes.find(n => n.id === id); this.editNote(id, now); });
    } else if (x.type === 'section') {
      const s = this.book.sections.find(o => o.key === id), k = this.sheet.view(s.host).p.k, along = by => (by[0] * s.look[0] - by[1] * s.look[1]) / k, round = v => Math.round(v * 100) / 100;
      // a line that is dragged holds on to nothing any more
      const place = by => (x.thing ? { pts: s.pts.map(q => [round(q[0] + s.look[0] * along(by)), round(q[1] + s.look[1] * along(by))]), refs: null } : { offset: round(before.section.offset + along(by) * dot(s.view.d, STANDARD_PLANES[d.section.plane].n)) });
      done(by => { const now = place(by); this.drag.now = now; this.preview = { lines: cutEnds({ pts: x.thing ? now.pts : s.pts.map(q => [q[0] + s.look[0] * along(by), q[1] + s.look[1] * along(by)]) }, this.sheet.view(s.host).v.box, this.sheet.view(s.host).p).map(q => this.sheet.view(s.host).p.P(q)).reduce((out, q, i, a) => (i ? [...out, [a[i - 1], q]] : out), []) }; },
        () => { const now = place([this.pointer[0] - p[0], this.pointer[1] - p[1]]); this.preview = null; this.edit(o => { if (x.thing) o.sections = o.sections.map(y => (y.id === id ? { ...y, ...now } : y)); else o.section = { ...o.section, ...now }; }); });
    } else if (x.type === 'break') {
      const b = x.thing, at = this.sheet.view(b.view), i = b.axis === 'x' ? 0 : 1, q = at.p.back(p)[i], side = Math.abs(q - b.from) < Math.abs(q - b.to) ? 'from' : 'to', now = r => { const v = b[side] + (i ? -r[1] : r[0]) / at.p.k; return { [side]: side === 'from' ? Math.min(v, b.to - 1e-3) : Math.max(v, b.from + 1e-3) }; };
      done(r => { d.breaks = before.breaks.map(o => (o.id === id ? { ...o, ...now(r) } : o)); }, () => { const { breaks } = d; this.edit(s => { s.breaks = breaks; }); });
    }
  }

  /** The views in line with the front view stay so, unless Shift is held; the front view takes them with it. */
  movedView(before, key, [x, y], free) {
    const moved = { ...before }, by = (k, dx, dy) => { const o = before[k] || [0, 0], v = [o[0] + dx, o[1] + dy].map(n => Math.round(n * 100) / 100); if (Math.hypot(...v) < 0.05) delete moved[k]; else moved[k] = v; };
    const front = this.sheet.placed.some(p => p.key === 'front');
    if (free || !front) by(key, x, y);
    else if (UPRIGHT.has(key)) by(key, 0, y);
    else if (LEVEL.has(key)) by(key, x, 0);
    else {
      by(key, x, y);
      if (key === 'front') for (const p of this.sheet.placed) { if (UPRIGHT.has(p.key)) by(p.key, x, 0); if (LEVEL.has(p.key)) by(p.key, 0, y); }
    }
    return moved;
  }

  stopDrag() {
    if (!this.drag) return;
    this.d = this.drag.before;
    this.drag = this.preview = null;
    this.layout();
  }

  // ---- what is chosen, the tools ------------------------------------------------------------------------------------------------------------------------------------------

  /** What an id means: { type: 'note' | 'section' | 'break' | 'view', id, thing } or null. */
  chosen(id = this.selected) {
    if (!id || !this.d) return null;
    const { d } = this, note = d.notes.find(n => n.id === id), section = d.sections.find(s => s.id === id), brk = d.breaks.find(b => b.id === id);
    if (note) return { type: 'note', id, thing: note };
    if (section || (id === 'section' && d.section)) return { type: 'section', id, thing: section || null };
    if (brk) return { type: 'break', id, thing: brk };
    return this.sheet?.placed.some(p => p.key === id) ? { type: 'view', id } : null;
  }
  gone(id) { return this.sheet.states.get(id) === 'broken' || !!this.book?.sections.find(s => s.key === id)?.gone; }

  choose(id) {
    this.selected = id;
    this.refreshCard();
    this.drawOverlay();
  }

  canPick(note) { return note.kind !== 'text' && !!makeTool(TOOL_OF[note.kind] || note.kind, this); }
  /** The places of a note are asked for again; its texts and tolerances stay. */
  pickAgain(id) {
    const note = this.d.notes.find(n => n.id === id);
    if (!note) return;
    this.setTool(TOOL_OF[note.kind] || note.kind, id);
    this.replacing = id;
    this.drawOverlay();
  }

  setTool(name, selected = null) {
    this.tool = this.host.canEdit() ? name : 'select';
    this.active = makeTool(this.tool, this);
    this.replacing = null;
    this.selected = selected;
    this.ui.toolbar.querySelectorAll('[data-draw-tool]').forEach(b => { const on = b.dataset.drawTool === this.tool; b.setAttribute('aria-pressed', String(on)); b.disabled = !this.host.canEdit() && b.dataset.drawTool !== 'select'; });
    this.ui.toolbar.querySelectorAll('[data-draw-action="delete"]').forEach(b => { b.disabled = !this.host.canEdit(); });
    this.ui.sheet.dataset.tool = this.active ? 'pick' : 'select';
    this.ui.sheet.classList.remove('is-over');
    this.hint();
    this.refreshCard();
    this.drawOverlay();
  }

  /** What to do next, in the line under the view. */
  hint() { this.say(this.active ? this.active.hint : this.host.canEdit() ? 'select' : 'look'); }
  say(key) { this.host.status?.(t('Drawing.Hint.' + key)); }

  overlaySoon() { this.waiting ||= requestAnimationFrame(() => { this.waiting = 0; this.drawOverlay(); }); }

  /** Over the sheet: what is chosen, the point or edge a tool would take, the note as it would be. */
  drawOverlay() {
    const g = this.overlay;
    if (!g || !this.d) return;
    g.replaceChildren();
    const curve = (c, style = 'thin') => ({ k: 'curve', c, style }), line = ([a, b]) => curve({ t: 'line', a, b });
    if (this.selected) {
      const list = this.sheet.prims.filter(p => p.id === this.selected), view = !list.length && this.sheet.placed.find(p => p.key === this.selected && !p.detail);
      if (list.length) showPrims(g, list, CHOSEN, Math.max(0.35, this.mm(1.6)));
      else if (view) { const m = 3, c = [[view.x0 - m, view.y0 - m], [view.x1 + m, view.y0 - m], [view.x1 + m, view.y1 + m], [view.x0 - m, view.y1 + m]]; showPrims(g, c.map((a, i) => line([a, c[(i + 1) % 4]])), CHOSEN, this.mm(1.2)); }
    }
    const w = this.preview || (this.active && this.pointer && !this.empty ? this.active.preview(this.pointer) : null);
    if (!w) return;
    const width = this.mm(2);
    showPrims(g, [...(w.lines || []).map(line), ...(w.curves || []).map(c => curve(c))], NEW, width);
    showPrims(g, (w.dashed || []).map(line), NEW, this.mm(1));
    for (const c of w.points || []) showPrims(g, [curve({ t: 'arc', c, r: this.mm(5), a0: 0, a1: Math.PI * 2 })], NEW, width);
    if (w.note) { const list = []; this.sheet.draw({ id: 'new', ...w.note }, list); for (const p of list) delete p.id; showPrims(g, list, NEW, 0.25); }
  }

  // ---- toolbar and files ----------------------------------------------------------------------------------------------------------------------------------------------------

  fillToolbar() {
    const sep = () => el('span', { class: 'ms-tools__sep', 'aria-hidden': 'true' }), button = (attrs, name, text, tip = text) => el('button', { type: 'button', class: 'ms-tool', 'data-tip': tip, ...attrs }, icon(name), el('span', null, text));
    const tool = (name, sign) => button({ 'data-draw-tool': name, 'aria-pressed': String(name === 'select') }, sign, t('Drawing.Tool.' + name)), action = (name, sign, text, tip) => button({ 'data-draw-action': name }, sign, text, tip);
    this.ui.toolbar.classList.add('ms-tools--draw');
    this.ui.toolbar.replaceChildren(tool('select', 'cursor'), ...TOOLS.flatMap(g => [sep(), ...Object.entries(g).map(([name, [sign]]) => tool(name, sign))]), sep(),
      action('delete', 'trash', t('Drawing.Tool.Delete'), `${t('Drawing.Tool.Delete')} (Del)`), action('fit', 'zoom-fit', t('Drawing.Fit')), el('span', { class: 'ms-tools__grow', 'aria-hidden': 'true' }),
      ...['PDF', 'SVG', 'DXF'].map(k => { const b = action(k.toLowerCase(), 'download', k, t('Drawing.Save', k)); b.classList.add('ms-tool--file'); return b; }));
  }

  action(name) {
    if (name === 'fit') { this.fit(); return; }
    if (name === 'delete') { if (this.selected) this.remove(this.selected); return; }
    this.save(name);
  }

  /** The sheets as a file. What was changed a moment ago belongs into it, so the sheet is finished first. */
  async save(kind) {
    if (this.saving) return;
    await this.changing;
    while (this.making) await this.making;
    if (!this.sheet || this.saving) return;
    if (this.empty && (kind !== 'pdf' || this.count < 2)) { toast(t('Export.Empty'), 'warning'); return; }
    this.saving = this.write(kind).catch(e => { console.warn('MatShape: export failed', e); toast(t('Export.Failed'), 'danger'); }).finally(() => { this.saving = null; });
    await this.saving;
  }

  /** The sheets that are not open are made for the file. */
  async write(kind) {
    const all = sheetsOf(this.all), here = this.page, { sheet } = this, tab = this.host.id?.(), title = this.d.title || this.host.name(), sheets = [];
    for (let i = 0; i < all.length; i++) {
      if (i === here || kind !== 'pdf') { sheets.push(sheet); continue; }
      const d = clone(all[i]), key = this.source.key(d);
      let book = this.books.get(i)?.key === key ? this.books.get(i).book : null;
      if (!book) {
        book = await this.source.load(d);
        // the names in the title block are those of the tab that is open
        if (!book || !this.d || this.host.id?.() !== tab) throw new Error('the drawing was left');
        this.books.set(i, { key, book });
      }
      d.notes = this.keepUp(d, book);
      sheets.push(sheetOf(d, book, this.host, [i + 1, all.length]).sheet);
    }
    const lost = (kind === 'pdf' ? sheets : [sheet]).reduce((n, s) => n + s.broken.length, 0);
    if (lost) toast(t(lost === 1 ? 'Drawing.LostOne' : 'Drawing.LostMany', lost), 'warning');
    saveSheets(kind, sheets, title, here);
  }
}

/** How a note follows the pointer: (by, p) -> the fields that change, or null when it has nothing to move. */
function mover(ed, n, from) {
  const at = ed.sheet.view(n.view), r2 = v => Math.round(v * 100) / 100, two = v => v.map(r2);
  if (n.kind === 'text') return by => ({ at: two([n.at[0] + by[0], n.at[1] + by[1]]) });
  if (!at || n.kind === 'mark' || n.kind === 'axis') return null;
  const { p } = at;
  if (n.kind === 'detail') {
    const big = ed.sheet.placed.find(x => x.key === n.id);
    // the enlarged view, or its circle in the view
    if (big && dist2(from, [big.cx, big.cy]) < big.w / 2 + 3) return by => ({ at: two([big.cx + by[0], big.cy + by[1]]) });
    return by => { const m = [by[0] / p.k, -by[1] / p.k]; return n.ref ? { by: [(n.by?.[0] || 0) + m[0], (n.by?.[1] || 0) + m[1]], c: [n.c[0] + m[0], n.c[1] + m[1]] } : { c: [n.c[0] + m[0], n.c[1] + m[1]] }; };
  }
  if ('hvad'.includes(n.kind)) {
    const A = p.P(n.a), B = p.P(n.b), l = dist2(A, B) || 1, u = n.kind === 'h' ? [1, 0] : n.kind === 'v' ? [0, 1] : [(B[0] - A[0]) / l, (B[1] - A[1]) / l], turned = Math.atan2(-u[1], u[0]) * 180 / Math.PI, back = turned > 90.01 || turned < -89.99 || (n.kind === 'v') ? -1 : 1;
    // across the line it moves the line, along it the number; near the middle the number goes back there
    return by => { const s = (n.t || 0) + (by[0] * u[0] + by[1] * u[1]) * back; return { off: r2((n.off ?? 10) + by[0] * -u[1] + by[1] * u[0]), t: Math.abs(s) < 3 ? undefined : r2(s) }; };
  }
  if (n.kind === 'dia' || n.kind === 'rad') {
    const C = p.P(n.c), R = n.r * p.k, a = n.angle ?? -Math.PI / 4, l = R + (n.out ?? 8), E = [C[0] + Math.cos(a) * l, C[1] + Math.sin(a) * l];
    return by => { const q = [E[0] + by[0], E[1] + by[1]]; return { angle: Math.atan2(q[1] - C[1], q[0] - C[0]), out: r2(Math.max(dist2(q, C) - R, n.kind === 'rad' ? -R * 0.8 : 1)) }; };
  }
  if (n.kind === 'angle') return by => ({ at: two([n.at[0] + by[0], n.at[1] + by[1]]) });
  if (n.refs) return by => ({ off: r2((n.off ?? 12) + (n.dir === 'v' ? -by[0] : by[1])) });
  return n.to ? by => ({ to: two([n.to[0] + by[0], n.to[1] + by[1]]) }) : null;
}
