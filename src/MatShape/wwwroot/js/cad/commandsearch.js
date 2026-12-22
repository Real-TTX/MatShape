/* MatShape – finding a command by a few letters (the command search, commands.js): pure text, tested in Node. What is typed is compared with the name in the language of the page, with the
   English name and with other words people use for the same thing (commandwords.js), without marks and capitals: „bohr", "drill", "hole" and "hol" all find the hole. */

import { WORDS } from './commandwords.js';

const MARKS = /\p{M}+/gu, WORD = /[\p{L}\p{N}]+/gu;
/** Words of a sentence that name no command: "make a hole". */
const FILLER = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'make', 'create', 'add', 'new', 'der', 'die', 'das', 'ein', 'eine', 'einen', 'zu', 'im', 'neu', 'neue', 'neuer', 'neues', 'machen', 'erstellen', 'anlegen', 'hinzufugen']);
/** How much a match counts by where it was found. */
const WEIGHT = { name: 1, english: 0.92, words: 0.8, more: 0.45 };

/** A text as it is compared; at: which letter of the text each of its letters comes from. */
export function fold(text) {
  let out = '', i = 0;
  const at = [];
  for (const c of String(text ?? '')) {
    const plain = c.toLowerCase().normalize('NFD').replace(MARKS, '').replace(/ß/g, 'ss');
    for (let k = 0; k < plain.length; k++) at.push(i);
    out += plain;
    i += c.length;
  }
  return { text: out, at };
}

/** One letter wrong, missing, too many or two swapped. */
function nearly(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (i >= a.length && i >= b.length) return true;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/** How well one typed word fits a folded text (0: not at all), and which of its letters: { score, from, to }. */
export function fits(word, text) {
  if (!word || !text) return null;
  if (text === word) return { score: 100, from: 0, to: word.length };
  if (text.startsWith(word)) return { score: 88 + 8 * word.length / text.length, from: 0, to: word.length };
  let best = null;
  const take = (score, from, to) => { if (!best || score > best.score) best = { score, from, to }; };
  const list = [...text.matchAll(WORD)];
  for (const m of list) {
    if (m[0] === word) take(82, m.index, m.index + word.length);
    else if (m[0].startsWith(word)) take(70 + 8 * word.length / m[0].length, m.index, m.index + word.length);
  }
  if (best) return best;
  // the first letters of its words: "lp" is the linear pattern
  if (word.length > 1 && list.length > 1 && list.map(m => m[0][0]).join('').startsWith(word)) return { score: 55, from: 0, to: 0 };
  const inside = word.length > 1 ? text.indexOf(word) : -1;
  if (inside >= 0) return { score: 45, from: inside, to: inside + word.length };
  if (word.length >= 4) for (const m of list) if (nearly(word, m[0]) || (m[0].length > word.length && nearly(word, m[0].slice(0, word.length)))) return { score: 34, from: m.index, to: m.index + Math.min(m[0].length, word.length) };
  return null;
}

/** "flaeche" is meant like "Fläche". */
const spellings = word => { const other = word.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u'); return other === word ? [word] : [word, other]; };

/** What a command is compared with: its name, its English name and its other words (by its id, or the command brings some of its own), the group and the id itself. */
function fieldsOf(command) {
  const words = (WORDS[command.id] || '').split(',').map(w => w.trim()).filter(Boolean), [english, ...rest] = words;
  const own = (command.words || '').split(',').map(w => w.trim()).filter(Boolean);
  return [
    { kind: 'name', text: fold(command.name) },
    ...(english ? [{ kind: 'english', text: fold(english) }] : []),
    ...[...rest, ...own].map(w => ({ kind: 'words', text: fold(w) })),
    // a tool nobody has given words yet is still found by the words of its id and the group it stands in
    ...[command.group, english ? null : String(command.id).replace(/^[^:]*:/, '').replace(/([a-z])([A-Z])/g, '$1 $2')].filter(Boolean).map(w => ({ kind: 'more', text: fold(w) })),
  ];
}

function scoreOf(words, fields) {
  let sum = 0;
  const marks = [];
  for (const word of words) {
    let best = null;
    for (const f of fields) for (const [i, w] of spellings(word).entries()) {
      const hit = fits(w, f.text.text), score = hit && hit.score * WEIGHT[f.kind] - i;
      if (hit && (!best || score > best.score)) best = { score, field: f, from: hit.from, to: hit.to };
    }
    if (!best) return null;
    sum += best.score;
    if (best.field.kind === 'name' && best.to > best.from) marks.push([best.field.text.at[best.from], best.field.text.at[best.to - 1] + 1]);
  }
  return { score: sum / words.length, marks: marks.sort((a, b) => a[0] - b[0]) };
}

/**
 * The commands that fit what was typed, the best first: [{ command, score, marks }]; marks: the places [from, to] of the name that were met. Every word has to fit somewhere.
 * recent: ids of the commands used last, the newest first – they win where two fit alike. Nothing typed: all of them in their order.
 */
export function search(query, commands, recent = [], cache = new Map()) {
  const words = [...fold(query).text.matchAll(/[\p{L}\p{N}+°/.-]+/gu)].map(m => m[0]);
  if (!words.length) return commands.map(command => ({ command, score: 0, marks: [] }));
  const lately = new Map(recent.map((id, i) => [id, 9 - Math.min(8, i)])), meant = words.filter(w => !FILLER.has(w)), out = [];
  for (const [i, command] of commands.entries()) {
    if (!cache.has(command)) cache.set(command, fieldsOf(command));
    const fields = cache.get(command), all = words.length > 1 ? fold(words.join(' ')).text : null;
    const hit = scoreOf(words, fields) || (meant.length && meant.length < words.length ? scoreOf(meant, fields) : null);
    if (!hit) continue;
    // several words in the order of the name are what was meant
    const phrase = all && fields.some(f => f.kind !== 'more' && f.text.text.startsWith(all)) ? 12 : 0;
    out.push({ command, score: hit.score + phrase + (lately.get(command.id) || 0) - (command.minor || 0), marks: hit.marks, i });
  }
  return out.sort((a, b) => b.score - a.score || a.i - b.i).map(({ i, ...x }) => x);
}

/** A list of ids with this one at its front, each once, no longer than most. */
export function remember(list, id, most = 12) { return [id, ...(Array.isArray(list) ? list : []).filter(x => x !== id && typeof x === 'string')].slice(0, most); }
