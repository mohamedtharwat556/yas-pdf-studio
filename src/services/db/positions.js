import { STORES, readAll, readOne, removeOne, writeOne } from './database';

const PREFIX = 'position:';
// "Which lesson was I in?" is a second pointer, and it is document-independent: the position above
// answers the question once a document is open, this one answers it when the reader comes back.
const LAST_OPENED_KEY = 'session:last-opened';

function keyFor(documentId) {
  return `${PREFIX}${documentId}`;
}

// A reading position is one small record per document. It shares the key/value store with the
// settings instead of getting its own object store, so persisting it never needs a schema migration.
// loadSettings() only reads its own whitelisted keys, so these rows are invisible to preferences.
export async function saveReadingPosition(documentId, position) {
  if (!documentId || !position || !Number.isFinite(position.page)) return null;
  const value = {
    documentId,
    page: Math.max(1, Math.trunc(position.page)),
    withinPage: Math.min(1, Math.max(0, Number(position.withinPage) || 0)),
    savedAt: Date.now(),
  };
  await writeOne(STORES.settings, { key: keyFor(documentId), value });
  return value;
}

export async function loadReadingPosition(documentId) {
  if (!documentId) return null;
  try {
    const row = await readOne(STORES.settings, keyFor(documentId));
    const value = row?.value;
    if (!value || !Number.isFinite(value.page) || value.page < 1) return null;
    return value;
  } catch {
    return null;
  }
}

export async function deleteReadingPosition(documentId) {
  if (!documentId) return;
  try {
    await removeOne(STORES.settings, keyFor(documentId));
  } catch {
    // A missing position is not a storage failure worth surfacing to the reader.
  }
}

export async function clearReadingPositions() {
  const rows = await readAll(STORES.settings);
  const keys = rows.filter((row) => String(row?.key || '').startsWith(PREFIX)).map((row) => row.key);
  await Promise.all(keys.map((key) => removeOne(STORES.settings, key)));
  return keys.length;
}

// Written when a document is opened, so the home screen can offer the lesson the reader was in. It
// shares the settings store with the positions above for the same reason: no schema migration.
export async function saveLastOpenedDocument(documentId) {
  if (!documentId) return null;
  const value = { documentId, at: Date.now() };
  await writeOne(STORES.settings, { key: LAST_OPENED_KEY, value });
  return value;
}

export async function loadLastOpenedDocument() {
  try {
    const row = await readOne(STORES.settings, LAST_OPENED_KEY);
    const value = row?.value;
    if (!value || !value.documentId) return null;
    return value;
  } catch {
    return null;
  }
}

export async function clearLastOpenedDocument() {
  try {
    await removeOne(STORES.settings, LAST_OPENED_KEY);
  } catch {
    // Losing the pointer only costs the reader one tap; it is not a failure worth reporting.
  }
}
