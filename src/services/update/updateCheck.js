import { Capacitor } from '@capacitor/core';

// "A new version is out": once a day, when the board happens to be online, the studio asks GitHub for the
// latest release of its own repository and compares it with the version it was built as. Offline, or if
// GitHub does not answer within a few seconds, nothing happens and nothing is shown.
const REPO = 'mohamedtharwat556/yas-pdf-studio';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const CACHE_KEY = 'yas.update';
const DAY = 24 * 60 * 60 * 1000;

export function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function platformAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const isAndroid = Capacitor.getPlatform() === 'android';
  const isDesktop = typeof window !== 'undefined' && Boolean(window.yasDesktop);
  const wanted = isAndroid ? /\.apk$/i : isDesktop ? /\.exe$/i : null;
  return wanted ? list.find((asset) => wanted.test(asset?.name || ''))?.browser_download_url || null : null;
}

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY)) || null;
  } catch {
    return null;
  }
}

// Returns { version, url } when a newer release exists, otherwise null.
export async function checkForUpdate(current, now = Date.now()) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  let release = null;
  const cached = readCache();
  if (cached && now - cached.at < DAY) {
    release = cached.release;
  } else {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const response = await fetch(LATEST, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json' } });
      clearTimeout(timer);
      if (!response.ok) return null;
      const data = await response.json();
      release = { tag: data.tag_name, page: data.html_url, url: platformAsset(data.assets) };
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: now, release }));
    } catch {
      return null;
    }
  }
  if (!release?.tag || compareVersions(release.tag, current) <= 0) return null;
  return { version: String(release.tag).replace(/^v/i, ''), url: release.url || release.page };
}
