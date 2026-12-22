/* MatShape – the dialog "Drawing": a quick drawing of the visible parts with a preview of the sheet, made by the same modules as the drawing tabs: sheet, scale (or the largest standard scale
   that fits), projection, views, a section, hidden lines, overall dimensions and the title; as a PDF (to print), SVG or DXF, or taken into a tab, where dimensions and notes are added. */

import { DrawingSource } from './drawing-source.js';
import { complete } from './drawing-setup.js';
import { SCALES, SHEETS } from './drawing-sheet.js';
import { saveSheets, sheetOf, today } from './drawing-page.js';
import { toSvg } from './drawing-files.js';
import { STANDARD_PLANES } from './geom.js';
import { materialName } from './part-numbers.js';
import { debounce, el, t, toast } from './util.js';

export class DrawingDialog {
  /** host: { kernel(), parts() (the visible parts), name(), modelName(), units(), unit(), person(), asTab(drawing), content?() (of the Part Studio, for its threads), all?() (all parts), partName?(part) } */
  constructor(dialog, host) {
    this.dialog = dialog;
    this.host = { partName: part => part.name || t('Part.Default', part.number), materialName, studios: () => [], ...host };
    this.source = new DrawingSource(this.host);
    this.$ = s => dialog.querySelector(s);
    this.preview = this.$('[data-draw-preview]');
    this.book = null;
    const scale = this.$('[data-draw-scale]'), sheet = this.$('[data-draw-sheet]');
    for (const [a, b] of SCALES) scale.append(new Option(`${a} : ${b}`, `${a}:${b}`));
    // every size, lying and standing
    sheet.replaceChildren(...Object.keys(SHEETS).flatMap(s => ['landscape', 'portrait'].map(o => el('option', { value: `${s} ${o}`, selected: s === 'A3' && o === 'landscape' }, o === 'landscape' ? s : `${s} ${t('Drawing.Orient.portrait')}`))));
    this.angle = el('select', { class: 'mat-select mat-select--sm', id: 'ms-draw-angle' }, el('option', { value: 1 }, t('Drawing.Angle.1')), el('option', { value: 3 }, t('Drawing.Angle.3')));
    sheet.closest('.ms-drawdlg__row').after(el('div', { class: 'mat-field' }, el('label', { class: 'mat-label', for: 'ms-draw-angle' }, t('Drawing.Angle')), this.angle));
    // the words of the page speak of the first angle only
    for (const x of dialog.querySelectorAll('[data-draw-view]')) x.parentElement.querySelector('.mat-check__text').textContent = t('Drawing.View.' + x.dataset.drawView);
    dialog.querySelector('.ms-drawdlg__side h3').textContent = t('Drawing.Views');
    dialog.addEventListener('keydown', e => e.stopPropagation());   // the keys of the editor stay out while the dialog is open
    // the views are worked out again when what is drawn changes; the sheet is laid out again when only its frame changes
    const views = debounce(() => this.compute(), 150), layout = debounce(() => this.layout(), 60);
    dialog.querySelectorAll('[data-draw-view], [data-draw-section], [data-draw-hidden]').forEach(x => x.addEventListener('change', views));
    this.$('[data-draw-offset]').addEventListener('input', () => { this.placed = true; views(); });
    this.$('[data-draw-section]').addEventListener('change', () => { this.placed = false; this.showOffset(); });
    for (const x of [sheet, scale, this.angle, this.$('[data-draw-dims]')]) x.addEventListener('change', layout);
    this.$('[data-draw-name]').addEventListener('input', layout);
    dialog.querySelectorAll('[data-draw-save]').forEach(b => b.addEventListener('click', () => { if (this.sheet) saveSheets(b.dataset.drawSave, [this.sheet], this.drawing().title || this.host.name()); }));
    this.$('[data-draw-tab]')?.addEventListener('click', () => {
      const { source, ...drawing } = this.drawing();
      window.MatUi?.dialog?.close?.(this.dialog.id);
      if (this.dialog.open) this.dialog.close();
      this.host.asTab?.({ ...drawing, block: { date: today(), by: this.host.person() } });
    });
  }

  /** The place of the cut, until somebody types another one: through the middle of the parts (through the plane itself only a part that lies on it is cut). */
  showOffset() {
    const plane = this.$('[data-draw-section]').value, { n } = STANDARD_PLANES[plane] || {}, boxes = this.host.parts().map(p => p.box);
    this.$('[data-draw-offset-field]').hidden = !n;
    if (!n || this.placed || !boxes.length) return;
    const i = n.findIndex(v => v), mid = (Math.min(...boxes.map(b => b.min[i])) + Math.max(...boxes.map(b => b.max[i]))) / 2 * n[i];
    this.$('[data-draw-offset]').value = String(Math.round(mid / this.host.unit() * 1e4) / 1e4 + 0);
  }

  open() {
    this.$('[data-draw-name]').value = this.host.name();
    this.placed = false;
    this.showOffset();
    if (!this.dialog.open) { if (window.MatUi?.dialog?.open) window.MatUi.dialog.open(this.dialog.id); else this.dialog.showModal(); }
    this.compute();
  }

  /** The drawing the dialog describes (drawing-setup.js). */
  drawing() {
    const on = key => !!this.$(`[data-draw-view="${key}"]`)?.checked, plane = this.$('[data-draw-section]').value, offset = Number(String(this.$('[data-draw-offset]').value).replace(',', '.')) || 0, [sheet, orient] = this.$('[data-draw-sheet]').value.split(' ');
    const shown = this.host.parts().map(p => p.id), all = this.host.all?.().length ?? shown.length;
    return complete({
      format: 2, zones: true, sheet, orient, scale: this.$('[data-draw-scale]').value, angle: Number(this.angle.value), views: { front: on('front'), top: on('top'), left: on('left'), iso: on('iso') }, parts: shown.length < all ? shown : null,
      section: plane === 'none' ? null : { plane, offset: offset * this.host.unit() }, hidden: this.$('[data-draw-hidden]').checked, dims: this.$('[data-draw-dims]').checked, title: this.$('[data-draw-name]').value.trim(),
    });
  }

  /** The views of the visible parts (the hidden lines take a moment for big models). */
  async compute() {
    if (!this.dialog.open) return;
    const number = this.number = (this.number || 0) + 1, kernel = this.host.kernel();
    let book = null;
    try { book = await this.source.ofParts(this.drawing(), this.host.parts(), { faceKeys: kernel.faceKeys, variables: this.host.variables?.() || {} }, this.host.content?.()); } catch (e) { console.warn('MatShape: drawing failed', e); toast(t('Drawing.Failed'), 'danger'); }
    if (number !== this.number) return;
    this.book = book;
    this.layout();
  }

  layout() {
    const d = this.drawing(), stats = this.$('[data-draw-stats]'), { sheet, empty } = sheetOf(d, this.book, this.host);
    this.sheet = empty ? null : sheet;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(new Blob([toSvg(sheet)], { type: 'image/svg+xml' }));
    this.preview.hidden = false;
    this.preview.src = this.url;
    const words = ([a, b]) => `${a} : ${b}`;
    stats.textContent = empty ? t(!this.book?.parts ? 'Drawing.Empty' : this.book.views.some(v => v.box) ? 'Drawing.TooBig' : 'Drawing.NoViews') : !sheet.fits && sheet.best ? t('Drawing.NoFit', words(sheet.scale), words(sheet.best)) : !sheet.fits ? t('Drawing.TooBig') : t('Drawing.Stats', words(sheet.scale), d.sheet);
    stats.classList.toggle('is-warn', empty || !sheet.fits);
    this.dialog.querySelectorAll('[data-draw-save], [data-draw-tab]').forEach(b => { b.disabled = !!empty; });
  }
}
