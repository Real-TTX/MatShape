/* MatShape – help while an expression is typed: "#" lists the variables that are known at this place with their values, and the functions; so do the first two letters of a name. Arrows
   and Enter or Tab take one, so does a click; Escape puts the list away. It works in every field that takes an expression: a dialog and the fields of a sketch are found by what is open
   (state.dialog.input: what the feature can use), other fields say themselves what is known there (offer). The keys are caught before the field sees them, so no field has to know. */

import { FUNCTION_NAMES } from './expr.js';
import { shown } from './variables.js';
import { el, fmt, t } from './util.js';

/** What the functions do, said by an example. */
const EXAMPLES = { sin: '(30) = 0.5', cos: '(60) = 0.5', tan: '(45) = 1', asin: '(0.5) = 30', acos: '(0.5) = 60', atan: '(1) = 45', sqrt: '(9) = 3', abs: '(-2) = 2', round: '(2.6) = 3', floor: '(2.6) = 2', ceil: '(2.2) = 3', min: '(2, 3) = 2', max: '(2, 3) = 3' };

const sources = new WeakMap();

/** An input that takes an expression; known(): the variables it can use, { name: { v, d } }. */
export const offer = (input, known) => { sources.set(input, known); };

/**
 * What fits to the text in front of the cursor: { from, to (the part that is replaced), items: [{ kind: 'variable' | 'function' | 'constant', name, insert, back (the cursor goes back by) }],
 * exact (it is a whole name already) } or null. variables: { name: … }.
 */
export function suggest(text, caret, variables) {
  const before = text.slice(0, caret), hash = before.match(/#([A-Za-z_][A-Za-z0-9_]*)?$/), word = hash ? null : before.match(/(?:^|[^A-Za-z0-9_#.,])([A-Za-z_][A-Za-z0-9_]*)$/);
  // letters behind a number are a unit
  if (!hash && (!word || word[1].length < 2 || /\d\s+$/.test(before.slice(0, before.length - word[1].length)))) return null;
  const typed = (hash ? hash[1] || '' : word[1]), low = typed.toLowerCase(), from = caret - typed.length - (hash ? 1 : 0), rest = text.slice(caret).match(/^[A-Za-z0-9_]*/)[0], to = caret + rest.length;
  const rank = name => { const at = name.toLowerCase().indexOf(low); return at < 0 || (!hash && at) ? -1 : at ? 1 : 0; };
  const pick = names => names.map((name, i) => ({ name, i, r: rank(name) })).filter(x => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.name);
  const open = text[to] === '(';
  const items = [
    ...pick(Object.keys(variables)).map(name => ({ kind: 'variable', name, insert: '#' + name, back: 0 })),
    ...pick(FUNCTION_NAMES).filter(name => !low || name.startsWith(low)).map(name => ({ kind: 'function', name, insert: open ? name : name + '()', back: open ? 0 : 1 })),
    ...(!low || 'pi'.startsWith(low) ? [{ kind: 'constant', name: 'pi', insert: 'pi', back: 0 }] : []),
  ];
  return items.length ? { from, to, items, exact: !!typed && items.some(x => x.name === typed && (x.kind === 'variable') === !!hash) } : null;
}

export function createCompletion(app) {
  const { state, ui } = app;
  const list = el('div', { class: 'ms-suggest', id: 'ms-suggest', role: 'listbox', 'aria-label': t('Var.Suggest'), hidden: true });
  document.body.append(list);
  let field = null, found = null, at = -1;

  /** The variables a field can use, or null when it takes no expression. */
  function known(input) {
    if (!(input instanceof HTMLInputElement) || input.readOnly) return null;
    if (sources.has(input)) return sources.get(input)();
    if (!input.classList.contains('mat-mono') || !['dialog', 'sketch'].includes(state.mode)) return null;
    return ui.dialogForm.contains(input) || input.closest('.ms-view, [data-sketch-panel]') ? state.dialog?.input?.variables || null : null;
  }

  function update(input) {
    const variables = known(input), next = variables && input.selectionStart === input.selectionEnd ? suggest(input.value, input.selectionStart, variables) : null;
    if (!next) { close(); return; }
    field = input;
    found = next;
    const units = { units: app.units(), unit: app.unit(), fmt };
    list.replaceChildren(...next.items.map((x, i) => {
      const row = el('div', { class: 'ms-suggest__item', role: 'option', id: 'ms-suggest-' + i },
        el('span', { class: 'mat-mono' }, x.kind === 'variable' ? '#' + x.name : x.name), el('span', { class: 'ms-suggest__value mat-mono' }, x.kind === 'variable' ? shown(variables[x.name], '', units) : x.kind === 'constant' ? fmt(Math.PI) : x.name + EXAMPLES[x.name]));
      // the field keeps the focus
      row.addEventListener('pointerdown', e => e.preventDefault());
      row.addEventListener('click', () => take(i));
      return row;
    }));
    list.hidden = false;
    // a name that is complete does not hold Enter up
    mark(next.exact ? -1 : 0);
    place();
    field.setAttribute('role', 'combobox');
    field.setAttribute('aria-autocomplete', 'list');
    field.setAttribute('aria-controls', list.id);
    field.setAttribute('aria-expanded', 'true');
  }

  /** Below the field, or above it where there is more room (the keyboard of a phone takes the lower half). */
  function place() {
    const box = field.getBoundingClientRect(), high = window.visualViewport?.height || window.innerHeight, wide = document.documentElement.clientWidth;
    const below = high - box.bottom - 8, up = below < Math.min(list.scrollHeight, 180) && box.top > below;
    list.style.maxHeight = Math.round(Math.max(80, Math.min(264, up ? box.top - 8 : below))) + 'px';
    list.style.minWidth = Math.round(Math.max(200, box.width)) + 'px';
    list.style.left = Math.round(Math.max(4, Math.min(wide - list.offsetWidth - 4, box.left))) + 'px';
    list.style.top = Math.round(up ? box.top - list.offsetHeight - 4 : box.bottom + 4) + 'px';
  }

  function mark(i) {
    at = i;
    [...list.children].forEach((row, k) => row.setAttribute('aria-selected', String(k === i)));
    list.children[i]?.scrollIntoView({ block: 'nearest' });
    if (i >= 0) field.setAttribute('aria-activedescendant', 'ms-suggest-' + i); else field.removeAttribute('aria-activedescendant');
  }

  function take(i) {
    const { from, to, items } = found, { insert, back } = items[i], input = field;
    close();
    input.focus({ preventScroll: true });
    input.setRangeText(insert, from, to, 'end');
    const caret = from + insert.length - back;
    input.setSelectionRange(caret, caret);
    // the field takes it as if it was typed; the list stays away until the next letter
    taking = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    taking = false;
  }
  let taking = false;

  function close() {
    if (!field) return;
    for (const name of ['role', 'aria-autocomplete', 'aria-controls', 'aria-expanded', 'aria-activedescendant']) field.removeAttribute(name);
    list.hidden = true;
    field = found = null;
  }

  document.addEventListener('input', e => { if (!taking && !e.isComposing) update(e.target); }, true);
  document.addEventListener('keydown', e => {
    if (!field || e.target !== field) return;
    const n = found.items.length;
    if (e.key === 'ArrowDown' && !e.altKey) mark((at + 1) % n);
    else if (e.key === 'ArrowUp' && !e.altKey) mark((at <= 0 ? n : at) - 1);
    else if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) && at >= 0) take(at);
    else if (e.key === 'Escape') close();
    else { if (['Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) close(); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  // elsewhere, the field is gone or moved: the list goes
  document.addEventListener('focusout', e => { if (e.target === field) close(); }, true);
  document.addEventListener('pointerdown', e => { if (field && !list.contains(e.target)) close(); }, true);
  window.addEventListener('scroll', e => { if (field && !list.contains(e.target)) close(); }, true);
  window.addEventListener('resize', () => { if (field) place(); });
}
