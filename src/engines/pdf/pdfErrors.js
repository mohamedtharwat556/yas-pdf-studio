// Byte normalisation and error classification for PDF sources. They live apart from `pdfEngine.js`
// because that module imports PDF.js and its worker: the export path needs these helpers without paying
// for the renderer, and a DOM-free module is also the part the Node checks can import.
export const DOC_ERROR = {
  CORRUPTED: 'corrupted',
  PASSWORD_REQUIRED: 'passwordRequired',
  WRONG_PASSWORD: 'wrongPassword',
  CANCELLED: 'cancelled',
  UNSUPPORTED: 'unsupported',
  UNKNOWN: 'unknown',
};

export class DocumentLoadError extends Error {
  constructor(code, message, cause = null) {
    super(message);
    this.name = 'DocumentLoadError';
    this.code = code;
    this.cause = cause;
  }
}

export function classifyError(error) {
  const name = error?.name || '';
  const message = error?.message || 'Unknown PDF error';
  if (name === 'InvalidPDFException') return new DocumentLoadError(DOC_ERROR.CORRUPTED, message, error);
  if (name === 'MissingPDFException') return new DocumentLoadError(DOC_ERROR.CORRUPTED, message, error);
  if (name === 'UnexpectedResponseException') return new DocumentLoadError(DOC_ERROR.UNKNOWN, message, error);
  if (name === 'PasswordException') {
    // PDF.js stamps a numeric PasswordResponses code on the exception (1 = none given, 2 = incorrect),
    // so comparing it to a string label would report every wrong password as "password required".
    const incorrect = error?.code === 2 || error?.code === 'INCORRECT_PASSWORD';
    return new DocumentLoadError(incorrect ? DOC_ERROR.WRONG_PASSWORD : DOC_ERROR.PASSWORD_REQUIRED, message, error);
  }
  if (name === 'RenderingCancelledException' || name === 'AbortException') {
    return new DocumentLoadError(DOC_ERROR.CANCELLED, message, error);
  }
  return new DocumentLoadError(DOC_ERROR.UNKNOWN, message, error);
}

export function classifyLoadFailure(error) {
  return classifyError(error);
}

export function classifyRenderFailure(error) {
  const classified = classifyError(error);
  return { code: classified.code, message: classified.message };
}

export async function toBytes(source) {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (source instanceof Blob) return new Uint8Array(await source.arrayBuffer());
  throw new DocumentLoadError(DOC_ERROR.UNSUPPORTED, 'A Blob, ArrayBuffer or Uint8Array is required to open a PDF.');
}

export async function readSourceBytes(source) {
  return toBytes(source);
}
