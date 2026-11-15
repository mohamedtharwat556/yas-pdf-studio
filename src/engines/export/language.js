import { PDFName, PDFString, PDFHexString } from 'pdf-lib';

// "Which language is this PDF in?" is not a setting the teacher can find, and a wrong answer is worse
// than none: a screen reader, a search index and Acrobat's own spellchecker all switch dictionary and
// reading direction from the /Lang entry, and an Arabic sheet declared as English is read left-to-right
// letter by letter. So the export decides the language from what is actually on the page.

const RTL = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFBFF\uFE70-\uFEFF]/;
// Arabic-Indic digits belong to the Arabic script but not to one language: a worksheet of sums would be
// declared Arabic from its numbers alone. Only letters may decide a language.
const LETTER = /\p{L}/u;
const SCRIPT_ARABIC = /\p{Script=Arabic}/u;
const SCRIPT_LATIN = /\p{Script=Latin}/u;

// Standard PDF fonts carry the WinAnsi repertoire. Anything outside it — Arabic, Cyrillic, curly quotes,
// emoji — cannot be encoded, and drawing it anyway produces boxes or question marks. Those notes go to
// the shaped-raster path instead, which is what "a real language" means for a PDF without an embedded font.
const WIN_ANSI = /^[\u0020-\u007E\u00A0-\u00FF]*$/;

export function countLetters(text) {
  const source = String(text || '');
  let arabic = 0;
  let latin = 0;
  for (const char of source) {
    if (!LETTER.test(char)) continue;
    if (SCRIPT_ARABIC.test(char)) arabic += 1;
    else if (SCRIPT_LATIN.test(char)) latin += 1;
  }
  return { arabic, latin };
}

export function isRtlText(text) {
  return RTL.test(String(text || ''));
}

export function isWinAnsiText(text) {
  const source = String(text || '');
  return source.length > 0 && WIN_ANSI.test(source);
}

// A note is only vector text when every line survives WinAnsi: one accented Latin word in an Arabic note
// must not split the sentence across two rendering paths.
export function textNeedsRaster(item) {
  const lines = String(item?.text || '').split('\n');
  return !lines.every((line) => line.trim() === '' || isWinAnsiText(line));
}

export function normalizeLanguageTag(tag) {
  const raw = String(tag || '').trim();
  if (!raw) return '';
  const parts = raw.split('-');
  const base = parts[0].toLowerCase();
  if (base === 'ar') return parts.length > 1 ? raw : 'ar-EG';
  if (base === 'en') return parts.length > 1 ? raw : 'en-US';
  if (base === 'he') return parts.length > 1 ? raw : 'he-IL';
  return raw;
}

export function readSourceLanguage(pdfDoc) {
  try {
    const entry = pdfDoc.catalog?.get?.(PDFName.of('Lang'));
    if (!entry) return '';
    if (entry instanceof PDFString || entry instanceof PDFHexString) return normalizeLanguageTag(entry.decodeText());
  } catch {
    // A malformed /Lang must not stop an export; the document simply gets the language we infer.
  }
  return '';
}

export function dominantLanguage({ name = '', texts = [], fallback = 'en-US' } = {}) {
  let arabic = 0;
  let latin = 0;
  for (const source of texts) {
    const counted = countLetters(source);
    arabic += counted.arabic;
    latin += counted.latin;
  }
  // A filename is a weak signal — whoever scanned the file chose it, not the teacher writing on it — so it
  // is consulted only when the ink itself carries no letters at all. Counting both together let
  // 'Unit3-Worksheet.pdf' outvote an Arabic lesson and declare an Arabic sheet as English.
  if (arabic === 0 && latin === 0) {
    const counted = countLetters(name);
    arabic = counted.arabic;
    latin = counted.latin;
  }
  if (arabic === 0 && latin === 0) return normalizeLanguageTag(fallback) || 'en-US';
  return arabic >= latin ? 'ar-EG' : 'en-US';
}

export function readingDirection(text) {
  return isRtlText(text) ? 'rtl' : 'ltr';
}

export default {
  countLetters,
  isRtlText,
  isWinAnsiText,
  textNeedsRaster,
  normalizeLanguageTag,
  readSourceLanguage,
  dominantLanguage,
  readingDirection,
};
