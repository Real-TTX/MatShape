/* MatShape – the panel beside an open sketch: how much of it is free, what fights with what and how to end it, what is selected and what holds it. Pointing at a row lights up its things in the
   view, pointing at a thing in the view marks its rows. */

import { CONSTRAINTS, ORIGIN } from './sketchsolve.js';
import { about, isDot, waysOut } from './sketch-constraints.js';
import { isPlain } from './sketchties.js';
import { glyphOf } from './sketch-labels.js';
import { dist, endOf, lengthOf, sweepOf } from './sketchcurves.js';
import { el, fmt, icon, t } from './util.js';

const MANY = 200;                          // so many rows at once are enough
const FEW = 6;                             // of a selection the first ones are listed at once
/** The sizes first: they are what one changes; that points are joined comes last. */
const byWeight = list => { const rank = c => (CONSTRAINTS[c.type]?.dimension ? 0 : isDot(c) ? 2 : 1); return list.sort((a, b) => rank(a) - rank(b)); };
const button = (ic, text, onclick, kind = 'secondary') => el('button', { type: 'button', class: `mat-btn mat-btn--${kind} mat-btn--sm`, onclick }, ic ? icon(ic) : null, el('span', null, text));

export class SketchPanel {
  constructor(sk, dom) {
    this.sk = sk;
    this.dom = dom;                        // { root, title, summary, body }
    this.open = new Set();                 // which lists are folded out
    this.rows = new Map();                 // id of a constraint -> its row
    dom.summary.addEventListener('click', () => this.choose());
    dom.summary.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.choose(); } });
    // a value that is typed here belongs to the field, not to the keys of the sketch
    dom.body.addEventListener('keydown', e => { if (/^(INPUT|SELECT)$/.test(e.target.tagName)) e.stopPropagation(); });
  }

  /** The line at the top: a click selects what it speaks of. */
  choose() {
    const { sk } = this, wanted = sk.conflicts.length ? 'conflict' : 'free', list = sk.entities.filter(e => sk.analysis.entity.get(e.id) === wanted && !e.of);
    if (!list.length) return;
    sk.selection = new Set(list.map(e => sk.keyOfEntity(e)));
    this.render();
    sk.draw();
  }

  render() {
    const { sk, dom: { root, title, summary, body } } = this, a = sk.analysis, conflicts = sk.conflicts;
    this.rows.clear();
    title.textContent = sk.name;
    const free = !conflicts.length && a?.dof > 0;
    summary.textContent = conflicts.length ? conflicts.length === 1 ? t('Sketch.State.Conflict') : t('Sketch.State.Conflicts', conflicts.length) : !sk.entities.length ? t('Sketch.State.Empty') : a?.dof === 0 ? t('Sketch.State.Defined') : t('Sketch.State.Free', a?.dof ?? 0);
    for (const [name, on] of [['is-conflict', conflicts.length], ['is-ok', !conflicts.length && a?.dof === 0 && sk.entities.length], ['is-free', free || !sk.entities.length], ['is-link', conflicts.length || free]]) summary.classList.toggle(name, !!on);
    if (conflicts.length || free) { summary.setAttribute('role', 'button'); summary.tabIndex = 0; summary.title = t(conflicts.length ? 'Sketch.SelectConflicts' : 'Sketch.SelectFree'); }
    else { summary.removeAttribute('role'); summary.removeAttribute('tabindex'); summary.removeAttribute('title'); }

    const kids = [sk.tool.panel(), ...this.fromModel()];
    if (conflicts.length) kids.push(this.conflicts());
    const parts = sk.parts(), end = this.end(), chosen = [...sk.selection].filter(k => k.startsWith('c:')).map(k => sk.cons.find(c => 'c:' + c.id === k)).filter(Boolean);
    if (parts.length || chosen.length || end) kids.push(...this.selected(parts, chosen, end, conflicts));
    else if (sk.tool.name === 'select' && sk.cons.length) kids.push(this.everything());
    if (sk.image) kids.push(sk.picture.fields());
    body.replaceChildren(...kids.flat().filter(Boolean));
    root.classList.toggle('is-empty', !body.childElementCount);
  }

  // ---- what fights -------------------------------------------------------------------------------------------------------------------------------

  conflicts() {
    const { sk } = this, out = [el('p', { class: 'ms-dialog__text ms-conflict-head' }, icon('alert'), ' ', t('Sketch.ConflictsHint'))];
    for (const x of sk.explained().slice(0, 4)) {
      const own = sk.cons.find(c => c.id === x.id);
      if (!own) continue;
      const others = byWeight(x.set.filter(id => id !== x.id).map(id => sk.cons.find(c => c.id === id)).filter(Boolean));
      const ways = waysOut(x, sk.cons).map((w, i) => {
        const c = sk.cons.find(y => y.id === w.id), text = { value: () => t('Sketch.Fix.Value', sk.shown(c.type, w.now)), driven: () => t('Sketch.Fix.Driven', this.name(c)), delete: () => t('Sketch.Fix.Delete', this.name(c)), edit: () => t('Sketch.Fix.Edit') }[w.do]();
        const go = { value: () => sk.change(() => sk.replace(c, { ...c, value: sk.textOf(c.type, w.now) })), driven: () => sk.setDriven(c.id, true), delete: () => sk.drop([c.id]), edit: () => sk.openConstraint(c.id) }[w.do];
        return button({ value: 'check', driven: 'link', delete: 'trash', edit: 'edit' }[w.do], text, go, i ? 'ghost' : 'secondary');
      });
      out.push(el('div', { class: 'ms-conflict' },
        el('p', { class: 'ms-dialog__text' }, t({ conflict: others.length ? 'Sketch.Conflict.With' : 'Sketch.Conflict.Alone', value: 'Sketch.Conflict.Value', gone: 'Sketch.Conflict.Gone', kind: 'Sketch.Conflict.Kind' }[x.reason], this.name(own))),
        this.list([own, ...others.slice(0, 6)]), el('div', { class: 'ms-conflict__ways' }, ways)));
    }
    return out;
  }

  // ---- what is selected -------------------------------------------------------------------------------------------------------------------------------

  /** The end or centre of a curve (or the origin) that is selected alone: 'id.k'. */
  end() { const [k] = this.sk.selection; return this.sk.selection.size === 1 && k.startsWith('p:') && !this.sk.parts().length ? k.slice(2) : null; }

  selected(parts, chosen, end, conflicts) {
    const { sk } = this, ids = new Set([...sk.selection].filter(k => !k.startsWith('c:')).map(k => k.slice(2).split('.')[0])), out = [];
    if (parts.length) out.push(this.entities(parts)); else if (end) out.push(this.point(end));
    // of a point that is picked alone: what holds just that point
    const holds = c => (end ? c.refs?.some(r => r && `${r.e}.${r.k}` === end) : about(c, ids));
    const related = byWeight([...new Set([...chosen, ...sk.cons.filter(holds)])].filter(c => !conflicts.includes(c.id))), few = related.length > FEW + 1 ? FEW : related.length;
    if (related.length || !chosen.length) out.push(el('p', { class: 'ms-dialog__text ms-muted' }, t(related.length ? 'Sketch.ConstraintsOfSelection' : 'Sketch.NoConstraints')));
    if (related.length) out.push(this.list(related.slice(0, few)));
    if (related.length > few) out.push(this.folded('more', t('Sketch.MoreConstraints', related.length - few), related.slice(few)));
    const curves = parts.filter(e => !e.text), used = parts.filter(e => e.use && !e.of), text = parts.find(e => e.text);
    if (parts.length) {
      out.push(el('div', { class: 'ms-dialog__row' },
        text && parts.length === 1 ? button('text', t('Sketch.TextEdit'), () => sk.editText(text)) : null,
        curves.length ? button('construction', t('Sketch.Construction'), () => sk.toggleConstruction()) : null,
        used.length ? button('unlink', t('Sketch.Detach'), () => sk.detach(used.map(e => e.id))) : null,
        button('trash', t('Sketch.Delete'), () => sk.deleteSelected(), 'danger')));
    }
    return out;
  }

  /** Where a point is and whether it is held. */
  point(end) {
    const { sk } = this, [item] = sk.items(), state = end.startsWith(ORIGIN + '.') ? 'defined' : sk.analysis?.point.get(end) || 'free', L = mm => sk.shown('length', mm);
    return el('p', { class: 'ms-entity' }, el('strong', null, t(end.startsWith(ORIGIN + '.') ? 'Sketch.Entity.origin' : 'Sketch.Entity.point')), el('span', { class: 'ms-entity__state is-' + state }, t('Sketch.EntityState.' + state)), el('span', { class: 'mat-mono' }, `X ${L(item.p[0])} · Y ${L(item.p[1])}`));
  }

  /** What the selection is, whether it is held, and its numbers. */
  entities(parts) {
    const { sk } = this, L = mm => sk.shown('length', mm), state = e => sk.analysis?.entity.get(e.id) || 'free';
    if (parts.length > 1) {
      const all = parts.filter(e => e.t !== 'point').reduce((sum, e) => sum + lengthOf(e, 0, endOf(e)), 0);
      return el('p', { class: 'ms-entity' }, el('strong', null, t('Sketch.SelectedCount', parts.length)), all ? el('span', { class: 'ms-muted' }, t('Sketch.TotalLength', L(all))) : null);
    }
    const [e] = parts, numbers = {
      line: () => [`${L(dist(e.a, e.b))}`, `${fmt(Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0]) * 180 / Math.PI, 2)}°`],
      circle: () => ['⌀ ' + L(2 * e.r)], arc: () => ['R ' + L(e.r), `${fmt(sweepOf(e) * 180 / Math.PI, 2)}°`], ellipse: () => [`${L(2 * e.rx)} × ${L(2 * e.ry)}`],
      point: () => (e.text ? [`„${e.text.value}“`, L(e.text.height)] : ['X ' + L(e.p[0]), 'Y ' + L(e.p[1])]), spline: () => [L(lengthOf(e, 0, endOf(e))), t('Sketch.PointCount', e.pts.length)],
    }[e.t]?.() || [];
    const from = e.from ? 'Sketch.From.Edge' : e.cut === 'slice' ? 'Sketch.From.Slice' : e.cut === 'outline' ? 'Sketch.From.Outline' : null, now = state(e);
    return el('p', { class: 'ms-entity' },
      el('strong', null, t(e.text ? 'Sketch.Entity.text' : 'Sketch.Entity.' + e.t)), el('span', { class: 'ms-entity__state is-' + now }, from ? t(from) : t('Sketch.EntityState.' + now)), el('span', { class: 'mat-mono' }, numbers.join(' · ')));
  }

  // ---- lists of constraints ---------------------------------------------------------------------------------------------------------------------------------

  everything() { return this.folded('all', t('Sketch.AllConstraints', this.sk.cons.length), this.sk.cons); }

  /** A list that is folded up until it is wanted; its rows are made then. key: remembers whether it is open. */
  folded(key, label, list) {
    const box = el('details', { class: 'ms-allcons', open: this.open.has(key) }, el('summary', null, label));
    const fill = () => { if (box.open && box.childElementCount < 2) { box.append(this.list(list.slice(0, MANY))); if (list.length > MANY) box.append(el('p', { class: 'ms-dialog__text ms-muted' }, t('Sketch.MoreConstraints', list.length - MANY))); } };
    box.addEventListener('toggle', () => { if (box.open) this.open.add(key); else this.open.delete(key); fill(); });
    fill();
    return box;
  }

  /** "Length 25": what a constraint is called in a sentence. */
  name(c) { const kind = CONSTRAINTS[c.type]; return t('Sketch.Constraint.' + c.type) + (kind.dimension ? ` ${isPlain(c.value) ? this.sk.plain(c.value) : c.value}${kind.angle ? '°' : ''}` : ''); }

  list(list) {
    const { sk } = this, ul = el('ul', { class: 'ms-conslist' });
    for (const c of list) {
      const state = sk.stateOf(c.id), row = el('li', { dataset: { constraint: c.id } },
        el('button', { type: 'button', class: 'ms-conslist__name' + (state === 'conflict' || state === 'error' ? ' is-conflict' : ''), onclick: () => sk.pickConstraint(c.id), ondblclick: () => sk.openConstraint(c.id) },
          el('span', { class: 'ms-conslist__glyph' }, CONSTRAINTS[c.type]?.dimension ? icon('dimension') : glyphOf(c.type)), el('span', null, this.name(c) + (c.driven ? ` (${t('Sketch.Driven')})` : ''))),
        el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', 'aria-label': t('Sketch.ConstraintDelete'), 'data-tip': t('Sketch.ConstraintDelete'), onclick: () => { sk.point(null); sk.drop([c.id]); } }, icon('trash')));
      row.addEventListener('pointerenter', () => sk.point(c.id));
      row.addEventListener('pointerleave', () => sk.point(null));
      row.addEventListener('focusin', () => sk.point(c.id));
      row.addEventListener('focusout', () => sk.point(null));
      this.rows.set(c.id, row);
      ul.append(row);
    }
    return ul;
  }

  /** Marks the rows of what is pointed at in the view: a constraint (pointed) or the things in look (ids of entities). */
  mark(pointed, look) {
    const { sk } = this;
    if (!this.rows.size) return;
    for (const c of sk.cons) {
      const row = this.rows.get(c.id);
      if (!row) continue;
      row.classList.toggle('is-linked', c.id === pointed || about(c, look));
      row.classList.toggle('is-selected', sk.selection.has('c:' + c.id));
    }
  }

  // ---- curves from the model ------------------------------------------------------------------------------------------------------------------------------------

  /** Cuts and outlines of the parts do not follow the model by themselves: when they are out of date, this says so and brings them up to date. */
  fromModel() {
    const { sk } = this;
    return [...sk.stale].map(kind => el('div', { class: 'ms-stale' }, el('p', { class: 'ms-dialog__text' }, icon('alert'), ' ', t(kind === 'slice' ? 'Sketch.SliceStale' : 'Sketch.OutlineStale')),
      el('div', { class: 'ms-dialog__row' }, button('refresh', t('Sketch.Update'), () => sk.updateCut(kind)), button('unlink', t('Sketch.Detach'), () => sk.detach(sk.entities.filter(e => e.cut === kind).map(e => e.id)), 'ghost'))));
  }

  // ---- the options of tools ---------------------------------------------------------------------------------------------------------------------------------------

  /** Fields for whole numbers a tool works with: [[option, text, the least]]. */
  counts(list) {
    const { sk } = this;
    return el('div', { class: 'ms-dialog__pair' }, list.map(([key, text, least]) => {
      const input = el('input', { class: 'mat-input mat-input--sm mat-mono', value: String(sk.options[key]), inputmode: 'numeric', autocomplete: 'off', 'data-option': key });
      input.addEventListener('change', () => { const n = sk.countOf(input.value, least); if (n) { sk.options[key] = n; sk.setMode(); } else input.value = String(sk.options[key]); });
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); input.dispatchEvent(new Event('change')); sk.vp.canvas.focus({ preventScroll: true }); } });
      return el('label', { class: 'mat-field ms-field-sm' }, el('span', { class: 'mat-label' }, t(text)), input);
    }));
  }

  /** The button that goes on when things are chosen for a tool. */
  goOn(fn) {
    const n = this.sk.parts().length, b = button('check', t('Sketch.Continue', n), fn, 'primary');
    b.disabled = !n;
    return el('div', { class: 'ms-dialog__row' }, b);
  }
}

