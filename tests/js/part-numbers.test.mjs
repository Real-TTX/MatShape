// Units and digits of the numbers of parts (js/cad/part-numbers.js): node --test tests/js/part-numbers.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { densityUnit, digits, inertiaUnit, massUnit, typed } from '../../src/MatShape/wwwroot/js/cad/part-numbers.js';

const near = (a, b) => assert.ok(Math.abs(a - b) <= Math.abs(b) * 1e-6, `${a} is not ${b}`);

test('units follow the model and the size', () => {
  assert.deepEqual(massUnit(999, 'mm'), { unit: 'g', of: 1 });
  assert.deepEqual(massUnit(1000, 'mm'), { unit: 'kg', of: 1000 });
  assert.equal(massUnit(3, 'm').unit, 'kg');
  // a cube of steel, one inch: 0.2836 lb
  near(7.85 * 2.54 ** 3 / massUnit(5, 'in').of, 0.283599);
  near(7.85 / densityUnit('in').of, 0.283599);
  assert.equal(densityUnit('cm').of, 1);
  assert.equal(inertiaUnit(20, 'mm').unit, 'g·mm²');
  assert.equal(inertiaUnit(2000, 'cm').unit, 'kg·cm²');
  near(1 / inertiaUnit(2000, 'm').of, 1e-9);
});

test('digits: small and large numbers keep what counts, noise is nothing', () => {
  assert.equal(digits(0.0000482137, 4), '0.00004821');
  assert.equal(digits(48000), '48000');
  assert.equal(digits(1234567.89), '1234570');
  assert.equal(digits(1234567.89, 10), '1234567.89');
  assert.equal(digits(-3e-14, 6, { size: 25 }), '0');
  assert.equal(digits(1.5, 6, { lang: 'de' }), '1,5');
  assert.equal(digits(NaN), '–');
});

test('typed: a comma or a point', () => {
  assert.equal(typed(' 7,85 '), 7.85);
  assert.equal(typed('7.85'), 7.85);
  assert.equal(typed(''), null);
  assert.equal(typed('steel'), null);
});
