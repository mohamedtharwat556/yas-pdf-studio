import { PDFDocument, PDFHexString, StandardFonts } from 'pdf-lib';
import { readSourceBytes, classifyLoadFailure } from '../pdf/pdfErrors.js';
import { createPageFrame, itemsByPage } from './pageSpace.js';
import { paintShape } from './inkPaint.js';
import { paintText, angleLabelVector, plotTextVector, exportMode } from './textPaint.js';
import { dominantLanguage, readSourceLanguage, normalizeLanguageTag } from './language.js';
import { rasterizeText } from './canvasRaster.js';

export const EXPORT_PRODUCER = 'YAS PDF Studio';

// A flattened file is written by copying the original and appending ink to it, never by rebuilding pages:
// the fonts, images, form fields and links a worksheet already has stay exactly as they were, and the
// teacher's marks arrive as a new content layer on top.
export async function exportAnnotatedPdf({ source, items = [], documentName = '', fallbackLanguage = 'en-US', onProgress = null, includeInk = true }) {
  const started = Date.now();
  const warnings = [];
  let bytes;
  try {
    bytes = await readSourceBytes(source);
  } catch (error) {
    throw exportFailure('source', error);
  }

  let pdfDoc;
  try {
    pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (error) {
    throw exportFailure('load', error);
  }
  // `ignoreEncryption` buys the structure, not the words inside it: every stream of a protected file is
  // still ciphertext and the saved copy keeps the /Encrypt dictionary, so a teacher who pressed Export on
  // one was handed a file that looked saved and was not the document on screen. The library can be reached
  // with such a file already in the local library, so the refusal belongs here, before a byte is written.
  if (pdfDoc.isEncrypted) {
    const refusal = new Error('This PDF is protected, so its pages cannot be copied.');
    refusal.name = 'EncryptedPDFError';
    throw exportFailure('load', refusal);
  }

  const pageCount = pdfDoc.getPageCount();
  const layers = itemsByPage(items);
  const stats = { pages: pageCount, inkedPages: 0, shapes: 0, vectorLines: 0, rasterLines: 0 };

  let helvetica = null;
  // A measured angle and a plotted graph both print their numbers as text, so the standard font is needed
  // for either exactly as it is for a note — and for no other ink.
  const needsFont = includeInk && Array.from(layers.values()).some((list) =>
    list.some((item) => (item.tool === 'text' && exportMode(item) === 'vector') || item.tool === 'angle' || item.tool === 'plot')
  );
  if (needsFont) {
    try {
      helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
    } catch (error) {
      warnings.push({ code: 'font', message: error?.message || 'Standard font unavailable' });
    }
  }

  // Only paint ink if includeInk is true
  if (includeInk) {
    for (const [pageNumber, list] of layers) {
      if (pageNumber < 1 || pageNumber > pageCount) {
        warnings.push({ code: 'page', message: `Page ${pageNumber} is not in this file`, pageNumber });
        continue;
      }
      const page = pdfDoc.getPage(pageNumber - 1);
      const frame = createPageFrame(page);
      let painted = 0;
      for (const item of list) {
        try {
          if (item.tool === 'text') {
            const result = await paintText(page, item, frame, { pdfDoc, font: helvetica, rasterize: rasterizeText });
            if (result.mode === 'vector') stats.vectorLines += result.lines;
            else stats.rasterLines += result.lines;
            if (result.lines > 0) painted += 1;
          } else if (item.tool === 'angle') {
            if (!paintShape(page, item, frame)) continue;
            painted += 1;
            if (helvetica) stats.vectorLines += angleLabelVector(page, item, frame, helvetica);
            else warnings.push({ code: 'font', message: 'An angle number could not be written', pageNumber, tool: item.tool });
          } else if (item.tool === 'plot') {
            if (!paintShape(page, item, frame)) continue;
            painted += 1;
            if (helvetica) stats.vectorLines += plotTextVector(page, item, frame, helvetica);
            else warnings.push({ code: 'font', message: 'A graph number could not be written', pageNumber, tool: item.tool });
          } else if (paintShape(page, item, frame)) {
            painted += 1;
          }
        } catch (error) {
          // One unreadable note must not cost the teacher the whole export, but it must not vanish quietly.
          warnings.push({ code: 'item', message: error?.message || 'An item could not be drawn', pageNumber, tool: item.tool });
        }
      }
      stats.shapes += painted;
      if (painted > 0) stats.inkedPages += 1;
      if (onProgress) onProgress({ done: pageNumber, total: pageCount });
    }
  }

  const language = applyLanguage(pdfDoc, { layers, documentName, fallbackLanguage, warnings });

  try {
    pdfDoc.setProducer(EXPORT_PRODUCER);
    assignDocumentId(pdfDoc, warnings);
    const out = await pdfDoc.save({ useObjectStreams: true });
    return {
      blob: new Blob([out], { type: 'application/pdf' }),
      bytes: out,
      language,
      stats: { ...stats, ms: Date.now() - started, bytes: out.byteLength, warnings },
    };
  } catch (error) {
    throw exportFailure('save', error);
  }
}

// The file's own /Lang wins: a French worksheet stays French however the teacher annotates it. When it
// says nothing, the language is decided from what is on the page, and the export writes the tag so a
// screen reader, a search index and Acrobat's spellchecker all switch to the right dictionary.
function applyLanguage(pdfDoc, { layers, documentName, fallbackLanguage, warnings }) {
  const source = readSourceLanguage(pdfDoc);
  if (source) return source;
  const texts = [];
  for (const list of layers.values()) {
    for (const item of list) if (item.tool === 'text') texts.push(item.text);
  }
  const detected = dominantLanguage({ name: documentName, texts, fallback: fallbackLanguage });
  try {
    pdfDoc.setLanguage(detected);
  } catch (error) {
    warnings.push({ code: 'language', message: error?.message || 'Language could not be written' });
  }
  return normalizeLanguageTag(detected);
}

// A marked worksheet is a different document from the clean one, and the library recognises files by their
// /ID: leaving the original identifier in place made the export land back on the entry it came from, so the
// teacher could not keep both versions and the copy appeared to still be overlay ink.
function assignDocumentId(pdfDoc, warnings) {
  try {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
    const value = PDFHexString.of(hex);
    pdfDoc.context.trailerInfo.ID = pdfDoc.context.obj([value, value]);
  } catch (error) {
    warnings.push({ code: 'id', message: error?.message || 'A new document identifier could not be written' });
  }
}

function exportFailure(stage, error) {
  // pdf-lib refuses a file it cannot decrypt, and that answer has to reach the teacher as a sentence,
  // not as a stack trace: the viewer already knows how to say "this PDF is protected".
  const encrypted = (error?.name || '').includes('Encrypted');
  const classified = classifyLoadFailure(error);
  const failure = new Error(error?.message || 'PDF export failed');
  failure.stage = stage;
  failure.code = encrypted ? 'passwordRequired' : classified?.code || 'unknown';
  failure.cause = error;
  return failure;
}

export default exportAnnotatedPdf;
