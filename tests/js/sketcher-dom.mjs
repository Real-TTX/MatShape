/* The sketcher in Node: a page that is just big enough for it (elements with attributes, classes and listeners, nothing is laid out) and a view that looks straight at the sketch,
   ten pixels per millimetre with the origin in the middle. sketcher() gives the editor with hands: click, drag, type, key. */

class Style { setProperty(k, v) { this[k] = v; } }

const matcher = part => {
  const tests = [...part.trim().matchAll(/^[a-z]+|\.[\w-]+|\[([\w-]+)(?:="([^"]*)")?\]|:not\(([^)]*)\)/gi)].map(([all, attr, value, not]) => {
    if (not) { const m = matcher(not); return e => !m(e); }
    if (attr) return e => e.hasAttribute(attr) && (value === undefined || e.getAttribute(attr) === value);
    if (all[0] === '.') return e => e.classList.contains(all.slice(1));
    return e => e.tagName === all.toUpperCase();
  });
  return e => tests.every(t => t(e));
};

export class Node { }
class Text extends Node { constructor(text) { super(); this.data = text; } get textContent() { return this.data; } remove() { this.parentElement?.drop(this); } }

export class Element extends Node {
  constructor(tag) {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], attributes: new Map(), listeners: {}, style: new Style(), parentElement: null, clientWidth: 1000, clientHeight: 800, offsetWidth: 80, offsetHeight: 24 });
    const node = this;
    this.classList = {
      list: () => (node.getAttribute('class') || '').split(/\s+/).filter(Boolean), contains(c) { return this.list().includes(c); },
      toggle(c, on = !this.contains(c)) { const l = this.list().filter(x => x !== c); if (on) l.push(c); node.setAttribute('class', l.join(' ')); }, add(...c) { c.forEach(x => this.toggle(x, true)); }, remove(...c) { c.forEach(x => this.toggle(x, false)); },
    };
    this.dataset = new Proxy({}, { set: (_, k, v) => { this.setAttribute('data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), v); return true; }, get: (_, k) => this.getAttribute('data-' + String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase())) ?? undefined });
  }
  get children() { return this.childNodes.filter(c => c instanceof Element); }
  get childElementCount() { return this.children.length; }
  get textContent() { return this.childNodes.map(c => c.textContent).join(''); }
  set textContent(text) { this.childNodes = text === '' ? [] : [new Text(String(text))]; }
  setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  hasAttribute(k) { return this.attributes.has(k); }
  removeAttribute(k) { this.attributes.delete(k); }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(on) { if (on) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(on) { if (on) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
  get open() { return this.hasAttribute('open'); }
  append(...list) { for (const c of list) { const n = c instanceof Node ? c : new Text(String(c)); n.remove(); n.parentElement = this; this.childNodes.push(n); } }
  prepend(...list) { const was = this.childNodes; this.childNodes = []; this.append(...list); this.childNodes.push(...was); }
  replaceChildren(...list) { [...this.childNodes].forEach(c => this.drop(c)); this.childNodes = []; this.append(...list); }
  drop(child) { if (child.contains?.(document.activeElement)) document.activeElement = document.body; this.childNodes = this.childNodes.filter(c => c !== child); child.parentElement = null; }
  remove() { this.parentElement?.drop(this); }
  contains(n) { for (let e = n; e; e = e.parentElement) if (e === this) return true; return false; }
  matches(selector) { return selector.split(',').some(s => matcher(s)(this)); }
  closest(selector) { for (let e = this; e; e = e.parentElement) if (e.matches(selector)) return e; return null; }
  /** Lists of selectors with descendants ("a b"), nothing more. */
  querySelectorAll(selector) {
    const chains = selector.split(',').map(s => s.trim().split(/\s+/)), fits = (e, chain) => { let i = chain.length - 1; if (!e.matches(chain[i--])) return false; for (let p = e.parentElement; p && i >= 0; p = p.parentElement) if (p.matches(chain[i])) i--; return i < 0; };
    const all = e => e.children.flatMap(c => [c, ...all(c)]);
    return all(this).filter(e => chains.some(c => fits(e, c)));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 }; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
  dispatchEvent(event) { fire(this, event.type, event); return true; }
  click() { fire(this, 'click'); }
  focus() { if (document.activeElement !== this) { document.activeElement = this; (this.listeners.focus || []).forEach(f => f({ target: this })); } }
  blur() { document.activeElement = document.body; }
  select() {}
}

/** An event that goes up from an element. */
export function fire(target, type, more = {}) {
  const e = { type, target, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...more };
  e.target = target;
  if (type.startsWith('key')) for (const f of document.captured) f(e);
  for (let n = target; n && !e.stopped; n = n.parentElement) (n.listeners[type] || []).slice().forEach(f => f(e));
  return e;
}

const frames = [];
export const nextFrame = () => { for (const f of frames.splice(0)) f(); };

export function page() {
  const body = new Element('body');
  Object.assign(globalThis, {
    Node, requestAnimationFrame: f => frames.push(f), window: { listeners: {}, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter(x => x !== f); } },
    Event: class { constructor(type) { this.type = type; } },
  });
  globalThis.document = {
    body, documentElement: { lang: 'en' }, activeElement: body, captured: [], createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag), createTextNode: text => new Text(text),
    getElementById: () => null, querySelector: s => body.querySelector(s), addEventListener(type, fn) { if (type === 'keydown') this.captured.push(fn); },
  };
  return body;
}

class View {
  constructor(host) {
    this.canvas = new Element('canvas');
    host.append(this.canvas);
    Object.assign(this, { mmPerPixel: 0.1, viewHeight: 80, on_: {}, navigationOnly: false, overlay: null });
  }
  on(name, fn) { (this.on_[name] ||= []).push(fn); }
  emit(name, e = {}) { for (const f of this.on_[name] || []) f(e); }
  project([x, y]) { return { x: 500 + x / this.mmPerPixel, y: 400 - y / this.mmPerPixel }; }
  ndc(x, y) { return { x, y }; }
  rayOnPlane(ndc) { return [(ndc.x - 500) * this.mmPerPixel, (400 - ndc.y) * this.mmPerPixel, 0]; }
  setSketchOverlay(o) { this.overlay = o; }
  hitsAt(ndc, filter) { return (this.hits || []).filter(h => filter.kinds.includes(h.kind)); }
  normalTo() {} fit() {}
}

export const FRAME = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], n: [0, 0, 1] };

/** The editor with an open sketch and hands to use it; places in mm. */
export async function sketcher(entities = [], cons = [], options = {}) {
  const body = page(), host = new Element('div'), studio = new Element('div'), bar = new Element('div'), root = new Element('section'), body2 = new Element('div'), summary = new Element('span');
  body.append(studio);
  studio.append(bar, host);
  root.append(summary, body2);
  const { Sketcher } = await import('../../src/MatShape/wwwroot/js/cad/sketcher.js'), vp = new View(host), said = [], toasts = [];
  const sk = new Sketcher(vp, { root, title: new Element('h2'), summary, body: body2 }, bar, { status: s => said.push(s), hud() {}, toast: (text, tone) => toasts.push([text, tone]), changed: () => { hand.changes++; }, take: options.take });
  sk.start({ name: 'Sketch', frame: FRAME, entities, cons, units: 'mm', variables: {}, ...options });
  const at = ([x, y], more) => ({ clientX: 500 + x / vp.mmPerPixel, clientY: 400 - y / vp.mmPerPixel, ndc: { x: 500 + x / vp.mmPerPixel, y: 400 - y / vp.mmPerPixel }, ...more });
  const hand = {
    sk, vp, bar, body, said, toasts, changes: 0, panel: body2, root, summary,
    move(p, more) { vp.emit('hover', at(p, more)); nextFrame(); },
    click(p, more) { if (!more?.touch) hand.move(p, more); vp.emit('down', at(p, more)); vp.emit('click', at(p, more)); nextFrame(); },
    drag(from, to, more, steps = 4) {
      vp.emit('down', at(from, more));
      for (let i = 1; i <= steps; i++) { vp.emit('drag', at([from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps], more)); nextFrame(); }
      vp.emit('dragend', at(to, more));
      nextFrame();
    },
    /** A key where the focus is. */
    key(key, more = {}) { return fire(document.activeElement, 'keydown', { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more }); },
    /** Types a text: the first character goes to the sketch (which gives the focus to the field), then it stands in the field; Enter at the end. */
    type(text, end = 'Enter') { hand.key(text[0]); const input = document.activeElement; input.value = text; fire(input, 'input'); if (end) hand.key(end); },
    tool: name => sk.setTool(name),
    of: t => sk.entities.filter(e => e.t === t), con: type => sk.cons.filter(c => c.type === type),
  };
  return hand;
}
