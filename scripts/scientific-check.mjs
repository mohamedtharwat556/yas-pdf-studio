#!/usr/bin/env node
// Deterministic checks for the DOM-free Phase 06 scientific engine: the expression parser and evaluator, the
// number formatter, exact fractions and ratios, unit conversion and the graph plotter.
// Run with `npm run check:calc`.
import assert from 'node:assert/strict';
import { CALC_ERROR_KEYS, CalcError, asCalcError } from '../src/engines/scientific/errors.js';
import { formatNumber, formatPercent, formatTick, significant } from '../src/engines/scientific/format.js';
import { CONSTANTS, FUNCTION_ALIASES, FUNCTIONS, SYMBOL_IDENTIFIERS, resolveConstant, resolveFunction, power } from '../src/engines/scientific/functions.js';
import { parse, toAscii, tokenize } from '../src/engines/scientific/expression.js';
import { calculate, evaluateAst } from '../src/engines/scientific/evaluate.js';
import { addFractions, compareFractions, decreaseByPercent, decimalToFraction, divideFractions, fractionToText, fromMixed, gcd, increaseByPercent, isProportion, lcm, makeFraction, mixedToText, multiplyFractions, percentChange, percentOf, ratioToText, simplifyRatio, solveProportion, subtractFractions, toMixed, valueAtPercent } from '../src/engines/scientific/fractions.js';
import { UNIT_GROUPS, conversionText, convert, findUnit, formatQuantity, unitsFor } from '../src/engines/scientific/units.js';
import { PLOT_DEFAULT_DOMAIN, PLOT_SAMPLES, compileFunction, computePlot, equalAspectRange, niceStep, plotAxesPath, plotBox, plotCurvePath, plotCurveSegments, plotLabel, plotLabelPoint, plotLayout, robustRange, sampleSegments } from '../src/engines/scientific/plot.js';
import { createTextLine, nextTextSpot, wrapText } from '../src/engines/annotation/pageInsert.js';
import { itemBounds, TEXT_LINE_HEIGHT } from '../src/engines/drawing/drawMath.js';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, message: error.message });
  }
}

const near = (a, b, epsilon = 1e-9) => Math.abs(a - b) <= epsilon;
const rel = (a, b, tolerance = 1e-12) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * tolerance;
const identityMap = (x, y) => [x, y];
const box = { x: 100, y: 80, width: 400, height: 300 };

// An answer the learner has to see as a sentence, not as a stack trace: the check asserts the key, not merely
// that something was thrown.
function fails(source, key, options) {
  let thrown = null;
  try {
    calculate(source, options);
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof CalcError, `${JSON.stringify(source)} answered instead of failing`);
  assert.equal(thrown.key, key, `${JSON.stringify(source)} said ${thrown.key}, expected ${key}`);
}

const ok = (value, expected, label) => assert.ok(near(value, expected), `${label} gave ${value}, expected ${expected}`);

// ---------------------------------------------------------------- expression + evaluator

check('the four school operators follow the precedence a worksheet marks', () => {
  assert.equal(calculate('2+3*4'), 14);
  assert.equal(calculate('(2+3)*4'), 20);
  assert.equal(calculate('10-6/4'), 8.5);
  assert.equal(calculate('2+3*4-6/3'), 12);
  assert.ok(near(calculate('1/2+1/3'), 5 / 6, 1e-15));
});

check('a power binds tighter than a leading minus and is right-associative', () => {
  assert.equal(calculate('-2^2'), -4, 'the mark scheme gives -4 for -2^2, not +4');
  assert.equal(calculate('(-2)^2'), 4);
  assert.equal(calculate('2^3^2'), 512, 'a tower of powers is read top-down');
  assert.equal(calculate('2^-3'), 0.125);
  assert.equal(calculate('4^0.5'), 2);
  assert.ok(near(calculate('9^(-1/2)'), 1 / 3, 1e-15));
});

check('a board has no multiply key, so juxtaposition multiplies', () => {
  assert.equal(calculate('3(4+5)'), 27);
  assert.equal(calculate('(2)(3)'), 6);
  assert.equal(calculate('2pi'), 2 * Math.PI);
  assert.equal(calculate('3e'), 3 * Math.E);
  assert.equal(calculate('2(3)+4'), 10, 'implicit multiplication still binds tighter than addition');
});

check('a percent borrows its left-hand side only at the top of an add or a subtract', () => {
  assert.equal(calculate('200+10%'), 220, 'what a teacher types for a 10 % rise on 200');
  assert.equal(calculate('200-10%'), 180);
  assert.equal(calculate('50%'), 0.5);
  assert.equal(calculate('50%*200'), 100);
  ok(calculate('20%*200'), 40, '20% x 200');
});

check('a degree sign is an angle measure wherever it lands', () => {
  assert.equal(formatNumber(calculate('sin(30°)'), { digits: 10 }), '0.5');
  assert.equal(formatNumber(calculate('sin 30°'), { digits: 10 }), '0.5', 'written without brackets off a board');
  ok(calculate('45°'), Math.PI / 4, '45°');
  ok(calculate('cos(45°+15°)'), 0.5, 'the sign travels with its own number through a sum');
  ok(calculate('cot(45°)'), 1, 'cot 45');
  fails('tan(90°)', CALC_ERROR_KEYS.domain, { angleMode: 'rad' });
});

check('the angle mode changes sin(30) and nothing already marked in degrees', () => {
  ok(calculate('sin(30)', { angleMode: 'deg' }), 0.5, 'sin 30 in deg');
  ok(calculate('sin(30)', { angleMode: 'rad' }), -0.98803162409201, 1e-9, 'sin 30 in rad');
  ok(calculate('sin(30°)', { angleMode: 'rad' }), 0.5, 'the sign wins over the mode, always');
  ok(calculate('asin(0.5)', { angleMode: 'deg' }), 30, 'asin in deg');
  ok(calculate('asin(0.5)', { angleMode: 'rad' }), Math.PI / 6, 'asin in rad');
  ok(calculate('deg(pi/3)'), 60, 'deg answers in degrees whatever the mode');
  ok(calculate('rad(180)'), Math.PI, 'rad answers in radians');
});

check('copied worksheet text and an Arabic keyboard still parse', () => {
  assert.equal(calculate('2×3'), 6);
  assert.equal(calculate('6÷4'), 1.5);
  assert.equal(calculate('2025–2019'), 6, 'an en dash pasted off a sheet is a minus');
  assert.equal(calculate('5−3'), 2);
  assert.equal(calculate('3·4'), 12);
  ok(calculate('√9'), 3, '√9');
  ok(calculate('∛-8'), -2, '∛-8');
  assert.equal(calculate('π'), Math.PI);
  assert.equal(calculate('τ'), 2 * Math.PI);
  assert.equal(toAscii('2×√9−π'), '2×sqrt9-pi', 'a line written onto a PDF must stay inside WinAnsi');
  assert.equal(/[^\x20-\x7e\xa0-\xff]/.test(toAscii('√9 π τ × ÷ ° 5 −')), false);
});

check('trailing digits belong to the name when the calculator knows that name', () => {
  assert.equal(calculate('log2(8)'), 3);
  assert.equal(calculate('log2(8)+1'), 4);
  ok(calculate('sqrt9'), 3, 'an unknown name hands its digits back');
  assert.equal(calculate('log10(1000)'), 3);
  assert.equal(calculate('lg(100)'), 2);
});

check('the function table answers the questions a science class asks', () => {
  ok(calculate('ln(e^3)'), 3, 'ln(e^3)');
  assert.equal(calculate('log(1000)'), 3);
  ok(calculate('logb(2,32)'), 5, 'logb(2,32)');
  assert.equal(calculate('exp(0)'), 1);
  assert.equal(calculate('5!'), 120);
  assert.equal(calculate('0!'), 1);
  assert.equal(calculate('17 mod 5'), 2);
  assert.equal(calculate('mod(17,5)'), 2);
  assert.equal(calculate('gcd(84,110)'), 2);
  assert.equal(calculate('lcm(4,6,10)'), 60);
  assert.equal(calculate('min(3,1,2)'), 1);
  assert.equal(calculate('max(3,1,2)'), 3);
  assert.equal(calculate('hypot(3,4)'), 5);
  assert.equal(calculate('nPr(5,2)'), 20);
  assert.equal(calculate('nCr(5,2)'), 10);
  assert.equal(calculate('ncr(5,2)'), 10, 'the alias spellings reach the same answer');
  assert.equal(calculate('comb(5,2)'), 10);
  assert.equal(calculate('arcsin(1)'), 90);
  assert.equal(calculate('abs(-7)'), 7);
  assert.equal(calculate('floor(-2.3)'), -3);
  assert.equal(calculate('ceil(-2.3)'), -2);
  assert.equal(calculate('trunc(-2.3)'), -2);
  assert.equal(calculate('round(-2.5)'), -3, 'a teacher rounds a half away from zero, not toward +infinity');
  assert.equal(calculate('round(3.14159,2)'), 3.14);
  ok(calculate('root(3,-8)'), -2, 'an odd root of a negative is real');
  ok(calculate('root(4,16)'), 2, 'root(4,16)');
  assert.equal(calculate('pow(2,10)'), 1024);
  ok(calculate('sec(60°)'), 2, 'sec 60');
  ok(calculate('csc(30°)'), 2, 'csc 30');
  ok(calculate('sinh(0)'), 0, 'sinh 0');
  ok(calculate('tanh(0)'), 0, 'tanh 0');
  assert.equal(calculate('sign(-9)'), -1);
  ok(calculate('2pi^2'), 2 * Math.PI ** 2, 'a constant takes the power, not the product');
});

check('every name the keypad offers is a name the parser knows', () => {
  for (const name of Object.keys(FUNCTIONS)) {
    assert.equal(resolveFunction(name), name, `${name} does not resolve to itself`);
  }
  for (const [name, target] of Object.entries(FUNCTION_ALIASES)) {
    assert.ok(FUNCTIONS[target], `${name} points at ${target}, which does not exist`);
    assert.equal(resolveFunction(name), target, `${name} does not resolve`);
    assert.deepEqual(
      parse(`${name}(0.5)`),
      { type: 'call', name: target, args: [{ type: 'number', value: 0.5 }] },
      `${name} does not reach ${target} through the parser`,
    );
  }
  for (const name of Object.keys(CONSTANTS)) assert.equal(resolveConstant(name), name);
  for (const [symbol, name] of Object.entries(SYMBOL_IDENTIFIERS)) {
    assert.ok(FUNCTIONS[name] || CONSTANTS[name], `${symbol} folds to ${name}, which is unknown`);
    assert.ok(tokenize(symbol).length === 1, `${symbol} is one token`);
  }
});

check('a bad line fails with the sentence the panel can show', () => {
  fails('', CALC_ERROR_KEYS.empty);
  fails('   ', CALC_ERROR_KEYS.empty);
  fails('2+', CALC_ERROR_KEYS.empty);
  fails('2 +* 3', CALC_ERROR_KEYS.syntax);
  fails(')2(', CALC_ERROR_KEYS.syntax);
  fails('(2+3', CALC_ERROR_KEYS.parenthesis);
  fails('2+3)', CALC_ERROR_KEYS.syntax);
  fails('$5', CALC_ERROR_KEYS.character);
  fails('2 # 3', CALC_ERROR_KEYS.character);
  fails('foo(2)', CALC_ERROR_KEYS.unknownSymbol);
  fails('sqrt(-1)', CALC_ERROR_KEYS.domain);
  fails('log(-5)', CALC_ERROR_KEYS.domain);
  fails('1/0', CALC_ERROR_KEYS.divideByZero);
  fails('0^-1', CALC_ERROR_KEYS.divideByZero);
  fails('(-8)^0.5', CALC_ERROR_KEYS.domain);
  fails('9^9^9', CALC_ERROR_KEYS.overflow);
  fails('200!', CALC_ERROR_KEYS.overflow);
  fails('x+1', CALC_ERROR_KEYS.variable);
  fails('x+1', CALC_ERROR_KEYS.variable, { vars: {} });
  fails('17 mod 0', CALC_ERROR_KEYS.divideByZero);
  fails('min()', CALC_ERROR_KEYS.argument);
  fails('gcd(2.5,4)', CALC_ERROR_KEYS.domain);
  assert.equal(calculate('0^0'), 1, 'the constant term of a polynomial has to exist');
  assert.equal(calculate('x+1', { vars: { x: 4 } }), 5);
  assert.equal(asCalcError(new Error('boom')).key, CALC_ERROR_KEYS.syntax, 'an unexpected throw still reaches the screen');
});

check('a polynomial in x is a tree, not a one-shot answer', () => {
  const tree = parse('x^2-2*x+1');
  for (const [x, expected] of [[0, 1], [1, 0], [-1, 4], [3, 4], [2.5, 2.25]]) {
    ok(evaluateAst(tree, { vars: { x } }), expected, `x=${x}`);
  }
  assert.equal(evaluateAst(parse('x(x+1)'), { vars: { x: 6 } }), 42, 'implicit multiplication with a variable');
});

check('the tokenizer keeps positions so the panel could point at the mistake', () => {
  const tokens = tokenize('12 + sin(3)');
  assert.deepEqual(tokens.map((token) => token.type), ['number', 'operator', 'identifier', 'open', 'number', 'close']);
  assert.equal(tokens[2].index, 5);
  assert.equal(tokens[0].text, '12');
});

// ---------------------------------------------------------------- format

check('binary dust is gone before the sheet reads the number', () => {
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(1 / 3), '0.3333333333');
  assert.equal(formatNumber(-0), '0', 'negative zero is not a temperature reading');
  assert.equal(formatNumber(1e15, { grouping: false }), '1e+15');
  assert.equal(formatNumber(1e-8, { grouping: false }), '1e-8');
  assert.equal(formatNumber(0.0000001, { grouping: false }), '0.0000001', 'just inside the plain band stays plain');
  assert.equal(formatNumber(1234567.891, { digits: 6, grouping: false }), '1234570');
  assert.equal(formatNumber(2 / 3, { digits: 4 }), '0.6667');
  assert.equal(formatNumber(999999999999), '1e+12');
  assert.equal(formatNumber(1234567), '1,234,567', 'grouping is an English-locale concern');
  assert.equal(formatNumber(-1234567), '-1,234,567');
  assert.equal(significant(1.00000000001, 10), 1);
});

check('every string a PDF has to carry is WinAnsi-safe', () => {
  const samples = [0, -0, 1 / 3, 1e-9, 1e12, -98765.4321, Math.PI, 2 ** 53, 0.0000001234];
  for (const value of samples) {
    const text = formatNumber(value);
    assert.equal(/^[\x20-\x7e\xa0-\xff]*$/.test(text), true, `${JSON.stringify(text)} would be rasterised`);
  }
  assert.equal(formatPercent(12.5), '12.5%');
  assert.equal(formatTick(2.5e-5), '2.5e-5', 'a tick label has to stay short');
  assert.equal(formatTick(-10), '-10');
  assert.equal(formatTick(0), '0');
});

check('power() writes down where a calculator and a mathematician disagree', () => {
  assert.equal(power(0, 0), 1);
  assert.equal(power(-2, 3), -8);
  assert.equal(power(9, 0.5), 3);
  assert.throws(() => power(-8, 1 / 3), (error) => error.key === CALC_ERROR_KEYS.domain, 'a real cube root is asked for by root(), not by ^');
  assert.throws(() => power(0, -2), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
});

// ---------------------------------------------------------------- fractions, ratios, percentages

check('fractions reduce with exact integers, never a rounded decimal', () => {
  assert.deepEqual(makeFraction(8, 12), { numerator: 2, denominator: 3 });
  assert.deepEqual(makeFraction(-3, 4), { numerator: -3, denominator: 4 });
  assert.deepEqual(makeFraction(3, -4), { numerator: -3, denominator: 4 }, 'the sign lives on the numerator');
  assert.deepEqual(makeFraction(0, 7), { numerator: 0, denominator: 1 });
  assert.deepEqual(makeFraction(0.5, 0.25), { numerator: 2, denominator: 1 }, 'a typed decimal is scaled by ten, not divided');
  assert.equal(makeFraction(1, 0), null);
  assert.equal(fractionToText({ numerator: 6, denominator: 8 }), '3/4');
  assert.equal(fractionToText({ numerator: 6, denominator: 3 }), '2');
});

check('the four operations answer as a board writes them', () => {
  assert.equal(fractionToText(addFractions({ numerator: 1, denominator: 2 }, { numerator: 1, denominator: 3 })), '5/6');
  assert.equal(fractionToText(subtractFractions({ numerator: 3, denominator: 4 }, { numerator: 1, denominator: 6 })), '7/12');
  assert.equal(fractionToText(multiplyFractions({ numerator: 2, denominator: 3 }, { numerator: 3, denominator: 4 })), '1/2');
  assert.equal(fractionToText(divideFractions({ numerator: 1, denominator: 2 }, { numerator: 3, denominator: 4 })), '2/3');
  assert.equal(fractionToText(addFractions({ numerator: -1, denominator: 2 }, 1 / 2)), '0');
  assert.throws(() => divideFractions({ numerator: 1, denominator: 2 }, { numerator: 0, denominator: 5 }), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
  assert.throws(() => addFractions({ numerator: 1, denominator: 0 }, { numerator: 1, denominator: 2 }), (error) => error.key === CALC_ERROR_KEYS.divideByZero, 'a zero denominator is division by zero');
  assert.throws(() => addFractions({ numerator: '', denominator: 4 }, { numerator: 1, denominator: 2 }), (error) => error.key === CALC_ERROR_KEYS.argument, 'a blank box is a different complaint');
});

check('mixed numbers say the sign once, in front', () => {
  assert.deepEqual(toMixed({ numerator: 7, denominator: 3 }), { whole: 2, numerator: 1, denominator: 3 });
  assert.deepEqual(toMixed({ numerator: -7, denominator: 3 }), { whole: -2, numerator: 1, denominator: 3 }, 'never "-2 and -1/3"');
  assert.equal(mixedToText({ whole: 2, numerator: 1, denominator: 3 }), '2 1/3');
  assert.equal(mixedToText({ whole: -2, numerator: 1, denominator: 3 }), '-2 1/3');
  assert.equal(mixedToText({ whole: 0, numerator: -1, denominator: 3 }), '-1/3');
  assert.equal(mixedToText({ whole: 5, numerator: 0, denominator: 4 }), '5');
  assert.equal(fractionToText(fromMixed(2, 1, 3)), '7/3');
  assert.equal(fractionToText(fromMixed(-2, 1, 3)), '-7/3', 'fromMixed has to undo toMixed exactly');
  assert.equal(fractionToText(fromMixed(0, -1, 3)), '-1/3');
  for (const [n, d] of [[7, 3], [-7, 3], [13, 5], [-1, 4], [22, 7], [-22, 7], [100, 9]]) {
    const mixed = toMixed({ numerator: n, denominator: d });
    assert.equal(
      fractionToText(fromMixed(mixed.whole, mixed.numerator, mixed.denominator)),
      fractionToText(makeFraction(n, d)),
      `${n}/${d} does not survive the round trip`,
    );
  }
  assert.throws(() => fromMixed(1, 2, 0), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
});

check('a decimal becomes the nearest fraction a teacher would accept', () => {
  assert.deepEqual(decimalToFraction(0.75), { numerator: 3, denominator: 4 });
  assert.equal(fractionToText(decimalToFraction(1 / 3)), '1/3');
  assert.equal(fractionToText(decimalToFraction(0.33, { maxDenominator: 100 })), '33/100', 'two digits typed are exactly thirty-three hundredths');
  assert.equal(fractionToText(decimalToFraction(0.33, { maxDenominator: 2 })), '1/2', 'and the nearest fraction when the denominator is ruled small');
  assert.equal(fractionToText(decimalToFraction(0.125)), '1/8');
  assert.equal(fractionToText(decimalToFraction(Math.PI, { maxDenominator: 1000 })), '355/113');
  assert.equal(fractionToText(decimalToFraction(-2.5)), '-5/2');
  assert.equal(fractionToText(decimalToFraction(6)), '6');
  assert.equal(fractionToText(decimalToFraction(1 / 2, { maxDenominator: 2 })), '1/2', 'a small denominator still reaches a half, whose previous convergent is 0/1');
  assert.deepEqual(decimalToFraction(1 / 3, { maxDenominator: 1 }), { numerator: 0, denominator: 1 }, 'with a denominator of one only whole numbers are on the board, and a third is nearer nil');
  assert.equal(decimalToFraction(NaN), null);
});

check('greatest common divisor and lowest common multiple stay inside safe integers', () => {
  assert.equal(gcd(84, 110), 2);
  assert.equal(gcd(0, 5), 5);
  assert.equal(gcd(-12, 18), 6);
  assert.equal(lcm(4, 6), 12);
  assert.equal(lcm(100000, 99999), 9999900000, 'multiplying first would overflow silently and hand back a wrong denominator');
  assert.equal(lcm(0, 4), 0);
  assert.equal(lcm(7, 13), 91);
});

check('percentages answer the questions a worksheet asks', () => {
  ok(percentOf(12, 48), 25, '12 of 48 as a percent');
  ok(valueAtPercent(15, 240), 36, '15 % of 240');
  ok(increaseByPercent(240, 15), 276, 'a 15 % rise on 240');
  ok(decreaseByPercent(240, 15), 204, 'a 15 % fall on 240');
  ok(percentChange(80, 100), 25, '80 to 100 is a quarter up');
  ok(percentChange(100, 80), -20, '100 to 80 is a fifth down');
  assert.throws(() => percentOf(1, 0), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
  assert.throws(() => percentChange(0, 5), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
});

check('ratios simplify with nothing rounded away', () => {
  assert.deepEqual(simplifyRatio(12, 18), { antecedent: 2, consequent: 3 });
  assert.deepEqual(simplifyRatio(0.5, 1.25), { antecedent: 2, consequent: 5 }, 'both terms scale, then reduce');
  assert.deepEqual(simplifyRatio(3, -4), { antecedent: -3, consequent: 4 });
  assert.equal(ratioToText(simplifyRatio(16, 12)), '4:3');
  assert.deepEqual(simplifyRatio(7, 0), { antecedent: 1, consequent: 0 });
  assert.throws(() => simplifyRatio(0, 0), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
});

check('comparing and solving proportions needs no division at all', () => {
  assert.equal(compareFractions({ numerator: 1, denominator: 3 }, { numerator: 2, denominator: 5 }), -1);
  assert.equal(compareFractions({ numerator: 2, denominator: 3 }, { numerator: 4, denominator: 6 }), 0);
  assert.equal(compareFractions({ numerator: 3, denominator: 4 }, { numerator: 2, denominator: 5 }), 1);
  assert.equal(isProportion(2, 3, 4, 6), true);
  assert.equal(isProportion(2, 3, 4, 5), false);
  assert.equal(isProportion(0.5, 1.25, 2, 5), true);
  assert.equal(isProportion(1, 0, 2, 3), false, 'a fraction over zero is not a proportion');
  assert.equal(fractionToText(solveProportion([1, 2, 3], 'c')), '3/2', '1/2 = x/3');
  assert.equal(fractionToText(solveProportion([1, 2, 3], 2)), '3/2', 'a slot index and a letter agree');
  assert.equal(fractionToText(solveProportion([3, 4, 9], 'd')), '12', '3/4 = 9/x');
  assert.equal(fractionToText(solveProportion([10, 4, 2.5], 'a')), '16', 'x/10 = 4/2.5');
  assert.equal(fractionToText(solveProportion([2, 3, 4], 'b')), '8/3', '2/x = 4/3');
  assert.throws(() => solveProportion([1, 2], 'c'), (error) => error.key === CALC_ERROR_KEYS.divideByZero);
});

// ---------------------------------------------------------------- units

check('the table holds the exact definitions a mark scheme uses', () => {
  const cases = [
    [1, 'in', 'cm', 2.54],
    [1, 'ft', 'in', 12],
    [1, 'yd', 'ft', 3],
    [1, 'mi', 'km', 1.609344],
    [1, 'nmi', 'm', 1852],
    [1, 'm', 'mm', 1000],
    [1, 'kg', 'g', 1000],
    [1, 't', 'kg', 1000],
    [1, 'lb', 'oz', 16],
    [1, 'st', 'lb', 14],
    [1, 'gal', 'l', 4.54609],
    [1, 'usgal', 'l', 3.785411784],
    [1, 'gal', 'floz', 160],
    [1, 'pt', 'floz', 20],
    [1, 'qt', 'pt', 2],
    [1, 'gi', 'floz', 5],
    [1, 'l', 'cm3', 1000],
    [1, 'm3', 'l', 1000],
    [1, 'ft3', 'l', 28.316846592],
    [1, 'yd3', 'in3', 46656],
    [1, 'ha', 'm2', 10000],
    [1, 'acre', 'yd2', 4840],
    [1, 'acre', 'rd', 4],
    [1, 'mi2', 'acre', 640],
    [1, 'km2', 'ha', 100],
    [1, 'h', 'min', 60],
    [1, 'wk', 'd', 7],
    [1, 'yr', 'd', 365.25],
  ];
  for (const [value, from, to, expected] of cases) {
    const got = convert(value, from, to).value;
    assert.ok(rel(got, expected, 1e-9), `${value} ${from} -> ${to} gave ${got}, expected ${expected}`);
  }
});

check('a round trip returns the number it started with', () => {
  const pairs = [['cm', 'in'], ['kg', 'lb'], ['l', 'gal'], ['mi', 'km'], ['ft3', 'm3'], ['acre', 'ha'], ['yd3', 'cm3'], ['st', 'kg'], ['floz', 'ml'], ['h', 's']];
  let worst = 0;
  for (const [a, b] of pairs) {
    for (const value of [1, 2.54, 7, 123.456, 0.001]) {
      const back = convert(convert(value, a, b).value, b, a).value;
      worst = Math.max(worst, Math.abs(back - value) / Math.abs(value));
    }
  }
  assert.ok(worst < 1e-12, `the worst round trip was ${worst}`);
});

check('a label a teacher reads off a package converts, plural or not', () => {
  assert.equal(findUnit('inches').id, 'in');
  assert.equal(findUnit('centimetres').id, 'cm');
  assert.equal(findUnit('metre').id, 'm');
  assert.equal(findUnit('miles').id, 'mi');
  assert.equal(findUnit('square inches').id, 'in2');
  assert.equal(findUnit('fluid ounces').id, 'floz');
  assert.equal(findUnit('ms').id, 'ms', 'the millisecond is not the plural of the metre');
  assert.equal(findUnit('kilograms').id, 'kg');
  assert.equal(findUnit('gal (US)').id, 'usgal');
  assert.equal(findUnit('nope'), null);
  assert.ok(rel(convert(1, findUnit('ft'), findUnit('in')).value, 12, 1e-12), 'a selector object works where a word does');
});

check('crossing a dimension is refused, not silently answered', () => {
  assert.throws(() => convert(1, 'cm', 'kg'), (error) => error.key === CALC_ERROR_KEYS.unitDimension);
  assert.throws(() => convert(1, 'cm', 'nope'), (error) => error.key === CALC_ERROR_KEYS.unknownUnit);
  assert.throws(() => convert('abc', 'cm', 'm'), (error) => error.key === CALC_ERROR_KEYS.argument);
  for (const group of UNIT_GROUPS) {
    for (const other of UNIT_GROUPS) {
      if (group.id === other.id) continue;
      assert.throws(
        () => convert(1, group.units[0].id, other.units[0].id),
        (error) => error.key === CALC_ERROR_KEYS.unitDimension,
        `${group.id} to ${other.id} was answered`,
      );
    }
  }
});

check('a quantity line is flat text the PDF can select', () => {
  assert.equal(formatQuantity(2.54, 'cm'), '2.54 cm');
  assert.equal(formatQuantity(3, 'm'), '3 m');
  assert.equal(conversionText(3, 'm', 'cm'), '3 m = 300 cm');
  assert.equal(conversionText(1, 'in', 'cm'), '1 in = 2.54 cm');
  assert.equal(conversionText(5, 'km', 'cm'), '5 km = 500000 cm', 'no exponent for a length a child can hold');
  assert.equal(conversionText(500, 'ms', 's'), '500 ms = 0.5 s');
  assert.equal(conversionText(1, 'ft', 'in'), '1 ft = 12 in');
  assert.equal(conversionText(2, 'kg', 'lb'), `2 kg = ${formatNumber(2 / 0.45359237, { grouping: false })} lb`);
  for (const group of UNIT_GROUPS) {
    for (const unit of group.units) {
      const line = conversionText(1, unit.id, group.base);
      assert.equal(/^[\x20-\x7e]*$/.test(line), true, `${line} would leave WinAnsi and stop being searchable`);
      assert.equal(line.startsWith('1 '), true, `${line} lost its left-hand side`);
    }
  }
});

check('every unit in a group reaches every other, and the base reaches itself', () => {
  for (const group of UNIT_GROUPS) {
    assert.equal(unitsFor(group.id).length, group.units.length);
    for (const unit of group.units) {
      assert.ok(near(convert(1, unit.id, unit.id).value, 1, 1e-15), `${unit.id} to itself`);
      const through = convert(convert(1, unit.id, group.base).value, group.base, unit.id).value;
      assert.ok(rel(through, 1, 1e-12), `${unit.id} via ${group.base} came back as ${through}`);
      assert.ok(findUnit(unit.symbol).id === unit.id || findUnit(unit.symbol).factor === unit.factor, `${unit.symbol} resolves`);
    }
  }
  assert.equal(unitsFor('nonsense'), null);
  assert.equal(UNIT_GROUPS.some((group) => group.units.some((unit) => !Number.isFinite(unit.factor) || unit.factor <= 0)), false);
});

// ---------------------------------------------------------------- plotting

check('compiling once and replaying the tree answers the same as the calculator', () => {
  const f = compileFunction('x^2-2*x+1');
  assert.equal(f(0), 1);
  assert.equal(f(1), 0);
  assert.equal(f(-1), 4);
  const inDegrees = compileFunction('sin(x)', { angleMode: 'deg' });
  ok(inDegrees(30), 0.5, 'compiled sin in deg');
  assert.equal(Number.isNaN(compileFunction('1/(x-2)')(2)), true, 'a division by zero reads as a gap, not a crash');
  assert.equal(Number.isNaN(compileFunction('1/x')(0)), true);
  assert.equal(Number.isNaN(compileFunction('sqrt(x)')(-1)), true);
  assert.throws(() => compileFunction('x+'), (error) => error.key === CALC_ERROR_KEYS.empty, 'an unparsable line is refused at compile, not per sample');
});

check('tick spacing is one, two or five of a power of ten', () => {
  for (const span of [1, 3, 7, 10, 20, 47, 100, 250, 1000, 0.35, 0.07]) {
    const step = niceStep(span);
    assert.ok(step > 0, `${span} gave ${step}`);
    assert.ok([1, 2, 5].includes(Number(step.toExponential(0)[0])), `${span} gave a step of ${step}, which a ruler cannot mark`);
  }
  assert.equal(niceStep(20, 10), 2);
  assert.equal(niceStep(20, 4), 5);
  assert.equal(niceStep(0), 0.1, 'a zero span still gives a usable step');
});

check('equal aspect keeps a circle round on a rectangular box', () => {
  assert.deepEqual(equalAspectRange([-10, 10], { x: 0, y: 0, width: 400, height: 300 }), [-7.5, 7.5]);
  assert.deepEqual(equalAspectRange([-4, 4], { x: 0, y: 0, width: 100, height: 100 }), [-4, 4]);
});

check('fit-range survives a pole instead of flattening the curve', () => {
  const fitted = robustRange(compileFunction('tan(x)', { angleMode: 'rad' }), [-10, 10]);
  assert.ok(Math.abs(fitted[1]) < 1e6, `the window went to ${fitted[1]}, which is the asymptote, not the graph`);
  const flat = robustRange(compileFunction('5'), [-10, 10]);
  assert.ok(flat[0] < 5 && flat[1] > 5, `a flat line needs a window around it, got ${flat}`);
  assert.deepEqual(robustRange(compileFunction('sqrt(x)'), [-100, -1]), [-1, 1], 'a function with no value in the window still draws axes');
});

check('a curve is cut at the window edge, never painted over the worksheet', () => {
  const tan = sampleSegments(compileFunction('tan(x)', { angleMode: 'rad' }), { domain: [-10, 10], range: [-15, 15], samples: 240 });
  assert.ok(tan.length >= 4, `expected several branches of tan, got ${tan.length}`);
  for (const segment of tan) {
    for (const point of segment) {
      assert.ok(point.y >= -15.000001 && point.y <= 15.000001, 'a branch left the window');
      assert.equal(Number.isFinite(point.y), true);
    }
  }
  const hyperbola = sampleSegments(compileFunction('1/x'), { domain: [-10, 10], range: [-8, 8], samples: 240 });
  assert.equal(hyperbola.length, 2, 'two branches, and no stroke thrown across zero');
  const half = sampleSegments(compileFunction('sqrt(x)'), { domain: [-10, 10], range: [-4, 4], samples: 240 });
  assert.equal(half.length, 1);
  assert.ok(half[0][0].x > 0, 'the run starts where the square root exists');
  const parabola = sampleSegments(compileFunction('x^2'), { domain: [-10, 10], range: [-1, 50], samples: 240 });
  assert.equal(parabola.length, 1);
  assert.ok(parabola[0][0].y >= 49.9, 'the run opens on the top edge its wings come in through');
  assert.ok(parabola[0][parabola[0].length - 1].y >= 49.9, 'and leaves through the same edge again');
  assert.ok(Math.min(...parabola[0].map((point) => point.y)) < 0.01, 'the vertex itself is inside the window');
});

check('the sine wave fills its box and nothing outside it', () => {
  const plot = computePlot({ source: 'sin(x)', box, domain: [-10, 10], angleMode: 'rad' });
  assert.equal(plot.points.length, 2 + PLOT_SAMPLES, 'the axes box is two points and the curve follows');
  assert.deepEqual(plot.points.slice(0, 2), [{ x: 100, y: 80 }, { x: 500, y: 380 }]);
  assert.equal(plot.breaks.length, 1);
  const curve = plot.points.slice(2);
  for (const point of curve) {
    assert.ok(point.x >= 100 && point.x <= 500, 'a sample left the box horizontally');
    assert.ok(point.y >= 80 && point.y <= 380, 'a sample left the box vertically');
  }
  // y grows downward on a page, so the top of a hill is the smaller number.
  const crest = curve.reduce((best, point) => (point.y < best.y ? point : best), curve[0]);
  const trough = curve.reduce((best, point) => (point.y > best.y ? point : best), curve[0]);
  const middle = (80 + 380) / 2;
  assert.ok(middle - crest.y > 10 && trough.y - middle > 10, 'the axis has to sit inside the swings of the wave');
  assert.ok(near(middle - crest.y, trough.y - middle, 1), 'a wave drawn on a page is symmetric about its axis');
  assert.equal(plotCurvePath(plot, (x, y) => [x, -y]).includes('NaN'), false);
  assert.equal(plotAxesPath(plot, identityMap).includes('NaN'), false);
});

check('the layout the screen reads is the layout the exporter reads', () => {
  const plot = computePlot({ source: 'x^2/4', box, domain: [-10, 10] });
  const item = { tool: 'plot', points: plot.points, breaks: plot.breaks, domain: plot.domain, range: plot.range, xStep: plot.xStep, yStep: plot.yStep, expr: plot.expr };
  const layout = plotLayout(item);
  assert.deepEqual(plotBox(item), box);
  assert.equal(layout.xStep, 2);
  assert.equal(layout.xTicks.length, 10, 'every second unit from -10 to 10, without zero');
  assert.equal(layout.xTicks[0].label, '-10');
  assert.equal(layout.xTicks[layout.xTicks.length - 1].label, '10');
  assert.ok(layout.xTicks.every((tick) => tick.at.x >= 100 && tick.at.x <= 500));
  assert.ok(layout.yTicks.every((tick) => tick.at.y >= 80 && tick.at.y <= 380));
  assert.equal(layout.origin.x, 300, 'the y axis lands on the middle of a symmetric domain');
  assert.equal(layout.origin.y, 230, 'and the x axis on the middle of the range');
  const axes = plotAxesPath(item, (x, y) => [x, -y]);
  assert.equal(axes.split('M').length - 1, 2 + layout.xTicks.length + layout.yTicks.length, 'two axes and one stroke per tick');
  assert.equal(plotLabel({ expr: 'x^2/4' }), 'y = x^2/4');
  assert.equal(plotLabel({ expr: 'y = 2x' }), 'y = 2x');
  assert.equal(plotLabel({ expr: '' }), '');
  const label = plotLabelPoint(item);
  assert.ok(label.x > 100 && label.y > 80 && label.y < 380, 'the equation sits inside the frame');
});

check('a fitted parabola keeps its vertex visible', () => {
  const fit = computePlot({ source: 'x^2', box, domain: [-10, 10], fitRange: true });
  assert.ok(fit.range[0] < 0, 'the x-axis has to be inside the window for a vertex at the bottom');
  assert.ok(fit.range[1] > 50, `the curve was squashed away at ${fit.range[1]}`);
  const curve = fit.points.slice(2);
  // On a page the vertex of x^2 is the largest display y, because y grows downward.
  const vertex = curve.reduce((best, point) => (point.y > best.y ? point : best), curve[0]);
  assert.ok(Math.abs(vertex.x - 300) < 6, `the minimum should land near the centre of the box, got ${vertex.x}`);
  assert.ok(fit.yStep >= 5, 'a fitted window of ninety units does not want a tick every point');
});

check('a figure with nothing to draw still gives the screen something to hold', () => {
  const empty = computePlot({ source: 'sqrt(x)', box, domain: [-10, 10] });
  assert.ok(empty.points.length >= 2);
  assert.equal(plotCurvePath(empty, identityMap).includes('NaN'), false);
  assert.equal(plotLayout({ tool: 'plot', points: [] }), null, 'no box, no layout');
  assert.equal(plotLayout({ tool: 'plot', points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] }), null);
  assert.equal(plotAxesPath({ tool: 'plot', points: [] }, identityMap), '');
  assert.deepEqual(plotCurveSegments({ tool: 'plot', points: empty.points.slice(0, 2) }), []);
  const six = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 4 }];
  assert.equal(plotCurveSegments({ tool: 'plot', points: six, breaks: [2] }).length, 2, 'a break starts a new branch');
  assert.equal(plotCurveSegments({ tool: 'plot', points: six, breaks: [99, -3, 1.5] }).length, 1, 'junk break indexes are ignored');
  assert.equal(plotCurveSegments({ tool: 'plot', points: six }).length, 1);
  assert.deepEqual(computePlot({ source: 'x', box, domain: [5, 1] }).domain, PLOT_DEFAULT_DOMAIN, 'a reversed window falls back');
});

check('plotting in the mode the panel is in changes the picture', () => {
  const degrees = computePlot({ source: 'sin(x)', box, domain: [0, 360], angleMode: 'deg' });
  const curve = degrees.points.slice(2);
  const crest = curve.reduce((best, point) => (point.y < best.y ? point : best), curve[0]);
  assert.ok(Math.abs(crest.x - 200) < 8, `the hill of sin in degrees is at x = 90, a quarter of the way across, got ${crest.x}`);
  const radians = computePlot({ source: 'sin(x)', box, domain: [0, 2 * Math.PI], angleMode: 'rad' });
  assert.equal(radians.expr, 'sin(x)');
  assert.ok(near(radians.domain[1], 6.28, 0.01));
  assert.equal(radians.points.length, 2 + PLOT_SAMPLES);
});

// --------------------------------------------------------------------------- writing onto the page
// The panel's answers become ordinary text ink, so the placement rule is the only thing that decides whether
// a sheet ends up with a legible column of work or a pile of lines printed on each other.

const SHEET = { width: 595, height: 842 };
const LINE = 22 * TEXT_LINE_HEIGHT;
const textItem = (text, x, y, fontSize = 22) => ({ tool: 'text', text, x, y, fontSize });

check('the first answer lands inside the margin of a blank page', () => {
  const spot = nextTextSpot({ metric: SHEET, text: 'sin(30) = 0.5', fontSize: 22, existing: [] });
  assert.ok(spot.x >= 24 && spot.x <= 72, `the column starts too far from the edge: ${spot.x}`);
  assert.equal(spot.y, spot.x, 'a blank page has nothing below the first line, so both coordinates are the margin');
  assert.ok(spot.y + LINE <= SHEET.height - spot.y);
});

check('the next answer goes under the last one in the same column', () => {
  const one = nextTextSpot({ metric: SHEET, text: 'sin(30) = 0.5', fontSize: 22, existing: [] });
  const existing = [textItem('sin(30) = 0.5', one.x, one.y)];
  const two = nextTextSpot({ metric: SHEET, text: '18*4+7 = 79', fontSize: 22, existing });
  assert.equal(two.x, one.x, 'a column of worked answers is what a teacher reads');
  assert.ok(two.y >= one.y + LINE, `the second line overlaps the first: ${one.y} then ${two.y}`);
  const bounds = itemBounds(existing[0]);
  assert.ok(two.y >= bounds.y + bounds.height, 'placement uses the same box the overlay paints');
});

check('a wrapped answer is stored as the rows the page will draw', () => {
  const long = 'x = 1.4285714286'.repeat(10);
  const item = createTextLine({ pageNumber: 1, metric: SHEET, text: long });
  const lines = item.text.split('\n');
  assert.ok(lines.length >= 2, `the answer was stored unfolded in ${lines.length} row`);
  const bounds = itemBounds(item);
  assert.ok(bounds.width <= SHEET.width - 24, `the block is wider than the sheet can hold: ${bounds.width}`);
  assert.equal(bounds.height, lines.length * LINE, 'the height placement allowed is the height drawn');
  const next = nextTextSpot({ metric: SHEET, text: 'y = 2', fontSize: 22, existing: [item] });
  assert.ok(next.y >= item.y + bounds.height, `the next line was placed over the block: ${next.y} under ${item.y + bounds.height}`);
});

check('a number too long for the column is kept whole', () => {
  const lines = wrapText({ text: 'x = 0.3333333333333333 and more', fontSize: 22, maxWidth: 120 });
  assert.ok(lines.includes('0.3333333333333333'), `the digits were broken up: ${lines.join('|')}`);
  assert.equal(wrapText({ text: '   ', fontSize: 22, maxWidth: 100 }).length, 0, 'nothing to write is nothing to wrap');
});

check('a page full down the left takes the answer in the next column', () => {
  const tall = { tool: 'rectangle', points: [{ x: 0, y: 0 }, { x: 200, y: 800 }] };
  const spot = nextTextSpot({ metric: SHEET, text: 'x = 3', fontSize: 22, existing: [tall] });
  assert.ok(spot.x > 150, `the left column was used anyway at x=${spot.x}`);
  assert.ok(spot.y < 100, 'a fresh column starts at the top, not under the old ink');
  assert.ok(spot.y + LINE <= SHEET.height, 'the moved line is still wholly on the page');
});

check('a completely full page is clamped onto the sheet instead of off it', () => {
  const covered = { tool: 'rectangle', points: [{ x: 0, y: 0 }, { x: SHEET.width, y: SHEET.height }] };
  const spot = nextTextSpot({ metric: SHEET, text: 'x = 3', fontSize: 22, existing: [covered] });
  assert.ok(spot.y + LINE <= SHEET.height, `the last line ran off the bottom: y=${spot.y}`);
  assert.ok(spot.x >= 0 && spot.x + 24 <= SHEET.width, `the last line ran off the side: x=${spot.x}`);
});

check('an answer becomes ink with the shape the note tool uses', () => {
  assert.equal(createTextLine({ pageNumber: 3, metric: SHEET, text: '   ' }), null, 'a blank line is not written');
  const item = createTextLine({ pageNumber: 3, metric: SHEET, text: ' 5 m = 5000 mm ', style: { fontSize: 20, color: '#1d4ed8' }, existing: [] });
  assert.equal(item.tool, 'text');
  assert.equal(item.text, '5 m = 5000 mm', 'the page gets the sentence, not the padding');
  assert.equal(item.fontSize, 20, 'the teacher is writing in the style they chose');
  assert.equal(item.color, '#1d4ed8');
  assert.equal(item.pageNumber, 3);
  assert.ok(Number.isFinite(item.x) && Number.isFinite(item.y));
  const bounds = itemBounds(item);
  assert.ok(bounds.x + bounds.width <= SHEET.width, `the written line is clipped by the page: ${bounds.x + bounds.width}`);
});

check('an answer is not written across the question it answers', () => {
  const header = [
    { x: 60, y: 60, width: 300, height: 14 },
    { x: 60, y: 82, width: 420, height: 14 },
    { x: 60, y: 104, width: 380, height: 14 },
  ];
  const spot = nextTextSpot({ metric: SHEET, text: 'sin(30) = 0.5', fontSize: 22, existing: [], printed: header });
  const crossed = header.filter((r) => r.x < spot.x + 120 && r.x + r.width > spot.x && r.y < spot.y + LINE && r.y + r.height > spot.y);
  assert.equal(crossed.length, 0, `the answer was placed through ${crossed.length} printed line(s) at ${spot.x},${spot.y}`);
  assert.ok(spot.y + LINE <= SHEET.height, 'and it is still on the sheet');
});

check('a header across the whole page pushes the answer under it', () => {
  const full = [
    { x: 40, y: 60, width: 515, height: 14 },
    { x: 40, y: 82, width: 515, height: 14 },
    { x: 40, y: 104, width: 515, height: 14 },
  ];
  const spot = nextTextSpot({ metric: SHEET, text: 'sin(30) = 0.5', fontSize: 22, existing: [], printed: full });
  assert.ok(spot.y > 118, `the answer was written through the header at y=${spot.y}`);
  const again = nextTextSpot({ metric: SHEET, text: '18*4+7 = 79', fontSize: 22, existing: [{ tool: 'text', text: 'sin(30) = 0.5', x: spot.x, y: spot.y, fontSize: 22 }], printed: full });
  assert.ok(again.y > spot.y + LINE, 'the second answer still queues behind the first');
});

check('a column printed solid moves the answer to the free column', () => {
  const left = [{ x: 30, y: 30, width: 200, height: 700 }];
  const spot = nextTextSpot({ metric: SHEET, text: 'x = 3', fontSize: 22, existing: [], printed: left });
  assert.ok(spot.x > 200, `the answer stayed in the printed column at x=${spot.x}`);
  assert.ok(spot.y < 100, 'the free column is entered at its own top, not under the printed block');
});

check('a page that is nothing but print still gets its answer', () => {
  const dense = [];
  for (let y = 40; y < 800; y += 20) dense.push({ x: 40, y, width: 500, height: 12 });
  const spot = nextTextSpot({ metric: SHEET, text: 'x = 3', fontSize: 22, existing: [], printed: dense });
  assert.ok(Number.isFinite(spot.x) && Number.isFinite(spot.y), 'the writer never refuses a page');
  assert.ok(spot.y + LINE <= SHEET.height, `the last resort went off the sheet: y=${spot.y}`);
});

check('the printed boxes reach the ink that is committed', () => {
  const header = [{ x: 60, y: 60, width: 400, height: 14 }];
  const item = createTextLine({ pageNumber: 1, metric: SHEET, text: '5 m = 5000 mm', printed: header });
  assert.ok(item.y > 74, `the stored item was placed over the print: y=${item.y}`);
  const same = createTextLine({ pageNumber: 1, metric: SHEET, text: '5 m = 5000 mm' });
  assert.ok(same.y < item.y, 'without the text layer the rule is the old one, not a refusal');
});

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.message}`}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} scientific checks passed`);
process.exitCode = failed.length ? 1 : 0;
