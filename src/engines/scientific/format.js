import { CALC_ERROR_KEYS, CalcError } from './errors.js';

// A result that lands on a worksheet is written into the PDF as selectable text (Phase 04), and the standard
// PDF fonts encode WinAnsi only. That rules out the friendly typographic characters: no U+2212 minus, no
// Arabic-Indic digits, no thousands separator from Intl for Arabic — those would all be pushed into the
// raster path and stop being searchable. So this file produces plain ASCII and the interface adds its own
// localisation around it.
const HIGH_EXPONENT = 1e10;
const LOW_EXPONENT = 1e-7;

function clampDigits(digits) {
  const wanted = Math.round(Number(digits));
  if (!Number.isFinite(wanted)) return 10;
  return Math.max(2, Math.min(15, wanted));
}

// One rounding to the requested significance is what makes 0.1 + 0.2 answer 0.3: the binary product is
// 0.30000000000000004 and a board never wants to show that.
export function significant(value, digits = 10) {
  const number = Number(value);
  if (!Number.isFinite(number)) return number;
  const rounded = Number(number.toPrecision(clampDigits(digits)));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function trimZeros(text) {
  if (!text.includes('.')) return text;
  return text.replace(/0+$/, '').replace(/\.$/, '');
}

function groupThousands(text) {
  const [sign, body] = text.startsWith('-') ? ['-', text.slice(1)] : ['', text];
  const [whole, fraction] = body.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${fraction === undefined ? '' : `.${fraction}`}`;
}

function exponentForm(value, digits) {
  const text = value.toExponential(Math.max(1, digits - 1));
  const [mantissa, power] = text.split(/e/i);
  const sign = power.startsWith('-') ? '-' : '+';
  const exponent = String(Math.abs(Number(power)));
  return `${trimZeros(mantissa)}e${sign}${exponent}`;
}

export function formatNumber(value, { digits = 10, grouping = true } = {}) {
  const number = significant(value, digits);
  if (Number.isNaN(number)) throw new CalcError(CALC_ERROR_KEYS.domain);
  if (!Number.isFinite(number)) throw new CalcError(CALC_ERROR_KEYS.overflow);
  const size = clampDigits(digits);
  const abs = Math.abs(number);
  if (abs !== 0 && (abs >= HIGH_EXPONENT || abs < LOW_EXPONENT)) return exponentForm(number, size);
  const plain = trimZeros(fixedString(number, size));
  return grouping ? groupThousands(plain) : plain;
}

// Number#toString switches to exponential notation below 1e-6, which would fight the exponent cutoff above,
// so the sub-microsecond band is expanded by hand and stays readable on a projected sheet.
function fixedString(number, digits) {
  if (number !== 0 && Math.abs(number) < 1e-6) return number.toFixed(Math.min(18, digits + 6)).replace(/0+$/, '');
  return String(number);
}

export function formatPercent(value, { digits = 6 } = {}) {
  return `${formatNumber(value, { digits, grouping: false })}%`;
}

// Axis numbers have to stay short enough to print beside a tick mark, and they are never grouped.
export function formatTick(value) {
  const number = significant(value, 6);
  if (!Number.isFinite(number)) return '';
  if (number !== 0 && (Math.abs(number) >= 1e9 || Math.abs(number) < 1e-4)) {
    return exponentForm(number, 4).replace('e+', 'E');
  }
  return trimZeros(String(number));
}

export default { significant, formatNumber, formatPercent, formatTick };
