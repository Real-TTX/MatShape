/* MatShape – the toolbars over the view on every width. Tools that belong together stand side by side while there is room; when it gets narrow a group shares one button – the tool of it that was
   used last – with an arrow for the others, the groups at the right end first; what still does not fit is behind "More tools", which opens all of them over the view, with their names. At the
   right end stand the search (palette.js) and, for a finger, the tools at the pointer (quickbar.js); "Finish" of a sketch never leaves its place. The buttons stay the ones of the page (also in
   a menu they are only pressed), so everything that looks for them in their toolbar still finds them. */

import { idOf } from './commands.js';
import { keyCaps } from './tips.js';
import { el, icon, readLocal, t, writeLocal } from './util.js';

/** The groups of a toolbar, in its order; '|' a line between them. A tool that is not in here goes with the one before it. The tools of a sketch have groups of their own (sketch-toolbar.js). */
export const GROUPS = {
  features: [['sketch'], '|', ['extrude', 'revolve', 'sweep', 'loft'], ['fillet', 'chamfer'], ['hole', 'thread'], ['shell', 'draft', 'rib', 'thicken'], ['moveface', 'replaceface', 'deleteface'], '|', ['boolean', 'split', 'deletepart'], ['transform', 'mirror', 'lpattern', 'cpattern', 'curvepattern'], ['fpattern', 'fmirror'], '|', ['plane', 'axis', 'point', 'helix', 'curve'], ['variable', 'derived'], ['figure', 'image', 'mesh', 'import'], '|', ['measure', 'drawing']],
  assembly: [['insert'], '|', ['fastened', 'revolute', 'slider', 'cylindrical', 'planar', 'ball', 'pinslot', 'parallel', 'tangent'], '|', ['relation', 'group'], ['linear', 'circular'], '|', ['explode'], ['position'], ['measure', 'interference', 'bom']],
  drawing: [['select'], '|', ['dim', 'chain', 'base', 'ord'], ['dia', 'rad', 'angle', 'hole'], '|', ['centre', 'text', 'leader'], ['finish', 'gtol', 'datum', 'balloon'], '|', ['detail', 'section', 'break'], '|', ['delete', 'fit'], ['pdf', 'svg', 'dxf']],
};

/** Puts the tools (names in the order of the page) into the groups of a toolbar: [names or '|']; the ones no group knows go into the group of the tool before them, empty groups are left out. */
export function grouped(names, groups) {
  const out = groups.map(g => (g === '|' ? g : [])), of = name => groups.findIndex(g => g !== '|' && g.includes(name));
  let before = 0;
  for (const name of names) { const at = of(name); if (at >= 0) before = at; out[before].push(name); }
  out.forEach((g, i) => { if (g !== '|') g.sort((a, b) => (groups[i].indexOf(a) + 1 || 99) - (groups[i].indexOf(b) + 1 || 99)); });
  // no line at the ends and never two
  const full = out.filter(g => g === '|' || g.length);
  return full.filter((g, i) => g !== '|' || (i > 0 && i < full.length - 1 && full[i - 1] !== '|'));
}

const nameOf = b => idOf(b).split(':')[1] || (b.matches('.ms-tool--range') ? 'explode' : '');

export function createToolbars(app) {
  const bars = [...app.root.querySelectorAll('.ms-tools[data-toolbar]')].map(bar => new Bar(app, bar));
  return { fit() { for (const b of bars) { b.open(false); b.fit(); } } };
}

class Bar {
  constructor(app, bar) {
    Object.assign(this, { app, bar, name: bar.dataset.toolbar, sets: [] });
    bar.classList.add('ms-tools--sets');
    this.more = el('button', { type: 'button', class: 'ms-tool ms-tools__more', hidden: true, 'aria-expanded': 'false', 'aria-label': t('Tools.More'), 'data-tip': t('Tools.More') }, icon('chevron-down'));
    this.find = el('button', { type: 'button', class: 'ms-tools__find', 'aria-label': t('Find.Title'), 'data-tip': t('Find.Title') }, icon('search'), el('span', null, t('Find.Short')), keyCaps('Alt+C'));
    this.quick = el('button', { type: 'button', class: 'ms-tool ms-tools__quick', 'aria-label': t('Command.quick'), 'data-tip': t('Command.quick'), 'data-action': 'quick' }, icon('quick'));
    this.more.addEventListener('click', () => this.open(!this.isOpen));
    this.find.addEventListener('click', () => app.palette.open());
    document.addEventListener('pointerdown', e => { if (!bar.contains(e.target) && !e.target.closest?.('.ms-menu--tools')) this.open(false); }, true);
    bar.addEventListener('keydown', e => { if (e.key === 'Escape' && this.isOpen) { e.stopPropagation(); e.preventDefault(); this.open(false); this.more.focus(); } });
    new ResizeObserver(() => { if (bar.offsetWidth !== this.width) { this.open(false); this.fit(); } }).observe(bar);
    new MutationObserver(() => this.mark()).observe(bar, { attributes: true, attributeFilter: ['aria-pressed'], subtree: true });
    this.dress();
  }

  get isOpen() { return this.bar.classList.contains('is-open'); }

  /** Puts the buttons of the page into a row and its groups. The drawing and the assembly bring their tools later, or anew: then this happens again. */
  dress() {
    const { bar } = this;
    if (bar.querySelector(':scope > .ms-tools__row')) return;
    // an assembly is measured with the same tool as a Part Studio
    if (this.name === 'assembly' && bar.children.length && !bar.querySelector('[data-action="measure"]')) bar.append(el('button', { type: 'button', class: 'ms-tool', 'data-action': 'measure', 'aria-pressed': 'false', 'data-tip': t('Command.measure') }, icon('ruler'), el('span', null, t('Command.measure'))));
    const all = [...bar.children].filter(c => !c.matches('.ms-tools__grow')), last = all.filter(c => c.matches('.ms-tool--accept')), tools = all.filter(c => !last.includes(c));
    if (!tools.length) return;
    for (const { menu } of this.sets) menu?.remove();
    this.sets = [];
    const groups = GROUPS[this.name], buttons = tools.filter(b => !b.matches('.ms-tools__sep')), byName = new Map(buttons.map(b => [nameOf(b), b]));
    this.row = el('div', { class: 'ms-tools__row' }, ...(groups ? grouped([...byName.keys()], groups).map(g => (g === '|' ? el('span', { class: 'ms-tools__sep', 'aria-hidden': 'true' }) : this.set(g, g.map(n => byName.get(n))))) : tools));
    bar.replaceChildren(this.row, this.more, this.quick, this.find, ...last);
    // in the opened bar a tool that is chosen closes it; an arrow opens its menu
    this.row.addEventListener('click', e => { if (e.target.closest('button:not([data-menu-toggle])')) this.open(false); });
  }

  /** A group of tools that can share one button. */
  set(names, buttons) {
    if (buttons.length < 2) return el('span', { class: 'ms-toolset' }, buttons);
    const id = `ms-tools-${this.name}-${names[0]}`, menu = el('div', { class: 'mat-menu ms-menu--tools', id, role: 'menu', hidden: true });
    const arrow = el('button', { type: 'button', class: 'ms-tool ms-tool__more', 'data-menu-toggle': id, 'data-menu-place': 'bottom', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': t('Sketch.MoreOf', this.app.commands?.about(buttons[0]).name || '') }, icon('chevron-down'));
    const set = { names, buttons, menu, arrow, node: el('span', { class: 'ms-toolset' }, buttons, arrow), top: Math.max(0, names.indexOf(readLocal(`tools.${this.name}.${names[0]}`))) };
    // the menu lies beside the bar, not in it: the bar cuts off what does not fit. It is filled when it opens, with what can be used then
    arrow.addEventListener('click', () => this.fill(set), true);
    this.bar.parentElement.append(menu);
    buttons.forEach((b, i) => b.addEventListener('click', () => { if (set.top !== i) { writeLocal(`tools.${this.name}.${names[0]}`, names[i]); set.top = i; this.top(set); } }));
    this.sets.push(set);
    this.top(set);
    return set.node;
  }

  /** Which tool of a folded group is seen: the one at work, else the one used last. */
  top(set) {
    const active = set.buttons.findIndex(b => b.getAttribute('aria-pressed') === 'true' && b.dataset.action !== 'measure');
    set.buttons.forEach((b, i) => b.classList.toggle('is-top', i === (active >= 0 ? active : set.top)));
  }

  fill(set) {
    set.menu.replaceChildren(...set.buttons.filter(b => !b.hidden).map(b => {
      const c = this.app.commands.about(b), item = el('button', { type: 'button', class: 'mat-menu__item', role: 'menuitem', disabled: b.disabled }, icon(c.icon), el('span', null, c.name), c.key ? el('kbd', { class: 'ms-menu__key' }, c.key) : null);
      item.addEventListener('click', () => { set.menu.hidden = true; b.click(); });
      return item;
    }));
  }

  open(on) {
    if (on === this.isOpen || !this.row) return;
    const { bar, row, more } = this;
    // opened, the row lies over the view: the bar keeps the height it had
    bar.style.minHeight = on ? bar.offsetHeight + 'px' : '';
    bar.classList.toggle('is-open', on);
    more.setAttribute('aria-expanded', String(on));
    more.querySelector('use').setAttribute('href', '#mat-i-' + (on ? 'chevron-up' : 'chevron-down'));
    if (on) { for (const s of this.sets) s.node.classList.remove('is-folded'); row.scrollTop = 0; } else this.fit();
    this.mark();
  }

  /** As much as fits: first the words of the search go, then the groups fold up from the right, then "More tools" takes the rest. The tools of a sketch may stand in two rows, but not when the
      words of the search are all that is in the way of one. */
  fit() {
    const { bar, more, find } = this;
    this.dress();
    if (bar.hidden || !bar.offsetWidth || !this.row || this.isOpen) return;
    this.width = bar.offsetWidth;
    const { row } = this, full = () => row.scrollHeight > row.clientHeight + 2;
    more.hidden = true;
    find.classList.remove('is-small');
    for (const s of this.sets) s.node.classList.remove('is-folded');
    const height = row.offsetHeight;
    if (full()) find.classList.add('is-small');
    else { find.classList.add('is-small'); if (row.offsetHeight === height) find.classList.remove('is-small'); }
    for (const s of [...this.sets].reverse()) { if (!full()) break; s.node.classList.add('is-folded'); }
    if (full()) more.hidden = false;
    this.mark();
  }

  /** Is the tool at work one of those that are not in sight? Then the button says so. */
  mark() {
    if (!this.row) return;
    for (const s of this.sets) this.top(s);
    const active = this.row.querySelector('[aria-pressed="true"]');
    this.more.classList.toggle('is-on', !!active && !this.isOpen && active.offsetTop >= this.row.clientHeight);
  }
}
