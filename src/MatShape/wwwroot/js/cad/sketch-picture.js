/* MatShape – a picture behind the sketch, to trace it: made smaller in the browser and kept with the sketch. */

import { el, icon, t } from './util.js';

/** The picture of a file: { src, aspect }. At most 1600 pixels and about a megabyte. */
async function read(file) {
  const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); }), img = new Image();
  img.src = url;
  await img.decode();
  const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const src = /png|gif|svg/.test(file.type) ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85);
  return { src: src.length < 1200000 ? src : c.toDataURL('image/jpeg', 0.7), aspect: c.height / c.width };
}

export class SketchPicture {
  constructor(sk) { this.sk = sk; }

  /** Puts a picture into the plane of the sketch, centred on the origin, 100 mm wide. */
  async set(file) {
    const { sk } = this, picture = await read(file);
    if (sk.active) sk.change(() => { sk.image = { ...picture, width: 100, x: 0, y: 0, opacity: 0.6 }; });
  }

  fields() {
    const { sk } = this, img = sk.image;
    const field = (label, key, step) => {
      const k = key === 'opacity' ? 1 : sk.unit, input = el('input', { class: 'mat-input mat-input--sm mat-mono', type: 'number', step, value: String(Math.round(img[key] / k * 1000) / 1000), 'aria-label': label });
      input.addEventListener('change', () => {
        const v = Number(input.value);
        if (Number.isFinite(v) && (key !== 'width' || v > 0)) sk.change(() => { sk.image = { ...sk.image, [key]: key === 'opacity' ? Math.min(1, Math.max(0.05, v)) : v * k }; });
      });
      return el('label', { class: 'mat-field ms-field-sm' }, el('span', { class: 'mat-label' }, label), input);
    };
    return el('div', { class: 'ms-imgfields' }, el('p', { class: 'ms-dialog__text ms-muted' }, icon('image'), ' ', t('Sketch.Image.Title')),
      el('div', { class: 'ms-dialog__pair' }, field(t('Sketch.Image.Width'), 'width', 'any'), field(t('Sketch.Image.Opacity'), 'opacity', '0.1')),
      el('div', { class: 'ms-dialog__pair' }, field('X', 'x', 'any'), field('Y', 'y', 'any')),
      el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--sm', onclick: () => sk.change(() => { sk.image = null; }) }, icon('trash'), el('span', null, t('Sketch.Image.Remove'))));
  }
}
