/* MatShape – the side bar of an assembly: instances, mates with their sliders and settings, relations, patterns, groups, the steps of the exploded view, named positions, overlaps.
   It only shows what the editor (assembly.js) has and tells it what to do. While something moves (a slider, a drag) nothing is built again: follow() writes the new numbers. */

import { MATES, RELATIONS } from './asmsolve.js';
import { errorKey, evalAngle, evalLength, evalNumber } from './expr.js';
import { boxOf, tidy } from './assembly-model.js';
import { mul, turn } from './assembly-math.js';
import { configurationName } from './assembly-dialogs.js';
import { el, fmt, icon, t } from './util.js';

const DEG = Math.PI / 180;
/** With so many mates only the chosen one shows its sliders. */
const CLOSED_FROM = 9;
/** The answer of the choice of a configuration that means: the one that is shown in the Part Studio. */
const SHOWN = '*';

export class AssemblyPanel {
  constructor(editor, node) {
    this.editor = editor;
    this.node = node;
    this.live = [];                    // the values that follow a movement: { mate, key, input, range }
  }

  get host() { return this.editor.host; }

  // ---- pieces -----------------------------------------------------------------------------------------------------------------------------------

  section(key, name, symbol, count, ...content) {
    return [el('h2', { class: 'ms-side__head', 'data-asm-section': key }, icon(symbol), el('span', null, name), count === null ? null : el('span', { class: 'ms-side__count' }, String(count))), ...content];
  }

  /** A small button in a row. Who may only look sees the ones that work for a reader, and the state of a switch that is on. */
  button(symbol, label, run, { pressed, disabled = this.locked, key } = {}) {
    if (disabled && !pressed) return null;
    const b = el('button', { type: 'button', class: 'mat-btn mat-btn--ghost mat-btn--icon mat-btn--sm', disabled, 'aria-label': label, 'data-tip': label, 'data-key': key, 'aria-pressed': pressed === undefined ? null : String(!!pressed) }, icon(symbol));
    b.addEventListener('click', e => { e.stopPropagation(); run(); });
    return b;
  }

  action(symbol, label, run) {
    if (this.locked) return null;
    const b = el('button', { type: 'button', class: 'mat-btn mat-btn--secondary mat-btn--sm' }, icon(symbol), el('span', null, label));
    b.addEventListener('click', run);
    return b;
  }

  /** A number with a unit; expressions work too (25/2, 1 in). kind: length (mm inside), angle, number, count. empty: it may stay empty (null). set(value) is called when it was changed. */
  input(value, kind, set, { label, key, empty = false, disabled = this.locked } = {}) {
    const unit = this.host.unit(), write = v => (v === null || v === undefined ? '' : fmt(kind === 'length' ? v / unit : v, 3));
    const input = el('input', { class: 'mat-input mat-input--sm mat-mono', value: write(value), disabled, 'aria-label': label, 'data-key': key, placeholder: empty ? '–' : null, autocomplete: 'off', spellcheck: 'false', inputmode: 'text' });
    input.addEventListener('change', () => {
      const text = input.value.trim();
      try {
        let v = null;
        if (text || !empty) {
          v = kind === 'length' ? evalLength(text, {}, unit) : kind === 'angle' ? evalAngle(text.replace(/°$/, ''), {}, unit) : evalNumber(text, {}, unit);
          if (kind === 'count') v = Math.max(1, Math.min(500, Math.round(v)));
        }
        input.removeAttribute('aria-invalid');
        input.title = '';
        // the next field has the focus first: the bar may be built again
        setTimeout(() => set(v));
      } catch (e) {
        const [name, ...args] = errorKey(e);
        input.setAttribute('aria-invalid', 'true');
        input.title = t(name, ...args);
      }
    });
    return input;
  }

  row(label, ...controls) { return el('div', { class: 'ms-asmrow' + (controls.length > 2 && controls[2] ? ' ms-asmrow--three' : '') }, el('span', { class: 'ms-asmrow__label' }, label), ...controls); }

  select(options, value, set, label, key) {
    const s = el('select', { class: 'mat-select mat-select--sm', disabled: this.locked, 'aria-label': label, 'data-key': key }, options.map(([v, text]) => el('option', { value: v, selected: v === value }, text)));
    s.addEventListener('change', () => { const v = s.value; setTimeout(() => set(v)); });
    return s;
  }

  names(ids, most = 3) {
    const list = ids.map(id => this.layout.units.get(id)?.name || '?');
    return list.length > most ? list.slice(0, most).join(', ') + ' +' + (list.length - most) : list.join(', ');
  }

  // ---- the whole ----------------------------------------------------------------------------------------------------------------------------------

  render() {
    const { editor, node } = this, { layout } = editor;
    if (!layout) { node.replaceChildren(); return; }
    this.layout = layout;
    this.locked = !this.host.canEdit();
    this.live = [];
    const held = node.contains(document.activeElement) ? document.activeElement.dataset.key : null, side = node.closest('.ms-side'), tops = [node.scrollTop, side?.scrollTop];
    node.replaceChildren(...[...this.instances(), ...this.mates(), ...this.relations(), ...this.patterns(), ...this.groups(), ...this.steps(), ...this.positions(), ...this.overlaps()].filter(Boolean));
    node.scrollTop = tops[0];
    if (side) side.scrollTop = tops[1];
    if (held) node.querySelector(`[data-key="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
  }

  /** Brings a section into sight: what is in it, and its heading in any case. */
  show(section) {
    const head = this.node.querySelector(`[data-asm-section="${section}"]`);
    for (const node of [head?.nextElementSibling, head]) node?.scrollIntoView({ block: 'nearest' });
  }

  /** The numbers of now while something moves. own: the mate whose slider is in the hand (its slider stays where the hand is). */
  follow(own = null) {
    const { sys } = this.editor.layout, unit = this.host.unit();
    for (const x of this.live) {
      const v = sys.measure(x.mate)?.[x.key];
      if (v === undefined) continue;
      const shown = x.key === 'angle' ? v : v / unit;
      x.input.value = fmt(shown, 3);
      if (x.mate !== own) x.range.value = shown;
    }
  }

  // ---- instances ------------------------------------------------------------------------------------------------------------------------------------

  instances() {
    const { editor, layout } = this, { asm } = layout, list = el('ul', { class: 'ms-asmlist' }), { of, total } = layout.freedom;
    const broken = new Set([...layout.broken.keys(), ...layout.failed.keys()]);
    for (const inst of asm.instances) {
      const unit = layout.units.get(inst.id), chosen = editor.selection.has(inst.id), missing = unit.kind === 'missing', hidden = editor.hidden.has(inst.id);
      const free = Math.max(0, ...unit.bodies.map(b => of.get(b) || 0)), dot = el('span', { class: 'ms-asmlist__dot' });
      const part = layout.leaves.get(unit.leaves[0])?.part;
      if (part) dot.style.background = part.color;
      const name = el('button', { type: 'button', class: 'ms-asmlist__name' + (chosen ? ' is-selected' : ''), 'aria-pressed': String(chosen), 'data-key': 'i:' + inst.id },
        missing ? icon('alert') : unit.kind === 'assembly' ? icon('assembly') : dot, el('span', null, unit.name || '?'), unit.configuration?.id ? el('span', { class: 'ms-muted ms-asmlist__config', title: unit.configuration.name }, unit.configuration.name) : null);
      name.addEventListener('click', e => editor.select([inst.id], { add: e.shiftKey || e.ctrlKey || e.metaKey }));
      const why = missing ? t(unit.configuration ? 'Asm.Config.NoPart' : 'Asm.Missing') : unit.gone ? t('Asm.Config.Gone') : null;
      const state = !why && free ? el('span', { class: 'ms-asmlist__free', 'data-tip': t(free === 1 ? 'Asm.Free.one' : 'Asm.Free', free) }, String(free)) : null;
      list.append(el('li', { class: hidden ? 'is-hidden' : null }, name, state,
        this.button(hidden ? 'eye-off' : 'eye', t(hidden ? 'Asm.Show' : 'Asm.Hide'), () => editor.hide(inst.id), { disabled: false, key: 'e:' + inst.id }),
        this.button('fix', t('Asm.Fix'), () => editor.fix(inst.id), { pressed: inst.fixed, key: 'f:' + inst.id }),
        this.button('trash', t('Asm.Remove'), () => editor.remove([inst.id])),
        why ? el('p', { class: 'ms-asmlist__why' }, icon('alert'), why) : null));
    }
    if (!asm.instances.length) list.append(el('li', { class: 'ms-muted' }, t('Asm.Empty')));
    const say = !asm.instances.length ? null : broken.size ? el('p', { class: 'ms-asmsum is-bad' }, icon('alert'), t(broken.size === 1 ? 'Asm.Sum.Bad.one' : 'Asm.Sum.Bad', broken.size))
      : el('p', { class: 'ms-asmsum' }, icon(total ? 'move' : 'check'), total ? t(total === 1 ? 'Asm.Sum.Free.one' : 'Asm.Sum.Free', total) : t('Asm.Sum.Done'));
    return [...this.section('instances', t('Asm.Instances'), 'assembly', asm.instances.length), list, say, this.chosen()];
  }

  /** What can be done with the chosen instances; for a single one its name and its place. */
  chosen() {
    const { editor, layout } = this, ids = [...editor.selection], own = ids.filter(id => !layout.units.get(id)?.pattern);
    if (!ids.length) return null;
    const one = ids.length === 1 ? layout.units.get(ids[0]) : null, inst = one && !one.pattern ? layout.asm.instances.find(i => i.id === one.id) : null;
    const card = el('div', { class: 'ms-asmcard' }, el('p', { class: 'ms-asmcard__head' }, one ? one.name : t('Asm.Chosen', ids.length)));
    card.append(...this.configuration(own));
    if (inst && one.kind !== 'missing') {
      const name = el('input', { class: 'mat-input mat-input--sm', value: inst.name || '', maxlength: 120, disabled: this.locked, 'aria-label': t('Asm.Name'), 'data-key': 'n:' + inst.id });
      name.addEventListener('change', () => { const v = name.value.trim(); if (v) setTimeout(() => editor.edit(a => { a.instances.find(i => i.id === inst.id).name = v; })); });
      card.querySelector('.ms-asmcard__head').after(this.row(t('Asm.Name'), name));
      card.append(...this.place(inst, layout));
    }
    card.append(el('div', { class: 'ms-asmcard__tools' },
      own.length ? this.action('copy', t('Asm.Duplicate'), () => editor.duplicate(own)) : null,
      inst ? this.action('refresh', t('Asm.Replace'), () => editor.insert(inst.id)) : null,
      own.length > 1 ? this.action('link', t('Asm.Group'), () => editor.addGroup()) : null,
      this.action('trash', t('Asm.Remove'), () => editor.remove(ids))));
    if (inst && one.kind === 'assembly') {
      const box = el('input', { type: 'checkbox', checked: !!inst.flexible, disabled: this.locked });
      box.addEventListener('change', () => editor.edit(a => { const i = a.instances.find(x => x.id === inst.id); if (i.flexible) { delete i.flexible; delete i.inner; } else i.flexible = true; }));
      card.append(el('label', { class: 'mat-check' }, box, el('span', null, t('Asm.Flexible'))));
    }
    return card;
  }

  /** Which configuration of their Part Studio the chosen instances have; they are all of the same one. */
  configuration(ids) {
    const { editor } = this, list = this.layout.asm.instances.filter(i => ids.includes(i.id)), [first] = list, model = editor.model, content = first && model.studio(first.studio)?.content;
    if (!content?.configurations?.length || list.some(i => i.studio !== first.studio || i.part === null || i.part === undefined)) return [];
    const of = i => (i.configuration === undefined ? SHOWN : i.configuration ?? ''), values = new Set(list.map(of));
    const options = [['', t('Config.Default')], ...content.configurations.map(c => [c.id, c.name]), [SHOWN, t('Asm.Config.Shown', configurationName(model.variant(first.studio).configuration))]];
    // several different ones, or one that is gone
    let value = values.size === 1 ? of(first) : null;
    if (!options.some(([v]) => v === value)) options.unshift([value = '-', '–']);
    return [this.row(t('Config.One'), this.select(options, value, v => { if (v !== '-') editor.configure(ids, v === SHOWN ? undefined : v || null); }, t('Config.One'), 'ic:' + first.id))];
  }

  /** The place of an instance: where its own zero point is, and turns about the axes of the world through its middle. */
  place(inst, layout) {
    const { editor } = this, free = inst.fixed || layout.freedom.of.get(inst.id) > 0, T = layout.sys.matrix(inst.id), disabled = this.locked || !free;
    const set = next => editor.edit(a => { a.instances.find(i => i.id === inst.id).transform = next; });
    const at = i => this.input(T[12 + i], 'length', v => { const o = [...T]; o[12 + i] = v; set(o); }, { label: 'XYZ'[i], key: `p${i}:${inst.id}`, disabled });
    const box = boxOf(editor.items.filter(x => x.unit === inst.id)), c = box ? [0, 1, 2].map(i => (box.min[i] + box.max[i]) / 2) : [T[12], T[13], T[14]];
    const about = i => this.input(0, 'angle', v => { if (v) set(mul(turn([0, 1, 2].map(k => (k === i ? 1 : 0)), v * DEG, c), T)); }, { label: [t('Asm.TurnX'), t('Asm.TurnY'), t('Asm.TurnZ')][i], key: `t${i}:${inst.id}`, disabled });
    return [this.row(t('Asm.PlaceXYZ'), at(0), at(1), at(2)), this.row(t('Asm.TurnXYZ'), about(0), about(1), about(2)), free ? null : el('p', { class: 'mat-hint' }, t('Asm.PlacedByMate'))].filter(Boolean);
  }

  // ---- mates --------------------------------------------------------------------------------------------------------------------------------------------

  mates() {
    const { editor, layout } = this, { mates } = layout.asm, list = el('ul', { class: 'ms-asmlist' });
    for (const m of mates) {
      const open = editor.chosen === m.id, state = m.suppressed ? 'off' : layout.failed.has(m.id) ? 'conflict' : layout.broken.get(m.id) || null, name = `${this.names([m.a.inst])} – ${this.names([m.b.inst])}`;
      const head = el('button', { type: 'button', class: 'ms-asmlist__name' + (open ? ' is-selected' : ''), 'aria-expanded': String(open), 'data-key': 'm:' + m.id }, icon(symbolOf(m.type)), el('span', null, el('b', null, t('Asm.Mate.' + m.type)), ' ', name));
      head.addEventListener('click', () => { editor.selection.clear(); editor.chosen = open ? null : m.id; editor.light(); this.render(); });
      const li = el('li', { class: state === 'off' ? 'is-hidden' : state ? 'is-bad' : null }, head,
        this.button('flip', t('Asm.FlipMate'), () => this.change(m, x => { x.flip = x.flip === false; }), { key: 'mf:' + m.id }),
        this.button('trash', t('Asm.Remove'), () => editor.removeMate(m.id)));
      if (state && state !== 'off') li.append(el('p', { class: 'ms-asmlist__why' }, icon('alert'), t('Asm.State.' + state)));
      if (!state && (open || mates.length < CLOSED_FROM)) for (const key of MATES[m.type].free) if (open || MATES[m.type].free.length < 3) li.append(this.slider(m, key));
      if (open) li.append(this.settings(m, state));
      list.append(li);
    }
    if (!mates.length) list.append(el('li', { class: 'ms-muted' }, t('Asm.NoMates')));
    return [...this.section('mates', t('Asm.Mates'), 'link', mates.length), list];
  }

  /** A change of a mate that carries its part along. */
  change(m, fn) { return this.editor.edit(a => { fn(a.mates.find(x => x.id === m.id)); }, { mate: m.id }); }

  /** The slider and the number of a value that may move. */
  slider(m, key) {
    const { editor, layout } = this, unit = key === 'angle' ? 1 : this.host.unit(), kind = key === 'angle' ? 'angle' : 'length', value = layout.sys.measure(m.id)?.[key] ?? m[key] ?? 0, [lo, hi] = layout.range(m, key), label = t('Asm.Value.' + key);
    const input = this.input(value, kind, v => { editor.drive(m.id, key, v); editor.settled(); }, { label, key: `v${key}:${m.id}`, disabled: false });
    const range = el('input', { type: 'range', class: 'ms-asmlist__range', min: lo / unit, max: hi / unit, step: 'any', value: value / unit, 'aria-label': label, 'data-key': `s${key}:${m.id}` });
    // whole degrees and tenths under the hand; the exact number can be typed
    const at = () => (key === 'angle' ? Math.round(Number(range.value)) : Math.round(Number(range.value) * 10) / 10) * unit;
    range.addEventListener('input', () => editor.soon(() => editor.drive(m.id, key, at())));
    range.addEventListener('change', () => { const to = at(); setTimeout(() => { editor.drive(m.id, key, to); editor.settled(); }); });
    // the arrow keys move by whole steps
    range.addEventListener('keydown', e => {
      const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!by) return;
      e.preventDefault();
      range.value = Number(range.value) + by;
      range.dispatchEvent(new Event('change'));
    });
    this.live.push({ mate: m.id, key, input, range });
    return el('div', { class: 'ms-asmlist__value' }, el('span', null, label), input, range);
  }

  /** The fixed values, the limits and the places of a mate. */
  settings(m, state) {
    const { editor } = this, kind = MATES[m.type], box = el('div', { class: 'ms-asmcard' });
    for (const key of kind.set) {
      const quarter = key === 'angle' && kind.turn === 'full' ? this.button('rotate-cw', t('Asm.Quarter'), () => this.change(m, x => { x.angle = whole((x.angle || 0) + 90); }), { key: 'q:' + m.id }) : null;
      box.append(this.row(t('Asm.Value.' + key), this.input(m[key] || 0, key === 'angle' ? 'angle' : 'length', v => this.change(m, x => { x[key] = v; }), { label: t('Asm.Value.' + key), key: `f${key}:${m.id}` }), quarter));
    }
    for (const key of kind.free) {
      const [lo, hi] = m.limits?.[key] || [null, null], set = i => v => this.change(m, x => {
        const own = [...(x.limits?.[key] || [null, null])];
        own[i] = v;
        // turned round they would shut everything out
        if (own[0] !== null && own[1] !== null && own[0] > own[1]) own.reverse();
        x.limits = { ...x.limits, [key]: own };
        if (own[0] === null && own[1] === null) delete x.limits[key];
        if (!Object.keys(x.limits).length) delete x.limits;
      });
      box.append(this.row(t('Asm.Limits', t('Asm.Value.' + key)), ...[lo, hi].map((v, i) => this.input(v, key === 'angle' ? 'angle' : 'length', set(i), { label: t(i ? 'Asm.Max' : 'Asm.Min'), key: `l${i}${key}:${m.id}`, empty: true }))));
    }
    const again = side => {
      const c = m[side], text = t('Asm.PickAgain', this.names([c.inst]));
      return this.action('target', text, () => editor.start({ kind: 'connector', mate: m.id, side }, t('Asm.Hint.again', this.names([c.inst]))));
    };
    if (!this.locked && (m.a.ref === undefined || m.b.ref === undefined)) box.append(el('p', { class: 'mat-hint' }, t('Asm.Frozen')));
    box.append(el('div', { class: 'ms-asmcard__tools' }, again('a'), again('b'), this.action(state === 'off' ? 'eye' : 'suppress', t(state === 'off' ? 'Asm.Unsuppress' : 'Asm.Suppress'), () => editor.edit(a => { const x = a.mates.find(q => q.id === m.id); if (x.suppressed) delete x.suppressed; else x.suppressed = true; }))));
    return box;
  }

  // ---- relations, patterns, groups --------------------------------------------------------------------------------------------------------------------------

  relations() {
    const { editor, layout } = this, { relations, mates } = layout.asm;
    if (!relations.length) return [];
    const list = el('ul', { class: 'ms-asmlist' }), title = m => `${this.names([m.a.inst])} – ${this.names([m.b.inst])} · ${t('Asm.Mate.' + m.type)}`;
    for (const r of relations) {
      const spec = RELATIONS[r.type], change = fn => editor.edit(a => { const x = a.relations.find(q => q.id === r.id); fn(x); editor.inPhase(a, x); });
      const fits = key => mates.filter(m => layout.canRelate(m, key)).map(m => [m.id, title(m)]);
      const way = spec.a === 'angle' && spec.b === 'offset', shown = way ? Math.abs(r.ratio) * 360 : Math.abs(r.ratio);
      list.append(el('li', { class: layout.failed.has(r.id) ? 'is-bad' : null },
        el('span', { class: 'ms-asmlist__name' }, icon(r.type === 'linear' ? 'mate-slider' : r.type), el('b', null, t('Asm.Relation.' + r.type))),
        this.button('flip', t('Asm.Relation.Reverse'), () => change(x => { x.ratio = -x.ratio; }), { pressed: r.ratio < 0, key: 'rf:' + r.id }),
        this.button('trash', t('Asm.Remove'), () => editor.edit(a => { a.relations = a.relations.filter(x => x.id !== r.id); })),
        layout.failed.has(r.id) ? el('p', { class: 'ms-asmlist__why' }, icon('alert'), t('Asm.State.conflict')) : null,
        el('div', { class: 'ms-asmcard' },
          this.row(t(spec.one ? 'Asm.Relation.Mate' : 'Asm.Relation.First'), this.select(spec.one ? mates.filter(m => m.type === 'cylindrical').map(m => [m.id, title(m)]) : fits(spec.a), r.a, v => change(x => { x.a = v; if (spec.one) x.b = v; }), t('Asm.Relation.First'), 'ra:' + r.id)),
          spec.one ? null : this.row(t('Asm.Relation.Second'), this.select(fits(spec.b).filter(([id]) => id !== r.a), r.b, v => change(x => { x.b = v; }), t('Asm.Relation.Second'), 'rb:' + r.id)),
          this.row(t(way ? 'Asm.Relation.Way' : 'Asm.Relation.Ratio'), this.input(shown, way ? 'length' : 'number', v => { if (v) change(x => { x.ratio = Math.sign(x.ratio || 1) * Math.abs(v) / (way ? 360 : 1); }); }, { label: t(way ? 'Asm.Relation.Way' : 'Asm.Relation.Ratio'), key: 'rr:' + r.id })))));
    }
    return [...this.section('relations', t('Asm.Relations'), 'gear', relations.length), list];
  }

  patterns() {
    const { editor, layout } = this, { patterns } = layout.asm;
    if (!patterns.length) return [];
    const list = el('ul', { class: 'ms-asmlist' });
    for (const p of patterns) {
      const change = fn => editor.edit(a => { fn(a.patterns.find(x => x.id === p.id)); }), round = p.type === 'circular', copies = [...layout.units.values()].filter(u => u.pattern === p.id).map(u => u.id), state = layout.broken.get(p.id);
      const name = el('button', { type: 'button', class: 'ms-asmlist__name', 'data-key': 'k:' + p.id }, icon('pattern-' + p.type), el('span', null, el('b', null, t('Asm.Pattern.' + p.type)), ' ', this.names(p.seeds, 2)));
      name.addEventListener('click', () => editor.select([...p.seeds, ...copies]));
      const all = el('input', { type: 'checkbox', checked: p.step === null, disabled: this.locked });
      all.addEventListener('change', () => change(x => { x.step = x.step === null ? 360 / x.count : null; }));
      list.append(el('li', { class: state ? 'is-bad' : null }, name,
        this.button('trash', t('Asm.Remove'), () => editor.edit(a => { a.patterns = a.patterns.filter(x => x.id !== p.id); tidy(a); })),
        state ? el('p', { class: 'ms-asmlist__why' }, icon('alert'), t('Asm.State.' + state)) : null,
        el('div', { class: 'ms-asmcard' },
          this.row(t('Asm.Pattern.Count'), this.input(p.count, 'count', v => change(x => { x.count = v; }), { label: t('Asm.Pattern.Count'), key: 'pc:' + p.id })),
          round ? el('label', { class: 'mat-check' }, all, el('span', null, t('Asm.Pattern.Around'))) : null,
          round && p.step === null ? null : this.row(t(round ? 'Asm.Pattern.Angle' : 'Asm.Pattern.Step'), this.input(p.step, round ? 'angle' : 'length', v => change(x => { x.step = v; }), { label: t(round ? 'Asm.Pattern.Angle' : 'Asm.Pattern.Step'), key: 'ps:' + p.id })),
          this.row(t('Asm.Pattern.Along'), this.select([['x', 'X'], ['y', 'Y'], ['z', 'Z']], p.along, v => change(x => { x.along = v; }), t('Asm.Pattern.Along'), 'pa:' + p.id), el('span', { class: 'ms-muted' }, p.axis ? t('Asm.Pattern.Of', this.names([p.axis.inst])) : t('Asm.Pattern.World'))),
          el('div', { class: 'ms-asmcard__tools' }, this.action('target', t('Asm.Pattern.Pick'), () => editor.pickAxis(p.id)),
            p.axis ? this.action('origin', t('Asm.Pattern.ToWorld'), () => change(x => { x.axis = null; })) : null,
            p.skip?.length ? this.action('eye', t('Asm.Pattern.Again', p.skip.length), () => change(x => { x.skip = []; })) : null))));
    }
    return [...this.section('patterns', t('Asm.Patterns'), 'pattern-linear', patterns.length), list];
  }

  groups() {
    const { editor, layout } = this, { groups } = layout.asm;
    if (!groups.length) return [];
    return [...this.section('groups', t('Asm.Groups'), 'link', groups.length), el('ul', { class: 'ms-asmlist' }, groups.map(g => {
      const name = el('button', { type: 'button', class: 'ms-asmlist__name', 'data-key': 'g:' + g.id }, icon('link'), el('span', null, this.names(g.items)));
      name.addEventListener('click', () => editor.select(g.items));
      return el('li', null, name, this.button('trash', t('Asm.Ungroup'), () => editor.edit(a => { a.groups = a.groups.filter(x => x.id !== g.id); })));
    }))];
  }

  // ---- the exploded view, positions, overlaps ------------------------------------------------------------------------------------------------------------------

  steps() {
    const { editor, layout } = this, { steps } = layout.asm.explode;
    if (!steps.length && (this.locked || !editor.explode)) return [];
    const list = el('ul', { class: 'ms-asmlist' }, steps.map((s, n) => {
      const open = editor.step === s.id, name = el('button', { type: 'button', class: 'ms-asmlist__name' + (open ? ' is-selected' : ''), 'aria-expanded': String(open), 'data-key': 'x:' + s.id }, icon('explode'), el('span', null, el('b', null, String(n + 1)), ' ', this.names(s.items)));
      name.addEventListener('click', () => { editor.step = open ? null : s.id; editor.select(open ? [] : s.items); });
      const at = i => this.input(s.move[i], 'length', v => editor.edit(a => { a.explode.steps.find(x => x.id === s.id).move[i] = v; }), { label: 'XYZ'[i], key: `x${i}:${s.id}` });
      return el('li', null, name, this.button('trash', t('Asm.Remove'), () => editor.edit(a => { a.explode.steps = a.explode.steps.filter(x => x.id !== s.id); })),
        open ? el('div', { class: 'ms-asmcard' }, this.row(t('Asm.PlaceXYZ'), at(0), at(1), at(2)), this.locked ? null : el('p', { class: 'mat-hint' }, t('Asm.Step.Drag'))) : null);
    }));
    return [...this.section('steps', t('Asm.Steps'), 'explode', steps.length), steps.length ? list : el('p', { class: 'mat-hint ms-asmsum' }, t('Asm.Steps.None')), this.locked ? null : el('div', { class: 'ms-asmcard__tools ms-asmsum' }, this.action('plus', t('Asm.Step.Add'), () => editor.addStep()))];
  }

  positions() {
    const { editor, layout } = this, { positions } = layout.asm;
    if (!positions.length) return [];
    return [...this.section('positions', t('Asm.Positions'), 'pin', positions.length), el('ul', { class: 'ms-asmlist' }, positions.map(p => {
      const name = el('button', { type: 'button', class: 'ms-asmlist__name', 'data-tip': t('Asm.Position.Go'), 'data-key': 'q:' + p.id }, icon('play'), el('span', null, p.name));
      name.addEventListener('click', () => editor.goTo(p.id));
      return el('li', null, name, this.button('save', t('Asm.Position.Keep'), () => editor.keepPosition(p.id)), this.button('trash', t('Asm.Remove'), () => editor.edit(a => { a.positions = a.positions.filter(x => x.id !== p.id); })));
    }))];
  }

  overlaps() {
    const { editor } = this, { found } = editor;
    if (!found) return [];
    const unit = id => this.layout.leaves.get(id)?.unit;
    return [...this.section('found', t('Asm.Interference'), 'alert', found.length), found.length ? el('ul', { class: 'ms-asmlist' }, found.map(x => {
      const name = el('button', { type: 'button', class: 'ms-asmlist__name' }, icon('intersect'), el('span', null, `${x.names[0]} × ${x.names[1]}`), el('span', { class: 'ms-muted' }, editor.volume(x.volume)));
      name.addEventListener('click', () => editor.select([unit(x.a), unit(x.b)].filter(Boolean)));
      return el('li', null, name);
    })) : el('p', { class: 'ms-asmsum' }, icon('check'), t('Asm.NoInterference'))];
  }
}

const symbolOf = type => (type === 'parallel' || type === 'tangent' ? type : 'mate-' + type);
/** An angle within -180 … 180. */
const whole = a => a - Math.ceil((a - 180) / 360) * 360;
