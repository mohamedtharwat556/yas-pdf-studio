// The desktop shell: the built studio served to a window over its own protocol.
//
// The app is not loaded from `file://`. A file URL has an opaque origin, and Chromium refuses storage APIs
// to it — the whole library lives in IndexedDB, so a `file://` window would open a studio that can never
// save a document. `yas://app` is registered as a standard, secure scheme instead, which gives the window a
// real origin: IndexedDB, the service worker, `window.isSecureContext` and the pdf.js worker all behave the
// way they do on a school board. The scheme serves the same `dist/` a browser would be served, with the
// index document standing in for any unknown path so the app's own router keeps working.
const { app, BrowserWindow, Menu, desktopCapturer, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SCHEME = 'yas';
const HOST = 'app';
const ORIGIN = `${SCHEME}://${HOST}`;
const DIST = path.join(__dirname, '..', 'dist');
const INDEX = path.join(DIST, 'index.html');

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, codeCache: true },
  },
]);

let mainWindow = null;

const SHOW_FALLBACK_MS = 8000;

// The portable build swallows stdout and stderr, so a startup failure would leave no trace anywhere. Each
// line goes to `startup.log` in the app's data folder instead; logging must never be what breaks a launch.
function logStartup(message) {
  try {
    const file = path.join(app.getPath('userData'), 'startup.log');
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Nothing else to do: the log is a diagnostic aid, not part of the app.
  }
  console.error(`[startup] ${message}`);
}

// A request never reaches outside the built folder: the path is resolved against `dist/` and anything that
// climbs out of it is answered with the index document, exactly like a server refusing to serve /../etc.
function resolveWithinDist(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^[/\\]+/, '');
  const target = path.resolve(DIST, relative);
  return target === DIST || target.startsWith(DIST + path.sep) ? target : null;
}

function serve(request) {
  const { pathname } = new URL(request.url);
  const target = resolveWithinDist(pathname);
  const file = target && fs.existsSync(target) && fs.statSync(target).isFile() ? target : INDEX;
  return net.fetch(pathToFileURL(file).toString()).catch((error) => {
    logStartup(`serve failed for ${pathname}: ${error?.message || error}`);
    throw error;
  });
}

// Electron hands every download to the operating system once a path is set, so the save dialog is raised
// here: the teacher picks the folder, and the name the app proposed is offered as the default. The event is
// not cancelled — cancelling it is what aborts a download — the item itself is cancelled when the dialog is
// dismissed.
function saveDownloaded(item) {
  const filters = path.extname(item.getFilename()).toLowerCase() === '.pdf'
    ? [{ name: 'PDF document', extensions: ['pdf'] }, { name: 'All files', extensions: ['*'] }]
    : [{ name: 'All files', extensions: ['*'] }];
  const options = {
    title: 'Save the exported file',
    defaultPath: path.join(app.getPath('documents'), item.getFilename()),
    filters,
  };
  const chosen = mainWindow ? dialog.showSaveDialogSync(mainWindow, options) : dialog.showSaveDialogSync(options);
  if (!chosen) {
    item.cancel();
    return;
  }
  item.setSavePath(chosen);
}

// The drive the library lives on, read from the kernel rather than from the browser. `StorageManager.estimate()`
// inside the page reports the quota this origin was granted, which on a board is a fraction of the disk — the
// teacher about to copy a term of PDFs needs the real free space, and only `statfs` can give it.
function readDriveSpace() {
  try {
    const root = path.parse(app.getPath('userData')).root || app.getPath('userData');
    const stats = fs.statfsSync(root);
    return { path: root, total: stats.bsize * stats.blocks, free: stats.bsize * stats.bavail };
  } catch {
    return null;
  }
}

// Everything the diagnostics screen reports about the machine, read fresh on each request so a report taken
// after clearing space or upgrading Windows is not stale. Fields the platform does not fill stay null and
// are shown as unread rather than guessed.
function readSystemInfo() {
  const cpus = os.cpus();
  return {
    platform: os.platform(),
    release: os.release(),
    version: os.version(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpuModel: cpus.length ? cpus[0].model : null,
    threads: cpus.length || null,
    memory: { total: os.totalmem(), free: os.freemem() },
    disk: readDriveSpace(),
    runtime: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
  };
}

// The activation code is tied to this machine, so the id must survive reinstalling the app and clearing its
// data: Windows' own MachineGuid does, and it is read rather than invented. Other systems fall back to the
// host name and processor, which is stable enough for a board that never changes hands.
function readMachineId() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(`${os.hostname()}|${os.cpus()[0]?.model || ''}|${os.arch()}`);
      return;
    }
    execFile('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { windowsHide: true }, (error, stdout) => {
      const match = !error && /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/.exec(String(stdout));
      resolve(match ? match[1].toLowerCase() : `${os.hostname()}|${os.cpus()[0]?.model || ''}`);
    });
  });
}

// One more copy of the trial's start, outside the browser storage the page can clear.
function licenseFile() {
  return path.join(app.getPath('userData'), 'license.json');
}

function readLicenseFile() {
  try {
    return JSON.parse(fs.readFileSync(licenseFile(), 'utf8'));
  } catch {
    return null;
  }
}

function writeLicenseFile(state) {
  try {
    const clean = {
      firstRun: Number(state?.firstRun) || null,
      lastSeen: Number(state?.lastSeen) || null,
      code: typeof state?.code === 'string' ? state.code.slice(0, 200) : null,
    };
    fs.writeFileSync(licenseFile(), JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

function buildMenu(window) {
  const go = (route) => {
    window.loadURL(`${ORIGIN}${route}`).catch(() => null);
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { label: 'Open a document…', accelerator: 'CmdOrCtrl+O', click: () => go('/open') },
          { label: 'Recent documents', click: () => go('/recent') },
          { label: 'Settings', click: () => go('/settings') },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'resetZoom' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
          { type: 'separator' },
          { role: 'toggleDevTools' },
        ],
      },
      { role: 'windowMenu' },
    ])
  );
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    backgroundColor: '#f4f6f9',
    title: 'YAS PDF Studio',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  // `ready-to-show` is the normal reveal, but it only fires after a first paint. A page that fails to load
  // or a renderer that crashes never paints, and the studio would keep running with no window at all. The
  // fallback timer and the failure handlers make sure the teacher always sees something — at worst a blank
  // window with DevTools available — and every failure is written to a log next to the library.
  const reveal = () => {
    if (!window.isDestroyed() && !window.isVisible()) window.show();
  };
  const fallback = setTimeout(() => {
    logStartup('ready-to-show did not fire in time; showing the window anyway');
    reveal();
  }, SHOW_FALLBACK_MS);
  window.once('ready-to-show', () => {
    clearTimeout(fallback);
    reveal();
  });
  window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    logStartup(`did-fail-load ${code} ${description} ${url} mainFrame=${isMainFrame}`);
    if (isMainFrame) {
      clearTimeout(fallback);
      reveal();
    }
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    logStartup(`render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
    clearTimeout(fallback);
    reveal();
  });
  window.on('closed', () => {
    clearTimeout(fallback);
    if (mainWindow === window) mainWindow = null;
  });

  // The window is the studio and nothing else: a link to the web opens in the teacher's own browser rather
  // than replacing the app with a page that has no library behind it.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(ORIGIN)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  window.loadURL(`${ORIGIN}/`).catch((error) => logStartup(`loadURL rejected: ${error?.message || error}`));
  return window;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    // The window starts hidden and is revealed on `ready-to-show`. A second double-click while that first
    // paint is still pending would otherwise restore and focus a window that was never shown — the launch
    // looks like nothing happened. Showing here makes the shortcut always bring the studio to the front.
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.yas.pdfstudio');
    protocol.handle(SCHEME, serve);
    // One listener for the session: a listener per window would raise one save dialog per open window.
    session.defaultSession.on('will-download', (_event, item) => saveDownloaded(item));
    ipcMain.handle('yas:system-info', () => readSystemInfo());
    ipcMain.handle('yas:machine-id', () => readMachineId());
    ipcMain.handle('yas:license-read', () => readLicenseFile());
    ipcMain.handle('yas:license-write', (_event, state) => writeLicenseFile(state));
    // Recording a lesson captures this window and only this window: the request is answered here, so the
    // teacher is never shown a picker listing every other program on the board.
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      desktopCapturer
        .getSources({ types: ['window'] })
        .then((sources) => {
          const ownId = mainWindow ? mainWindow.getMediaSourceId() : null;
          const own = sources.find((source) => source.id === ownId) || null;
          if (own) callback({ video: own });
          else callback({});
        })
        .catch(() => callback({}));
    });
    mainWindow = createWindow();
    buildMenu(mainWindow);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
