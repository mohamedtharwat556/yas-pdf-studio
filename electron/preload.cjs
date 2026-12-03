// The one bridge the studio has into the desktop shell.
//
// The window is sandboxed and context-isolated, so the renderer has no Node and cannot read the machine it
// is installed on. A browser tab cannot read it either: Chromium hands out the operating system family
// through Client Hints but says nothing about the exact Windows build, the physical memory or the free
// space on the drive. That is precisely what a teacher copying a term of PDFs onto a classroom board needs
// to know first, so the main process reads it and this file exposes a single, read-only call for it —
// nothing else of the shell is reachable from the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yasDesktop', {
  getSystemInfo: () => ipcRenderer.invoke('yas:system-info'),
  getMachineId: () => ipcRenderer.invoke('yas:machine-id'),
  readLicense: () => ipcRenderer.invoke('yas:license-read'),
  writeLicense: (state) => ipcRenderer.invoke('yas:license-write', state),
  captureWindow: true,
});
