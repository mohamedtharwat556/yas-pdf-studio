// The desktop shell: the built studio served to a window over its own protocol.
//
// The app is not loaded from `file://`. A file URL has an opaque origin, and Chromium refuses storage APIs
// to it — the whole library lives in IndexedDB, so a `file://` window would open a studio that can never
// save a document. `yas://app` is registered as a standard, secure scheme instead, which gives the window a
// real origin: IndexedDB, the service worker, `window.isSecureContext` and the pdf.js worker all behave the
// way they do on a school board. The scheme serves the same `dist/` a browser would be served, with the
// index document standing in for any unknown path so the app's own router keeps working.
const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, session, shell } = require('electron');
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
  return net.fetch(pathToFileURL(file).toString());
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

  window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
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

  window.loadURL(`${ORIGIN}/`);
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
