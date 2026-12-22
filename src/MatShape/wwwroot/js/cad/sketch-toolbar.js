/* MatShape – the tools of a sketch, as one table: the toolbar, its menus, the keys and the context menu are made from it. Tools that belong together share a button: it shows the one that was used
   last, the small arrow beside it opens the others. */

import { el, icon, t } from './util.js';

/** Everything that can be chosen: id -> { icon, key?, kind: 'tool' | 'constraint' | 'action' }. Keys like in OnShape where there is one; 'shift+f' with Shift. */
export const TOOLS = {
  select: { icon: 'cursor' },
  line: { icon: 'line', key: 'l' }, midline: { icon: 'line-mid' },
  rect: { icon: 'rectangle', key: 'g' }, crect: { icon: 'rectangle-center', key: 'r' }, rect3: { icon: 'rectangle-3p' },
  circle: { icon: 'circle-tool', key: 'c' }, circle3: { icon: 'circle-3p' }, ellipse: { icon: 'ellipse' },
  arc: { icon: 'arc', key: 'a' }, tarc: { icon: 'tangent-arc', key: 't' }, carc: { icon: 'arc-centre' },
  polygon: { icon: 'polygon' }, polygon2: { icon: 'polygon-around' }, slot: { icon: 'slot' }, arcslot: { icon: 'arc-slot' }, spline: { icon: 'spline' }, point: { icon: 'point' }, text: { icon: 'text' },
  sfillet: { icon: 'fillet', key: 'shift+f' }, schamfer: { icon: 'chamfer' }, trim: { icon: 'trim', key: 'm' }, extend: { icon: 'extend', key: 'x' }, split: { icon: 'split-curve' }, offset: { icon: 'offset', key: 'o' },
  mirror: { icon: 'mirror' }, lpattern: { icon: 'pattern-linear' }, cpattern: { icon: 'pattern-circular' }, move: { icon: 'move' }, copy: { icon: 'copy' }, rotate: { icon: 'rotate-cw' }, scale: { icon: 'scale' },
  use: { icon: 'use-edge', key: 'u' }, dimension: { icon: 'dimension', key: 'd' },
};
export const CONSTRAINT_KEYS = { coincident: 'i', horizontal: 'h', vertical: 'v', parallel: 'b', perpendicular: 'shift+l', tangent: 'shift+t', equal: 'e', midpoint: 'shift+m', concentric: 'shift+o' };
const ACTIONS = {
  slice: { icon: 'slice' }, outline: { icon: 'outline' }, image: { icon: 'image' }, file: { icon: 'upload' }, construction: { icon: 'construction', key: 'q' }, delete: { icon: 'trash', key: 'Del' }, normal: { icon: 'normal-to', key: 'n' }, symbols: { icon: 'eye' },
};
const CONSTRAINT_ICONS = { normal: 'normal' };

/** The bar: '|' a line, a list a group that shares a button. '=x' a constraint, '@x' an action. */
const BAR = [
  ['select'], '|',
  ['line', 'midline'], ['rect', 'crect', 'rect3'], ['circle', 'circle3', 'ellipse'], ['arc', 'tarc', 'carc'], ['polygon', 'polygon2'], ['slot', 'arcslot'], ['spline'], ['point'], ['text', '@file', '@image'], '|',
  ['sfillet', 'schamfer'], ['trim', 'extend', 'split'], ['offset'], ['mirror', 'lpattern', 'cpattern'], ['move', 'copy', 'rotate', 'scale'], '|',
  ['use', '@slice', '@outline'], '|',
  ['dimension'], '|',
  ['=coincident'], ['=horizontal'], ['=vertical'], ['=parallel'], ['=perpendicular'], ['=tangent'], ['=equal'], ['=midpoint', '=concentric', '=symmetric', '=normal', '=fix'], '|',
  ['@construction'], ['@delete'], ['@normal'], ['@symbols'],
];

const keyText = key => (key ? key.split('+').map(k => (k === 'shift' ? '⇧' : k.length === 1 ? k.toUpperCase() : k)).join(' ') : '');

/** An entry of the table by its name in the bar: { id, kind, icon, text, key, attrs }. */
function toolOf(name) {
  const kind = name[0] === '=' ? 'constraint' : name[0] === '@' ? 'action' : 'tool', id = kind === 'tool' ? name : name.slice(1);
  const x = kind === 'tool' ? TOOLS[id] : kind === 'action' ? ACTIONS[id] : { icon: CONSTRAINT_ICONS[id] || id, key: CONSTRAINT_KEYS[id] };
  return { name, id, kind, icon: x.icon, key: keyText(x.key), text: t(kind === 'constraint' ? 'Sketch.Constraint.' + id : kind === 'action' ? 'Sketch.Action.' + id : 'Sketch.Tool.' + id), attrs: { [`data-sketch-${kind}`]: id } };
}

/** An entry of a menu: icon, name, key. */
export function menuItem(name, more = {}) {
  const x = toolOf(name);
  return el('button', { type: 'button', class: 'mat-menu__item' + (more.danger ? ' mat-menu__item--danger' : ''), role: 'menuitem', ...x.attrs, onclick: more.onclick }, icon(x.icon), el('span', null, more.text || x.text), x.key ? el('kbd', { class: 'ms-menu__key' }, x.key) : null);
}

export class SketchToolbar {
  constructor(sk, bar) {
    this.sk = sk;
    this.bar = bar;
    this.groups = [];
    this.file = el('input', { type: 'file', accept: '.dxf,.svg,image/svg+xml,application/dxf', class: 'mat-sr-only', tabindex: '-1', 'aria-hidden': 'true' });
    this.file.addEventListener('change', () => { const f = this.file.files[0]; this.file.value = ''; if (f) sk.importFile(f); });
    bar.parentElement.append(this.file);
    bar.addEventListener('click', e => { const id = e.target.closest('[data-sketch-action]')?.dataset.sketchAction; if (id === 'file' || id === 'symbols') this.run('@' + id); });
    // "Finish" and the space before it belong to the page
    const keep = [...bar.children].filter(c => c.matches('.ms-tool--accept, .ms-tools__grow'));
    bar.replaceChildren(...BAR.map((g, i) => (g === '|' ? el('span', { class: 'ms-tools__sep', 'aria-hidden': 'true' }) : this.group(g, i))), ...keep);
  }

  group(names, i) {
    const main = el('button', { type: 'button', class: 'ms-tool' }), g = { names, main, now: null };
    this.show(g, names[0]);
    this.groups.push(g);
    if (names.length < 2) return main;
    const id = 'ms-sketch-tools-' + i, menu = el('div', { class: 'mat-menu ms-menu--tools', id, role: 'menu', hidden: true }, names.map(n => menuItem(n)));
    // the menu lies beside the bar, not in it: the bar cuts off what does not fit. Actions go to the page from there as they do from the bar
    menu.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { menu.hidden = true; this.run(names[[...menu.children].indexOf(b)]); } });
    this.bar.parentElement.append(menu);
    return el('span', { class: 'ms-tool-group' }, main, el('button', { type: 'button', class: 'ms-tool ms-tool__more', 'data-menu-toggle': id, 'data-menu-place': 'bottom', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': t('Sketch.MoreOf', toolOf(names[0]).text) }, icon('chevron-down')));
  }

  /** The button of a group shows one of its tools. */
  show(g, name) {
    if (g.now === name) return;
    const x = toolOf(name), b = g.main, tip = x.text + (x.key ? ` (${x.key})` : '');
    g.now = name;
    for (const a of ['data-sketch-tool', 'data-sketch-constraint', 'data-sketch-action']) b.removeAttribute(a);
    for (const [k, v] of Object.entries(x.attrs)) b.setAttribute(k, v);
    b.setAttribute('data-tip', tip);
    if (x.kind !== 'action' || x.id === 'symbols') b.setAttribute('aria-pressed', 'false'); else b.removeAttribute('aria-pressed');
    b.replaceChildren(icon(x.icon), el('span', null, x.text));
  }

  /** What an entry does. Finishing, cuts and pictures are the business of the page (sketchhost.js): it hears the click. */
  run(name) {
    const { sk } = this, { kind, id } = toolOf(name);
    if (kind === 'tool') sk.setTool(id);
    else if (kind === 'constraint') { sk.constrain(id); this.mark(sk.tool.name, id); }
    else if (id === 'file') this.file.click();
    else if (id === 'symbols') sk.showSymbols(!sk.options.symbols);
    const g = this.groups.find(x => x.names.includes(name));
    if (g && kind !== 'action') this.show(g, name);
  }

  /** Marks the tool that is active; a constraint that was just set stays the one its button shows. */
  mark(active, constraint) {
    const name = active.startsWith('constraint:') ? '=' + active.slice(11) : active;
    for (const g of this.groups) {
      if (g.names.includes(name)) this.show(g, name); else if (constraint && g.names.includes('=' + constraint)) this.show(g, '=' + constraint);
      if (g.main.hasAttribute('aria-pressed')) g.main.setAttribute('aria-pressed', String(g.now === '@symbols' ? this.sk.options.symbols : g.now === name));
    }
  }
}
