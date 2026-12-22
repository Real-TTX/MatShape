import test from 'node:test';
import assert from 'node:assert/strict';
import { ExprError, evalAngle, evalLength, evalNumber, evalVariable } from '../../src/MatShape/wwwroot/js/cad/expr.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('units and plain numbers', () => {
  near(evalLength('25'), 25);
  near(evalLength('1', {}, 25.4), 25.4);
  near(evalLength('2.5 cm + 3 mm'), 28);
  near(evalLength('1 yd'), 914.4);
  near(evalLength('100 mil'), 2.54);
  near(evalLength('1/2"'), 12.7);
  near(evalAngle('pi rad'), 180);
});

test('a plain number beside a length has the unit of the model', () => {
  const v = { w: { v: 50.8, d: 1 }, n: { v: 2, d: 0 } };
  near(evalLength('#w + 1', v, 25.4), 76.2);
  near(evalLength('#w / 2 + 0.5', v, 25.4), 38.1);
  near(evalLength('#n + 1 mm', v, 10), 21);
  near(evalLength('max(1, #w)', v, 25.4), 50.8);
  near(evalLength('min(3, #w)', v, 25.4), 50.8);
  assert.deepEqual(evalVariable('#w + 1', v, 25.4), { v: 76.19999999999999, d: 1 });
  // models of format 1 keep their sizes
  near(evalLength('#w + 1', v, 25.4, 1), 51.8);
  assert.throws(() => evalLength('#w * #w + 1', v), ExprError);
});

test('powers', () => {
  near(evalNumber('-2^2'), -4);
  near(evalNumber('-2^2', {}, 1, 1), 4);
  near(evalNumber('2^3^2'), 512);
  near(evalNumber('2^-1'), 0.5);
  near(evalNumber('3 * -2'), -6);
  near(evalNumber('--2'), 2);
  near(evalLength('sqrt(4 mm^2 * 4)'), 4);
  near(evalLength('sqrt((3 mm)^2 + (4 mm)^2)'), 5);
  near(evalLength('(2 cm)^2 / 1 cm'), 40);
});

test('decimal commas', () => {
  near(evalLength('2,5'), 2.5);
  near(evalLength('2,5 cm + 1,5'), 26.5);
  near(evalNumber('max(1,2)'), 2);
  near(evalNumber('max(1,5; 1,25)'), 1.5);
  near(evalNumber('(2,5 + 1)'), 3.5);
  near(evalNumber('max((1,5); 1)'), 1.5);
});

test('rounding a length happens in the unit of the model', () => near(evalLength('round(#w)', { w: { v: 30, d: 1 } }, 25.4), 25.4));

test('mistakes', () => {
  for (const bad of ['', '2 +', '(2', '#nope', 'foo(1)', '1 / 0', 'sin(1, 2)', '2 2', '#']) assert.throws(() => evalNumber(bad, {}), ExprError, bad);
  assert.throws(() => evalLength('2 mm * 3 mm'), ExprError);
  assert.throws(() => evalAngle('2 mm'), ExprError);
});
