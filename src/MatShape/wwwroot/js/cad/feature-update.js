/* MatShape – takes a Part Studio of format 1 to the current rules (content.format 2) and says what that changes. Models made before the rules were tightened keep them, so that they look as
   they always did; whoever wants the new behaviour (a region inside another one is a hole, a cut that hits nothing is an error, the largest body of a feature keeps its name …) asks for it here. */

import { bare } from './configure.js';
import { copy } from './content.js';
import { keepNumbers } from './part-look.js';
import { el, fmt, icon, t, toast } from './util.js';

/** Is there anything to update? */
export const isOld = content => !!content?.features?.length && (content.format || 1) < 2 && !content.drawing && !content.assembly;

/** The same thing with other names of parts, wherever a feature names one: as `part` of a reference, in a list of parts, and in the names of faces nothing changes. */
function renamed(value, names) {
  if (Array.isArray(value)) return value.map(v => (typeof v === 'string' && names.has(v) ? names.get(v) : renamed(v, names)));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'part' && names.has(v) ? names.get(v) : renamed(v, names)]));
}

/**
 * kernel: a KernelClient. Gives { content (format 2), names (Map: id of a part -> its new one), parts: [{ id, was, before, after }] (volumes in mm³ under the old and the new rules, null:
 * not there), features: [{ id, name, before, after }] (those whose state is another one now), same (nothing changes) }.
 */
export async function updateRules(kernel, written, units) {
  const old = { ...bare(written), rollback: null }, next = { ...copy(old), format: 2 }, names = new Map();
  const run = async (content, upTo = null) => { const r = await kernel.regenerate({ ...content, rollback: upTo }, units); kernel.release(r); return r; };
  const first = await run(old), near = (a, b) => Math.hypot(...a.box.min.map((v, i) => v - b.box.min[i]), ...a.box.max.map((v, i) => v - b.box.max[i])) + Math.abs(a.volume - b.volume) ** (1 / 3);
  // several bodies of one feature are counted in another way now: what names them later on is told, feature by feature, as long as they still are what they were
  for (let i = 0; i < next.features.length; i++) {
    const { id } = next.features[i], own = p => p.id === id || p.id.startsWith(id + '.');
    if (!first.parts.some(p => p.id !== id && own(p))) continue;
    const before = (await run(old, i + 1)).parts.filter(own), left = (await run(next, i + 1)).parts.filter(own), changed = new Map();
    for (const p of before) {
      const found = left.reduce((b, q) => (!b || near(p, q) < near(p, b) ? q : b), null);
      if (!found) continue;
      left.splice(left.indexOf(found), 1);
      if (found.id !== p.id) changed.set(p.id, found.id);
    }
    if (!changed.size) continue;
    changed.forEach((to, from) => names.set(from, to));
    next.features = next.features.map((f, k) => (k > i ? { ...f, params: renamed(f.params, changed) } : f));
    const looks = {};
    for (const [k, v] of Object.entries(next.parts || {})) { const to = changed.get(k) ?? k; looks[to] = { ...looks[to], ...v }; }
    next.parts = looks;
  }
  const second = await run(next), was = new Map([...names].map(([from, to]) => [to, from])), parts = [];
  for (const p of second.parts) { const from = was.get(p.id) ?? p.id, q = first.parts.find(x => x.id === from); parts.push({ id: p.id, was: from, before: q?.volume ?? null, after: p.volume }); }
  for (const q of first.parts) if (!parts.some(p => p.was === q.id)) parts.push({ id: names.get(q.id) ?? q.id, was: q.id, before: q.volume, after: null });
  const say = s => (s?.key ? [s.state, s.key, ...(s.args || [])].join() : s?.state || 'ok');
  const features = next.features.filter(f => say(first.status[f.id]) !== say(second.status[f.id])).map(f => ({ id: f.id, name: f.name, before: first.status[f.id], after: second.status[f.id] }));
  next.rollback = written.rollback ?? null;
  if (written.configuration !== undefined) next.configuration = written.configuration;
  return { content: next, names, parts, features, same: !features.length && parts.every(p => p.before !== null && p.after !== null && alike(p)) };
}

/** The kernel says the same to about a millionth, whatever way it took. */
const alike = p => Math.abs(p.before - p.after) <= 1e-5 * Math.max(1, p.before);

const ID = 'ms-update';

export function createUpdate(app) {
  const { state } = app;

  /** Compares, shows what changes and updates when the person says so: one step of the history. */
  async function open() {
    if (!app.canEdit() || !isOld(state.content) || !await app.leave()) return;
    const studio = state.studio.id, asked = state.content;
    document.getElementById(ID)?.remove();
    const body = el('div', { class: 'mat-dialog__body' }, el('p', null, t('Update.Text')), el('p', { class: 'ms-muted' }, t('Update.Comparing')));
    let done = null;
    const go = el('button', { type: 'button', class: 'mat-btn mat-btn--primary', disabled: true, onclick: () => { const found = done; dialog.close(); apply(found, studio, asked); } }, t('Update.Do'));
    const dialog = el('dialog', { class: 'mat-dialog', id: ID, 'aria-labelledby': ID + '-title' }, el('div', { class: 'mat-dialog__form' },
      el('div', { class: 'mat-dialog__head' }, icon('refresh'), el('h2', { class: 'mat-dialog__title', id: ID + '-title' }, t('Update.Title')),
        el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-dialog__close', 'data-dialog-close': true, 'aria-label': t('Drawing.Close') }, icon('x'))),
      body,
      el('div', { class: 'mat-dialog__foot' }, el('div', { class: 'mat-btn-row' }, go, el('button', { type: 'button', class: 'mat-btn mat-btn--ghost', 'data-dialog-close': true }, t('Tree.Cancel'))))));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    window.MatUi.dialog.open(ID);
    try { done = await updateRules(state.kernel, state.content, state.model.units); } catch (e) { console.warn('MatShape: the comparison failed', e); body.lastChild.replaceWith(el('p', { class: 'ms-expr-out is-error' }, t('Studio.KernelFailed'))); return; }
    body.lastChild.replaceWith(...said(done, studio));
    go.disabled = false;
    go.focus();
  }

  function said({ parts, features, names, same }, studio) {
    const unit = app.unit(), volume = v => (v === null ? '–' : `${fmt(v / unit ** 3, 2)} ${app.units()}³`), nameOf = p => { const now = state.result?.parts.find(x => x.id === p.was); return now ? app.parts.name(now) : p.id; };
    const out = [], other = parts.filter(p => p.before === null || p.after === null || !alike(p));
    if (same) out.push(el('p', { class: 'ms-update__same' }, icon('check-circle'), el('span', null, parts.length === 1 ? t('Update.Same1') : t('Update.Same', parts.length))));
    if (other.length) {
      const heads = ['Part', 'Before', 'After'].map(k => t('Update.' + k)), cells = (kind, texts) => texts.map((x, i) => el(kind, { ...(i ? { class: 'mat-num' } : {}), ...(kind === 'td' ? { 'data-label': heads[i] } : {}) }, x));
      const row = p => el('tr', null, cells('td', [nameOf(p), volume(p.before), volume(p.after)]));
      out.push(el('p', null, t('Update.Parts', other.length, parts.length)), el('div', { class: 'ms-update__table' }, el('table', { class: 'mat-table' }, el('thead', null, el('tr', null, cells('th', heads))), el('tbody', null, other.slice(0, 60).map(row)))));
    }
    const text = s => (s?.key ? t(s.key, ...(s.args || [])) : t('Update.Fine'));
    if (features.length) out.push(el('p', null, t('Update.Features')), el('ul', { class: 'ms-update__list' }, features.slice(0, 30).map(f => el('li', null, el('strong', null, f.name), ' ', text(f.after)))));
    const used = names.size ? app.saving.store.tabs().filter(s => s.id !== studio && JSON.stringify(s.content?.assembly || s.content?.drawing || s.content?.features || null).includes(JSON.stringify(studio))).map(s => s.name) : [];
    if (used.length) out.push(el('p', null, t('Update.Tabs', used.join(', '))));
    return out;
  }

  function apply(found, studio, asked) {
    // somebody else changed the model while the question stood there
    if (!found || state.studio?.id !== studio || state.content !== asked) { toast(t('Update.Changed'), 'warning'); return; }
    // the parts stay "Part 3" and keep the colour that goes with the number
    const numbers = new Map(found.parts.flatMap(({ id, was }) => { const now = state.result.parts.find(p => p.id === was); return now ? [[id, now.number]] : []; }));
    app.change(c => { c.format = 2; c.features = found.content.features; c.parts = found.content.parts; keepNumbers(c, numbers); });
    toast(t('Update.Done'), 'success');
  }

  return { open, needed: () => isOld(state.content) };
}
