import { Capacitor } from '@capacitor/core';

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

// Boards and school laptops get a filename the teacher can actually recognise later, so the original
// name is kept and the mark of this app is appended rather than replacing it.
export function exportFileName(name, suffix = 'annotated', extension = 'pdf') {
  const base = String(name || 'document').replace(/\.pdf$/i, '').replace(ILLEGAL, ' ').replace(/\s+/g, ' ').trim();
  const label = String(suffix || '').replace(ILLEGAL, ' ').replace(/\s+/g, ' ').trim();
  const trimmed = (base || 'document').slice(0, 100);
  return `${trimmed}${label ? ` (${label})` : ''}.${extension}`;
}

function nativeShell() {
  return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('blob-read-failed'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(blob);
  });
}

// An Android WebView does not run a download for a blob URL: the `<a download>` trick that works in every
// browser is silently ignored there, so an export from a tablet has to leave through the operating
// system. The file is written into the app cache and handed to the system share sheet, which is the same
// gesture a teacher already uses to put a file in Drive, in WhatsApp or in the device's Downloads folder.
async function saveBlobNatively(blob, filename) {
  const [{ Filesystem }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  const written = await Filesystem.writeFile({
    path: filename,
    data: await blobToBase64(blob),
    directory: 'CACHE',
    recursive: true,
  });
  await Share.share({ title: filename, url: written.uri, dialogTitle: filename });
  return true;
}

export async function saveBlob(blob, filename) {
  if (!blob) return false;
  if (nativeShell()) {
    try {
      return await saveBlobNatively(blob, filename);
    } catch {
      return false;
    }
  }
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking in the same tick cancels the download in some WebViews, and a school board is exactly where
  // that would show up; the blob is released once the browser has certainly taken it.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

// "Send to students": on the board the system share sheet opens (WhatsApp, Telegram, Drive, Bluetooth);
// in a browser that can share files the same sheet opens; anywhere else the file is simply saved.
export async function shareBlob(blob, filename) {
  if (!blob) return false;
  if (nativeShell()) return saveBlob(blob, filename);
  try {
    const file = new File([blob], filename, { type: blob.type || 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (error) {
    if (error?.name === 'AbortError') return true;
  }
  return saveBlob(blob, filename);
}

export default { exportFileName, saveBlob, shareBlob };
