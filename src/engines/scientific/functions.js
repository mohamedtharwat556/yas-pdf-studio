import { CALC_ERROR_KEYS, CalcError } from './errors.js';

// The keypad and the parser answer to one table, so a name that can be typed is a name that can be parsed,
// and no function exists in one place and not the other.
const DEG = Math.PI / 180;

function toRadians(value, ctx) {
  return ctx.angle === 'deg' ? value * DEG : value;
}

function fromRadians(value, ctx) {
  return ctx.angle === 'deg' ? value / DEG : value;
}

function requireFinite(value, name) {
  if (!Number.isFinite(value)) throw new CalcError(CALC_ERROR_KEYS.domain, name);
  return value;
}

function requireInteger(value, name) {
  const number = requireFinite(value, name);
  if (Math.round(number) !== number) throw new CalcError(CALC_ERROR_KEYS.domain, name);
  return number;
}

function requirePositive(value, name) {
  requireFinite(value, name);
  if (value <= 0) throw new CalcError(CALC_ERROR_KEYS.domain, name);
  return value;
}

// A school worksheet asks for the reciprocal ratios by name, and each of them is undefined exactly where the
// ratio it inverts is zero.
function ratio(numerator, denominator, name) {
  requireFinite(numerator, name);
  requireFinite(denominator, name);
  if (Math.abs(denominator) < 1e-12) throw new CalcError(CALC_ERROR_KEYS.domain, name);
  return numerator / denominator;
}

function factorial(value) {
  const number = requireInteger(value, 'factorial');
  if (number < 0) throw new CalcError(CALC_ERROR_KEYS.domain, 'factorial');
  // 170! is the largest factorial a double can hold; past it the answer is not a number but an overflow.
  if (number > 170) throw new CalcError(CALC_ERROR_KEYS.overflow, 'factorial');
  let product = 1;
  for (let i = 2; i <= number; i += 1) product *= i;
  return product;
}

function wholeRoot(index, value) {
  const n = requireInteger(index, 'root');
  requireFinite(value, 'root');
  if (n === 0) throw new CalcError(CALC_ERROR_KEYS.domain, 'root');
  // An odd root of a negative number is real and a learner expects it: cbrt(-8) is -2, not an error.
  if (value < 0 && Math.abs(n) % 2 === 1) return -(Math.abs(value) ** (1 / n));
  if (value < 0) throw new CalcError(CALC_ERROR_KEYS.domain, 'root');
  return value ** (1 / n);
}

function greatestCommonDivisor(a, b) {
  let x = Math.abs(requireInteger(a, 'gcd'));
  let y = Math.abs(requireInteger(b, 'gcd'));
  while (y) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x;
}

// The multiplicative form keeps intermediate values small, so 20C3 answers instead of overflowing a
// factorial that a board would otherwise compute in full.
function combinations(n, r) {
  const total = requireInteger(n, 'nCr');
  const chosen = requireInteger(r, 'nCr');
  if (total < 0 || chosen < 0 || chosen > total) throw new CalcError(CALC_ERROR_KEYS.domain, 'nCr');
  let result = 1;
  for (let i = 1; i <= chosen; i += 1) result = (result * (total - chosen + i)) / i;
  return Math.round(result);
}

function permutations(n, r) {
  const total = requireInteger(n, 'nPr');
  const chosen = requireInteger(r, 'nPr');
  if (total < 0 || chosen < 0 || chosen > total) throw new CalcError(CALC_ERROR_KEYS.domain, 'nPr');
  let result = 1;
  for (let i = 0; i < chosen; i += 1) result *= total - i;
  return result;
}

// Rounds a half away from zero, because that is the rule a teacher marks: -2.5 is -3, not -2, which is what
// Math.round would answer by rounding toward positive infinity.
function roundHalfAway(value) {
  requireFinite(value, 'round');
  return Math.sign(value) * Math.round(Math.abs(value));
}

const one = (name, apply) => ({ args: [1, 1], apply, name });
const trig = (name, fn, inverse = false) =>
  one(name, (values, ctx) => {
    const [value] = values;
    if (inverse) {
      requireFinite(value, name);
      if (Math.abs(value) > 1) throw new CalcError(CALC_ERROR_KEYS.domain, name);
      return fromRadians(fn(value), ctx);
    }
    return fn(toRadians(requireFinite(value, name), ctx));
  });

export const FUNCTIONS = {
  sin: trig('sin', Math.sin),
  cos: trig('cos', Math.cos),
  tan: one('tan', (values, ctx) => {
    const radians = toRadians(requireFinite(values[0], 'tan'), ctx);
    // tan(90°) is not a very large number, it has no value, and a board that answers 1.6e16 teaches the wrong
    // lesson about the asymptote the learner is about to meet on a graph.
    return ratio(Math.sin(radians), Math.cos(radians), 'tan');
  }),
  asin: trig('asin', Math.asin, true),
  acos: trig('acos', Math.acos, true),
  atan: trig('atan', Math.atan, true),
  sinh: one('sinh', (values) => Math.sinh(requireFinite(values[0], 'sinh'))),
  cosh: one('cosh', (values) => Math.cosh(requireFinite(values[0], 'cosh'))),
  tanh: one('tanh', (values) => Math.tanh(requireFinite(values[0], 'tanh'))),
  asinh: one('asinh', (values) => Math.asinh(requireFinite(values[0], 'asinh'))),
  acosh: one('acosh', (values) => {
    const value = requireFinite(values[0], 'acosh');
    if (value < 1) throw new CalcError(CALC_ERROR_KEYS.domain, 'acosh');
    return Math.acosh(value);
  }),
  atanh: one('atanh', (values) => {
    const value = requireFinite(values[0], 'atanh');
    if (Math.abs(value) >= 1) throw new CalcError(CALC_ERROR_KEYS.domain, 'atanh');
    return Math.atanh(value);
  }),
  sec: one('sec', (values, ctx) => ratio(1, Math.cos(toRadians(requireFinite(values[0], 'sec'), ctx)), 'sec')),
  csc: one('csc', (values, ctx) => ratio(1, Math.sin(toRadians(requireFinite(values[0], 'csc'), ctx)), 'csc')),
  cot: one('cot', (values, ctx) => ratio(Math.cos(toRadians(requireFinite(values[0], 'cot'), ctx)), Math.sin(toRadians(requireFinite(values[0], 'cot'), ctx)), 'cot')),
  ln: one('ln', (values) => Math.log(requirePositive(values[0], 'ln'))),
  log: one('log', (values) => Math.log10(requirePositive(values[0], 'log'))),
  log2: one('log2', (values) => Math.log2(requirePositive(values[0], 'log2'))),
  logb: {
    name: 'logb',
    args: [2, 2],
    apply: ([base, value]) => {
      requirePositive(base, 'logb');
      requirePositive(value, 'logb');
      if (Math.abs(base - 1) < 1e-15) throw new CalcError(CALC_ERROR_KEYS.domain, 'logb');
      return Math.log(value) / Math.log(base);
    },
  },
  exp: one('exp', (values) => Math.exp(requireFinite(values[0], 'exp'))),
  sqrt: one('sqrt', (values) => {
    const value = requireFinite(values[0], 'sqrt');
    if (value < 0) throw new CalcError(CALC_ERROR_KEYS.domain, 'sqrt');
    return Math.sqrt(value);
  }),
  cbrt: one('cbrt', (values) => Math.cbrt(requireFinite(values[0], 'cbrt'))),
  root: { name: 'root', args: [2, 2], apply: ([index, value]) => wholeRoot(index, value) },
  pow: { name: 'pow', args: [2, 2], apply: ([a, b]) => {
    requireFinite(a, 'pow');
    requireFinite(b, 'pow');
    return power(a, b);
  } },
  abs: one('abs', (values) => Math.abs(requireFinite(values[0], 'abs'))),
  sign: one('sign', (values) => Math.sign(requireFinite(values[0], 'sign'))),
  floor: one('floor', (values) => Math.floor(requireFinite(values[0], 'floor'))),
  ceil: one('ceil', (values) => Math.ceil(requireFinite(values[0], 'ceil'))),
  trunc: one('trunc', (values) => Math.trunc(requireFinite(values[0], 'trunc'))),
  round: {
    name: 'round',
    args: [1, 2],
    apply: (values) => {
      if (values.length === 1) return roundHalfAway(values[0]);
      const places = requireInteger(values[1], 'round');
      const scale = 10 ** places;
      return roundHalfAway(values[0] * scale) / scale;
    },
  },
  fact: one('fact', ([value]) => factorial(value)),
  mod: {
    name: 'mod',
    args: [2, 2],
    // The remainder takes the sign of the dividend, which is the convention a worksheet uses and the one
    // JavaScript already gives, so no abs-and-re-sign trick is needed here.
    apply: ([a, b]) => {
      requireFinite(a, 'mod');
      requireFinite(b, 'mod');
      if (b === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'mod');
      return a % b;
    },
  },
  gcd: { name: 'gcd', args: [2, Infinity], apply: (values) => values.reduce((left, right) => greatestCommonDivisor(left, right), 0) },
  lcm: {
    name: 'lcm',
    args: [2, Infinity],
    apply: (values) =>
      values.reduce((left, right) => {
        const other = requireInteger(right, 'lcm');
        if (left === 0 || other === 0) return 0;
        return Math.abs(left * other) / greatestCommonDivisor(left, other);
      }, requireInteger(values[0], 'lcm')),
  },
  min: { name: 'min', args: [1, Infinity], apply: (values) => Math.min(...values.map((value) => requireFinite(value, 'min'))) },
  max: { name: 'max', args: [1, Infinity], apply: (values) => Math.max(...values.map((value) => requireFinite(value, 'max'))) },
  hypot: { name: 'hypot', args: [2, Infinity], apply: (values) => Math.hypot(...values.map((value) => requireFinite(value, 'hypot'))) },
  nPr: { name: 'nPr', args: [2, 2], apply: ([n, r]) => permutations(n, r) },
  nCr: { name: 'nCr', args: [2, 2], apply: ([n, r]) => combinations(n, r) },
  // These two answer in a fixed unit whatever the mode is, which is what a learner expects when they write
  // deg(π/3) and want 60.
  deg: one('deg', (values) => requireFinite(values[0], 'deg') / DEG),
  rad: one('rad', (values) => requireFinite(values[0], 'rad') * DEG),
};

// A learner writes the inverse of sine the way they were taught it, and gets the same answer either way.
export const FUNCTION_ALIASES = {
  arcsin: 'asin',
  arccos: 'acos',
  arctan: 'atan',
  sen: 'sin',
  cosen: 'cos',
  tangent: 'tan',
  logarithm: 'log',
  lg: 'log',
  log10: 'log',
  cosec: 'csc',
  cotan: 'cot',
  nthroot: 'root',
  nroot: 'root',
  choose: 'nCr',
  comb: 'nCr',
  perm: 'nPr',
  npr: 'nPr',
  ncr: 'nCr',
};

export const CONSTANTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2, phi: (1 + Math.sqrt(5)) / 2 };

export const CONSTANT_ALIASES = { golden: 'phi', euler: 'e' };

// Characters a board or a copied worksheet may carry instead of the ASCII spelling. They are folded before
// the token stream is built, so a pasted `√9` works and the same expression typed as `sqrt(9)` parses to the
// identical tree — one shape for the exporter to reason about.
export const SYMBOL_IDENTIFIERS = { '√': 'sqrt', '∛': 'cbrt', 'π': 'pi', 'τ': 'tau' };

// These are the ratios whose argument is an angle. The inverse functions take a ratio, not an angle, so a
// degree sign in front of them would mean something else entirely and they are left out on purpose.
export const TRIG_INPUT_FUNCTIONS = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cot']);

export function functionNames() {
  return Object.keys(FUNCTIONS);
}

export function constantNames() {
  return Object.keys(CONSTANTS);
}

export function resolveFunction(text) {
  const lower = String(text).toLowerCase();
  if (FUNCTIONS[lower]) return lower;
  const alias = FUNCTION_ALIASES[lower];
  return alias && FUNCTIONS[alias] ? alias : null;
}

export function resolveConstant(text) {
  const lower = String(text).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(CONSTANTS, lower)) return lower;
  const alias = CONSTANT_ALIASES[text] || CONSTANT_ALIASES[lower];
  return alias && Object.prototype.hasOwnProperty.call(CONSTANTS, alias) ? alias : null;
}

// An exponent is where a calculator and a mathematician disagree most often, so the rules are written down:
// a negative base with a fractional power is not real, and 0^0 is 1 because the worksheet needs the constant
// term of a polynomial to exist.
export function power(base, exponent) {
  requireFinite(base, 'power');
  requireFinite(exponent, 'power');
  if (base < 0 && !Number.isInteger(exponent)) throw new CalcError(CALC_ERROR_KEYS.domain, 'power');
  if (base === 0 && exponent < 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'power');
  return base ** exponent;
}

export default { FUNCTIONS, FUNCTION_ALIASES, CONSTANTS, SYMBOL_IDENTIFIERS, functionNames, constantNames, resolveFunction, resolveConstant, power, factorial, greatestCommonDivisor };
