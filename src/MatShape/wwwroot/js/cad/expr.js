/* MatShape – the expressions of the fields: "25", "2.5 cm", "#width / 2 + 3 mm", "sqrt(#a^2 + #b^2)", "30 deg".
   A value carries a dimension (the power of length): 10 mm is length, 2 is a plain number, #w * 2 is a length again. A plain number in a length field means the unit
   of the model, and so does one beside a length ("#width + 1"); a plain number in an angle field means degrees. Lengths are millimetres inside. Variables are written #name and
   come from Variable features. "2,5" is 2.5 like "2.5"; the arguments of a function are divided by "," or, where the numbers have commas, by ";".
   format: of the Part Studio (model.js). In format 1 a plain number beside a length meant millimetres and "-2^2" was 4; those models keep their sizes. */

const LENGTH_UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4, ft: 304.8, yd: 914.4, mil: 0.0254, um: 0.001 };
const ANGLE_UNITS = { deg: 1, rad: 180 / Math.PI };
const FUNCTIONS = {
  sin: x => Math.sin(x * Math.PI / 180), cos: x => Math.cos(x * Math.PI / 180), tan: x => Math.tan(x * Math.PI / 180),
  asin: x => Math.asin(x) * 180 / Math.PI, acos: x => Math.acos(x) * 180 / Math.PI, atan: x => Math.atan(x) * 180 / Math.PI,
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, min: Math.min, max: Math.max,
};

/** What can stand before a bracket (variables-complete.js offers them). */
export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

export class ExprError extends Error {}

function tokenize(text) {
  const tokens = [];
  let i = 0;
  // in every open bracket: does a ";" divide its arguments? Then a comma between digits is a decimal one there; outside of brackets it always is
  const lists = [], decimal = () => !lists.length || lists[lists.length - 1];
  const semicolons = from => { for (let k = from, deep = 0; k < text.length; k++) { if (text[k] === '(') deep++; else if (text[k] === ')' && !deep--) return false; else if (text[k] === ';' && !deep) return true; } return false; };
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = (decimal() ? /^(\d+[.,]?\d*|\.\d+)(e[+-]?\d+)?/i : /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i).exec(text.slice(i));
      if (!m) throw new ExprError('number');
      tokens.push({ k: 'num', v: parseFloat(m[0].replace(',', '.')) });
      i += m[0].length;
      continue;
    }
    if (c === '#') {
      const m = /^#([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i));
      if (!m) throw new ExprError('variable');
      tokens.push({ k: 'var', v: m[1] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
      tokens.push({ k: 'id', v: m[0] });
      i += m[0].length;
      continue;
    }
    if (c === '(') lists.push(tokens[tokens.length - 1]?.k !== 'id' || semicolons(i + 1));
    if (c === ')') lists.pop();
    if ('+-*/^(),;'.includes(c)) { tokens.push({ k: c === ';' ? ',' : c }); i++; continue; }
    if (c === '"') { tokens.push({ k: 'id', v: 'in' }); i++; continue; }
    throw new ExprError('character');
  }
  return tokens;
}

/** Parses and evaluates; returns { v, d } (value in mm^d). unit: the unit of the model in mm. */
function evaluate(text, variables, unit = 1, format = 2) {
  const tokens = tokenize(text);
  let p = 0;
  const peek = () => tokens[p];
  const take = k => { const tok = tokens[p]; if (!tok || (k && tok.k !== k)) throw new ExprError('syntax'); p++; return tok; };

  /** Values that belong together (a sum, the arguments of min): a plain number beside a length is read as a length in the unit of the model. */
  const alike = list => {
    const d = list.find(x => x.d !== 0)?.d ?? 0;
    return list.map(x => {
      if (x.d === d) return x;
      if (x.d !== 0 || (d !== 1 && format >= 2)) throw new ExprError('dimension');
      return { v: format >= 2 ? x.v * unit : x.v, d };
    });
  };
  const add = (x, y, sign) => { const [a, b] = alike([x, y]); return { v: a.v + sign * b.v, d: a.d }; };

  function expression() {
    let left = term();
    while (peek() && (peek().k === '+' || peek().k === '-')) {
      const op = take().k;
      left = add(left, term(), op === '+' ? 1 : -1);
    }
    return left;
  }
  function term() {
    let left = signed();
    while (peek() && (peek().k === '*' || peek().k === '/')) {
      const op = take().k;
      const right = signed();
      if (op === '*') left = { v: left.v * right.v, d: left.d + right.d };
      else {
        if (right.v === 0) throw new ExprError('division');
        // 1/2 in is half an inch
        left = right.unit && left.d === 0 ? { v: left.v / right.number * right.unit, d: 1 } : { v: left.v / right.v, d: left.d - right.d };
      }
    }
    return left;
  }
  // the sign binds looser than the power: -2^2 is -4 (4 in models of format 1)
  function signed() {
    if (peek() && peek().k === '-') { take(); if (format < 2) return raise(negative(postfix())); return negative(signed()); }
    if (peek() && peek().k === '+') { take(); return signed(); }
    return raise(postfix());
  }
  const negative = x => ({ ...x, v: -x.v });
  function raise(base) {
    if (!peek() || peek().k !== '^') return base;
    take();
    const exp = signed();                                  // 2^3^2 = 2^(3^2)
    if (exp.d !== 0) throw new ExprError('dimension');
    // "4 mm^2" are four square millimetres, not the square of 4 mm
    if (base.unit && format >= 2) return { v: base.number * Math.pow(base.unit, exp.v), d: exp.v };
    return { v: Math.pow(base.v, exp.v), d: base.d * exp.v };
  }
  function postfix() {
    const value = primary();
    // a unit right after a value: 10 mm, (3 + 4) cm, 30 deg
    const next = peek();
    if (next && next.k === 'id' && (next.v in LENGTH_UNITS || next.v in ANGLE_UNITS)) {
      take();
      if (next.v in LENGTH_UNITS) return { v: value.v * LENGTH_UNITS[next.v], d: value.d + 1, ...(value.d ? {} : { number: value.v, unit: LENGTH_UNITS[next.v] }) };
      return { v: value.v * ANGLE_UNITS[next.v], d: value.d };
    }
    return value;
  }
  function primary() {
    const tok = take();
    if (tok.k === 'num') return { v: tok.v, d: 0 };
    if (tok.k === 'var') {
      const variable = variables?.[tok.v];
      if (!variable) throw new ExprError('unknown:' + tok.v);
      return { v: variable.v, d: variable.d };
    }
    if (tok.k === '(') { const { v, d } = expression(); take(')'); return { v, d }; }
    if (tok.k === 'id') {
      if (tok.v === 'pi' || tok.v === 'PI') return { v: Math.PI, d: 0 };
      const fn = FUNCTIONS[tok.v];
      if (!fn) throw new ExprError('function');
      take('(');
      let args = [expression()];
      while (peek() && peek().k === ',') { take(); args.push(expression()); }
      take(')');
      if (args.length > 1 && !['min', 'max'].includes(tok.v)) throw new ExprError('syntax');
      if (['min', 'max'].includes(tok.v)) args = alike(args);
      const d = args[0].d, keeps = ['min', 'max', 'abs', 'round', 'floor', 'ceil'].includes(tok.v);
      // a length is rounded in the unit of the model
      if (format >= 2 && d === 1 && ['round', 'floor', 'ceil'].includes(tok.v)) return { v: fn(args[0].v / unit) * unit, d };
      if (format >= 2 && d && !keeps && tok.v !== 'sqrt') throw new ExprError('dimension');
      return { v: fn(...args.map(a => a.v)), d: keeps ? d : tok.v === 'sqrt' ? d / 2 : 0 };
    }
    throw new ExprError('syntax');
  }

  if (tokens.length === 0) throw new ExprError('empty');
  const result = expression();
  if (p !== tokens.length) throw new ExprError('syntax');
  if (!Number.isFinite(result.v)) throw new ExprError('number');
  return result;
}

/** A length in mm from an expression; a plain number is in <unitFactor> (the unit of the model). */
export function evalLength(text, variables, unitFactor = 1, format = 2) {
  const r = evaluate(String(text ?? ''), variables, unitFactor, format);
  if (r.d === 0) return r.v * unitFactor;
  if (r.d !== 1) throw new ExprError('dimension');
  return r.v;
}

/** An angle in degrees. */
export function evalAngle(text, variables, unitFactor = 1, format = 2) {
  const r = evaluate(String(text ?? ''), variables, unitFactor, format);
  if (r.d !== 0) throw new ExprError('dimension');
  return r.v;
}

/** A plain number (counts are rounded by the caller). */
export function evalNumber(text, variables, unitFactor = 1, format = 2) {
  const r = evaluate(String(text ?? ''), variables, unitFactor, format);
  if (r.d !== 0) throw new ExprError('dimension');
  return r.v;
}

/** The value of a variable: a length when it has a length unit or uses length variables (stored in mm), else a plain number. */
export function evalVariable(text, variables, unitFactor = 1, format = 2) {
  const r = evaluate(String(text ?? ''), variables, unitFactor, format);
  return { v: r.v, d: r.d };
}

/** Is it a valid variable name (without #)? */
export const isVariableName = name => /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name || '');

/** The message key of an error (Js.Expr.*). */
export function errorKey(error) {
  const m = String(error?.message || '');
  if (m.startsWith('unknown:')) return ['Expr.Unknown', m.slice(8)];
  if (m === 'dimension') return ['Expr.Dimension'];
  if (m === 'division') return ['Expr.Division'];
  if (m === 'empty') return ['Expr.Empty'];
  return ['Expr.Syntax'];
}
