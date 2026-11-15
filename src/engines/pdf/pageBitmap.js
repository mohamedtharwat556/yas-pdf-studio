import { DEFAULT_MAX_DEVICE_PIXELS, readDevicePixelRatio } from './pdfRenderer';
import { normalizeRotation } from '../pages/sheetModel';

// A page the reader added has no file behind it: a blank sheet is paint and nothing else, and a picture
// is drawn straight into the same canvas a PDF page would have been drawn into. Doing it here keeps the
// rest of the viewer honest — the stack, the rail, the zoom and the ink layer only ever see a canvas of
// the right size, and never ask which of the two kinds of page they are standing on.

// A picture is measured the way a browser measures any image: in pixels. A page is measured in points,
// and 96 pixels to the inch is what the screen means by a pixel, so the same picture keeps the same
// physical size on the sheet as it had in the file it came from.
export const POINTS_PER_PIXEL = 72 / 96;

export const BLANK_PAGE_COLOR = '#ffffff';

// Reads a picture the reader picked and hands back the size of the page it will become, in points.
export function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No picture was given'));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    const done = (result, error) => {
      URL.revokeObjectURL(url);
      if (error) reject(error);
      else resolve(result);
    };
    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (!(width > 0) || !(height > 0)) {
        done(null, new Error('The picture reports no size'));
        return;
      }
      done({
        blob: file,
        type: file.type || 'image/*',
        naturalWidth: width,
        naturalHeight: height,
        width: width * POINTS_PER_PIXEL,
        height: height * POINTS_PER_PIXEL,
      });
    };
    image.onerror = () => done(null, new Error('The picture could not be read'));
    image.src = url;
  });
}

export function loadBitmap(url) {
  return new Promise((resolve, reject) => {
    if (!url) {
      reject(new Error('No picture to draw'));
      return;
    }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The stored picture could not be drawn'));
    image.src = url;
  });
}

// The turn, written as the canvas transform that carries an upright page into the frame on screen. Both
// frames are in points, so the picture is always drawn at its own size and the whole placement is the
// transform's business.
function turnMatrix(rotation, width, height, unit) {
  switch (normalizeRotation(rotation)) {
    case 90:
      return [0, unit, -unit, 0, unit * height, 0];
    case 180:
      return [-unit, 0, 0, -unit, unit * width, unit * height];
    case 270:
      return [0, -unit, unit, 0, 0, unit * width];
    default:
      return [unit, 0, 0, unit, 0, 0];
  }
}

// Draws one added page into a canvas: white paper for a blank sheet, the picture for a picture page.
// `metric` is the page's own size in points, the way a measured page reports itself, so the canvas comes
// out the same size the stack already laid out.
export function paintBitmap({
  canvas,
  image = null,
  metric,
  rotation = 0,
  scale = 1,
  dpr = readDevicePixelRatio(),
  maxDevicePixels = DEFAULT_MAX_DEVICE_PIXELS,
  blank = false,
}) {
  const width = Number(metric?.width) || 0;
  const height = Number(metric?.height) || 0;
  if (!canvas || !(width > 0) || !(height > 0)) return null;
  const turns = normalizeRotation(rotation);
  const standing = turns === 90 || turns === 270;
  const cssWidth = Math.max(1, (standing ? height : width) * scale);
  const cssHeight = Math.max(1, (standing ? width : height) * scale);
  let ratio = Math.max(1, dpr);
  if (cssWidth * ratio * cssHeight * ratio > maxDevicePixels) {
    ratio = Math.max(1, Math.sqrt(maxDevicePixels / (cssWidth * cssHeight)));
  }
  canvas.width = Math.max(1, Math.floor(cssWidth * ratio));
  canvas.height = Math.max(1, Math.floor(cssHeight * ratio));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = BLANK_PAGE_COLOR;
  context.fillRect(0, 0, cssWidth, cssHeight);
  if (!blank && image) {
    // The device ratio rides on the same transform: the drawing is placed in points and the canvas is
    // backed at device resolution, so the picture is sharp on a retina board and correct on any other.
    const unit = scale * ratio;
    const [a, b, c, d, e, f] = turnMatrix(turns, width, height, unit);
    context.setTransform(a, b, c, d, e, f);
    context.drawImage(image, 0, 0, width, height);
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  return { cssWidth, cssHeight, ratio, capped: ratio < Math.max(1, dpr) };
}
