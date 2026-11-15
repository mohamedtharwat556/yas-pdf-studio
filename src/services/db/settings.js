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
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);

export async function loadSettings() {
  try {
    const rows = await readAll(STORES.settings);
    const stored = {};
    for (const row of rows) {
      if (row && SETTING_KEYS.includes(row.key)) stored[row.key] = row.value;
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
