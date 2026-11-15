import { CALC_ERROR_KEYS, CalcError } from './errors.js';

// Everything a board answer is made of stays in integers from the first normalisation to the last printed
// character. The one place a binary fraction is allowed in is a number somebody typed, and even then it is
// turned back into integers by scaling with a power of ten, so 0.1 is 1/10 and not the 3602879701896397/
// 36028797018963968 it really is in a double.

const MAX_SCALE_STEPS = 12;

function snap(value) {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) <= Math.max(1e-9, Math.abs(value) * 1e-9) ? rounded : value;
}

// Multiplying every term by the same power of ten changes nobody's value but does change who gets to do the
// arithmetic: once every term is an integer, gcd reductions and cross-multiplications are exact. Shared by
// fractions, ratios and proportions for exactly that reason.
function integral(values) {
  let scaled = values;
  for (let step = 0; step < MAX_SCALE_STEPS && scaled.some((value) => !Number.isInteger(value)); step += 1) {
    scaled = scaled.map((value) => snap(value * 10));
  }
  if (scaled.some((value) => !Number.isSafeInteger(value))) return null;
  return scaled;
}

export function gcd(a, b) {
  let x = Math.abs(Math.trunc(Number(a) || 0));
  let y = Math.abs(Math.trunc(Number(b) || 0));
  while (y !== 0) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x;
}

export function lcm(a, b) {
  const x = Math.abs(Math.trunc(Number(a) || 0));
  const y = Math.abs(Math.trunc(Number(b) || 0));
  if (x === 0 || y === 0) return 0;
  // Dividing by the gcd before multiplying keeps the intermediate inside the safe integer range; multiplying
  // first overflows silently and hands back a wrong common denominator.
  return (x / gcd(x, y)) * y;
}

function reduce(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  if (denominator === 0) return null;
  const scaled = integral([numerator, denominator]);
  if (!scaled) return null;
  let n = scaled[0];
  let d = scaled[1];
  // One sign only, and it lives on the numerator, so 3/-4 and -3/4 simplify, compare and print identically.
  if (d < 0) {
    n = -n;
    d = -d;
  }
  const divisor = gcd(n, d) || 1;
  return { numerator: n / divisor, denominator: d / divisor };
}

export function makeFraction(numerator, denominator) {
  return reduce(Number(numerator), Number(denominator));
}

function read(value) {
  if (typeof value === 'number') return reduce(value, 1);
  if (!value || typeof value !== 'object') return null;
  const denominator = value.denominator === undefined || value.denominator === null ? 1 : Number(value.denominator);
  return reduce(Number(value.numerator), denominator);
}

// A blank or non-numeric box is a different complaint from a fraction over zero, and the panel says both with
// its own sentence, so the two failures do not share one error key.
function isBlank(value) {
  if (typeof value === 'string') return value.trim() === '';
  if (!value || typeof value !== 'object') return false;
  const numerator = value.numerator;
  return numerator === null || (typeof numerator === 'string' && numerator.trim() === '');
}

function operand(value, detail) {
  // A numerator left empty on the panel is a missing number, not a zero, and 0/4 would let an unfinished
  // fraction onto the sheet as an answer.
  if (isBlank(value)) throw new CalcError(CALC_ERROR_KEYS.argument, detail);
  const denominator = value && typeof value === 'object' && value.denominator !== undefined && value.denominator !== null
    ? Number(value.denominator)
    : 1;
  if (denominator === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, detail);
  const fraction = read(value);
  if (!fraction) throw new CalcError(CALC_ERROR_KEYS.argument, detail);
  return fraction;
}

function answer(fraction, detail) {
  if (!fraction) throw new CalcError(CALC_ERROR_KEYS.divideByZero, detail);
  return fraction;
}

export function addFractions(a, b) {
  const x = operand(a, 'add');
  const y = operand(b, 'add');
  return answer(
    reduce(x.numerator * y.denominator + y.numerator * x.denominator, x.denominator * y.denominator),
    'add',
  );
}

export function subtractFractions(a, b) {
  const x = operand(a, 'subtract');
  const y = operand(b, 'subtract');
  return answer(
    reduce(x.numerator * y.denominator - y.numerator * x.denominator, x.denominator * y.denominator),
    'subtract',
  );
}

export function multiplyFractions(a, b) {
  const x = operand(a, 'multiply');
  const y = operand(b, 'multiply');
  return answer(reduce(x.numerator * y.numerator, x.denominator * y.denominator), 'multiply');
}

export function divideFractions(a, b) {
  const x = operand(a, 'divide');
  const y = operand(b, 'divide');
  if (y.numerator === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'divide');
  return answer(reduce(x.numerator * y.denominator, x.denominator * y.numerator), 'divide');
}

// -7/3 is written "-2 and 1/3", not "-2 and -1/3": a worksheet puts the sign once, in front of the number,
// and the fraction part after it is always a quantity that gets added. Every reading of a mixed number in
// this engine has to agree with that, including fromMixed below.
export function toMixed(fraction) {
  const source = read(fraction);
  if (!source) return null;
  const whole = Math.trunc(source.numerator / source.denominator);
  const rest = Math.abs(source.numerator % source.denominator);
  return {
    whole,
    numerator: whole < 0 ? rest : source.numerator < 0 ? -rest : rest,
    denominator: source.denominator,
  };
}

export function fromMixed(whole, numerator, denominator) {
  const w = Math.trunc(Number(whole) || 0);
  const n = Math.abs(Math.trunc(Number(numerator) || 0));
  const d = Math.abs(Math.trunc(Number(denominator) || 0));
  if (d === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'mixed');
  // A mixed number under one has no whole part to hold the sign, so the numerator carries it instead.
  const negative = w < 0 || (w === 0 && Number(numerator) < 0);
  const value = Math.abs(w) * d + n;
  return answer(reduce(negative ? -value : value, d), 'mixed');
}

export function fractionToText(fraction) {
  const source = read(fraction);
  if (!source) return '';
  if (source.denominator === 1) return String(source.numerator);
  return `${source.numerator}/${source.denominator}`;
}

export function mixedToText(mixed) {
  if (!mixed || typeof mixed !== 'object') return '';
  const whole = Math.trunc(Number(mixed.whole) || 0);
  const numerator = Math.trunc(Number(mixed.numerator) || 0);
  const denominator = Math.abs(Math.trunc(Number(mixed.denominator) || 1)) || 1;
  if (numerator === 0 || denominator === 1) return String(whole);
  const part = `${Math.abs(numerator)}/${denominator}`;
  if (whole === 0) return numerator < 0 ? `-${part}` : part;
  return `${whole} ${part}`;
}

// Plain continued fractions, which is the algorithm a teacher can follow on a board and the reason the answer
// is the nearest fraction rather than a rounded one. When the next denominator would not fit, the partial
// quotient is cut down to the largest step that does — without that, 1/2 is never reachable for 0.33 with a
// denominator of two, because the convergent before it is 0/1.
export function decimalToFraction(value, { maxDenominator = 10000 } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const limit = Math.floor(Number(maxDenominator));
  if (!(limit >= 1)) return null;
  const sign = number < 0 ? -1 : 1;
  const target = Math.abs(number);
  if (Number.isSafeInteger(target)) return { numerator: sign * target, denominator: 1 };

  let nPrevious = 0;
  let dPrevious = 1;
  let nCurrent = 1;
  let dCurrent = 0;
  let bestN = 0;
  let bestD = 1;
  let rest = target;

  for (let step = 0; step < 64; step += 1) {
    let term = Math.floor(rest);
    let fraction = rest - term;
    // 1/0.1 comes back as 9.999999999999998, and a floor of 9 there would offer 1/9 for a tenth.
    if (fraction > 1 - 1e-9) {
      term += 1;
      fraction = 0;
    }
    const nextDenominator = term * dCurrent + dPrevious;
    if (nextDenominator > limit) {
      const allowed = dCurrent > 0 ? Math.floor((limit - dPrevious) / dCurrent) : 0;
      if (allowed > 0) {
        const candidateN = allowed * nCurrent + nPrevious;
        const candidateD = allowed * dCurrent + dPrevious;
        // A cut-down partial quotient is not automatically nearer than the last convergent: for pi the step
        // after 355/113 is 292, and any earlier slice of it is worse than 355/113.
        if (Math.abs(candidateN / candidateD - target) < Math.abs(bestN / bestD - target)) {
          bestN = candidateN;
          bestD = candidateD;
        }
      }
      break;
    }
    const nextNumerator = term * nCurrent + nPrevious;
    nPrevious = nCurrent;
    dPrevious = dCurrent;
    nCurrent = nextNumerator;
    dCurrent = nextDenominator;
    bestN = nCurrent;
    bestD = dCurrent;
    if (fraction <= 1e-9) break;
    rest = 1 / fraction;
  }

  if (!(bestD >= 1)) return null;
  if (!Number.isSafeInteger(bestN) || !Number.isSafeInteger(bestD)) return null;
  return { numerator: sign * bestN, denominator: bestD };
}

export function percentOf(part, whole) {
  const total = Number(whole);
  if (total === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'percent');
  return (Number(part) / total) * 100;
}

export function valueAtPercent(percent, of) {
  return (Number(percent) / 100) * Number(of);
}

export function increaseByPercent(value, percent) {
  return Number(value) * (1 + Number(percent) / 100);
}

export function decreaseByPercent(value, percent) {
  return Number(value) * (1 - Number(percent) / 100);
}

export function percentChange(from, to) {
  const start = Number(from);
  if (start === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'percent change');
  return ((Number(to) - start) / start) * 100;
}

export function simplifyRatio(a, b) {
  const first = Number(a);
  const second = Number(b);
  if (first === 0 && second === 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'ratio');
  const scaled = Number.isFinite(first) && Number.isFinite(second) ? integral([first, second]) : null;
  // Both terms scale together, so 0.5 : 1.25 becomes 50 : 125 and then 2 : 5 with nothing rounded away.
  if (!scaled) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'ratio');
  const divisor = gcd(scaled[0], scaled[1]) || 1;
  let antecedent = scaled[0] / divisor;
  let consequent = scaled[1] / divisor;
  if (consequent < 0) {
    antecedent = -antecedent;
    consequent = -consequent;
  }
  return { antecedent, consequent };
}

export function ratioToText(ratio) {
  if (!ratio || typeof ratio !== 'object') return '';
  const antecedent = Math.trunc(Number(ratio.antecedent));
  const consequent = Math.trunc(Number(ratio.consequent));
  if (!Number.isFinite(antecedent) || !Number.isFinite(consequent)) return '';
  return `${antecedent}:${consequent}`;
}

export function compareFractions(a, b) {
  const x = operand(a, 'compare');
  const y = operand(b, 'compare');
  const cross = x.numerator * y.denominator - y.numerator * x.denominator;
  if (cross === 0) return 0;
  return cross < 0 ? -1 : 1;
}

export function isProportion(a, b, c, d) {
  const terms = [Number(a), Number(b), Number(c), Number(d)];
  if (terms.some((term) => !Number.isFinite(term))) return false;
  if (terms[1] === 0 || terms[3] === 0) return false;
  const scaled = integral(terms) || terms;
  // a/b = c/d exactly when a*d = b*c, and with integer terms that test needs no division at all.
  return scaled[0] * scaled[3] === scaled[1] * scaled[2];
}

// Positions are a/b = c/d; known3 carries the three given terms in order with the missing one already left
// out, and missing says which of the four is absent. The answer comes back as a fraction rather than a
// decimal, because the missing term of 1/2 = x/3 is 3/2 and a board writes it as 1 1/2, never 1.5000000001.
export function solveProportion(known3, missing) {
  const index = positionOf(missing);
  if (index < 0) throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'proportion');
  const given = Array.isArray(known3) ? known3.map(Number) : [];
  if (given.length !== 3 || given.some((term) => !Number.isFinite(term))) {
    throw new CalcError(CALC_ERROR_KEYS.divideByZero, 'proportion');
  }
  const terms = [];
  let cursor = 0;
  for (let slot = 0; slot < 4; slot += 1) terms.push(slot === index ? null : given[cursor++]);
  const products = [
    [terms[1] * terms[2], terms[3]],
    [terms[0] * terms[3], terms[2]],
    [terms[0] * terms[3], terms[1]],
    [terms[1] * terms[2], terms[0]],
  ];
  const [numerator, denominator] = products[index];
  return answer(reduce(numerator, denominator), 'proportion');
}

function positionOf(missing) {
  if (typeof missing === 'string') {
    const letter = missing.trim().toLowerCase();
    return ['a', 'b', 'c', 'd'].indexOf(letter);
  }
  const index = Math.trunc(Number(missing));
  return index >= 0 && index <= 3 ? index : -1;
}

export default {
  gcd,
  lcm,
  makeFraction,
  addFractions,
  subtractFractions,
  multiplyFractions,
  divideFractions,
  toMixed,
  fromMixed,
  fractionToText,
  mixedToText,
  decimalToFraction,
  percentOf,
  valueAtPercent,
  increaseByPercent,
  decreaseByPercent,
  percentChange,
  simplifyRatio,
  ratioToText,
  compareFractions,
  isProportion,
  solveProportion,
};
