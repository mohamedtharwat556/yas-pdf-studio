import { isNativeShell } from '../device/deviceProfile.js';

// Printing is the export that never reaches the disk. The flattened file the teacher already knows from
// Export is handed to the platform's own print dialog instead of the downloads folder, so the sheet on
// paper and the exported copy are the same drawing, ink included.
//
// A PDF is printed by the viewer the platform already ships, so the file is shown to it in a frame kept
// off-screen and given no size. The viewer is the only thing that knows about paper size, orientation and
// the printer the room actually has; asking it to print is what makes "Print" mean the same here as it
// does in any other program.
export function canPrint() {
  // A tablet's WebView has no PDF renderer at all, so a print command there would open nothing. The
  // teacher is pointed at Export instead, which already hands the file to whatever app on the device can
  // print it.
  return !isNativeShell();
}

export function printBlob(blob) {
  return new Promise((resolve, reject) => {
    if (!blob) {
      reject(printFailure('nothing'));
      return;
    }
    if (!canPrint() || typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      reject(printFailure('unsupported'));
      return;
    }

    let settled = false;
    const url = URL.createObjectURL(blob);
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('tabindex', '-1');
    Object.assign(frame.style, {
      position: 'fixed',
      insetInlineEnd: '0',
      bottom: '0',
      width: '0',
      height: '0',
      border: '0',
      opacity: '0',
      pointerEvents: 'none',
    });

    // The frame is torn down on a delay rather than on the spot: revoking the URL while the viewer is still
    // reading it is exactly what turns a print job into a blank page.
    const teardown = () => {
      setTimeout(() => {
        frame.remove();
        URL.revokeObjectURL(url);
      }, 60000);
    };

    const fail = (code) => {
      if (settled) return;
      settled = true;
      teardown();
      reject(printFailure(code));
    };

    frame.onload = () => {
      if (settled) return;
      try {
        const view = frame.contentWindow;
        if (!view || typeof view.print !== 'function') throw new Error('no print command');
        settled = true;
        view.focus();
        view.print();
        teardown();
        resolve(true);
      } catch {
        fail('blocked');
      }
    };
    frame.onerror = () => fail('load');
    frame.src = url;
    document.body.appendChild(frame);
  });
}

function printFailure(code) {
  const error = new Error('Printing could not be started on this device.');
  error.code = `print:${code}`;
  return error;
}

export default printBlob;
