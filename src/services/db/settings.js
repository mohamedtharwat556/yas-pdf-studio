import { STORES, readAll, writeOne } from './database';

// A classroom board is a wide touch screen read from across the room: its buttons start large. A laptop or
// a desktop screen keeps the comfortable size. Only the first run reads this; a teacher's choice wins after.
function defaultTouchTarget() {
  try {
    const touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
    const wide = typeof screen !== 'undefined' && Math.max(screen.width, screen.height) >= 1600;
    return touch && wide ? 'large' : 'comfortable';
  } catch {
    return 'comfortable';
  }
}

export const DEFAULT_SETTINGS = {
  // The studio is made for Arabic-speaking classrooms, so it opens in Arabic; English is one tap away.
  language: 'ar',
  touchTarget: defaultTouchTarget(),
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
  // Always on: a teacher wipes with the palm the way they would on any board, without finding a setting.
  palmErase: true,
  palmSensitivity: 'balanced',
  // The back of a stylus is a second tip, and what it does belongs to the teacher's hand rather than to
  // any document. By default it writes in the pen's second colour, so flipping a black pen over lays down
  // green without breaking the lesson to pick a swatch; a teacher who would rather have an eraser at that
  // end says so once and it stays that way.
  penBackAction: 'color',
  // The eraser is a circle the teacher sizes: a fingertip for one wrong letter, a whole hand for the board.
  // The same size is the smallest the palm will wipe with, and a wider hand widens it further.
  eraserSize: 'medium',
  // Active pens tell the system which end is touching through the eraser button. Most classroom boards
  // (infrared, InGlass) do not: both ends of the pen arrive as a touch, and only their size tells them
  // apart. `size` reads the contact instead, against a threshold the teacher measures once in Settings.
  penTipDetect: 'button',
  penTipSize: 0,
  // A bare finger writes by default; 'pan' leaves writing to the pen and lets the finger move the page.
  fingerMode: 'write',
  // Shape assist straightens a rough line and squares up a rough box as the pen lifts. It is off until the
  // teacher turns it on, because handwriting must never be second-guessed by surprise.
  shapeAssist: false,
  // The board's paper: plain, lined, squared, dotted, an Arabic handwriting copybook or a pair of axes.
  boardBackground: 'plain',
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);

// Same shape as PALM_ERASE_LEVELS: a short list of answers the settings screen turns into a segmented
// control, so the stored value and the wording shown for it can never drift apart.
export const PEN_BACK_ACTIONS = ['color', 'eraser', 'highlighter'];
export const PEN_TIP_DETECTS = ['button', 'size'];
export const FINGER_MODES = ['write', 'pan'];

// Eraser radii in screen pixels, so the circle under the hand is the same size at every zoom level.
export const ERASER_SIZES = { small: 8, medium: 16, large: 28, xlarge: 44 };
export const ERASER_SIZE_KEYS = Object.keys(ERASER_SIZES);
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
    // Version 2 turns palm erase on for every board, including ones that had it switched off before.
    if (safetyVersion !== 2) {
      stored.palmErase = true;
      await Promise.all([
        writeOne(STORES.settings, { key: 'palmErase', value: true }),
        writeOne(STORES.settings, { key: PALM_ERASE_SAFETY_VERSION_KEY, value: 2 }),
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
