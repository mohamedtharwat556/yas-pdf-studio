import { CALC_ERROR_KEYS, CalcError } from './errors.js';
import { formatNumber } from './format.js';

// Temperature is not in this table on purpose. Celsius, Fahrenheit and Kelvin differ by an offset as well as a
// scale, and a table whose every step is one multiplication cannot hold a +273.15 or a +32; those conversions
// belong to the function table, where a formula is allowed.

// Imperial units live inside their own dimension instead of a group of their own, because the question a
// teacher actually asks is "how many centimetres is this in", and two selectors that never meet cannot answer
// it. The cost is a few extra ids per list, which is cheaper than a conversion nobody can reach.

// Every factor is written as a decimal literal and never built by chaining multiplications: 12 * 0.0254 is not
// the same double as 0.3048, so a foot read out of a chained table would disagree with a metre read directly.

const LENGTH = {
  id: 'length',
  base: 'm',
  units: [
    { id: 'mm', symbol: 'mm', factor: 0.001, aliases: ['millimeter', 'millimetre'] },
    { id: 'cm', symbol: 'cm', factor: 0.01, aliases: ['centimeter', 'centimetre'] },
    { id: 'm', symbol: 'm', factor: 1, aliases: ['meter', 'metre'] },
    { id: 'km', symbol: 'km', factor: 1000, aliases: ['kilometer', 'kilometre'] },
    { id: 'in', symbol: 'in', factor: 0.0254, aliases: ['inch', 'inches'] },
    { id: 'ft', symbol: 'ft', factor: 0.3048, aliases: ['foot', 'feet'] },
    { id: 'yd', symbol: 'yd', factor: 0.9144, aliases: ['yard', 'yards'] },
    { id: 'mi', symbol: 'mi', factor: 1609.344, aliases: ['mile', 'statutemile'] },
    { id: 'nmi', symbol: 'nmi', factor: 1852, aliases: ['nauticalmile', 'nautical mile'] },
  ],
};

const MASS = {
  id: 'mass',
  base: 'kg',
  units: [
    { id: 'mg', symbol: 'mg', factor: 0.000001, aliases: ['milligram', 'milligramme'] },
    { id: 'g', symbol: 'g', factor: 0.001, aliases: ['gram', 'gramme'] },
    { id: 'kg', symbol: 'kg', factor: 1, aliases: ['kilogram', 'kilogramme', 'kilo'] },
    // "Ton" with no qualifier resolves as the metric tonne, which is what a worksheet here means. The long ton
    // and the US short ton are left out rather than guessed at.
    { id: 't', symbol: 't', factor: 1000, aliases: ['tonne', 'ton', 'metricton'] },
    { id: 'lb', symbol: 'lb', factor: 0.45359237, aliases: ['pound', 'avoirdupoispound'] },
    { id: 'oz', symbol: 'oz', factor: 0.028349523125, aliases: ['ounce', 'ounces'] },
    { id: 'st', symbol: 'st', factor: 6.35029318, aliases: ['stone'] },
  ],
};

const VOLUME = {
  id: 'volume',
  base: 'l',
  units: [
    { id: 'mm3', symbol: 'mm3', factor: 0.000001, aliases: ['cubicmillimeter', 'cubicmillimetre'] },
    { id: 'cm3', symbol: 'cm3', factor: 0.001, aliases: ['cc', 'cubiccentimeter', 'cubiccentimetre'] },
    { id: 'ml', symbol: 'mL', factor: 0.001, aliases: ['milliliter', 'millilitre'] },
    { id: 'l', symbol: 'L', factor: 1, aliases: ['liter', 'litre'] },
    { id: 'dm3', symbol: 'dm3', factor: 1, aliases: ['cubicdecimeter', 'cubicdecimetre'] },
    { id: 'm3', symbol: 'm3', factor: 1000, aliases: ['cubicmeter', 'cubicmetre'] },
    { id: 'kl', symbol: 'kL', factor: 1000, aliases: ['kiloliter', 'kilolitre'] },
    // A cubic foot is 12^3 cubic inches and a cubic yard 3 cubic feet, and the base here is the litre, so both
    // carry the thousand that litres have and m3 does not.
    { id: 'in3', symbol: 'in3', factor: 0.016387064, aliases: ['cubicinch'] },
    { id: 'ft3', symbol: 'ft3', factor: 28.316846592, aliases: ['cubicfoot', 'cubicfeet'] },
    { id: 'yd3', symbol: 'yd3', factor: 764.554857984, aliases: ['cubicyard'] },
    { id: 'floz', symbol: 'fl oz', factor: 0.0284130625, aliases: ['fluidounce', 'fluid ounce'] },
    // A gill is five imperial fluid ounces, so its factor is written as the exact product rather than a
    // nine-figure approximation of it.
    { id: 'gi', symbol: 'gi', factor: 0.1420653125, aliases: ['gill'] },
    { id: 'pt', symbol: 'pt', factor: 0.56826125, aliases: ['pint', 'pints'] },
    { id: 'qt', symbol: 'qt', factor: 1.1365225, aliases: ['quart', 'quarts'] },
    // The imperial gallon is 4.54609 litres exactly, and that is the gallon these tables teach; the US gallon
    // stays reachable by name so nobody is silently handed the wrong one.
    { id: 'gal', symbol: 'gal', factor: 4.54609, aliases: ['gallon', 'imperialgallon'] },
    { id: 'usgal', symbol: 'gal (US)', factor: 3.785411784, aliases: ['usgallon'] },
  ],
};

const AREA = {
  id: 'area',
  base: 'm2',
  units: [
    { id: 'mm2', symbol: 'mm2', factor: 0.000001, aliases: ['squaremillimeter', 'squaremillimetre'] },
    { id: 'cm2', symbol: 'cm2', factor: 0.0001, aliases: ['squarecentimeter', 'squarecentimetre'] },
    { id: 'm2', symbol: 'm2', factor: 1, aliases: ['squaremeter', 'squaremetre'] },
    { id: 'km2', symbol: 'km2', factor: 1000000, aliases: ['squarekilometer', 'squarekilometre'] },
    { id: 'are', symbol: 'a', factor: 100, aliases: ['are'] },
    { id: 'ha', symbol: 'ha', factor: 10000, aliases: ['hectare', 'hectares'] },
    { id: 'in2', symbol: 'in2', factor: 0.00064516, aliases: ['squareinch'] },
    { id: 'ft2', symbol: 'ft2', factor: 0.09290304, aliases: ['squarefoot', 'squarefeet'] },
    { id: 'yd2', symbol: 'yd2', factor: 0.83612736, aliases: ['squareyard'] },
    // An acre is 4840 square yards and a rood a quarter of an acre, so both areas below are exact decimals
    // rather than rounded survey figures.
    { id: 'rd', symbol: 'rd', factor: 1011.7141056, aliases: ['rood'] },
    { id: 'acre', symbol: 'acre', factor: 4046.8564224, aliases: ['acres'] },
    { id: 'mi2', symbol: 'mi2', factor: 2589988.110336, aliases: ['squaremile'] },
  ],
};

const TIME = {
  id: 'time',
  base: 's',
  units: [
    { id: 'ms', symbol: 'ms', factor: 0.001, aliases: ['millisecond', 'milliseconds'] },
    { id: 's', symbol: 's', factor: 1, aliases: ['second', 'sec'] },
    { id: 'min', symbol: 'min', factor: 60, aliases: ['minute', 'minutes'] },
    { id: 'h', symbol: 'h', factor: 3600, aliases: ['hour', 'hr'] },
    { id: 'd', symbol: 'd', factor: 86400, aliases: ['day'] },
    { id: 'wk', symbol: 'wk', factor: 604800, aliases: ['week'] },
    // A month and a year have no fixed length, so these are the calendar averages; a sheet that means 365 or
    // 366 days counts days, not years.
    { id: 'mo', symbol: 'mo', factor: 2629800, aliases: ['month'] },
    { id: 'yr', symbol: 'yr', factor: 31557600, aliases: ['year', 'julianyear', 'gregorianyear'] },
  ],
};

export const UNIT_GROUPS = [LENGTH, MASS, VOLUME, AREA, TIME];

const INDEX = new Map();
const GROUP_BY_ID = new Map();

function register(unit, group, key) {
  const text = String(key ?? '').trim().toLowerCase();
  if (!text) return;
  // Stored exactly as spelled; the plural is only ever trimmed when somebody reads the table. That is what
  // keeps "m" the metre rather than a de-pluralised millimetre, and "ms" the millisecond.
  if (!INDEX.has(text)) INDEX.set(text, { unit, group });
}

for (const group of UNIT_GROUPS) {
  GROUP_BY_ID.set(group.id, group);
  for (const unit of group.units) {
    Object.freeze(unit);
    register(unit, group, unit.id);
    register(unit, group, unit.symbol);
    for (const alias of unit.aliases) register(unit, group, alias);
  }
}

// Plurals are tolerated on the way in and never stored: the index holds what a teacher can read on a label,
// and a trailing "s" is only ever a grammar accident. Only a sibilant takes "es", so "miles" gives mile while
// "inches" gives inch.
const SIBILANT_PLURAL = /(ch|sh|x|z|s)es$/;

function pluralOf(text) {
  const value = String(text ?? '');
  if (SIBILANT_PLURAL.test(value)) return value.slice(0, -2);
  if (value.length > 1 && value.endsWith('s') && !value.endsWith('ss')) return value.slice(0, -1);
  return value;
}

// A keypad or a typed worksheet writes "square inches" with a space and an alias never does, so the joined
// spelling is tried too. The untouched spelling is always tried first, because "ms" is the millisecond and
// only looks like the plural of the metre.
function spellings(text) {
  const value = String(text ?? '').trim().toLowerCase();
  const joined = value.replace(/\s+/g, '');
  return [...new Set([value, joined, pluralOf(value), pluralOf(joined)].filter(Boolean))];
}

// A selector hands back a unit object, a keypad hands back a word, and both arrive here.
function lookup(text, role) {
  const key = (text && typeof text === 'object' ? String(text.id ?? text.symbol ?? '') : String(text ?? ''))
    .trim()
    .toLowerCase();
  for (const spelling of spellings(key)) {
    const found = INDEX.get(spelling);
    if (found) return found;
  }
  throw new CalcError(CALC_ERROR_KEYS.unknownUnit, `${role} ${key}`.trim());
}

export function findUnit(text) {
  try {
    return lookup(text, '').unit;
  } catch {
    return null;
  }
}

export function unitsFor(dimensionId) {
  const group = GROUP_BY_ID.get(dimensionId);
  return group ? group.units : null;
}

// toBase first, then divide: cm -> in is value * 0.01 / 0.0254, and the division is what keeps the round trip
// inside one part in 1e12. A stored reciprocal would have been rounded once when the table was written and
// again on the way back, so 2.54 cm would come out as 1.0000000000000002 in instead of 1 in.
export function convert(value, fromText, toText) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new CalcError(CALC_ERROR_KEYS.argument, String(value));
  const from = lookup(fromText, 'from');
  const to = lookup(toText, 'to');
  if (from.group.id !== to.group.id) throw new CalcError(CALC_ERROR_KEYS.unitDimension, `${fromText} -> ${toText}`);
  const toBase = number * from.unit.factor;
  return { value: toBase / to.unit.factor, from: from.unit, to: to.unit };
}

function unitOf(unitObject) {
  if (unitObject && typeof unitObject === 'object' && typeof unitObject.factor === 'number') return unitObject;
  return findUnit(unitObject);
}

export function formatQuantity(value, unitObject, { digits = 10 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new CalcError(CALC_ERROR_KEYS.overflow, String(value));
  const unit = unitOf(unitObject);
  // formatNumber is WinAnsi only and every symbol here is too, so the line can go straight into a PDF as text.
  // Grouping stays off: a quantity on a sheet is one number, and in the arithmetic this table is printed for a
  // comma is a decimal point somewhere else.
  const text = formatNumber(number, { digits, grouping: false });
  return unit ? `${text} ${unit.symbol}` : text;
}

export function conversionText(value, fromText, toText, { digits = 10 } = {}) {
  const converted = convert(value, fromText, toText);
  // Rounding to `digits` significant figures is left to formatNumber, so the binary dust on 3 * 1 / 0.01 is
  // gone before the sheet reads it and the line says "3 m = 300 cm".
  const left = formatQuantity(Number(value), converted.from, { digits });
  const right = formatQuantity(converted.value, converted.to, { digits });
  return `${left} = ${right}`;
}

export default {
  UNIT_GROUPS,
  findUnit,
  unitsFor,
  convert,
  formatQuantity,
  conversionText,
};
