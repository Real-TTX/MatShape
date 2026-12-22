/* MatShape – numbers of parts for people, and what their materials are called: which unit a mass, a density or a moment of inertia has in a model of this unit, and how many digits it is shown and copied with. No DOM
   (tests/js/part-numbers.test.mjs). Values come in as mass.js has them: mm, g, g/cm³, g·mm². */

import { UNITS, t } from './util.js';

const GRAMS_PER_POUND = 453.59237, MM_PER_INCH = 25.4;
/** What is smaller than this beside the largest number of its group is an error of the calculation, not a value. */
const NOISE = 1e-9;

/** What a material is called: a key of MATERIALS (mass.js) or { name, density }; '' for none. */
export const materialName = m => (m && typeof m === 'object' ? m.name || '' : m ? t('Material.' + m) : '');

/** The unit of a mass, chosen by its size: { unit, of (grams in one) }. Models in inches: pounds. */
export function massUnit(grams, units) {
  if (units === 'in') return { unit: 'lb', of: GRAMS_PER_POUND };
  return units === 'm' || Math.abs(grams) >= 1000 ? { unit: 'kg', of: 1000 } : { unit: 'g', of: 1 };
}

/** The unit of a density: { unit, of (g/cm³ in one) }. */
export const densityUnit = units => (units === 'in' ? { unit: 'lb/in³', of: GRAMS_PER_POUND / (MM_PER_INCH / 10) ** 3 } : { unit: 'g/cm³', of: 1 });

/** The unit of moments of inertia beside a mass in its unit: { unit, of (g·mm² in one) }. */
export function inertiaUnit(grams, units) {
  const mass = massUnit(grams, units);
  return { unit: `${mass.unit}·${units}²`, of: mass.of * UNITS[units] ** 2 };
}

/** A number with so many digits that count, whatever its size (0.0000482 m³ is not 0): in the language of the page, without groups. size: the largest number it stands beside. */
export function digits(value, count = 6, { size = 0, lang = 'en' } = {}) {
  if (!Number.isFinite(value)) return '–';
  const v = Math.abs(value) <= size * NOISE ? 0 : value;
  return v.toLocaleString(lang, { maximumSignificantDigits: count, useGrouping: false });
}

/** A number as people type it, with a comma or a point; null: it is none. */
export function typed(text) {
  const s = String(text).trim().replace(',', '.'), v = Number(s);
  return s && Number.isFinite(v) ? v : null;
}
