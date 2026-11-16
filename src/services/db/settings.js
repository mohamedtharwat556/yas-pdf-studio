import { STORES, readAll, writeOne } from './database';

export const DEFAULT_SETTINGS = {
  language: 'en',
  touchTarget: 'comfortable',
  textScale: 'normal',
  highContrast: false,
  // Geometry aids are preferences, not document data: a board set up for one class is used that way by
  // the next, and none of it is written into the exported file.
  geometrySnap: true,
  geometryGrid: false,
  geometryGridStep: 20,
  polygonSides: 6,
  // The calculator keeps its own two preferences for the same reason: a class working in radians and four
  // significant figures is a different lesson from one working in degrees and six, and neither belongs in
  // the document file.
  calcAngleMode: 'deg',
  calcDigits: 10,
  // Palm erase screens a wide hand contact out of the writing tools. How wide "wide" is belongs to the board
  // and the teacher's grip, not to any document, so the sensitivity is a preference like the calculator's.
  palmErase: false,
  palmSensitivity: 'balanced',
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);
const PALM_ERASE_SAFETY_VERSION_KEY = 'palmEraseSafetyVersion';

// The palm wipe works by contact size. A board that reports contacts generously needs a larger threshold than
// one that reports them tightly, so the teacher picks a word here and the pixels stay in one place.
export const PALM_ERASE_LEVELS = { low: 34, balanced: 26, high: 18 };
export const PALM_ERASE_LEVEL_KEYS = Object.keys(PALM_ERASE_LEVELS);

export async function loadSettings() {
  try {
    const rows = await readAll(STORES.settings);
    const stored = {};
    for (const row of rows) {
      if (row && SETTING_KEYS.includes(row.key)) stored[row.key] = row.value;
    }

    const safetyVersion = rows.find((row) => row?.key === PALM_ERASE_SAFETY_VERSION_KEY)?.value;
    if (safetyVersion !== 1) {
      stored.palmErase = false;
      await Promise.all([
        writeOne(STORES.settings, { key: 'palmErase', value: false }),
        writeOne(STORES.settings, { key: PALM_ERASE_SAFETY_VERSION_KEY, value: 1 }),
      ]);
    }

    return { ...DEFAULT_SETTINGS, ...stored };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSetting(key, value) {
  if (!SETTING_KEYS.includes(key)) return;
  await writeOne(STORES.settings, { key, value });
}

export async function saveSettings(patch) {
  await Promise.all(Object.entries(patch).map(([key, value]) => saveSetting(key, value)));
}
