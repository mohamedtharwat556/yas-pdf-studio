// Recording a lesson: what is on the board, with the teacher's voice, into one video file the class can
// watch later. Two ways in, chosen by what the platform can do:
//
//  • The desktop shell captures its own window (the main process answers the capture request with this
//    window and nothing else), so the calculator, the timer and every panel are in the video.
//  • Everywhere else — the Android tablet above all, whose WebView has no screen capture — the board is
//    painted frame by frame into a canvas: the page bitmaps as they are, the ink as the SVG it is drawn
//    with. That canvas is the video.
//
// Nothing leaves the device: the file is handed to the same save path as an exported PDF.

const FPS = 12;
const MAX_WIDTH = 1600;

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  const options = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  return options.find((type) => MediaRecorder.isTypeSupported?.(type)) || '';
}

export function recordingSupported() {
  return typeof MediaRecorder !== 'undefined' && pickMimeType() !== null && typeof HTMLCanvasElement !== 'undefined';
}

function isDesktopShell() {
  return typeof window !== 'undefined' && Boolean(window.yasDesktop?.captureWindow);
}

async function windowStream() {
  // The desktop shell picks the source itself, so no picker is shown to the teacher.
  return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 24 }, audio: false });
}

// Each SVG on the board is turned into a picture asynchronously; the compositor always draws the latest one
// that is ready, so a slow decode costs a frame of lag, never a frozen video.
function svgPainter() {
  const cache = new WeakMap();
  return (svg, width, height) => {
    let entry = cache.get(svg);
    if (!entry) {
      entry = { image: null, busy: false };
      cache.set(svg, entry);
    }
    if (!entry.busy) {
      entry.busy = true;
      const clone = svg.cloneNode(true);
      clone.setAttribute('width', String(width));
      clone.setAttribute('height', String(height));
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
      const image = new Image();
      image.onload = () => {
        entry.image = image;
        entry.busy = false;
        URL.revokeObjectURL(url);
      };
      image.onerror = () => {
        entry.busy = false;
        URL.revokeObjectURL(url);
      };
      image.src = url;
    }
    return entry.image;
  };
}

function compositorStream(getRoot) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const paintSvg = svgPainter();
  const draw = () => {
    const root = getRoot();
    if (!root) return;
    const frame = root.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_WIDTH / Math.max(1, frame.width));
    const width = Math.max(2, Math.round(frame.width * ratio));
    const height = Math.max(2, Math.round(frame.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = '#eef1f5';
    context.fillRect(0, 0, width, height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Page bitmaps, the board's paper and the ink, in the order the page stacks them.
    for (const node of root.querySelectorAll('canvas, svg.ink__svg, svg.ws__board-paper, img')) {
      const box = node.getBoundingClientRect();
      if (box.bottom < frame.top || box.top > frame.bottom || box.width < 1 || box.height < 1) continue;
      const x = box.left - frame.left;
      const y = box.top - frame.top;
      try {
        if (node instanceof HTMLCanvasElement || node instanceof HTMLImageElement) {
          context.drawImage(node, x, y, box.width, box.height);
        } else {
          if (node.classList.contains('ws__board-paper')) {
            context.fillStyle = '#ffffff';
            context.fillRect(x, y, box.width, box.height);
          }
          const image = paintSvg(node, box.width, box.height);
          if (image) context.drawImage(image, x, y, box.width, box.height);
        }
      } catch {
        // A canvas that is mid-repaint is skipped for one frame.
      }
    }
  };
  draw();
  const timer = setInterval(draw, 1000 / FPS);
  const stream = canvas.captureStream(FPS);
  return { stream, stop: () => clearInterval(timer) };
}

// Starts a recording and answers a controller: `stop()` resolves with the finished video, `voice` says
// whether the microphone joined. A microphone that is refused does not stop the recording — the board is
// still worth having — and the caller tells the teacher it is silent.
export async function startLessonRecording({ getRoot, withVoice = true } = {}) {
  if (!recordingSupported()) throw new Error('recording-unsupported');
  let video = null;
  let stopCompositor = () => {};
  if (isDesktopShell() && navigator.mediaDevices?.getDisplayMedia) {
    try {
      video = await windowStream();
    } catch {
      video = null;
    }
  }
  if (!video) {
    const made = compositorStream(getRoot);
    video = made.stream;
    stopCompositor = made.stop;
  }

  let voice = null;
  if (withVoice && navigator.mediaDevices?.getUserMedia) {
    try {
      voice = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      voice = null;
    }
  }

  const tracks = [...video.getVideoTracks(), ...(voice ? voice.getAudioTracks() : [])];
  const mixed = new MediaStream(tracks);
  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(mixed, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : undefined);
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  };
  recorder.start(1000);

  const release = () => {
    stopCompositor();
    for (const track of [...video.getTracks(), ...(voice ? voice.getTracks() : [])]) track.stop();
  };

  return {
    voice: Boolean(voice),
    extension: (recorder.mimeType || mimeType || '').includes('mp4') ? 'mp4' : 'webm',
    stop: () =>
      new Promise((resolve) => {
        recorder.onstop = () => {
          release();
          resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
        };
        if (recorder.state === 'inactive') recorder.onstop();
        else recorder.stop();
      }),
  };
}

export default { recordingSupported, startLessonRecording };
