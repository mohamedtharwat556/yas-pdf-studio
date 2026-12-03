// One flag shared by the viewer and the ink layer: while two fingers are zooming the page, no stroke may
// start or grow under them. The viewer sets it and announces the start on the window; the ink layer drops
// whatever the first finger had begun, because that finger was the start of a pinch, not of a line.
export const pinchState = { active: false };

export const INK_CANCEL_EVENT = 'yas:ink-cancel';

export function cancelInkGestures() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(INK_CANCEL_EVENT));
}
