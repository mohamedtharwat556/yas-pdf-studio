const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

// Boards and school laptops get a filename the teacher can actually recognise later, so the original
// name is kept and the mark of this app is appended rather than replacing it.
export function exportFileName(name, suffix = 'annotated') {
  const base = String(name || 'document').replace(/\.pdf$/i, '').replace(ILLEGAL, ' ').replace(/\s+/g, ' ').trim();
  const label = String(suffix || '').replace(ILLEGAL, ' ').replace(/\s+/g, ' ').trim();
  const trimmed = (base || 'document').slice(0, 100);
  return `${trimmed}${label ? ` (${label})` : ''}.pdf`;
}

export function saveBlob(blob, filename) {
  if (!blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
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

export default { exportFileName, saveBlob };
