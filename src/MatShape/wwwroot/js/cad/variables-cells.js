/* MatShape – cells one works in like in a spreadsheet, for the tables of the panels at the right (variables, configurations): Enter and the arrows go down and up, Tab to the next cell,
   Escape takes back what was typed. What cannot be taken stays in its cell with the reason and changes nothing. A cell is an input with class ms-cell and a data-key of its own; the panel
   is drawn anew after every change, and what was typed and not taken over yet is kept here meanwhile. */

import { el } from './util.js';

/**
 * on: wide() how many cells a row has;  read(input) the text as it is taken (tidied up);  problem(input, text) what is wrong with it, [text key, …args] or null;  write([[input, text]]) takes
 * it over;  holds?(input) a cell whose text only counts with others: it is kept as it was typed;  say(input) shows what it is worth or what is wrong;  step?(input, { across, down, enter }) and leave?(input, to) for a row that is more than its cells, true: done;  key?(event,
 * input) other keys, true: done;  close() Escape when there is nothing to take back;  undo(again) Ctrl+Z (again: Ctrl+Y) when there is nothing typed that the field could take back;  block?: a block copied from a spreadsheet may be put in.
 */
export function createCells(on) {
  const drafts = new Map();
  let table = null, drawing = false;

  /** An input of the table with what was typed into it before. */
  function field(attrs) {
    const draft = drafts.get(attrs['data-key']), node = el('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...attrs, class: 'ms-cell' + (attrs.class ? ' ' + attrs.class : '') });
    if (draft) { node.value = draft.text; if (draft.error) node.setAttribute('aria-invalid', 'true'); }
    return node;
  }

  /** Draws the table (make() puts it into the page and gives it back): the field that goes away with the old one was not left by the person. */
  function draw(make) {
    drawing = true;
    try { table = make(); } finally { drawing = false; }
    if (!table) return;
    table.addEventListener('input', e => { const input = cellOf(e); if (input) typed(input); });
    table.addEventListener('keydown', onKey);
    table.addEventListener('focusout', e => { const input = cellOf(e); if (input && !drawing && input.isConnected && !on.leave?.(input, e.relatedTarget)) take(input); });
    if (on.block) table.addEventListener('paste', onPaste);
  }

  const cellOf = e => { const input = e.target.closest?.('.ms-cell'); return input && input.type !== 'checkbox' && !input.readOnly ? input : null; };
  const cells = () => [...table.querySelectorAll('.ms-cell')];

  function typed(input) {
    const { key } = input.dataset;
    if (input.value === input.defaultValue) drafts.delete(key); else drafts.set(key, { text: input.value, error: null });
    input.removeAttribute('aria-invalid');
    on.say(input);
  }

  /** The cell keeps what stands in it, with the reason why it is not taken. */
  function refuse(input, error) {
    drafts.set(input.dataset.key, { text: input.value, error });
    input.setAttribute('aria-invalid', 'true');
    on.say(input);
  }

  /** Checks one cell: [input, text] when it can be taken, null when it stays as it is (fine: nothing was changed). */
  function check(input) {
    const text = on.read(input);
    if (text === input.defaultValue) {
      if (input.value !== text) input.value = text;
      if (drafts.delete(input.dataset.key)) { input.removeAttribute('aria-invalid'); on.say(input); }
      return { fine: true };
    }
    const error = on.problem(input, text);
    if (error) { refuse(input, error); return { fine: false }; }
    if (on.holds?.(input)) return { fine: true };
    drafts.delete(input.dataset.key);
    input.removeAttribute('aria-invalid');
    input.defaultValue = input.value = text;
    return { fine: true, change: [input, text] };
  }

  /** Takes what stands in a cell; false when it cannot be taken. */
  function take(input) {
    if (input.type === 'checkbox' || input.readOnly) return true;
    const { fine, change } = check(input);
    if (change) on.write([change]);
    return fine;
  }

  function focus(input) { input?.focus(); if (input && input.type !== 'checkbox') input.select(); }

  function onKey(e) {
    const input = e.target.closest('.ms-cell');
    if (!input || e.isComposing) return;
    // the keys of the view are not meant here
    e.stopPropagation();
    if (on.key?.(e, input)) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key) && input.value === input.defaultValue) { e.preventDefault(); on.undo(e.shiftKey || e.key.toLowerCase() === 'y'); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const down = { Enter: e.shiftKey ? -1 : 1, ArrowDown: 1, ArrowUp: -1 }[e.key] || 0, across = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : 0, enter = e.key === 'Enter';
    if (down || across) {
      const list = cells(), fine = take(input), next = list[list.indexOf(input) + (across || down * on.wide())];
      if (enter && !fine) input.select();
      else if (!on.step?.(input, { across, down, enter })) { if (!next && across) return; if (next) focus(next); }
      e.preventDefault();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (input.type === 'checkbox' || input.value === input.defaultValue) { on.close(); return; }
      input.value = input.defaultValue;
      typed(input);
      input.select();
    }
  }

  /** A block of cells from a spreadsheet goes to the right and down from the cell it is put into, as one change. */
  function onPaste(e) {
    const input = cellOf(e), text = (e.clipboardData?.getData('text/plain') || '').replace(/\r?\n$/, '');
    if (!input || !/[\t\n]/.test(text)) return;
    e.preventDefault();
    const list = cells(), at = list.indexOf(input), wide = on.wide(), changes = [];
    text.split(/\r?\n/).forEach((line, r) => line.split('\t').forEach((value, c) => {
      const cell = (at % wide) + c < wide ? list[at + r * wide + c] : null;
      if (!cell) return;
      if (cell.type === 'checkbox') { changes.push([cell, value.trim()]); return; }
      cell.value = value;
      const { change } = check(cell);
      if (change) changes.push(change);
    }));
    if (changes.length) on.write(changes);
  }

  return { drafts, field, draw, take, refuse, focus, find: key => table?.querySelector(`[data-key="${CSS.escape(key)}"]`) || null };
}
