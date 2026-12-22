// the keys a person reads about (Services/KeyMap.cs, the dialog "?") are the ones the editor has (keys.js, sketch-toolbar.js), and nothing is meant by two of them at once
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KEYS, pressed } from '../../src/MatShape/wwwroot/js/cad/keys.js';
import { CONSTRAINT_KEYS, TOOLS } from '../../src/MatShape/wwwroot/js/cad/sketch-toolbar.js';

const source = fs.readFileSync(new URL('../../src/MatShape/Services/KeyMap.cs', import.meta.url), 'utf8');
const groups = Object.fromEntries([...source.matchAll(/new\("(\w+)",\s*\[([\s\S]*?)\]\)/g)].map(([, name, body]) => [name, [...body.matchAll(/new\("([^"]+)", "(\w+)"\)/g)].map(m => ({ keys: m[1].split(' / '), text: m[2] }))]));
const keysOf = (...names) => new Set(names.flatMap(n => groups[n].flatMap(k => k.keys)));
const label = key => key.replace(/^shift\+(.)$/, (_, k) => 'Shift+' + k.toUpperCase()).replace(/^[a-z]$/, k => k.toUpperCase());

test('every key of the editor stands in the list', () => {
  const said = keysOf('General', 'Features', 'Assembly', 'View', 'Choosing');
  for (const [id, key] of Object.entries(KEYS)) assert.ok(said.has(key) || said.has('@' + key), `${key} (${id}) is missing in KeyMap.cs`);
});

test('nothing in the list that the editor does not know', () => {
  // these are handled one by one in keys.js
  const own = new Set(['Ctrl+K', 'Ctrl+Shift+Z', 'Enter', 'Esc', 'Z', 'Shift+Z', '← → ↑ ↓', 'Shift+← → ↑ ↓', 'Alt+← →']), known = new Set(Object.values(KEYS));
  for (const key of keysOf('General', 'Features', 'Assembly', 'View')) assert.ok(known.has(key) || own.has(key), `${key} stands in KeyMap.cs and does nothing`);
});

test('the keys of a sketch', () => {
  const said = keysOf('Sketching');
  for (const [id, x] of Object.entries(TOOLS)) if (x.key) assert.ok(said.has(label(x.key)), `${x.key} (${id}) is missing`);
  for (const [id, key] of Object.entries(CONSTRAINT_KEYS)) assert.ok(said.has(label(key)), `${key} (${id}) is missing`);
});

test('every line of the list has a text in both languages', () => {
  const texts = JSON.parse(fs.readFileSync(new URL('../../src/MatShape/Resources/Texts/Studio.json', import.meta.url), 'utf8'));
  for (const [name, list] of Object.entries(groups)) for (const text of [name, ...list.map(k => k.text)]) assert.ok(texts['Keys.' + text]?.en && texts['Keys.' + text]?.de, 'Keys.' + text);
});

test('one key does one thing where it is pressed', () => {
  const place = id => (/^asm/.test(id) ? 'assembly' : /^draw/.test(id) ? 'drawing' : 'studio'), seen = new Map();
  // F means what is chosen, or everything
  for (const [id, key] of Object.entries(KEYS)) { if (id === 'view:chosen') continue; const at = place(id) + ' ' + key; assert.ok(!seen.has(at), `${key}: ${seen.get(at)} and ${id}`); seen.set(at, id); }
});

test('what was pressed, as it stands in the list', () => {
  const e = (key, code, mods = {}) => pressed({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(e('S', 'KeyS', { shiftKey: true }), 'Shift+S');
  assert.equal(e('s', 'KeyS'), 'S');
  assert.equal(e('!', 'Digit1', { shiftKey: true }), 'Shift+1');
  assert.equal(e(' ', 'Space'), 'Space');
  // a German keyboard: Z where the English one has Y, the question mark with Shift
  assert.equal(e('z', 'KeyY', { altKey: true }), 'Alt+Z');
  assert.equal(e('?', 'Minus', { shiftKey: true }), '?');
  // a Mac types a sign with Alt
  assert.equal(e('ç', 'KeyC', { altKey: true }), 'Alt+C');
  assert.equal(e('Ω', 'KeyZ', { altKey: true, shiftKey: true }), 'Alt+Shift+Z');
  assert.equal(e('k', 'KeyK', { metaKey: true }), 'Ctrl+K');
});
