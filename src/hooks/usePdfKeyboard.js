import { useEffect, useRef } from 'react';

const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];

// The keys that belong to the sheet rather than to the ink: every one of them is a way of looking at the
// document — moving it, zooming it, searching it, hanging its chrome — and none of them means anything
// while a board is laid over it.
const VIEWER_KEYS = new Set([
  'ArrowDown',
  'PageDown',
  ' ',
  'ArrowUp',
  'PageUp',
  'Home',
  'End',
  '+',
  '=',
  '-',
  '_',
  '0',
  'w',
  'W',
  'p',
  'P',
  'f',
  'F',
  's',
  'S',
  '/',
  't',
  'T',
  'h',
  'H',
]);

function isTypingTarget(node) {
  if (!node || !node.tagName) return false;
  if (node.isContentEditable) return true;
  return TYPING_TAGS.includes(node.tagName);
}

export default function usePdfKeyboard(handlers, { enabled = true, dir = 'ltr', sheetOnly = false } = {}) {
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    if (!enabled) return undefined;

    const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const backward = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';

    const call = (name, event, argument) => {
      const handler = handlersRef.current[name];
      if (!handler) return false;
      event.preventDefault();
      handler(argument);
      return true;
    };

    const onKeyDown = (event) => {
      const chord = event.ctrlKey || event.metaKey || event.altKey;

      // A board is laid over the sheet, not over the keyboard. Undo and redo still belong to the hand that
      // is writing, and so does every tool key, but nothing here may move, zoom or search a document the
      // teacher cannot see — coming back to a different page than the one they left is the one thing the
      // board promises will not happen.
      if (sheetOnly) {
        const key = event.key;
        const keepsHistory =
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !isTypingTarget(event.target) &&
          (key === 'z' || key === 'Z' || key === 'y' || key === 'Y');
        if (!keepsHistory && (chord || VIEWER_KEYS.has(key) || key === forward || key === backward)) return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'f' || event.key === 'F')) {
        call('search', event);
        return;
      }
      if (event.key === 'Escape') {
        call('escape', event);
        return;
      }
      // Undo and redo are the one chord that must reach the ink layer, but a caret in a field belongs to
      // the browser's own text history, so typing wins over the shortcut.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !isTypingTarget(event.target)) {
        const key = event.key.toLowerCase();
        if (key === 'y') {
          call('redo', event);
          return;
        }
        if (key === 'z') {
          call(event.shiftKey ? 'redo' : 'undo', event);
          return;
        }
      }
      if (chord) return;
      if (isTypingTarget(event.target)) return;

      if (event.shiftKey && event.key === ' ') {
        call('scrollBackward', event);
        return;
      }

      switch (event.key) {
        // Page keys step the viewport so a zoomed-in page stays fully reachable by keyboard;
        // the arrows step whole pages.
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
          call('scrollForward', event);
          break;
        case 'ArrowUp':
        case 'PageUp':
          call('scrollBackward', event);
          break;
        case forward:
          call('next', event);
          break;
        case backward:
          call('previous', event);
          break;
        case 'Home':
          call('first', event);
          break;
        case 'End':
          call('last', event);
          break;
        case '+':
        case '=':
          call('zoomIn', event);
          break;
        case '-':
        case '_':
          call('zoomOut', event);
          break;
        case '0':
          call('actualSize', event);
          break;
        case 'w':
        case 'W':
          call('fitWidth', event);
          break;
        case 'p':
        case 'P':
          call('fitPage', event);
          break;
        case 'f':
        case 'F':
          call('fullscreen', event);
          break;
        case 's':
        case 'S':
        case '/':
          call('search', event);
          break;
        case 't':
        case 'T':
          call('thumbnails', event);
          break;
        case 'h':
        case 'H':
          call('chrome', event);
          break;
        case 'Delete':
        case 'Backspace':
          call('deleteSelected', event);
          break;
        // Ink tool keys avoid the viewer shortcuts above: v select, b pen, m highlighter, l line,
        // r rectangle, o ellipse, a arrow, n note, e eraser.
        case 'v':
        case 'V':
          call('tool', event, 'select');
          break;
        case 'b':
        case 'B':
          call('tool', event, 'pen');
          break;
        case 'm':
        case 'M':
          call('tool', event, 'highlighter');
          break;
        case 'l':
        case 'L':
          call('tool', event, 'line');
          break;
        case 'r':
        case 'R':
          call('tool', event, 'rectangle');
          break;
        case 'o':
        case 'O':
          call('tool', event, 'ellipse');
          break;
        case 'a':
        case 'A':
          call('tool', event, 'arrow');
          break;
        case 'n':
        case 'N':
          call('tool', event, 'text');
          break;
        case 'e':
        case 'E':
          call('tool', event, 'eraser');
          break;
        // Geometry keys are the letters the viewer leaves free: g angle, x polygon, u parallel,
        // d perpendicular, k bisector, i midpoint, c ruler, q protractor.
        case 'g':
        case 'G':
          call('tool', event, 'angle');
          break;
        case 'x':
        case 'X':
          call('tool', event, 'polygon');
          break;
        case 'u':
        case 'U':
          call('tool', event, 'parallel');
          break;
        case 'd':
        case 'D':
          call('tool', event, 'perpendicular');
          break;
        case 'k':
        case 'K':
          call('tool', event, 'bisector');
          break;
        case 'i':
        case 'I':
          call('tool', event, 'midpoint');
          break;
        case 'c':
        case 'C':
          call('tool', event, 'ruler');
          break;
        case 'q':
        case 'Q':
          call('tool', event, 'protractor');
          break;
        // y opens the scientific panel: it is the last letter none of the viewer or the tools claims.
        case 'y':
        case 'Y':
          call('calculator', event);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dir, enabled, sheetOnly]);
}
