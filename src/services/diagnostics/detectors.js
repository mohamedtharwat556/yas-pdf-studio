import { probeBlobRoundTrip, probeDatabase } from '../db/probe';
import { readStorageEstimate, readPersistenceStatus, readShellStatus } from '../offline/shellStatus';
import { getInstallStatusSnapshot } from '../offline/installStatus';
import { describeOperatingSystem, deviceSummary } from '../device/deviceProfile';
import { readHighEntropyEnvironment, readLowLevelEnvironment, readBrowserBrands, isStandaloneDisplay } from '../../utils/platform';
import { formatBytes } from '../../utils/format';
import { supportsFilePicker } from '../files/pdfFiles';
import { STATUS, item, booleanStatus } from './status';

export { STATUS, item };

const NEEDS_TESTING_NOTE = 'Feature detection is not proof on this specific hardware.';

function media(query) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  try {
    return window.matchMedia(query).matches;
  } catch {
    return null;
  }
}

function dpr() {
  const value = typeof window !== 'undefined' ? window.devicePixelRatio : Number.NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function collectDisplay() {
  const screenRef = typeof window !== 'undefined' ? window.screen || {} : {};
  const visual = window?.visualViewport;
  const ratio = dpr();
  const items = [
    item('screen', 'diag.display.screen', screenRef.width ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      screenRef.width ? `${screenRef.width} × ${screenRef.height} CSS px` : 'screen object unavailable',
      screenRef.width && ratio ? `Physical pixels ≈ ${Math.round(screenRef.width * ratio)} × ${Math.round(screenRef.height * ratio)}` : null),
    item('avail', 'diag.display.available', screenRef.availWidth ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      screenRef.availWidth ? `${screenRef.availWidth} × ${screenRef.availHeight} CSS px` : '—'),
    item('viewport', 'diag.display.viewport', STATUS.SUPPORTED,
      `${window.innerWidth} × ${window.innerHeight}${visual ? ` · visual ${Math.round(visual.width)} × ${Math.round(visual.height)}` : ''}`),
    item('dpr', 'diag.display.dpr', ratio ? STATUS.SUPPORTED : STATUS.UNKNOWN, ratio ? ratio.toFixed(3) : '—'),
    item('depth', 'diag.display.depth', screenRef.colorDepth ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      screenRef.colorDepth ? `${screenRef.colorDepth} bit · pixel ${screenRef.pixelDepth || '—'} bit` : '—'),
    item('orientation', 'diag.display.orientation',
      screenRef.orientation && typeof screenRef.orientation.lock === 'function' ? STATUS.SUPPORTED : booleanStatus('orientation' in screenRef),
      screenRef.orientation ? `type: ${screenRef.orientation.type || 'unknown'} · angle: ${screenRef.orientation.angle ?? 'unknown'}` : 'Screen Orientation API unavailable'),
    item('refresh', 'diag.display.refresh', STATUS.UNKNOWN, 'measuring…', 'Measured from animation frames, not from the panel spec.'),
  ];
  return items;
}

export function measureRefreshRate(sampleMs = 700) {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      resolve(null);
      return;
    }
    const frames = [];
    let rafId = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(bailTimer);
      cancelAnimationFrame(rafId);
      if (frames.length < 3) {
        resolve(null);
        return;
      }
      const span = frames[frames.length - 1] - frames[0];
      const fps = span > 0 ? ((frames.length - 1) / span) * 1000 : null;
      resolve(fps ? Math.round(fps * 10) / 10 : null);
    };
    // Hidden or heavily throttled tabs never deliver frames, so the sampler must give up on its own.
    const bailTimer = setTimeout(finish, 2500);
    const tick = (now) => {
      if (settled) return;
      frames.push(now);
      if (now < sampleMs + frames[0]) {
        rafId = requestAnimationFrame(tick);
      } else {
        finish();
      }
    };
    rafId = requestAnimationFrame(tick);
  });
}

export function collectInput() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const maxTouchPoints = Number.isFinite(nav.maxTouchPoints) ? nav.maxTouchPoints : null;
  const touchApi = typeof window !== 'undefined' ? 'ontouchstart' in window || typeof window.TouchEvent === 'function' : false;
  const touchHardware = maxTouchPoints !== null && maxTouchPoints > 0;
  const pointerApi = typeof window !== 'undefined' && typeof window.PointerEvent === 'function' && 'onpointerdown' in window;
  // Everything reported here is read off the event interface, never assumed: a browser that does not
  // expose pressure or coalescing is named as such instead of being given a hopeful verdict.
  const proto = pointerApi ? window.PointerEvent.prototype : null;
  const pressureApi = Boolean(proto && 'pressure' in proto && 'width' in proto);
  const coalescedApi = Boolean(proto && typeof proto.getCoalescedEvents === 'function');
  const pointerTypes = [];
  if (media('(any-pointer: coarse)')) pointerTypes.push('coarse');
  if (media('(any-pointer: fine)')) pointerTypes.push('fine');
  const hover = [
    media('(any-hover: hover)') ? 'hover' : null,
    media('(any-hover: none)') ? 'no-hover' : null,
  ].filter(Boolean);

  return [
    item('touch', 'diag.input.touch',
      touchApi && touchHardware ? STATUS.SUPPORTED : touchHardware ? STATUS.SUPPORTED : touchApi ? STATUS.NEEDS_TESTING : STATUS.UNSUPPORTED,
      `TouchEvent: ${touchApi ? 'present' : 'absent'} · maxTouchPoints: ${maxTouchPoints ?? 'unreported'}`),
    item('touchPoints', 'diag.input.touchPoints',
      maxTouchPoints > 1 ? STATUS.SUPPORTED : maxTouchPoints === 1 ? STATUS.NEEDS_TESTING : STATUS.UNKNOWN,
      maxTouchPoints === null ? 'navigator.maxTouchPoints not reported' : `${maxTouchPoints} reported by the browser`,
      maxTouchPoints > 1 ? 'Simultaneous-point accuracy must be checked with the test area.' : null),
    item('pointerEvents', 'diag.input.pointerEvents', booleanStatus(pointerApi),
      pointerApi ? `window.PointerEvent available · coalescing ${coalescedApi ? 'exposed' : 'not exposed'}` : 'PointerEvent constructor missing'),
    item('pointerTypes', 'diag.input.pointerTypes', pointerTypes.length ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      pointerTypes.length ? pointerTypes.join(', ') : 'no any-pointer match'),
    // The interface can carry pressure without the panel ever sending one, so the verdict stays
    // needs-testing until the test area has seen a real pen; only the pad can prove the hardware.
    item('pen', 'diag.input.pen',
      pointerApi ? (pressureApi ? STATUS.NEEDS_TESTING : STATUS.UNSUPPORTED) : STATUS.UNSUPPORTED,
      pointerApi
        ? pressureApi
          ? 'The event carries pressure and width · draw in the test area to read the delivered range'
          : 'This browser does not put pressure or width on the pointer event'
        : 'PointerEvent is not available',
      pressureApi ? NEEDS_TESTING_NOTE : null),
    item('coalesced', 'diag.input.coalesced',
      pointerApi ? booleanStatus(coalescedApi) : STATUS.UNKNOWN,
      coalescedApi
        ? 'Extra samples per event are available and the test area counts them'
        : 'No extra samples per event · points arrive one per event'),
    // No browser reports palm rejection; it is firmware behaviour, so claiming support would be a guess.
    item('palm', 'diag.input.palm', STATUS.UNKNOWN,
      'No pointer event reports that a contact was a palm',
      'Pen over a resting hand depends on the board firmware; confirm with the test area on the real screen.'),
    item('hover', 'diag.input.hover', hover.length ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      hover.length ? hover.join(', ') : 'no any-hover match'),
    item('keyboard', 'diag.input.keyboard', booleanStatus('onkeydown' in window), 'KeyboardEvent handlers available'),
  ];
}

export function collectEnvironment() {
  const low = readLowLevelEnvironment();
  const brands = readBrowserBrands();
  return {
    items: [
      item('ua', 'diag.env.ua', low.userAgent ? STATUS.SUPPORTED : STATUS.UNKNOWN, low.userAgent || 'not exposed'),
      item('brands', 'diag.env.brands', brands ? STATUS.SUPPORTED : STATUS.UNKNOWN, brands || 'navigator.userAgentData not exposed'),
      item('platform', 'diag.env.platform', STATUS.UNKNOWN, 'pending high-entropy values'),
      item('arch', 'diag.env.arch', STATUS.UNKNOWN, 'pending high-entropy values'),
      item('bitness', 'diag.env.bitness', STATUS.UNKNOWN, 'pending high-entropy values'),
      item('model', 'diag.env.model', STATUS.UNKNOWN, 'pending high-entropy values'),
      item('mobile', 'diag.env.mobile',
        low.uaData && typeof low.uaData.mobile === 'boolean' ? STATUS.SUPPORTED : STATUS.UNKNOWN,
        low.uaData ? String(low.uaData.mobile) : 'not exposed'),
      item('language', 'diag.env.language', low.languages.length ? STATUS.SUPPORTED : STATUS.UNKNOWN, low.languages.join(', ') || '—'),
      item('os', 'diag.env.os', STATUS.UNKNOWN, 'pending high-entropy values'),
      item(
        'hardware',
        'diag.env.hardware',
        low.hardwareConcurrency || low.deviceMemory ? STATUS.SUPPORTED : STATUS.UNKNOWN,
        `${low.hardwareConcurrency ?? 'logical processors unreported'} · ${
          low.deviceMemory ? `${low.deviceMemory} GB device memory hint` : 'device memory unreported'
        } · ${low.timezone || 'timezone unreported'}`
      ),
      item('cookie', 'diag.env.cookie', typeof low.cookieEnabled === 'boolean' ? booleanStatus(low.cookieEnabled) : STATUS.UNKNOWN, String(low.cookieEnabled)),
    ],
    low,
  };
}

export async function applyHighEntropy(envGroup) {
  const result = await readHighEntropyEnvironment();
  const values = result.values || {};
  const find = (id) => envGroup.items.find((row) => row.id === id);
  if (!result.available) {
    for (const id of ['platform', 'arch', 'bitness', 'model', 'os']) {
      const row = find(id);
      if (row) {
        row.status = STATUS.UNKNOWN;
        row.value = 'navigator.userAgentData.getHighEntropyValues is not available in this browser';
      }
    }
    return envGroup;
  }
  const setRow = (id, value, status = value && value !== '—' ? STATUS.SUPPORTED : STATUS.UNKNOWN) => {
    const row = find(id);
    if (row) {
      row.value = value ?? '—';
      row.status = status;
    }
  };
  setRow('platform', values.platform);
  setRow('arch', values.architecture);
  setRow('bitness', values.bitness);
  // "not disclosed" is the absence of a value, so the verdict stays unknown instead of claiming support.
  setRow('model', values.model || 'not disclosed by the browser', values.model ? STATUS.SUPPORTED : STATUS.UNKNOWN);
  // A page can only name the family and, on Windows, the release line: Chromium keeps the 10/11 split in
  // `platformVersion`. Naming the wrong Windows generation on a rollout sheet is worse than naming none, so
  // an unreadable major number leaves the name out rather than falling back to "Windows".
  const os = describeOperatingSystem({ platform: values.platform, platformVersion: values.platformVersion });
  setRow('os', [os.name || os.family, os.version ? `(${os.version})` : null].filter(Boolean).join(' ') || '—');
  const fullVersion = Array.isArray(values.fullVersionList)
    ? values.fullVersionList.map((entry) => `${entry.brand} ${entry.version}`).join(', ')
    : values.uaFullVersion || '—';
  setRow('brands', fullVersion, fullVersion === '—' ? STATUS.UNKNOWN : STATUS.SUPPORTED);
  return envGroup;
}

export function detectWebgl() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return item('webgl', 'diag.app.webgl', STATUS.UNSUPPORTED, 'no WebGL context obtained');
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'renderer string hidden by browser';
    return item('webgl', 'diag.app.webgl', STATUS.SUPPORTED, `context ready · ${renderer}`);
  } catch (error) {
    return item('webgl', 'diag.app.webgl', STATUS.UNKNOWN, error?.message || 'probe failed');
  }
}

export function detectFullscreen() {
  if (typeof document === 'undefined') return item('fullscreen', 'diag.app.fullscreen', STATUS.UNKNOWN, '—');
  const probe = document.documentElement;
  const supported = typeof probe.requestFullscreen === 'function' || typeof probe.webkitRequestFullscreen === 'function';
  const enabled = document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? null;
  return item(
    'fullscreen',
    'diag.app.fullscreen',
    supported && enabled !== false ? STATUS.SUPPORTED : STATUS.UNSUPPORTED,
    `requestFullscreen: ${typeof probe.requestFullscreen === 'function'} · webkit fallback: ${typeof probe.webkitRequestFullscreen === 'function'} · enabled: ${enabled ?? 'unreported'}`,
    'Smart board vendors sometimes block fullscreen from embedded browsers.'
  );
}

export async function collectStorage() {
  const dbProbe = await probeDatabase();
  const blobProbe = await probeBlobRoundTrip();
  const estimate = await readStorageEstimate();
  const persisted = await readPersistenceStatus();

  const items = [
    item('indexeddb', 'diag.storage.indexeddb', booleanStatus('indexedDB' in window), 'indexedDB' in window ? 'window.indexedDB exposed' : 'not exposed'),
    item('db', 'diag.storage.opened', dbProbe.status, dbProbe.detail),
    item('quota', 'diag.storage.quota', estimate ? STATUS.SUPPORTED : STATUS.UNSUPPORTED,
      estimate ? `usage ${formatBytes(estimate.usage)} of quota ${formatBytes(estimate.quota)}` : 'StorageManager.estimate() unavailable',
      estimate?.quota ? `Available headroom ${formatBytes(Math.max(0, estimate.quota - estimate.usage))}` : null),
    // A false persisted() is a missing grant on this device, not a missing API; the grant is board-specific.
    item('persist', 'diag.storage.persist', typeof persisted === 'boolean' ? (persisted ? STATUS.SUPPORTED : STATUS.NEEDS_TESTING) : STATUS.UNSUPPORTED,
      typeof persisted === 'boolean'
        ? persisted ? 'persisted(): true' : 'persisted(): false — grant must be re-checked on the board'
        : 'StorageManager.persisted() unavailable'),
    item('file', 'diag.storage.fileAccess', booleanStatus(supportsFilePicker()), 'input[type=file] available'),
    item('blob', 'diag.storage.blob', blobProbe.status, blobProbe.detail),
  ];
  return items;
}

export async function collectAppShell() {
  const shell = await readShellStatus();
  const install = getInstallStatusSnapshot();
  const standalone = isStandaloneDisplay();

  return [
    item('sw', 'diag.app.sw', booleanStatus(shell.serviceWorkerApi),
      `active: ${shell.registrationActive} · waiting: ${shell.registrationWaiting} · secure context: ${shell.secureContext}`),
    // On the very first launch the worker installs but cannot yet serve the page that registered it; that is
    // normal and fixes itself on the next start, so it is not counted as a missing feature.
    item('swControl', 'diag.app.controller',
      shell.controlledByServiceWorker ? STATUS.SUPPORTED : shell.serviceWorkerApi ? STATUS.NEEDS_TESTING : STATUS.UNSUPPORTED,
      shell.controlledByServiceWorker ? 'requests are served by the registered worker' : 'worker not controlling this page load yet',
      shell.controlledByServiceWorker ? null : 'A second reload usually hands control to the worker.'),
    item('precache', 'diag.app.cache', shell.precache.found ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      shell.precache.found ? `${shell.precache.entries} entries in ${shell.precache.cacheName}` : 'no precache bucket found yet',
      shell.precache.sample.length ? shell.precache.sample.join(' · ') : null),
    item('install', 'diag.app.install', install.status, install.detail, install.hint),
    // Running in a tab says nothing about the board's ability to install; it only says what this session is.
    item('standalone', 'diag.app.standalone', standalone ? STATUS.SUPPORTED : STATUS.NEEDS_TESTING,
      standalone ? 'display-mode standalone/window-controls-overlay' : 'running inside a browser tab — launch the installed app on the board to confirm'),
    detectFullscreen(),
    detectWebgl(),
    item('offline', 'diag.app.offline', typeof navigator.onLine === 'boolean' ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      typeof navigator.onLine === 'boolean'
        ? `navigator.onLine: ${navigator.onLine} · ${navigator.onLine ? 'connected' : 'disconnected'}`
        : 'navigator.onLine not exposed'),
  ];
}

export function buildGroup(key, items) {
  return { key, items };
}

// The machine itself, as opposed to the browser running on it. Every row here is read from the shell that
// can actually see it: the desktop application gets real values from the main process, the Android build
// gets them from the Capacitor bridge, a browser tab gets what Client Hints and the StorageManager allow,
// and anything left over is reported as unread with the reason instead of a plausible-looking default.
export function collectDevice(profile = {}) {
  const summary = deviceSummary(profile);
  const native = summary.source === 'native';
  const desktop = summary.source === 'desktop';
  const describe = (value) => value || 'not reported by this shell';

  // The desktop and the Android shells both read the machine; the wording below says which one answered so a
  // teacher comparing a tablet against a board knows why the two reports differ.
  const cpuNote = desktop
    ? null
    : native
      ? 'Android reports how many cores the tablet has, not which processor it holds.'
      : 'The browser reports a thread count only, not the processor model.';
  const memoryNote = desktop
    ? 'Physical memory of the whole machine, not the share one tab may use.'
    : native
      ? 'Android reports the memory this application holds; the hardware total is not shared with applications.'
      : 'navigator.deviceMemory is a coarse, rounded hint, not the physical total.';
  const diskNote = summary.disk
    ? summary.diskPath
      ? `Volume holding the application library (${summary.diskPath})`
      : 'Free space of the data volume, read from the device itself.'
    : 'A browser cannot read the device drive. The storage quota this origin was granted is reported under Storage; install the desktop application for the real free space.';
  const sourceValue = desktop
    ? 'Electron main process — real device values'
    : native
      ? 'Capacitor native bridge — real device values'
      : 'Browser Client Hints — reduced device values';

  return [
    item('deviceOs', 'diag.device.os', summary.os ? STATUS.SUPPORTED : STATUS.UNKNOWN, describe(summary.os), summary.osNote),
    item('deviceArch', 'diag.device.arch', profile.arch ? STATUS.SUPPORTED : STATUS.UNKNOWN, describe(profile.arch)),
    item('deviceCpu', 'diag.device.cpu', summary.cpu ? STATUS.SUPPORTED : STATUS.UNKNOWN, describe(summary.cpu), cpuNote),
    item('deviceMemory', 'diag.device.memory', summary.memory ? STATUS.SUPPORTED : STATUS.UNKNOWN, describe(summary.memory), memoryNote),
    item(
      'deviceDisk',
      'diag.device.disk',
      summary.disk ? STATUS.SUPPORTED : STATUS.UNKNOWN,
      summary.disk || 'Not readable from this shell',
      diskNote,
    ),
    item('deviceSource', 'diag.device.source', STATUS.SUPPORTED, sourceValue),
  ];
}
