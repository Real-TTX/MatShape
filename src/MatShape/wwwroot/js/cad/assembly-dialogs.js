/* MatShape – the dialogs of an assembly: what to insert (the parts of the Part Studios, in which configuration, and other assemblies of the model) and the parts list with its CSV file. */

import { upgraded } from './assembly-model.js';
import { I4 } from './assembly-math.js';
import { kindOf } from './content.js';
import { materialName } from './part-numbers.js';
import { download, el, fileName, fmt, icon, t, uid } from './util.js';

function openDialog(dialog) { if (window.MatUi?.dialog?.open) window.MatUi.dialog.open(dialog.id); else dialog.showModal(); }
function closeDialog(dialog) { if (!dialog.open) return; if (window.MatUi?.dialog?.close) window.MatUi.dialog.close(dialog.id); else dialog.close(); }

/**
 * Lets the person choose a part or a sub-assembly: { studio, part (null: the assembly), configuration? (its id, null for Default), name, items: [{ part, local }] (what it looks like) }, or null.
 * replace: the instance that is to become something else.
 */
export function chooseInsert(editor, replace = null) {
  const { host, model } = editor, dialog = editor.ui.insert, list = dialog.querySelector('[data-asm-insert-list]'), own = editor.tabId(), before = editor.layout?.asm.instances.find(i => i.id === replace);
  dialog.querySelector('.mat-dialog__title').textContent = t(replace ? 'Asm.Replace' : 'Asm.Insert');
  return new Promise(resolve => {
    let answer = null;
    dialog.addEventListener('close', () => resolve(answer), { once: true });
    const choose = what => { answer = what; closeDialog(dialog); };
    const entry = (symbol, color, name, run) => {
      const dot = color ? el('span', { class: 'ms-asmlist__dot' }) : icon(symbol), b = el('button', { type: 'button', class: 'ms-asminsert__part' }, dot, el('span', null, name));
      if (color) dot.style.background = color;
      b.addEventListener('click', run);
      return el('li', { 'data-name': name.toLowerCase() }, b);
    };
    const search = el('input', { type: 'search', class: 'mat-input', placeholder: t('Asm.Insert.Search'), 'aria-label': t('Asm.Insert.Search') });
    const filter = () => { const text = search.value.trim().toLowerCase(); list.querySelectorAll('[data-name]').forEach(li => { li.hidden = !li.dataset.name.includes(text); }); };
    search.addEventListener('input', filter);
    list.replaceChildren(el('li', null, search));
    for (const s of host.studios()) {
      const kind = kindOf(s.content);
      if (kind === 'drawing' || s.id === own) continue;
      const head = el('li', { class: 'ms-asminsert__studio' }, icon(kind), el('span', null, s.name));
      list.append(head);
      const place = note(t('Asm.Loading'));
      list.append(place);
      if (kind === 'assembly') {
        // an assembly cannot hold itself, not even through another one
        if (own !== null && model.cycles(own, s.id)) { place.textContent = t('Asm.Insert.Cycle'); continue; }
        if (!s.content.assembly.instances?.length) { place.textContent = t('Asm.NoParts'); continue; }
        place.replaceWith(entry('assembly', null, s.name, async () => {
          const layout = await model.load(upgraded(s.content.assembly), false).catch(() => null);
          if (layout) choose({ studio: s.id, part: null, name: s.name, items: layout.items().map(x => ({ part: x.part, local: x.matrix })) });
        }));
        continue;
      }
      const { configurations } = s.content, select = configurations?.length ? el('select', { class: 'mat-select mat-select--sm', 'aria-label': t('Config.One') }, [['', t('Config.Default')], ...configurations.map(c => [c.id, c.name])].map(([v, text]) => el('option', { value: v }, text))) : null;
      let rows = [place], turn = 0;
      const put = next => { rows[0].before(...next); rows.forEach(li => li.remove()); rows = next; filter(); };
      // the parts can be others in another configuration
      const parts = () => {
        const mine = ++turn, configuration = select ? select.value || null : undefined;
        model.fetch(s.id, configuration).then(made => {
          if (mine !== turn) return;
          const found = made?.result.parts || [];
          put(found.length ? found.map(p => entry(null, p.color, host.partName(p), () => choose({ studio: s.id, part: p.id, configuration, name: host.partName(p), items: [{ part: p, local: I4() }] }))) : [note(t('Asm.NoParts'))]);
        }, () => { if (mine === turn) put([note(t('Asm.Failed'))]); });
      };
      if (select) {
        select.value = model.variant(s.id, before?.studio === s.id ? before.configuration : undefined).configuration.id ?? '';
        select.addEventListener('change', parts);
        head.append(select);
      }
      parts();
    }
    openDialog(dialog);
  });
}

const note = text => el('li', { class: 'ms-muted ms-asminsert__none' }, text);

/** What a configuration is called: { id, name }, null for a Part Studio without any. */
export const configurationName = c => (!c ? '' : c.id ? c.name : t('Config.Default'));

/** A mass for people: grams, from a kilogram on kilograms. */
const mass = g => (g === null ? '–' : g >= 1000 ? `${fmt(g / 1000, 3)} kg` : `${fmt(g, g < 10 ? 2 : 1)} g`);

/** The parts list: every part with how often it is used, its material and its mass. */
export function showBill(editor) {
  const { layout } = editor;
  if (!layout) return;
  const id = uid('ms-bill-'), nested = [...layout.units.values()].some(u => u.kind === 'assembly'), body = el('tbody'), foot = el('tfoot');
  // the column of the configurations is there when a Part Studio has any
  const varied = layout.bill().some(r => r.configuration), more = list => (varied ? list : []);
  let whole = false, rows = [];
  const heads = [t('Asm.Bom.Pos'), t('Asm.Bom.Part'), t('Asm.Bom.Count'), t('Asm.Bom.Material'), t('Asm.Bom.Mass'), t('Asm.Bom.MassAll'), t('Asm.Bom.Studio'), ...more([t('Config.One')])], number = i => [0, 2, 4, 5].includes(i);
  const render = () => {
    rows = layout.bill(whole);
    const known = rows.filter(r => r.mass !== null), total = known.reduce((s, r) => s + r.mass * r.count, 0);
    body.replaceChildren(...rows.map((r, i) => el('tr', null, [String(i + 1), r.kind === 'missing' ? `${r.name} (${t(r.configuration ? 'Asm.Config.NoPart' : 'Asm.Missing')})` : r.name, String(r.count), materialName(r.material) || '–', mass(r.mass), mass(r.mass === null ? null : r.mass * r.count), r.studio, ...more([configurationName(r.configuration)])]
      .map((v, k) => el('td', { 'data-label': heads[k], class: number(k) ? 'ms-asmbill__num' : null }, v)))));
    foot.replaceChildren(el('tr', null, el('td', { colspan: 2, 'data-label': '' }, t('Asm.Bom.Total')), el('td', { class: 'ms-asmbill__num', 'data-label': heads[2] }, String(rows.reduce((s, r) => s + r.count, 0))), el('td', { colspan: 2, 'data-label': '' }, known.length < rows.length ? t('Asm.Bom.NoMass', rows.length - known.length) : ''), el('td', { class: 'ms-asmbill__num', 'data-label': heads[5] }, known.length ? mass(total) : '–'), el('td', { colspan: varied ? 2 : null, 'data-label': '' })));
  };
  const check = el('input', { type: 'checkbox' });
  check.addEventListener('change', () => { whole = check.checked; render(); });
  const csv = el('button', { type: 'button', class: 'mat-btn mat-btn--primary' }, icon('download'), el('span', null, 'CSV'));
  csv.addEventListener('click', () => {
    const plain = v => (v === null ? '' : fmt(v, 3)), cell = v => { const s = String(v); return `"${(/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
    const { studios } = editor.host, name = studios().find(s => s.id === editor.tabId())?.name;
    const lines = [[heads[0], heads[1], heads[2], heads[3], `${heads[4]} (g)`, `${heads[5]} (g)`, `${t('Asm.Bom.Volume')} (${editor.host.units()}³)`, ...heads.slice(6)], ...rows.map((r, i) => [i + 1, r.name, r.count, materialName(r.material), plain(r.mass), plain(r.mass === null ? null : r.mass * r.count), fmt(r.volume / Math.pow(editor.host.unit(), 3), 2), r.studio, ...more([configurationName(r.configuration)])])];
    download(fileName([name, t('Asm.Bom')].filter(Boolean).join(' '), 'csv'), '\uFEFF' + lines.map(l => l.map(cell).join(';')).join('\r\n'), 'text/csv');
  });
  const close = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost' }, t('Asm.Close')), x = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'aria-label': t('Asm.Close') }, icon('x'));
  const dialog = el('dialog', { class: 'mat-dialog mat-dialog--lg ms-asmbill', id, 'aria-labelledby': id + '-title' }, el('div', { class: 'mat-dialog__form' },
    el('div', { class: 'mat-dialog__head' }, icon('list'), el('h2', { class: 'mat-dialog__title', id: id + '-title' }, t('Asm.Bom')), x),
    el('div', { class: 'mat-dialog__body' }, nested ? el('label', { class: 'mat-check' }, check, el('span', null, t('Asm.Bom.Whole'))) : null,
      el('div', { class: 'mat-table-wrap' }, el('table', { class: 'mat-table mat-table--compact' }, el('thead', null, el('tr', null, heads.map((h, i) => el('th', { scope: 'col', class: number(i) ? 'ms-asmbill__num' : null }, h)))), body, foot))),
    el('div', { class: 'mat-dialog__foot' }, csv, close)));
  for (const b of [close, x]) b.addEventListener('click', () => closeDialog(dialog));
  dialog.addEventListener('close', () => dialog.remove());
  render();
  document.body.append(dialog);
  openDialog(dialog);
}
