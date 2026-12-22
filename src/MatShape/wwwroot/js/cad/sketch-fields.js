/* MatShape – the fields a sketch puts over the view. SizeFields: the sizes of what is being drawn, beside the pointer; they show what it measures and take a value at any time (a digit
   starts typing, Tab goes to the next one, Enter sets the point, Esc gives the value up). ValueEditor: one or two values of something that is there already (a dimension, a text). */

import { el } from './util.js';
import { SIZES } from './sketch-draw.js';

const SYMBOL = { length: 'L', angle: '∠', diameter: '⌀', radius: 'R', half: 'a', half2: 'b', distance: '↔', distance2: '↕', turn: '∠', factor: '×', count: 'n', count2: 'n₂' };

/** Puts an element into the view so that it stays inside of it. */
function placeIn(node, host, x, y) {
  node.style.left = Math.round(Math.max(4, Math.min(host.clientWidth - node.offsetWidth - 4, x))) + 'px';
  node.style.top = Math.round(Math.max(4, Math.min(host.clientHeight - node.offsetHeight - 4, y))) + 'px';
}

export class SizeFields {
  /** on: { read(kind, text) -> number (throws when it is none), name(key), show(kind, value) -> text, change(), enter(), escape() } */
  constructor(host, on) {
    this.on = on;
    this.typed = new Map();              // size -> its text, for the shape that is being drawn
    this.inputs = new Map();
    this.node = el('div', { class: 'ms-sizes', role: 'group', hidden: true });
    host.append(this.node);
    this.host = host;
  }

  get open() { return !this.node.hidden; }

  get focused() { return this.open && this.node.contains(document.activeElement); }

  /** Shows these sizes with the values they have now; what was typed stays. at: a place in the view. */
  show(keys, values, at, { touch = false, first = false } = {}) {
    if (keys.join() !== [...this.inputs.keys()].join()) {
      this.inputs = new Map(keys.map(key => [key, this.input(key)]));
      this.node.replaceChildren(...keys.map(key => el('label', { class: 'ms-sizes__field', title: this.on.name(key) }, el('span', { 'aria-hidden': 'true' }, SYMBOL[key] || this.on.name(key).slice(0, 1)), this.inputs.get(key))));
    }
    this.node.hidden = false;
    // a finger can tap a field; for a mouse the fields follow it and must not catch it
    this.node.classList.toggle('is-touch', touch);
    for (const [key, input] of this.inputs) if (!this.typed.has(key) && document.activeElement !== input) { const v = values?.[key], text = v === undefined ? '' : this.on.show(SIZES[key], v); if (input.value !== text) input.value = text; }
    placeIn(this.node, this.host, at.x + 18, at.y - this.node.offsetHeight - 12);
    if (first) this.focus();
  }

  hide() {
    if (!this.open) return;
    const focused = this.focused;
    this.node.hidden = true;
    this.inputs.clear();
    this.node.replaceChildren();
    if (focused) this.on.leave();
  }

  input(key) {
    const input = el('input', { class: 'mat-mono', autocomplete: 'off', spellcheck: 'false', inputmode: SIZES[key] === 'count' ? 'numeric' : 'decimal', 'aria-label': this.on.name(key), 'data-size': key, value: this.typed.get(key) || '' });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      const text = input.value.trim();
      if (text) this.typed.set(key, text); else this.typed.delete(key);
      this.mark(key, input);
      this.on.change();
    });
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Tab') { e.preventDefault(); this.focus(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Enter') { e.preventDefault(); if (![...this.inputs.values()].some(x => x.getAttribute('aria-invalid') === 'true')) this.on.enter(); }
      else if (e.key === 'Escape') { e.preventDefault(); if (this.typed.size) { this.clear(); this.on.leave(); this.on.change(); } else this.on.escape(); }
    });
    this.mark(key, input);
    return input;
  }

  mark(key, input) {
    const typed = this.typed.has(key);
    input.classList.toggle('is-typed', typed);
    if (typed && this.valueOf(key) === null) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }

  /** Puts the cursor into the first field, or one on (by) from the one that has it. */
  focus(by = 0) {
    const list = [...this.inputs.values()], now = list.indexOf(document.activeElement), next = list[now < 0 ? (by < 0 ? list.length - 1 : 0) : (now + by + list.length) % list.length];
    next?.focus({ preventScroll: true });
    next?.select();
  }

  valueOf(key) { try { return this.on.read(SIZES[key], this.typed.get(key)); } catch { return null; } }

  /** The typed sizes that can be read, as numbers. */
  values() { const out = {}; for (const key of this.typed.keys()) { const v = this.valueOf(key); if (v !== null) out[key] = v; } return out; }

  clear() { this.typed.clear(); for (const [key, input] of this.inputs) { input.value = ''; this.mark(key, input); } }
}

/** A small window over the view with fields and buttons; Enter applies, Esc closes. */
export class ValueEditor {
  constructor(host, onClose) { this.host = host; this.onClose = onClose; this.node = null; }

  /**
   * fields: [{ name, value, small?, text? (no number), disabled?, options?: [[value, text]] }], buttons: elements, at: a place in the view, apply(values) -> the number of the field whose value is
   * wrong, else nothing (then it closes), next(±1): what Tab does behind the last field.
   */
  show({ fields, buttons = [], at, apply, next, driven }) {
    this.close();
    const inputs = fields.map(f => (f.options
      ? el('select', { class: 'mat-select mat-select--sm mat-input--sm', 'aria-label': f.name, title: f.name }, f.options.map(([v, text]) => el('option', { value: v, selected: v === f.value }, text)))
      : el('input', { class: 'mat-input mat-input--sm' + (f.text ? '' : ' mat-mono') + (f.small ? ' ms-dimedit__small' : ''), value: f.value, placeholder: f.text ? f.name : undefined, autocomplete: 'off', spellcheck: 'false', 'aria-label': f.name, title: f.name, disabled: !!f.disabled })));
    this.node = el('div', { class: 'ms-dimedit' + (driven ? ' is-driven' : '') }, fields.flatMap((f, i) => [f.label ? el('span', { class: 'ms-dimedit__label' }, f.label) : null, inputs[i]]), buttons);
    this.host.append(this.node);
    placeIn(this.node, this.host, at.x - 60, at.y + 14);
    this.apply = () => {
      const node = this.node, wrong = apply(inputs.map(x => x.value.trim()));
      if (typeof wrong === 'number') { inputs[wrong].setAttribute('aria-invalid', 'true'); inputs[wrong].focus(); return false; }
      if (this.node === node) this.close();
      return true;
    };
    inputs.forEach((input, i) => input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.apply(); }
      else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      else if (e.key === 'Tab' && next && i === (e.shiftKey ? 0 : inputs.length - 1)) { e.preventDefault(); if (this.apply()) next(e.shiftKey ? -1 : 1); }
      else input.removeAttribute('aria-invalid');
    }));
    this.input = inputs.find(x => !x.disabled) || inputs[0];
    this.focus();
    // the view takes the focus on pointerdown, so this runs once more a moment later
    const node = this.node;
    setTimeout(() => { if (this.node === node) this.focus(); }, 40);
  }

  focus() { if (this.node && !this.node.contains(document.activeElement)) { this.input.focus({ preventScroll: true }); this.input.select?.(); } }

  close() {
    if (!this.node) return;
    const focused = this.node.contains(document.activeElement);
    this.node.remove();
    this.node = this.apply = this.input = null;
    if (focused) this.onClose();
  }
}
